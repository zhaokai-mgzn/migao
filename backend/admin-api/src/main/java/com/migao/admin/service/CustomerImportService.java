package com.migao.admin.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.CustomerImportKey;
import com.migao.admin.dto.CustomerImportReport;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.entity.CustomerProfile;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.CustomerProfileMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * 客户主数据迁移服务（issue #8295）。
 *
 * <p><b>流程</b>：任意表头 Excel → 表头别名 + AI 映射建议 → 人工确认 mapping →
 * 试运行（只读）→ 正式导入（逐行 create/update/skip，externalId 幂等）。</p>
 *
 * <p><b>关键口径</b>：</p>
 * <ul>
 *   <li>主数据逐行部分成功；单行失败不影响其它行，重跑同一份文件按 externalId 收敛；</li>
 *   <li>{@code externalId}（旧系统客户ID）是幂等键，缺它整行报错——没有键就无法保证重跑不重复；</li>
 *   <li>手机号撞**另一个** externalId 的行报错，不静默合并；</li>
 *   <li>试运行绝不写库；正式导入只写客户档案，不碰订单/库存/资金；</li>
 *   <li>日志只记计数，不记客户姓名/手机号/地址。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CustomerImportService {

    private static final int CHUNK_SIZE = 500;
    private static final Set<String> VIP_LEVELS = Set.of("normal", "vip1", "vip2", "vip3");
    private static final String SOURCE_CHANNEL_MIGRATION = "migration";

    private final MigrationExcelParser parser;
    private final MigrationAiClient aiClient;
    private final CustomerProfileMapper customerProfileMapper;
    private final CustomerService customerService;

    // ==================== 1. 分析（不写库） ====================

    public MigrationAnalysis analyze(MultipartFile file) {
        ParsedMigrationSheet sheet = parser.parse(file);
        List<MappingSuggestion> deterministic =
                MigrationMappingSupport.deterministic(CustomerImportFields.ALL, sheet.headers());
        MigrationAiClient.Result ai = aiClient.suggest(
                MigrationResource.CUSTOMER, sheet.headers(),
                MigrationExcelParser.samples(sheet.rows()), CustomerImportFields.ALL);
        List<MappingSuggestion> merged = MigrationMappingSupport.merge(
                deterministic, ai, sheet.headers(), CustomerImportFields.ALL);
        boolean degraded = ai == null || ai.degraded();
        String message = ai == null
                ? "AI 服务暂时不可用，已按表头规则给出建议；请手工确认列映射"
                : ai.message();
        log.info("[customer-import] analyze: tenant={}, headers={}, rows={}, mappings={}, aiDegraded={}",
                TenantContext.getTenantId(), sheet.headers().size(), sheet.totalRows(), merged.size(), degraded);
        return MigrationAnalysis.builder()
                .headers(sheet.headers())
                .samples(MigrationExcelParser.samples(sheet.rows()))
                .totalRows(sheet.totalRows())
                .fields(CustomerImportFields.ALL)
                .suggestions(merged)
                .aiDegraded(degraded)
                .aiMessage(message == null ? "" : message)
                .build();
    }

    // ==================== 2. 试运行 / 正式导入 ====================

    public CustomerImportReport preview(MultipartFile file, String mappingJson, boolean updateExisting) {
        ParsedMigrationSheet sheet = parser.parse(file);
        Map<String, Integer> mapping = MigrationMappingSupport.parseMapping(
                mappingJson, sheet.headers(), CustomerImportFields.ALL);
        return evaluate(sheet, mapping, updateExisting, false);
    }

    public CustomerImportReport commit(MultipartFile file, String mappingJson, boolean updateExisting) {
        ParsedMigrationSheet sheet = parser.parse(file);
        Map<String, Integer> mapping = MigrationMappingSupport.parseMapping(
                mappingJson, sheet.headers(), CustomerImportFields.ALL);
        return evaluate(sheet, mapping, updateExisting, true);
    }

    private CustomerImportReport evaluate(ParsedMigrationSheet sheet, Map<String, Integer> mapping,
                                           boolean updateExisting, boolean write) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.validationError("租户上下文缺失，请重新登录");
        }
        List<PreparedRow> rows = prepareRows(sheet, mapping);
        Map<String, String> existingByExternalId = loadExistingByExternalId(tenantId, rows);
        Map<String, String> existingByPhone = loadExistingByPhone(tenantId, rows);

        List<CustomerImportReport.Row> reportRows = new ArrayList<>(rows.size());
        int newCount = 0, updateCount = 0, skipCount = 0, errorCount = 0, warnCount = 0;
        int createdCount = 0, updatedCount = 0, skippedCount = 0, failedCount = 0;

        for (PreparedRow row : rows) {
            String message = row.error;
            String action;
            String customerId = null;
            if (row.error != null) {
                action = write ? "FAILED" : "ERROR";
                if (write) {
                    failedCount++;
                } else {
                    errorCount++;
                }
            } else {
                String existingId = existingByExternalId.get(row.externalId);
                row.existingCustomerId = existingId;
                String phoneOwner = StringUtils.hasText(row.phone) ? existingByPhone.get(row.phone) : null;
                if (phoneOwner != null && !Objects.equals(phoneOwner, existingId)) {
                    action = write ? "FAILED" : "ERROR";
                    message = "手机号已属于另一个客户（ID " + phoneOwner + "），不能静默合并";
                    if (write) {
                        failedCount++;
                    } else {
                        errorCount++;
                    }
                } else if (existingId != null && !updateExisting) {
                    action = write ? "SKIPPED" : "SKIP";
                    message = "已存在（按旧系统客户ID），未更新";
                    customerId = existingId;
                    if (write) {
                        skippedCount++;
                    } else {
                        skipCount++;
                    }
                } else if (existingId != null) {
                    action = write ? "UPDATED" : "UPDATE";
                    customerId = existingId;
                    if (write) {
                        try {
                            customerService.updateCustomer(existingId, toPatch(row));
                            updatedCount++;
                        } catch (Exception e) {
                            action = "FAILED";
                            message = safeMessage(e, "更新失败");
                            failedCount++;
                            customerId = existingId;
                        }
                    } else {
                        updateCount++;
                    }
                } else {
                    action = write ? "CREATED" : "NEW";
                    if (write) {
                        try {
                            CustomerProfile candidate = toCandidate(tenantId, row);
                            CustomerProfileWriter.Result result = CustomerProfileWriter.ensureByExternalId(
                                    customerProfileMapper, candidate, row.externalId);
                            if (result.profile() == null) {
                                action = "FAILED";
                                message = "手机号已被其他客户占用或并发冲突，未写入";
                                failedCount++;
                            } else if (result.created()) {
                                customerId = result.profile().getId();
                                createdCount++;
                            } else {
                                action = "SKIPPED";
                                message = "并发下已存在（按旧系统客户ID），未重复建";
                                customerId = result.profile().getId();
                                skippedCount++;
                            }
                        } catch (Exception e) {
                            action = "FAILED";
                            message = safeMessage(e, "写入失败");
                            failedCount++;
                        }
                    } else {
                        newCount++;
                    }
                }
            }
            if (row.warn && row.error == null && !StringUtils.hasText(row.phone)) {
                warnCount++;
                if (!StringUtils.hasText(message)) {
                    message = "手机号为空（不阻断导入）";
                }
            }
            reportRows.add(CustomerImportReport.Row.builder()
                    .rowNo(row.rowNo)
                    .externalId(row.externalId)
                    .displayName(row.displayName)
                    .phone(row.phone)
                    .action(action)
                    .message(message == null ? "" : message)
                    .customerId(customerId)
                    .build());
        }

        CustomerImportReport report = CustomerImportReport.builder()
                .mode(write ? "commit" : "preview")
                .total(rows.size())
                .newCount(newCount)
                .updateCount(updateCount)
                .skipCount(skipCount)
                .errorCount(errorCount)
                .warnCount(warnCount)
                .createdCount(createdCount)
                .updatedCount(updatedCount)
                .skippedCount(skippedCount)
                .failedCount(failedCount)
                .rows(reportRows)
                .build();
        log.info("[customer-import] {}: tenant={}, total={}, new={}, update={}, skip={}, error={}, "
                        + "created={}, updated={}, skipped={}, failed={}",
                report.getMode(), tenantId, report.getTotal(), newCount, updateCount, skipCount, errorCount,
                createdCount, updatedCount, skippedCount, failedCount);
        return report;
    }

    // ==================== 3. 行准备 / 校验 ====================

    private List<PreparedRow> prepareRows(ParsedMigrationSheet sheet, Map<String, Integer> mapping) {
        List<PreparedRow> rows = new ArrayList<>(sheet.rows().size());
        Map<String, Integer> externalCounts = new HashMap<>();
        Map<String, Set<String>> phoneOwners = new HashMap<>();
        for (int i = 0; i < sheet.rows().size(); i++) {
            List<String> values = sheet.rows().get(i);
            PreparedRow row = new PreparedRow();
            row.rowNo = i + 1;
            row.externalId = MigrationMappingSupport.value(values, mapping, "externalId");
            row.displayName = MigrationMappingSupport.value(values, mapping, "displayName");
            row.phone = MigrationMappingSupport.value(values, mapping, "phone");
            row.province = MigrationMappingSupport.value(values, mapping, "province");
            row.city = MigrationMappingSupport.value(values, mapping, "city");
            row.district = MigrationMappingSupport.value(values, mapping, "district");
            row.address = MigrationMappingSupport.value(values, mapping, "address");
            row.receiverName = MigrationMappingSupport.value(values, mapping, "receiverName");
            row.receiverPhone = MigrationMappingSupport.value(values, mapping, "receiverPhone");
            row.agentNotes = MigrationMappingSupport.value(values, mapping, "agentNotes");
            String vip = MigrationMappingSupport.value(values, mapping, "vipLevel");
            row.vipLevel = normalizeVip(vip);
            row.warn = !StringUtils.hasText(row.phone);

            row.error = validate(row, vip);
            if (StringUtils.hasText(row.externalId)) {
                externalCounts.merge(row.externalId, 1, Integer::sum);
            }
            if (StringUtils.hasText(row.phone)) {
                phoneOwners.computeIfAbsent(row.phone, k -> new HashSet<>()).add(row.externalId);
            }
            rows.add(row);
        }
        for (PreparedRow row : rows) {
            if (row.error == null && externalCounts.getOrDefault(row.externalId, 0) > 1) {
                row.error = "旧系统客户ID 在文件内重复，请合并成一行后再导入";
            }
            if (row.error == null && StringUtils.hasText(row.phone)
                    && phoneOwners.getOrDefault(row.phone, Set.of()).size() > 1) {
                row.error = "手机号在文件内被多行使用，请先核对";
            }
        }
        return rows;
    }

    private String validate(PreparedRow row, String rawVip) {
        if (!StringUtils.hasText(row.externalId)) {
            return "缺少旧系统客户ID（externalId，幂等键）";
        }
        if (!StringUtils.hasText(row.displayName)) {
            return "缺少客户名称（displayName）";
        }
        if (tooLong(row.externalId, 128)) {
            return "旧系统客户ID 超过 128 字符";
        }
        if (tooLong(row.displayName, 128)) {
            return "客户名称超过 128 字符";
        }
        if (tooLong(row.phone, 32)) {
            return "手机号超过 32 字符";
        }
        if (tooLong(row.province, 64) || tooLong(row.city, 64) || tooLong(row.district, 64)) {
            return "省/市/区县超过 64 字符";
        }
        if (tooLong(row.receiverName, 100)) {
            return "收货人超过 100 字符";
        }
        if (tooLong(row.receiverPhone, 20)) {
            return "收货电话超过 20 字符";
        }
        if (tooLong(row.address, 2000)) {
            return "地址超过 2000 字符";
        }
        if (tooLong(row.agentNotes, 2000)) {
            return "备注超过 2000 字符";
        }
        if (StringUtils.hasText(rawVip) && row.vipLevel == null) {
            return "客户等级只能是 normal / vip1 / vip2 / vip3";
        }
        return null;
    }

    private static boolean tooLong(String value, int max) {
        return value != null && value.length() > max;
    }

    private static String normalizeVip(String value) {
        if (!StringUtils.hasText(value)) {
            return "normal";
        }
        String normalized = value.trim().toLowerCase(Locale.ROOT);
        return VIP_LEVELS.contains(normalized) ? normalized : null;
    }

    // ==================== 4. 既有客户批量查找 ====================

    private Map<String, String> loadExistingByExternalId(Long tenantId, List<PreparedRow> rows) {
        List<String> ids = rows.stream()
                .map(r -> r.externalId)
                .filter(StringUtils::hasText)
                .distinct()
                .toList();
        Map<String, String> result = new HashMap<>();
        for (List<String> chunk : chunk(ids)) {
            List<CustomerImportKey> keys = customerProfileMapper.findKeysByExternalIds(tenantId, chunk);
            if (keys == null) {
                continue;
            }
            for (CustomerImportKey key : keys) {
                if (key.getExternalId() != null && key.getId() != null) {
                    result.put(key.getExternalId(), key.getId());
                }
            }
        }
        return result;
    }

    private Map<String, String> loadExistingByPhone(Long tenantId, List<PreparedRow> rows) {
        List<String> phones = rows.stream()
                .map(r -> r.phone)
                .filter(StringUtils::hasText)
                .distinct()
                .toList();
        Map<String, String> result = new HashMap<>();
        for (List<String> chunk : chunk(phones)) {
            List<CustomerProfile> existing = customerProfileMapper.selectList(
                    Wrappers.<CustomerProfile>lambdaQuery()
                            .eq(CustomerProfile::getTenantId, tenantId)
                            .in(CustomerProfile::getPhone, chunk));
            if (existing == null) {
                continue;
            }
            for (CustomerProfile profile : existing) {
                if (profile.getPhone() != null && profile.getId() != null) {
                    result.putIfAbsent(profile.getPhone(), profile.getId());
                }
            }
        }
        return result;
    }

    private static <T> List<List<T>> chunk(List<T> source) {
        if (source.isEmpty()) {
            return List.of();
        }
        List<List<T>> chunks = new ArrayList<>();
        for (int i = 0; i < source.size(); i += CHUNK_SIZE) {
            chunks.add(source.subList(i, Math.min(i + CHUNK_SIZE, source.size())));
        }
        return chunks;
    }

    // ==================== 5. 实体构造 ====================

    private CustomerProfile toCandidate(Long tenantId, PreparedRow row) {
        return CustomerProfileWriter.candidate(tenantId)
                .wechatNickname(row.displayName)
                .phone(nullIfBlank(row.phone))
                .regionProvince(nullIfBlank(row.province))
                .regionCity(nullIfBlank(row.city))
                .regionDistrict(nullIfBlank(row.district))
                .defaultReceiverName(nullIfBlank(row.receiverName))
                .defaultReceiverPhone(nullIfBlank(row.receiverPhone))
                .defaultReceiverAddress(nullIfBlank(row.address))
                .vipLevel(row.vipLevel)
                .agentNotes(nullIfBlank(row.agentNotes))
                .sourceChannel(SOURCE_CHANNEL_MIGRATION)
                .build();
    }

    private CustomerProfile toPatch(PreparedRow row) {
        CustomerProfile patch = new CustomerProfile();
        if (StringUtils.hasText(row.displayName)) {
            patch.setWechatNickname(row.displayName);
        }
        if (StringUtils.hasText(row.phone)) {
            patch.setPhone(row.phone);
        }
        if (StringUtils.hasText(row.province)) {
            patch.setRegionProvince(row.province);
        }
        if (StringUtils.hasText(row.city)) {
            patch.setRegionCity(row.city);
        }
        if (StringUtils.hasText(row.district)) {
            patch.setRegionDistrict(row.district);
        }
        if (StringUtils.hasText(row.receiverName)) {
            patch.setDefaultReceiverName(row.receiverName);
        }
        if (StringUtils.hasText(row.receiverPhone)) {
            patch.setDefaultReceiverPhone(row.receiverPhone);
        }
        if (StringUtils.hasText(row.address)) {
            patch.setDefaultReceiverAddress(row.address);
        }
        if (StringUtils.hasText(row.vipLevel)) {
            patch.setVipLevel(row.vipLevel);
        }
        if (StringUtils.hasText(row.agentNotes)) {
            patch.setAgentNotes(row.agentNotes);
        }
        return patch;
    }

    private static String nullIfBlank(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    // ==================== 6. 工具 ====================

    private static String safeMessage(Exception e, String fallback) {
        String message = e.getMessage();
        if (!StringUtils.hasText(message)) {
            return fallback;
        }
        return message.length() > 200 ? message.substring(0, 200) : message;
    }

    /** 一行的解析/校验中间态；只在本次请求内使用。 */
    private static final class PreparedRow {
        int rowNo;
        String externalId;
        String displayName;
        String phone;
        String province;
        String city;
        String district;
        String address;
        String receiverName;
        String receiverPhone;
        String vipLevel;
        String agentNotes;
        boolean warn;
        String error;
        String existingCustomerId;
    }
}
