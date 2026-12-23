// case_ids: MIG-013, MIG-014, MIG-015

package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.MigrationReport;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.Product;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProductMapper;
import com.migao.admin.mapper.ProductSkuMapper;
import com.migao.admin.time.BusinessClock;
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
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 历史订单迁移（issue #9761）的判据面：
 *
 * <ol>
 *   <li>一行一个明细 → 按旧订单号分组，订单级字段必须一致；</li>
 *   <li>试运行**零写**；</li>
 *   <li>正式导入 = completed + source=migration + external_order_no，金额/明细正确，
 *       且**不调用**任何扣库存/生产服务（本服务的依赖里压根没有它们）；</li>
 *   <li>旧订单号重复 ⇒ skip；整单任一行不通过 ⇒ 整单不写；</li>
 *   <li>商品未导入：货号不存在 ⇒ 逐单错误，不自动建商品。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("历史订单迁移（issue #9761）")
class OrderImportServiceTest {

    private static final Long TENANT = 1L;

    @Mock private MigrationAiClient aiClient;
    @Mock private ProductSkuMapper productSkuMapper;
    @Mock private ProductMapper productMapper;
    @Mock private OrderMapper orderMapper;
    @Mock private OrderImportWriter orderImportWriter;
    @Mock private OrderSharedParts orderSharedParts;

    private OrderImportService service;

