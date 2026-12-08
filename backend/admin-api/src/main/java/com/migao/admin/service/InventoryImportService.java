package com.migao.admin.service;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.MigrationReport;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.dto.OpeningImportReport;
import com.migao.admin.exception.BusinessException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

/**
 * 期初库存迁移服务（issue #9761）：任意表头 Excel → AI/别名映射 → 试运行（只读）→ 全或无建账。
 *
 * <p><b>资金级口径不在这里重写</b>：逐行校验与建账全部委托
 * {@link OpeningRegisterImportService#validateRow} / {@link OpeningRegisterImportService#importValidated}
 * —— 与固定模板导入共用同一套「数量 &gt; 0、最多 1 位小数、单价精度、货号唯一命中」判据。
 * 本类只负责「映射后的单元格值 → 报告行」与「同一份文件重跑幂等」。</p>
 *
 * <p><b>幂等键 = 文件内容摘要</b>（{@code mig-inv-<sha256>}）：同一份文件重传得到同一个
 * {@code import_run_id} ⇒ 命中既有期初单，不建第二张单、不重复加库存。修改后的文件是新内容
 * ⇒ 新标识；但**只有上次未建账（校验失败、一行未写）时重跑才安全** —— 已建账后的修改应走
 * 冲销/新批次，而不是重导（页面文案会提示）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class InventoryImportService {

    /**
     * 与客户导入同量级的上限（一屏可核对、同步请求可完成）。超限明确拒绝，不静默截断。
     */
    static final int MAX_ROWS = 2000;

    private final MigrationExcelParser parser;
    private final MigrationAiClient aiClient;
    private final OpeningRegisterImportService openingRegisterImportService;

    // ==================== 1. 分析（不写库） ====================

    public MigrationAnalysis analyze(MultipartFile file) {
        ParsedMigrationSheet sheet = parser.parse(file, MAX_ROWS);
        List<MappingSuggestion> deterministic =
                MigrationMappingSupport.deterministic(InventoryImportFields.ALL, sheet.headers());
        MigrationAiClient.Result ai = aiClient.suggest(
                MigrationResource.INVENTORY, sheet.headers(),
                MigrationExcelParser.samples(sheet.rows()), InventoryImportFields.ALL);
        List<MappingSuggestion> merged = MigrationMappingSupport.merge(
                deterministic, ai, sheet.headers(), InventoryImportFields.ALL);
        boolean degraded = ai == null || ai.degraded();
        String message = ai == null
                ? "AI 服务暂时不可用，已按表头规则给出建议；请手工确认列映射"
                : ai.message();
        log.info("[inventory-import] analyze: tenant={}, headers={}, rows={}, mappings={}, aiDegraded={}",
                TenantContext.getTenantId(), sheet.headers().size(), sheet.totalRows(), merged.size(), degraded);
        return MigrationAnalysis.builder()
                .headers(sheet.headers())
                .samples(MigrationExcelParser.samples(sheet.rows()))
                .totalRows(sheet.totalRows())
                .fields(InventoryImportFields.ALL)
                .suggestions(merged)
                .aiDegraded(degraded)
                .aiMessage(message == null ? "" : message)
                .build();
    }

    // ==================== 2. 试运行 / 正式导入 ====================

    public MigrationReport preview(MultipartFile file, String mappingJson) {
        return evaluate(file, mappingJson, false, null);
    }

    public MigrationReport commit(MultipartFile file, String mappingJson, String operator) {
        return evaluate(file, mappingJson, true, operator);
    }

    private MigrationReport evaluate(MultipartFile file, String mappingJson, boolean write, String operator) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.validationError("租户上下文缺失，请重新登录");
        }
        ParsedMigrationSheet sheet = parser.parse(file, MAX_ROWS);
        Map<String, Integer> mapping = MigrationMappingSupport.parseMapping(
                mappingJson, sheet.headers(), InventoryImportFields.ALL);
        String runId = contentRunId(sheet, mapping);
        List<OpeningImportReport.Row> validated = validateRows(sheet, mapping, tenantId);
        int okCount = (int) validated.stream().filter(OpeningImportReport.Row::isOk).count();
        int failCount = validated.size() - okCount;

        return write
                ? commitValidated(validated, okCount, failCount, runId, tenantId, operator)
                : previewReport(validated, okCount, failCount, runId);
    }

    private List<OpeningImportReport.Row> validateRows(ParsedMigrationSheet sheet,
                                                       Map<String, Integer> mapping, Long tenantId) {
        List<OpeningImportReport.Row> rows = new ArrayList<>(sheet.rows().size());
        for (int i = 0; i < sheet.rows().size(); i++) {
            List<String> values = sheet.rows().get(i);
            rows.add(openingRegisterImportService.validateRow(
                    i + 2,
                    nullIfBlank(MigrationMappingSupport.value(values, mapping, "skuCode")),
                    nullIfBlank(MigrationMappingSupport.value(values, mapping, "dyeLot")),
                    nullIfBlank(MigrationMappingSupport.value(values, mapping, "legacyBatchNo")),
                    nullIfBlank(MigrationMappingSupport.value(values, mapping, "quantity")),
                    nullIfBlank(MigrationMappingSupport.value(values, mapping, "unitCost")),
                    nullIfBlank(MigrationMappingSupport.value(values, mapping, "remark")),
                    tenantId));
        }
        return rows;
    }

    private MigrationReport previewReport(List<OpeningImportReport.Row> validated,
                                          int okCount, int failCount, String runId) {
        List<MigrationReport.Row> reportRows = new ArrayList<>(validated.size());
        for (OpeningImportReport.Row row : validated) {
            reportRows.add(MigrationReport.Row.builder()
                    .rowNo(row.getRowNo())
                    .key(text(row.getSkuCode()))
                    .label(text(row.getDyeLot()))
                    .detail(quantityText(row))
                    .action(row.isOk() ? "NEW" : "ERROR")
                    .message(row.isOk() ? "将建账" : text(row.getMessage()))
                    .build());
        }
        String message = failCount > 0
                ? "共 " + validated.size() + " 行，" + failCount + " 行未通过校验 ⇒ "
                + "正式导入将**一行都不写**（库存是资金级数据，全或无）—— 请先按逐行原因修正文件"
                : "全部 " + okCount + " 行通过校验：正式导入将建一张期初入库单并过账（全或无）";
        return MigrationReport.builder()
                .mode("preview")
                .total(validated.size())
                .newCount(okCount)
                .errorCount(failCount)
                .runId(runId)
                .message(message)
                .rows(reportRows)
                .build();
    }

    private MigrationReport commitValidated(List<OpeningImportReport.Row> validated,
                                            int okCount, int failCount, String runId,
                                            Long tenantId, String operator) {
        if (failCount > 0) {
            // 全或无：一行不通过 ⇒ 一行都不写；报告如实写「全部未写入」，不把通过的行说成成功
            List<MigrationReport.Row> reportRows = new ArrayList<>(validated.size());
            for (OpeningImportReport.Row row : validated) {
                reportRows.add(MigrationReport.Row.builder()
                        .rowNo(row.getRowNo())
                        .key(text(row.getSkuCode()))
                        .label(text(row.getDyeLot()))
                        .detail(quantityText(row))
                        .action("FAILED")
                        .message(row.isOk()
                                ? "整批未写入（存在未通过的行）"
                                : text(row.getMessage()))
                        .build());
            }
            log.info("[inventory-import] commit blocked by validation: tenant={}, total={}, fail={}, runId={}",
                    tenantId, validated.size(), failCount, runId);
            return MigrationReport.builder()
                    .mode("commit")
                    .total(validated.size())
                    .failedCount(validated.size())
                    .runId(runId)
                    .message("共 " + validated.size() + " 行，" + failCount + " 行未通过校验 ⇒ "
                            + "**未建账**（一行都没写、库存一分未动）—— 按逐行原因修正后再导入")
                    .rows(reportRows)
                    .build();
        }

        try {
            OpeningImportReport result = openingRegisterImportService.importValidated(
                    validated, runId, tenantId, operator == null ? "system" : operator);
            String action = result.isCreated() ? "CREATED" : "SKIPPED";
            String rowMessage = result.isCreated() ? "已建账" : "幂等命中（此前已建账）";
            List<MigrationReport.Row> reportRows = new ArrayList<>(validated.size());
            for (OpeningImportReport.Row row : validated) {
                reportRows.add(MigrationReport.Row.builder()
                        .rowNo(row.getRowNo())
                        .key(text(row.getSkuCode()))
                        .label(text(row.getDyeLot()))
                        .detail(quantityText(row))
                        .action(action)
                        .message(rowMessage)
                        .build());
            }
            return MigrationReport.builder()
                    .mode("commit")
                    .total(validated.size())
                    .createdCount(result.isCreated() ? okCount : 0)
                    .skippedCount(result.isCreated() ? 0 : okCount)
                    .runId(result.getImportRunId())
                    .message(result.getMessage())
                    .rows(reportRows)
                    .build();
        } catch (BusinessException e) {
            log.warn("[inventory-import] commit rejected: tenant={}, runId={}, reason={}",
                    tenantId, runId, e.getMessage());
            return failedReport(validated, runId, e.getMessage());
        } catch (Exception e) {
            log.error("[inventory-import] commit failed: tenant={}, runId={}", tenantId, runId, e);
            return failedReport(validated, runId, "建账失败：" + safeMessage(e));
        }
    }

    private MigrationReport failedReport(List<OpeningImportReport.Row> validated,
                                         String runId, String message) {
        List<MigrationReport.Row> reportRows = new ArrayList<>(validated.size());
        for (OpeningImportReport.Row row : validated) {
            reportRows.add(MigrationReport.Row.builder()
                    .rowNo(row.getRowNo())
                    .key(text(row.getSkuCode()))
                    .label(text(row.getDyeLot()))
                    .detail(quantityText(row))
                    .action("FAILED")
                    .message(message)
                    .build());
        }
        return MigrationReport.builder()
                .mode("commit")
                .total(validated.size())
                .failedCount(validated.size())
                .runId(runId)
                .message(message)
                .rows(reportRows)
                .build();
    }

    // ==================== 3. 内容摘要 / 工具 ====================

    /**
     * 幂等键：映射后**规范值**的 SHA-256（不含表头与列序）。
     *
     * <p>只认「搬进来的数据」：同一份内容换列序/换表头仍命中同一运行；改一个数字就是新运行。
     * 不取文件名/上传时间 —— 那会让「重新上传同一份文件」变成第二次建账。</p>
     */
    static String contentRunId(ParsedMigrationSheet sheet, Map<String, Integer> mapping) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (List<String> row : sheet.rows()) {
                for (String key : List.of("skuCode", "quantity", "dyeLot", "legacyBatchNo", "unitCost", "remark")) {
                    digest.update(MigrationMappingSupport.value(row, mapping, key).getBytes(StandardCharsets.UTF_8));
                    digest.update((byte) 0x1f);
                }
                digest.update((byte) 0x1e);
            }
            return "mig-inv-" + HexFormat.of().formatHex(digest.digest());
        } catch (Exception e) {
            throw new IllegalStateException("无法计算导入标识（SHA-256 不可用）", e);
        }
    }

    private static String nullIfBlank(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    private static String text(String value) {
        return value == null ? "" : value;
    }

    private static String quantityText(OpeningImportReport.Row row) {
        return row.getQuantity() == null ? "" : row.getQuantity().toPlainString() + " 米";
    }

    private static String safeMessage(Exception e) {
        String message = e.getMessage();
        if (!StringUtils.hasText(message)) {
            return "未知错误";
        }
        return message.length() > 200 ? message.substring(0, 200) : message;
    }
}
