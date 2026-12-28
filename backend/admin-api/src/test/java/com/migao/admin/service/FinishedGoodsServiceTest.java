// case_ids: WH-005, WH-014
package com.migao.admin.service;

import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.InboundOrder;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.OutboundOrder;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.Warehouse;
import com.migao.admin.dto.InboundOrderResponse;
import com.migao.admin.dto.FinishedGoodsView;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 成品库存编排（V196，issue #7750 / 用例 WH-005）：打包入库 / 发货出库 / 撤销打包。
 *
 * <p>守四条（issue #10348 起不再有整单打包入库）：</p>
 * <ol>
 *   <li><b>打包工序报工 = 入库</b>：只入库当前扫到的这一件（套 × 部位），生成**已过账**的成品入库单；</li>
 *   <li><b>幂等</b>：同一张唛已在库 ⇒ 不重复入库（不建第二张单）；</li>
 *   <li><b>发货 = 出库</b>：只出库已在库行，没有在库行时**不造空单**；</li>
 *   <li><b>撤销打包 = 冲销 / 并发变更显式失败</b>：入库单作废 + 在库行释放；出库并发变更 ⇒ 409（整笔回滚）。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("成品库存编排（V196 / issue #7750）")
class FinishedGoodsServiceTest {

    private static final Long TENANT = 1L;

    @Mock private FinishedGoodsStockMapper stockMapper;
    @Mock private OrderItemMapper orderItemMapper;
    @Mock private WarehouseService warehouseService;
    @Mock private InboundOrderService inboundOrderService;
    @Mock private OutboundOrderService outboundOrderService;
    // V197 / issue #7762：套 × 部位粒度 + 扫水洗唛出库（新依赖；未 mock 会让既有用例 NPE）
    @Mock private com.migao.admin.mapper.ProcessingSetPartTokenMapper tokenMapper;
    @Mock private com.migao.admin.mapper.ProcessingOrderSetMapper setMapper;
    @Mock private com.migao.admin.mapper.ProductionWorkLogMapper workLogMapper;
    @Mock private com.migao.admin.mapper.OrderMapper orderMapper;
    // issue #8673：加工组合 / 特殊选项取加工单快照（与水洗唛同一份固化真相）
    @Mock private ProcessingOrderMapper processingOrderMapper;

    @BeforeEach
    void noWashLabelTokensByDefault() {
        // 既有用例（V196 订单行粒度）⇒ 该订单没有部位码；本类新增的扫唛用例自己 stub
        when(tokenMapper.selectByOrderId(anyLong(), any())).thenReturn(java.util.List.of());
    }

    @InjectMocks private FinishedGoodsService service;

    private static Order order() {
        return Order.builder().id("order-1").orderNo("DD-20261025-0001").tenantId(TENANT).build();
    }

    private static FinishedGoodsStock inStock(String itemId, String bin, String inboundId) {
        return FinishedGoodsStock.builder()
                .id(100L)
                .tenantId(TENANT)
                .orderId("order-1")
                .orderNo("DD-20261025-0001")
                .orderItemId(itemId)
                .productName("遮光布帘")
                .binCode(bin)
                .locationId(7L)
                .quantity(BigDecimal.ONE)
                .unit("set")
                .status(FinishedGoodsStock.STATUS_IN_STOCK)
                .inboundOrderId(inboundId)
                .build();
    }

    private static Warehouse finishedWarehouse() {
        Warehouse warehouse = new Warehouse();
        warehouse.setId(9L);
        warehouse.setName("成品仓");
        warehouse.setWarehouseType(Warehouse.TYPE_FINISHED);
        return warehouse;
    }

    // ============================================================ 发货出库

