// case_ids: MIG-011, MIG-012

package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.InboundOrderCreateRequest;
import com.migao.admin.dto.InboundOrderResponse;
import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.MigrationReport;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.entity.InboundOrder;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProductSkuMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockMultipartFile;

import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 期初库存迁移（issue #9761）的判据面：
 *
 * <ol>
 *   <li>任意表头 → 确定性别名映射（AI 不可用也不阻断）；</li>
 *   <li>试运行**零写**（不建单、不过账）；</li>
 *   <li>正式导入 = 一张 {@code source=opening} 的期初单 + 过账，且数值判据仍来自服务层；</li>
 *   <li>全或无：任一行不通过 ⇒ 一行都不写；</li>
 *   <li>同一份文件重跑 ⇒ 运行标识相同 + 幂等命中，不重复加库存。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("期初库存迁移（issue #9761）")
class InventoryImportServiceTest {

    private static final Long TENANT = 1L;

    @Mock private MigrationAiClient aiClient;
    @Mock private InboundOrderService inboundOrderService;
    @Mock private ProductSkuMapper productSkuMapper;

    private InventoryImportService service;

    @BeforeEach
    void setUp() {
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant asst = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(asst, ProductSku.class);

        OpeningRegisterImportService opening = new OpeningRegisterImportService(inboundOrderService, productSkuMapper);
        service = new InventoryImportService(new MigrationExcelParser(), aiClient, opening);
        TenantContext.setTenantId(TENANT);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ==================== 构造工具 ====================

    private static MockMultipartFile xlsx(List<String> headers, List<List<String>> rows) {
        try (XSSFWorkbook workbook = new XSSFWorkbook()) {
            Sheet sheet = workbook.createSheet("库存");
            Row header = sheet.createRow(0);
            for (int i = 0; i < headers.size(); i++) {
                header.createCell(i).setCellValue(headers.get(i));
            }
            for (int r = 0; r < rows.size(); r++) {
                Row row = sheet.createRow(r + 1);
                for (int c = 0; c < rows.get(r).size(); c++) {
                    row.createCell(c).setCellValue(rows.get(r).get(c));
                }
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            workbook.write(out);
            return new MockMultipartFile("file", "stock.xlsx",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", out.toByteArray());
        } catch (Exception e) {
            throw new IllegalStateException("测试造 xlsx 失败", e);
        }
    }

    private void stubSkus(Map<String, ProductSku> byCode) {
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class))).thenAnswer(inv -> {
            LambdaQueryWrapper<ProductSku> wrapper = inv.getArgument(0);
            if (wrapper.getParamNameValuePairs().isEmpty()) {
                wrapper.getSqlSegment();
            }
            String code = wrapper.getParamNameValuePairs().values().stream()
                    .filter(String.class::isInstance).map(String.class::cast)
                    .findFirst().orElse(null);
            ProductSku sku = byCode.get(code);
            return sku == null ? List.of() : List.of(sku);
        });
    }

    private static ProductSku sku(long id, String code) {
        ProductSku s = new ProductSku();
        s.setId(id);
        s.setTenantId(TENANT);
        s.setProductId("prod-" + id);
        s.setSkuCode(code);
        return s;
    }

    private static String mapping() {
        return "{\"skuCode\":0,\"quantity\":1}";
    }

    private static String mappingWithDyeLot() {
        return "{\"skuCode\":0,\"quantity\":1,\"dyeLot\":2}";
    }

    private static InboundOrderResponse order(String status) {
        InboundOrderResponse resp = new InboundOrderResponse();
        resp.setId("inbound-1");
        resp.setInboundNo("RK-20261208-001");
        resp.setStatus(status);
        resp.setSource(InboundOrder.SOURCE_OPENING);
        return resp;
    }

    // ==================== analyze ====================

    @Test
    void analyzeFallsBackToAliasesWhenAiUnavailable() {
        when(aiClient.suggest(any(), any(), any(), any())).thenReturn(null);
        MockMultipartFile file = xlsx(List.of("货品编码", "库存数量", "缸号"), List.of(
                List.of("SKU-1", "12.5", "缸A")));

        MigrationAnalysis analysis = service.analyze(file);

        assertThat(analysis.isAiDegraded()).isTrue();
        assertThat(analysis.getSuggestions()).extracting(MappingSuggestion::targetField)
                .contains("skuCode", "quantity", "dyeLot");
        assertThat(analysis.getFields()).extracting(f -> f.key()).contains("skuCode", "quantity");
    }

    // ==================== preview ====================

    @Test
    void previewNeverWrites() {
        stubSkus(Map.of("SKU-1", sku(11L, "SKU-1")));

        MigrationReport report = service.preview(xlsx(
                List.of("货号", "剩余米数"), List.of(List.of("SKU-1", "0.5"))), mapping());

        assertThat(report.getMode()).isEqualTo("preview");
        assertThat(report.getNewCount()).isEqualTo(1);
        assertThat(report.getErrorCount()).isZero();
        assertThat(report.getRunId()).startsWith("mig-inv-");
        verify(inboundOrderService, never()).create(any(), any(), anyString());
        verify(inboundOrderService, never()).post(anyString(), any(), anyString());
    }