    @BeforeEach
    void setUp() {
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant asst = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(asst, ProductSku.class);
        TableInfoHelper.initTableInfo(asst, Product.class);
        TableInfoHelper.initTableInfo(asst, Order.class);

        BusinessClock clock = new BusinessClock(
                Clock.fixed(Instant.parse("2026-12-08T01:00:00Z"), ZoneOffset.UTC));
        service = new OrderImportService(new MigrationExcelParser(), aiClient,
                productSkuMapper, productMapper, orderMapper, orderImportWriter,
                orderSharedParts, clock);
        TenantContext.setTenantId(TENANT);
        when(orderSharedParts.generateOrderNo()).thenReturn("SO-20261208-0001");
        when(productSkuMapper.selectList(any())).thenReturn(List.of(
                sku(11L, "SKU-1"), sku(12L, "SKU-2")));
        when(productMapper.selectList(any())).thenReturn(List.of(product("prod-11", "布帘"), product("prod-12", "纱帘")));
        when(orderMapper.selectList(any())).thenReturn(List.of());
        when(orderMapper.selectOne(any())).thenReturn(null);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ==================== 构造工具 ====================

    private static ProductSku sku(long id, String code) {
        ProductSku s = new ProductSku();
        s.setId(id);
        s.setTenantId(TENANT);
        s.setProductId("prod-" + id);
        s.setSkuCode(code);
        return s;
    }

    private static Product product(String id, String name) {
        Product p = new Product();
        p.setId(id);
        p.setTenantId(TENANT);
        p.setName(name);
        return p;
    }

    private static MockMultipartFile xlsx(List<String> headers, List<List<String>> rows) {
        try (XSSFWorkbook workbook = new XSSFWorkbook()) {
            Sheet sheet = workbook.createSheet("订单");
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
            return new MockMultipartFile("file", "orders.xlsx",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", out.toByteArray());
        } catch (Exception e) {
            throw new IllegalStateException("测试造 xlsx 失败", e);
        }
    }

    private static final List<String> HEADERS =
            List.of("单据编号", "购货单位", "下单日期", "货号", "米数", "成交价");
    private static final String MAPPING =
            "{\"externalOrderNo\":0,\"customerName\":1,\"orderDate\":2,\"skuCode\":3,"
                    + "\"quantity\":4,\"unitPrice\":5}";

    private static MockMultipartFile twoLineOrder() {
        return xlsx(HEADERS, List.of(
                List.of("SO-1", "张三", "2026/1/2", "SKU-1", "10", "12.50"),
                List.of("SO-1", "张三", "2026/1/2", "SKU-2", "1", "100")));
    }

    // ==================== analyze ====================

    @Test
    void analyzeFallsBackToAliasesWhenAiUnavailable() {
        when(aiClient.suggest(any(), any(), any(), any())).thenReturn(null);

        MigrationAnalysis analysis = service.analyze(twoLineOrder());

        assertThat(analysis.isAiDegraded()).isTrue();
        assertThat(analysis.getSuggestions()).extracting(MappingSuggestion::targetField)
                .contains("externalOrderNo", "customerName", "orderDate", "skuCode", "quantity", "unitPrice");
    }

    // ==================== preview ====================

    @Test
    void previewGroupsByOldOrderNoAndNeverWrites() {
        MigrationReport report = service.preview(twoLineOrder(), MAPPING);

        assertThat(report.getMode()).isEqualTo("preview");
        assertThat(report.getTotal()).isEqualTo(1);
        assertThat(report.getNewCount()).isEqualTo(1);
        assertThat(report.getErrorCount()).isZero();
        assertThat(report.getRows().get(0).getKey()).isEqualTo("SO-1");
        assertThat(report.getRows().get(0).getLabel()).isEqualTo("张三");
        assertThat(report.getRows().get(0).getDetail()).contains("2 行").contains("225");
        // 金额一律两位小数（issue #9772：真机验收里同一列出现 ¥1764 与 ¥918.0 混排）
        assertThat(report.getRows().get(0).getDetail()).contains("¥225.00");
        assertThat(report.getRows().get(0).getDetail()).doesNotContain("¥225 ");
        verify(orderImportWriter, never()).write(any(), any());
        verify(orderMapper, never()).insert(any(com.migao.admin.entity.Order.class));
    }

    @Test
    void previewSkipsExistingExternalOrderNo() {
        Order existing = new Order();
        existing.setExternalOrderNo("SO-1");
        when(orderMapper.selectList(any())).thenReturn(List.of(existing));

        MigrationReport report = service.preview(twoLineOrder(), MAPPING);

        assertThat(report.getSkipCount()).isEqualTo(1);
        assertThat(report.getRows().get(0).getAction()).isEqualTo("SKIP");
        assertThat(report.getRows().get(0).getMessage()).contains("已存在");
    }

    @Test
    void previewRejectsMissingSkuBecauseProductsAreNotImported() {
        when(productSkuMapper.selectList(any())).thenReturn(List.of());

        MigrationReport report = service.preview(twoLineOrder(), MAPPING);

        assertThat(report.getErrorCount()).isEqualTo(1);
        assertThat(report.getRows().get(0).getMessage()).contains("SKU-1").contains("不存在");
        verify(orderImportWriter, never()).write(any(), any());
    }

    @Test
    void oneBadLineFailsTheWholeOrder() {
        MockMultipartFile file = xlsx(HEADERS, List.of(
                List.of("SO-1", "张三", "2026/1/2", "SKU-1", "10", "12.50"),
                List.of("SO-1", "张三", "2026/1/2", "SKU-2", "2.755", "100")));

        MigrationReport report = service.preview(file, MAPPING);

        assertThat(report.getErrorCount()).isEqualTo(1);
        assertThat(report.getRows().get(0).getMessage()).contains("2 位小数");
        verify(orderImportWriter, never()).write(any(), any());
    }

    @Test
    void inconsistentOrderLevelFieldsAreRejected() {
        MockMultipartFile file = xlsx(HEADERS, List.of(
                List.of("SO-1", "张三", "2026/1/2", "SKU-1", "10", "12.50"),
                List.of("SO-1", "李四", "2026/1/2", "SKU-2", "1", "100")));

        MigrationReport report = service.preview(file, MAPPING);

        assertThat(report.getErrorCount()).isEqualTo(1);
        assertThat(report.getRows().get(0).getMessage()).contains("客户名称").contains("不一致");
    }

    // ==================== commit ====================

    @Test
    void commitWritesHistoricalCompletedOrderWithItems() {
        when(orderImportWriter.write(any(), any())).thenReturn(true);
        MigrationReport report = service.commit(twoLineOrder(), MAPPING);

        assertThat(report.getCreatedCount()).isEqualTo(1);
        ArgumentCaptor<Order> orderCap = ArgumentCaptor.forClass(Order.class);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<OrderItem>> itemsCap = ArgumentCaptor.forClass(List.class);
        verify(orderImportWriter).write(orderCap.capture(), itemsCap.capture());

        Order order = orderCap.getValue();
        assertThat(order.getTenantId()).isEqualTo(TENANT);
        assertThat(order.getExternalOrderNo()).isEqualTo("SO-1");
        assertThat(order.getOrderNo()).isEqualTo("SO-20261208-0001");
        assertThat(order.getStatus()).isEqualTo(OrderStatusTransitions.COMPLETED);
        assertThat(order.getFollowStatus()).isEqualTo("completed");
        assertThat(order.getSource()).isEqualTo("migration");
        assertThat(order.getCustomerName()).isEqualTo("张三");
        assertThat(order.getTotalAmount()).isEqualByComparingTo("225");
        assertThat(order.getActualAmount()).isEqualByComparingTo("225");
        assertThat(order.getCreatedAt())
                .isEqualTo(OffsetDateTime.parse("2026-01-02T00:00:00+08:00"));
        // 已完成 + 实收款=订单金额 ⇒ 支付时间必须一起落地（issue #9772：详情页「实收款 ¥1,470.00」
        // 与「支付时间 -」并存，看起来像收错了钱）；历史支付时点拿不到 ⇒ 以旧单日期归档。
        assertThat(order.getPaidAt()).isEqualTo(order.getCreatedAt());
        assertThat(order.getShippedAt()).isNull();
        assertThat(order.getReceivedAt()).isNull();

        List<OrderItem> items = itemsCap.getValue();
        assertThat(items).hasSize(2);
        assertThat(items.get(0).getSkuCode()).isEqualTo("SKU-1");
        assertThat(items.get(0).getSkuId()).isEqualTo(11L);
        assertThat(items.get(0).getProductId()).isEqualTo("prod-11");
        assertThat(items.get(0).getProductName()).isEqualTo("布帘");
        assertThat(items.get(0).getQuantity()).isEqualByComparingTo("10");
        assertThat(items.get(0).getUnitPrice()).isEqualByComparingTo("12.50");
        assertThat(items.get(0).getSubtotal()).isEqualByComparingTo("125.00");
        assertThat(items.get(0).getPriceSource()).isEqualTo("client");
        assertThat(items.get(0).getTenantId()).isEqualTo(TENANT);
    }

    @Test
    void commitSkipsExistingOrder() {
        Order existing = new Order();
        existing.setExternalOrderNo("SO-1");
        when(orderMapper.selectList(any())).thenReturn(List.of(existing));

        MigrationReport report = service.commit(twoLineOrder(), MAPPING);

        assertThat(report.getSkippedCount()).isEqualTo(1);
        assertThat(report.getCreatedCount()).isZero();
        verify(orderImportWriter, never()).write(any(), any());
    }

    @Test
    void concurrentDuplicateIsSkippedNotFailed() {
        Order existing = new Order();
        existing.setExternalOrderNo("SO-1");
        when(orderMapper.selectOne(any())).thenReturn(existing);
        // 写入点自己收掉 DuplicateKeyException ⇒ 返回 false；调用方回读到既有的那张 ⇒ SKIPPED
        when(orderImportWriter.write(any(), any())).thenReturn(false);

        MigrationReport report = service.commit(twoLineOrder(), MAPPING);

        assertThat(report.getSkippedCount()).isEqualTo(1);
        assertThat(report.getFailedCount()).isZero();
    }

    @Test
    void conflictWithoutExistingOrderIsReportedAsFailure() {
        // 撞的是别的唯一键（订单号生成器）⇒ 回读不到旧单号 ⇒ 不能谎报「已导入」
        when(orderMapper.selectOne(any())).thenReturn(null);
        when(orderImportWriter.write(any(), any())).thenReturn(false);

        MigrationReport report = service.commit(twoLineOrder(), MAPPING);

        assertThat(report.getFailedCount()).isEqualTo(1);
        assertThat(report.getCreatedCount()).isZero();
        assertThat(report.getRows().get(0).getMessage()).contains("订单号冲突");
    }

    @Test
    void commitNeverCallsOrderCreationOrStockServices() {
        // 结构性判据：本服务的构造参数里没有 OrderCreationService / OrderStockService / FinanceService
        // —— 编译期即阻止「顺手调用确认收款/扣库存」这类加进来。运行期再核一次写入面只有 writer。
        when(orderImportWriter.write(any(), any())).thenReturn(true);
        service.commit(twoLineOrder(), MAPPING);
        verify(orderImportWriter).write(any(), any());
        verify(orderMapper, never()).insert(any(com.migao.admin.entity.Order.class));
        verify(orderMapper, never()).deleteById(anyString());
    }

    // ==================== 日期解析 ====================

    @Test
    void parsesCommonLegacyDateFormats() {
        assertThat(OrderImportService.parseOrderDate("2026-01-02")).isEqualTo(LocalDate.of(2026, 1, 2));
        assertThat(OrderImportService.parseOrderDate("2026/1/2")).isEqualTo(LocalDate.of(2026, 1, 2));
        assertThat(OrderImportService.parseOrderDate("2026.1.2")).isEqualTo(LocalDate.of(2026, 1, 2));
        assertThat(OrderImportService.parseOrderDate("2026年1月2日")).isEqualTo(LocalDate.of(2026, 1, 2));
        assertThat(OrderImportService.parseOrderDate("2026/1/2 10:30:00")).isEqualTo(LocalDate.of(2026, 1, 2));
        assertThat(OrderImportService.parseOrderDate("不是日期")).isNull();
    }
}