    @Test
    @DisplayName("发货 ⇒ 成品出库单 + 在库行置 shipped（仓位释放）")
    void shipIssuesFinishedGoods() {
        List<FinishedGoodsStock> rows = List.of(inStock("item-1", "A-01", "rk-1"));
        when(stockMapper.selectInStockByOrder(TENANT, "order-1")).thenReturn(rows);
        when(warehouseService.ensureFinishedWarehouse(TENANT)).thenReturn(finishedWarehouse());
        OutboundOrder doc = OutboundOrder.builder().id("ck-1").outboundNo("CK-1").build();
        when(outboundOrderService.createFinishedOutbound(any(Order.class), any(), any(), eq(TENANT), eq("工人甲")))
                .thenReturn(doc);
        when(stockMapper.markShippedByOrder(TENANT, "order-1", "ck-1")).thenReturn(1);

        List<FinishedGoodsStock> issued = service.issueOnShip(order(), TENANT, "工人甲");

        assertThat(issued).extracting(FinishedGoodsStock::getBinCode).containsExactly("A-01");
        verify(stockMapper).markShippedByOrder(TENANT, "order-1", "ck-1");
    }

    @Test
    @DisplayName("🔴 没有在库行（一步发货）⇒ 不造空出库单")
    void shipWithoutStockCreatesNoDoc() {
        when(stockMapper.selectInStockByOrder(TENANT, "order-1")).thenReturn(List.of());

        assertThat(service.issueOnShip(order(), TENANT, "工人甲")).isEmpty();
        verify(outboundOrderService, never()).createFinishedOutbound(any(), any(), any(), anyLong(), anyString());
    }