    @Test
    void previewReportsBadRowAndKeepsWholeBatchBlocked() {
        stubSkus(Map.of("SKU-1", sku(11L, "SKU-1")));

        MigrationReport report = service.preview(xlsx(
                List.of("货号", "剩余米数"),
                List.of(List.of("SKU-1", "2.755"), List.of("NOPE", "3"))), mapping());

        assertThat(report.getNewCount()).isZero();
        assertThat(report.getErrorCount()).isEqualTo(2);
        assertThat(report.getMessage()).contains("一行都不写");
        // 商家页面不吃 Markdown（issue #9772：星号会原样显示成 **一行都不写**）
        assertThat(report.getMessage()).doesNotContain("**");
        assertThat(report.getRows()).allSatisfy(row -> assertThat(row.getMessage()).doesNotContain("**"));
        assertThat(report.getRows().get(0).getMessage()).contains("1 位小数");
        assertThat(report.getRows().get(1).getMessage()).contains("NOPE").contains("不存在");
    }

    @Test
    void mappingValidationHappensBeforeAnyReadOrWrite() {
        assertThatThrownBy(() -> service.preview(xlsx(
                List.of("货号", "剩余米数"), List.of(List.of("SKU-1", "1"))),
                "{\"skuCode\":0}"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("剩余米数");
    }

    // ==================== commit ====================

    @Test
    void commitCreatesExactlyOneOpeningOrderAndPostsIt() {
        stubSkus(Map.of("SKU-1", sku(11L, "SKU-1"), "SKU-2", sku(12L, "SKU-2")));
        when(inboundOrderService.create(any(), eq(TENANT), anyString()))
                .thenReturn(order(InboundOrder.STATUS_DRAFT));
        when(inboundOrderService.post(anyString(), eq(TENANT), anyString()))
                .thenReturn(order(InboundOrder.STATUS_POSTED));

        MigrationReport report = service.commit(xlsx(
                List.of("货号", "剩余米数", "缸号"),
                List.of(List.of("SKU-1", "0.5", "缸A"), List.of("SKU-2", "3", ""))), mappingWithDyeLot(), "ops");

        ArgumentCaptor<InboundOrderCreateRequest> req = ArgumentCaptor.forClass(InboundOrderCreateRequest.class);
        verify(inboundOrderService).create(req.capture(), eq(TENANT), eq("ops"));
        assertThat(req.getValue().getSource()).isEqualTo(InboundOrder.SOURCE_OPENING);
        assertThat(req.getValue().getImportRunId()).isEqualTo(report.getRunId());
        assertThat(req.getValue().getItems()).hasSize(2);
        assertThat(req.getValue().getItems().get(0).getQuantity()).isEqualByComparingTo("0.5");
        verify(inboundOrderService).post("inbound-1", TENANT, "ops");
        assertThat(report.getCreatedCount()).isEqualTo(2);
        assertThat(report.getRows()).allMatch(row -> "CREATED".equals(row.getAction()));
    }

    @Test
    void commitIsAllOrNothingWhenOneRowFails() {
        stubSkus(Map.of("SKU-1", sku(11L, "SKU-1")));

        MigrationReport report = service.commit(xlsx(
                List.of("货号", "剩余米数"),
                List.of(List.of("SKU-1", "0.5"), List.of("SKU-1", "2.755"))), mapping(), "ops");

        assertThat(report.getFailedCount()).isEqualTo(2);
        assertThat(report.getCreatedCount()).isZero();
        assertThat(report.getMessage()).contains("未建账").contains("库存一分未动");
        assertThat(report.getMessage()).doesNotContain("**");
        assertThat(report.getRows()).allSatisfy(row -> assertThat(row.getMessage()).doesNotContain("**"));
        verify(inboundOrderService, never()).create(any(), any(), anyString());
        verify(inboundOrderService, never()).post(anyString(), any(), anyString());
    }

    @Test
    void replaySameFileHitsIdempotencyAndDoesNotPostAgain() {
        stubSkus(Map.of("SKU-1", sku(11L, "SKU-1")));
        when(inboundOrderService.create(any(), eq(TENANT), anyString()))
                .thenReturn(order(InboundOrder.STATUS_POSTED));

        MockMultipartFile file = xlsx(List.of("货号", "剩余米数"), List.of(List.of("SKU-1", "0.5")));
        MigrationReport first = service.preview(file, mapping());
        MigrationReport second = service.commit(file, mapping(), "ops");

        assertThat(second.getRunId()).isEqualTo(first.getRunId());
        assertThat(second.getSkippedCount()).isEqualTo(1);
        assertThat(second.getMessage()).contains("幂等命中");
        verify(inboundOrderService, never()).post(anyString(), any(), anyString());
    }

    @Test
    void differentContentGetsDifferentRunId() {
        stubSkus(Map.of("SKU-1", sku(11L, "SKU-1")));

        String a = service.preview(xlsx(List.of("货号", "剩余米数"),
                List.of(List.of("SKU-1", "0.5"))), mapping()).getRunId();
        String b = service.preview(xlsx(List.of("货号", "剩余米数"),
                List.of(List.of("SKU-1", "0.6"))), mapping()).getRunId();

        assertThat(a).isNotEqualTo(b);
    }
}