    @Test
    @DisplayName("在库行被并发改掉 ⇒ 409（不静默成功）")
    void shipConcurrentChangeConflicts() {
        when(stockMapper.selectInStockByOrder(TENANT, "order-1"))
                .thenReturn(List.of(inStock("item-1", "A-01", "rk-1")));
        when(warehouseService.ensureFinishedWarehouse(TENANT)).thenReturn(finishedWarehouse());
        when(outboundOrderService.createFinishedOutbound(any(), any(), any(), anyLong(), anyString()))
                .thenReturn(OutboundOrder.builder().id("ck-1").build());
        when(stockMapper.markShippedByOrder(TENANT, "order-1", "ck-1")).thenReturn(0);

        assertThatThrownBy(() -> service.issueOnShip(order(), TENANT, "工人甲"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("并发变更");
    }

    // ============================================================ 撤销打包

    @Test
    @DisplayName("撤销打包 ⇒ 入库单作废 + 在库行释放；同一张入库单只冲一次")
    void unpackReversesInboundOnce() {
        when(stockMapper.selectInStockByOrder(TENANT, "order-1")).thenReturn(List.of(
                inStock("item-1", "A-01", "rk-1"),
                inStock("item-2", "A-02", "rk-1")));
        when(stockMapper.markUnpackedByOrder(TENANT, "order-1")).thenReturn(2);

        int released = service.reverseOnUnpack(order(), TENANT, "工人甲", "装错单了");

        assertThat(released).isEqualTo(2);
        verify(stockMapper).markUnpackedByOrder(TENANT, "order-1");
        verify(inboundOrderService, times(1))
                .cancelFinishedPosting(eq("rk-1"), eq(TENANT), eq("工人甲"), eq("撤销打包：装错单了"));
    }

    @Test
    @DisplayName("没有在库行 ⇒ 释放 0 行（幂等，不报错）")
    void unpackWithoutStockIsNoop() {
        when(stockMapper.selectInStockByOrder(TENANT, "order-1")).thenReturn(List.of());

        assertThat(service.reverseOnUnpack(order(), TENANT, "工人甲", "重复撤销")).isZero();
        verify(stockMapper, never()).markUnpackedByOrder(anyLong(), anyString());
    }

    // ============================================================ 读面

    @Test
    @DisplayName("仓位回执：order_item_id / product_name / bin_code / quantity / unit 五键")
    void binAssignmentsShape() {
        when(stockMapper.selectInStockByOrder(TENANT, "order-1"))
                .thenReturn(List.of(inStock("item-1", "A-01", "rk-1")));

        List<Map<String, Object>> assignments = service.binAssignments(TENANT, "order-1");

        assertThat(assignments).hasSize(1);
        assertThat(assignments.get(0)).containsEntry("order_item_id", "item-1")
                .containsEntry("bin_code", "A-01")
                .containsEntry("product_name", "遮光布帘")
                .containsEntry("unit", "set");
    }

    @Test
    @DisplayName("在库总览透出仓位号（成品库存页唯一的数据来源）")
    void listInStockExposesBins() {
        when(stockMapper.selectInStock(TENANT)).thenReturn(List.of(inStock("item-1", "A-01", "rk-1")));

        List<FinishedGoodsView> views = service.listInStock(TENANT);

        assertThat(views).extracting(FinishedGoodsView::getBinCode).containsExactly("A-01");
        assertThat(views.get(0).getStatus()).isEqualTo(FinishedGoodsStock.STATUS_IN_STOCK);
    }

    /**
     * issue #7792：「入库单」列印的是内部 UUID 而不是 RK- 单号。
     *
     * <p>读面必须把 {@code inbound_orders.inbound_no} 一起投影出来（{@code inboundNo}），
     * 而 {@code inboundOrderId} 仍原样透传（契约冻结：其它调用方按 id 定位单据）。</p>
     */
    @Test
    @DisplayName("🔴 在库总览透出入库单号 inboundNo，且 inboundOrderId 仍是内部 id（契约不变）")
    void listInStockExposesInboundNo() {
        FinishedGoodsStock row = inStock("item-1", "A-01", "3f2a9c1e-5b44-4a77-9a0e-2b1f7c9d8e10");
        row.setInboundNo("RK-20261025-0001");
        when(stockMapper.selectInStock(TENANT)).thenReturn(List.of(row));

        List<FinishedGoodsView> views = service.listInStock(TENANT);

        assertThat(views).hasSize(1);
        assertThat(views.get(0).getInboundNo()).isEqualTo("RK-20261025-0001");
        // 契约冻结：id 字段仍在、值不变（前端与其它读面按 id 定位单据）
        assertThat(views.get(0).getInboundOrderId()).isEqualTo("3f2a9c1e-5b44-4a77-9a0e-2b1f7c9d8e10");
    }

    // ============================================================ 扫码报工 ⇒ 成品入库（issue #7845）

    /** 部位码（套 × 部位）：一张水洗唛 = 一个仓位。 */
    private static com.migao.admin.entity.ProcessingSetPartToken partToken(String token) {
        return com.migao.admin.entity.ProcessingSetPartToken.builder()
                .id("pt-1").tenantId(TENANT).processingOrderId("po-1")
                .setId("set-1").orderItemId("item-1").positionKind("布帘")
                .token(token).shortCode("ABCD1234").deleted(0).build();
    }

    @Test
    @DisplayName("🔴 打包报工扫码入库（issue #7845）：一张唛 = 一行入库单（套×部位）+ 一个仓位；回执带入库单号/仓位/标签")
    void scanReportReceivesOnePiece() {
        when(tokenMapper.selectByTokenOrShortCode(TENANT, "tok-1")).thenReturn(partToken("tok-1"));
        FinishedGoodsStock row = inStock("item-1", "A-01", "rk-9");
        row.setInboundNo("RK-20261026-0001");
        when(stockMapper.selectInStockByWashLabel(TENANT, "tok-1")).thenReturn(null, row);
        when(orderItemMapper.selectById("item-1")).thenReturn(
                OrderItem.builder().id("item-1").productId("prod-1").productName("遮光布帘").build());
        when(warehouseService.ensureFinishedWarehouse(TENANT)).thenReturn(finishedWarehouse());
        when(inboundOrderService.receiveFinishedGoodsLines(eq(TENANT), any(Order.class), any(),
                eq(9L), eq("成品仓"), eq("张三"))).thenReturn(new InboundOrderResponse());

        Map<String, Object> out = service.receiveByScanReport(TENANT, order(), "tok-1", "张三");

        assertThat(out).containsEntry("already", false)
                .containsEntry("bin_code", "A-01")
                .containsEntry("inbound_no", "RK-20261026-0001");
        @SuppressWarnings("unchecked")
        Map<String, Object> label = (Map<String, Object>) out.get("label");
        // issue #8673：成品入库标签不印短码（短码仍用于入库单行 / 扫码；水洗唛的 label 仍保留）
        assertThat(label).doesNotContainKey("short_code");

        // 一行 = 这一件（套 × 部位）；**不是**整单所有部位
        @SuppressWarnings("unchecked")
        org.mockito.ArgumentCaptor<List<com.migao.admin.entity.InboundOrderItem>> captor =
                org.mockito.ArgumentCaptor.forClass(List.class);
        verify(inboundOrderService).receiveFinishedGoodsLines(eq(TENANT), any(Order.class), captor.capture(),
                eq(9L), eq("成品仓"), eq("张三"));
        assertThat(captor.getValue()).hasSize(1);
        assertThat(captor.getValue().get(0).getSetId()).isEqualTo("set-1");
        assertThat(captor.getValue().get(0).getOrderItemId()).isEqualTo("item-1");
        assertThat(captor.getValue().get(0).getShortCode()).isEqualTo("ABCD1234");
    }

    /** 成品入库标签的公共夹具：订单 / 订单行 / 套 / 加工单快照（issue #8673）。 */
    private void stubFinishedLabelFixture(OrderItem item, ProcessingOrder processingOrder) {
        when(orderMapper.selectById("order-1")).thenReturn(Order.builder()
                .id("order-1").tenantId(TENANT).orderNo("DD-20261104-0001")
                .customerName("肖风伟").build());
        when(orderItemMapper.selectById("item-1")).thenReturn(item);
        when(setMapper.selectById("set-1")).thenReturn(ProcessingOrderSet.builder()
                .id("set-1").processingOrderId("po-1").setIndex(3).deleted(0).build());
        when(setMapper.selectCount(any())).thenReturn(5L);
        when(processingOrderMapper.selectById("po-1")).thenReturn(processingOrder);
    }

    private static List<Map<String, String>> labelRows(Map<String, Object> label) {
        @SuppressWarnings("unchecked")
        List<Map<String, String>> rows = (List<Map<String, String>>) label.get("rows");
        return rows;
    }

    private static Map<String, String> rowsByLabel(List<Map<String, String>> rows) {
        Map<String, String> out = new LinkedHashMap<>();
        for (Map<String, String> row : rows) out.put(row.get("label"), row.get("value"));
        return out;
    }

    @Test
    @DisplayName("🔴 成品入库标签补印加工组合/特殊选项，开数印行业词（issue #8673）")
    void finishedLabelCarriesCraftComboAndSpecialOptions() {
        OrderItem item = OrderItem.builder()
                .id("item-1").tenantId(TENANT).skuCode("2706-03云乳浅茶")
                .curtainType("布帘").width(new BigDecimal("3")).height(new BigDecimal("2.7"))
                .openCount(2).build();
        Map<String, Object> snapshotRow = new LinkedHashMap<>();
        snapshotRow.put("itemId", "item-1");
        snapshotRow.put("processingItems", List.of(
                Map.of("name", "韩褶"), Map.of("name", "超高"),
                Map.of("name", "超高"), Map.of("name", "倒幅")));
        snapshotRow.put("specialOptions", List.of("余料带回-布", "防翘扣", "余料带回-布"));
        stubFinishedLabelFixture(item, ProcessingOrder.builder()
                .id("po-1").tenantId(TENANT).itemsSnapshot(List.of(snapshotRow)).build());

        Map<String, Object> label = service.labelOf(TENANT, partToken("tok-1"), inStock("item-1", "11", "rk-9"));
        assertThat(label).containsEntry("title", "成品入库单");
        List<Map<String, String>> rows = labelRows(label);
        Map<String, String> byLabel = rowsByLabel(rows);

        assertThat(byLabel).containsEntry("开数", "双开")
                .containsEntry("加工组合", "韩褶、超高、倒幅")
                .containsEntry("特殊选项", "余料带回、防翘扣");
        // 行序：加工组合跟开数（对应壁达「安装工艺」位），特殊选项在打包区域之前
        List<String> labels = rows.stream().map(row -> row.get("label")).toList();
        assertThat(labels).containsSubsequence("开数", "加工组合", "帘种");
        assertThat(labels).containsSubsequence("主布货号", "特殊选项", "打包区域");
    }

    @Test
    @DisplayName("🔴 专属件入库标签（#10438）：品名印「绑带/余料带回」，并带 piece_kind / option_name 供打印端区分")
    void finishedLabelForOptionPieceCarriesOptionName() {
        OrderItem item = OrderItem.builder()
                .id("item-1").tenantId(TENANT).curtainType("布帘").openCount(1).build();
        stubFinishedLabelFixture(item, null);
        com.migao.admin.entity.ProcessingSetPartToken option =
                com.migao.admin.entity.ProcessingSetPartToken.builder()
                        .id("pt-opt").tenantId(TENANT).processingOrderId("po-1")
                        .setId("set-1").orderItemId("item-1").positionKind("布帘")
                        .pieceKind(com.migao.admin.entity.ProcessingSetPartToken.KIND_OPTION)
                        .optionName("绑带").token("tok-opt").shortCode("OPT10438").deleted(0).build();

        Map<String, Object> label = service.labelOf(TENANT, option, inStock("item-1", "11", "rk-9"));

        assertThat(rowsByLabel(labelRows(label))).containsEntry("品名", "绑带");
        assertThat(label)
                .containsEntry("piece_kind", "option")
                .containsEntry("option_name", "绑带")
                // issue #10714：入库标签分类标题 = <专属件语义名>入库单
                .containsEntry("title", "绑带入库单");

        com.migao.admin.entity.ProcessingSetPartToken remnant =
                com.migao.admin.entity.ProcessingSetPartToken.builder()
                        .id("pt-opt-2").tenantId(TENANT).processingOrderId("po-1")
                        .setId("set-1").orderItemId("item-1").positionKind("布帘")
                        .pieceKind(com.migao.admin.entity.ProcessingSetPartToken.KIND_OPTION)
                        .optionName("余料带回").token("tok-opt-2").shortCode("OPT10439").deleted(0).build();
        assertThat(service.labelOf(TENANT, remnant, inStock("item-1", "11", "rk-9")))
                .containsEntry("title", "余料带回入库单");
    }

    @Test
    @DisplayName("🔴 加工单快照缺失 / 加工组合与特殊选项为空 ⇒ 这两行整行不出现（不印空壳）")
    void finishedLabelOmitsCraftRowsWhenSnapshotOrValuesMissing() {
        OrderItem item = OrderItem.builder()
                .id("item-1").tenantId(TENANT).curtainType("布帘").openCount(2).build();
        stubFinishedLabelFixture(item, null);

        Map<String, String> noSnapshot = rowsByLabel(labelRows(
                service.labelOf(TENANT, partToken("tok-1"), inStock("item-1", "11", "rk-9"))));
        assertThat(noSnapshot).doesNotContainKeys("加工组合", "特殊选项");

        Map<String, Object> emptyRow = new LinkedHashMap<>();
        emptyRow.put("itemId", "item-1");
        emptyRow.put("processingItems", List.of());
        emptyRow.put("specialOptions", List.of());
        stubFinishedLabelFixture(item, ProcessingOrder.builder()
                .id("po-1").tenantId(TENANT).itemsSnapshot(List.of(emptyRow)).build());
        Map<String, String> empty = rowsByLabel(labelRows(
                service.labelOf(TENANT, partToken("tok-1"), inStock("item-1", "11", "rk-9"))));
        assertThat(empty).doesNotContainKeys("加工组合", "特殊选项");
        assertThat(empty).containsEntry("开数", "双开");
    }

    @Test
    @DisplayName("开数行业词：1 单开 / 3 三开 / 4 四开 / 表外 N 开（issue #8673）")
    void finishedLabelOpenCountUsesIndustryWords() {
        Map<Integer, String> expected = new LinkedHashMap<>();
        expected.put(1, "单开");
        expected.put(3, "三开");
        expected.put(4, "四开");
        expected.put(5, "5 开");
        for (Map.Entry<Integer, String> entry : expected.entrySet()) {
            OrderItem item = OrderItem.builder().id("item-1").tenantId(TENANT).openCount(entry.getKey()).build();
            stubFinishedLabelFixture(item, null);
            Map<String, String> byLabel = rowsByLabel(labelRows(
                    service.labelOf(TENANT, partToken("tok-1"), inStock("item-1", "11", "rk-9"))));
            assertThat(byLabel).as("开数 %s", entry.getKey()).containsEntry("开数", entry.getValue());
        }
    }

    @Test
    @DisplayName("🔴 同一张唛再报一次 ⇒ 幂等：不建第二张入库单，返回既有单号与仓位")
    void scanReportIsIdempotent() {
        when(tokenMapper.selectByTokenOrShortCode(TENANT, "tok-1")).thenReturn(partToken("tok-1"));
        FinishedGoodsStock row = inStock("item-1", "A-01", "rk-9");
        row.setInboundNo("RK-20261026-0001");
        when(stockMapper.selectInStockByWashLabel(TENANT, "tok-1")).thenReturn(row);

        Map<String, Object> out = service.receiveByScanReport(TENANT, order(), "tok-1", "张三");

        assertThat(out).containsEntry("already", true).containsEntry("bin_code", "A-01");
        verify(inboundOrderService, never()).receiveFinishedGoodsLines(anyLong(), any(), any(), any(), anyString(), anyString());
        verify(warehouseService, never()).ensureFinishedWarehouse(anyLong());
    }

    // ============================================================ 三态幂等（issue #10690）

    @Test
    @DisplayName("🔴 #10690 已发货件（存在 shipped 库存行）再次扫码入库 ⇒ 409 FINISHED_PIECE_SHIPPED，不建单/不占库")
    void scanReportRejectsShippedPiece() {
        when(tokenMapper.selectByTokenOrShortCode(TENANT, "tok-1")).thenReturn(partToken("tok-1"));
        when(stockMapper.selectInStockByWashLabel(TENANT, "tok-1")).thenReturn(null);
        FinishedGoodsStock shipped = inStock("item-1", "A-01", "rk-shipped");
        shipped.setStatus(FinishedGoodsStock.STATUS_SHIPPED);
        when(stockMapper.selectShippedByWashLabel(TENANT, "tok-1")).thenReturn(shipped);

        assertThatThrownBy(() -> service.receiveByScanReport(TENANT, order(), "tok-1", "张三"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已发货")
                .satisfies(e -> assertThat(((BusinessException) e).getCode()).isEqualTo("FINISHED_PIECE_SHIPPED"));

        verify(inboundOrderService, never()).receiveFinishedGoodsLines(anyLong(), any(), any(), any(), anyString(), anyString());
        verify(warehouseService, never()).ensureFinishedWarehouse(anyLong());
    }

    @Test
    @DisplayName("🔴 #10690 订单已 shipped（即使查不到 shipped 行）⇒ 同样拒绝再次入库，不建单/不占库")
    void scanReportRejectsShippedOrder() {
        when(tokenMapper.selectByTokenOrShortCode(TENANT, "tok-1")).thenReturn(partToken("tok-1"));
        when(stockMapper.selectInStockByWashLabel(TENANT, "tok-1")).thenReturn(null);
        when(stockMapper.selectShippedByWashLabel(TENANT, "tok-1")).thenReturn(null);
        Order shippedOrder = Order.builder().id("order-1").orderNo("DD-20261025-0001")
                .tenantId(TENANT).status("shipped").build();

        assertThatThrownBy(() -> service.receiveByScanReport(TENANT, shippedOrder, "tok-1", "张三"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已发货")
                .satisfies(e -> assertThat(((BusinessException) e).getCode()).isEqualTo("FINISHED_PIECE_SHIPPED"));

        verify(inboundOrderService, never()).receiveFinishedGoodsLines(anyLong(), any(), any(), any(), anyString(), anyString());
        verify(warehouseService, never()).ensureFinishedWarehouse(anyLong());
    }

    @Test
    @DisplayName("🔴 #10690 unpacked（撤销打包）后重新入库仍可用：不误伤合法路径")
    void scanReportAllowsUnpackedPieceToReenter() {
        when(tokenMapper.selectByTokenOrShortCode(TENANT, "tok-1")).thenReturn(partToken("tok-1"));
        FinishedGoodsStock row = inStock("item-1", "A-01", "rk-new");
        row.setInboundNo("RK-20261228-0001");
        // 撤销打包后的行是 unpacked ⇒ in_stock / shipped 两条查询都查不到 ⇒ 必须重新入库
        when(stockMapper.selectInStockByWashLabel(TENANT, "tok-1")).thenReturn(null, row);
        when(stockMapper.selectShippedByWashLabel(TENANT, "tok-1")).thenReturn(null);
        when(orderItemMapper.selectById("item-1")).thenReturn(
                OrderItem.builder().id("item-1").productId("prod-1").productName("遮光布帘").build());
        when(warehouseService.ensureFinishedWarehouse(TENANT)).thenReturn(finishedWarehouse());
        when(inboundOrderService.receiveFinishedGoodsLines(eq(TENANT), any(Order.class), any(),
                eq(9L), eq("成品仓"), eq("张三"))).thenReturn(new InboundOrderResponse());

        Map<String, Object> out = service.receiveByScanReport(TENANT, order(), "tok-1", "张三");

        assertThat(out).containsEntry("already", false).containsEntry("bin_code", "A-01");
        verify(inboundOrderService).receiveFinishedGoodsLines(eq(TENANT), any(Order.class), any(),
                eq(9L), eq("成品仓"), eq("张三"));
    }

    @Test
    @DisplayName("#10690 已发货只读块：shippedInboundView 复用入库块并带 shipped=true；无 shipped 行 ⇒ null")
    void shippedInboundViewReturnsReadOnlyShippedBlock() {
        when(tokenMapper.selectByTokenOrShortCode(TENANT, "tok-1")).thenReturn(partToken("tok-1"));
        FinishedGoodsStock shipped = inStock("item-1", "A-01", "rk-shipped");
        shipped.setStatus(FinishedGoodsStock.STATUS_SHIPPED);
        shipped.setInboundNo("RK-20261227-0033");
        when(stockMapper.selectShippedByWashLabel(TENANT, "tok-1")).thenReturn(shipped, (FinishedGoodsStock) null);

        Map<String, Object> view = service.shippedInboundView(TENANT, "tok-1");

        assertThat(view).containsEntry("shipped", true).containsEntry("already", true)
                .containsEntry("bin_code", "A-01").containsEntry("inbound_no", "RK-20261227-0033");
        assertThat(service.shippedInboundView(TENANT, "tok-1")).isNull();
    }

    @Test
    @DisplayName("类级守卫（#10690）：receiveByScanReport 在创建入库前必须查 shipped 行并读订单状态，三态语义不可绕")
    void classGuardReceiveByScanReportChecksShippedBeforeCreating() throws Exception {
        String src = java.nio.file.Files.readString(java.nio.file.Path.of(
                "src/main/java/com/migao/admin/service/FinishedGoodsService.java"));
        int start = src.indexOf("public Map<String, Object> receiveByScanReport");
        int end = src.indexOf("public Map<String, Object> completedInboundView", start);
        assertThat(start).isPositive();
        assertThat(end).isGreaterThan(start);
        String method = src.substring(start, end);
        assertThat(method).as("in_stock 幂等返回不可丢").contains("selectInStockByWashLabel");
        assertThat(method).as("shipped 行必须拦截").contains("selectShippedByWashLabel");
        assertThat(method).as("必须给出明确错误码").contains("FINISHED_PIECE_SHIPPED");
        assertThat(method.indexOf("selectShippedByWashLabel"))
                .as("shipped 拦截必须在建单之前")
                .isLessThan(method.indexOf("receiveFinishedGoodsLines"));
    }

}
