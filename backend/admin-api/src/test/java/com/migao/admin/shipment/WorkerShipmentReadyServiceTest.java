// case_ids: DF-017, PG-020, OR-045, WH-013
package com.migao.admin.shipment;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.controller.WorkerShipmentController;
import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import com.migao.admin.service.FinishedGoodsReadinessService;
import com.migao.admin.service.OrderShipmentService;
import com.migao.admin.service.ProcessingSetReadService;
import com.migao.admin.service.WorkerShipmentReadyService;
import com.migao.admin.worker.WorkerSessionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Method;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 工人端「**全完工待发货**」列表 + 50×70 发货标签的读数侧判据（issue #7761）。
 *
 * <h3>这张列表的危险形态（本类逐条钉住）</h3>
 * <ol>
 *   <li><b>半成品在库的订单出现在列表里</b> ⇒ 工人会把还差几套的订单发走（客户投诉 / 补发运费）；</li>
 *   <li><b>加工单已取消 / 无活跃加工单，但成品已在库</b> 的订单被藏掉（issue #10458 的现场形态）；</li>
 *   <li><b>物流方式缺失被猜成「快递」</b> ⇒ 客户要物流专线（四季安）时按快递发。</li>
 * </ol>
 *
 * <h3>红证方向（改回旧形态 ⇒ 必红）</h3>
 * <p>把 {@link WorkerShipmentReadyService#listReadyOrders} 的过滤改成只看订单状态
 * （不看套完成度）⇒ 第 2 条用例当场红；把 {@code logisticsTypeLabel} 的未知取值改成回落
 * 「快递」⇒ 第 6 条红；把控制器映射改回 {@code /api/admin/**} ⇒ 第 7 条红。
 *
 * <p>⚠️ 本类**不**验证「套怎么算完工」（那是 {@code ProcessingSetReadService} 的既有判据，
 * 见 {@code ProcessingSetReadServiceTest}）；这里只验证**本列表怎么消费它**（判据唯一性）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class WorkerShipmentReadyServiceTest {

    private static final Long TENANT = 32L;

    @Mock
    private OrderMapper orderMapper;

    @Mock
    private ProcessingSetReadService processingSetReadService;

    @Mock
    private ProcessingOrderSetMapper processingOrderSetMapper;

    /** 订单明细（issue #7856）：发货标签上的帘种与安装信息都是**部位级**事实（一行 = 一扇窗）。 */
    @Mock
    private OrderItemMapper orderItemMapper;

    /** 成品在库行（issue #8678）：工人端详情要显示「哪一套在哪个仓位」。 */
    @Mock
    private FinishedGoodsStockMapper finishedGoodsStockMapper;

    /** 新出库判定（issue #10071）：全部成品件已打包入库即可出库。 */
    @Mock
    private FinishedGoodsReadinessService finishedGoodsReadinessService;

    /** 专属件码（issue #10438/#10480）：套数摘要要按本套应有哪些专属件核对在库。 */
    @Mock
    private ProcessingSetPartTokenMapper tokenMapper;

    private final ObjectMapper objectMapper = new ObjectMapper();

    private WorkerShipmentReadyService service;

    @BeforeEach
    void setUp() {
        service = new WorkerShipmentReadyService(orderMapper, processingSetReadService,
                processingOrderSetMapper, orderItemMapper, objectMapper, finishedGoodsStockMapper,
                finishedGoodsReadinessService);
        lenient().when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList()))
                .thenReturn(new ArrayList<>());
        // 默认：本单全部成品件已在库（各用例按需覆盖为 false 验证「未全部入库不进列表」）。
        lenient().when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList()))
                .thenReturn(true);
        lenient().when(finishedGoodsReadinessService.allPiecesInStock(
                any(Order.class), any(), anyList(), anyList(), anyList())).thenReturn(true);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "tokenMapper", tokenMapper);
    }

    // ── 夹具 ────────────────────────────────────────────────────────────────

    private static Order order(String id, String orderNo) {
        return Order.builder()
                .id(id)
                .tenantId(TENANT)
                .orderNo(orderNo)
                .status("producing")
                .customerName("肖风伟")
                .customerPhone("13849944707")
                .customerAddress("洛阳市涧西区某某路 18 号 3 单元 502")
                .logisticsType("logistics")
                .logisticsCompany("四季安")
                .remark("样品货款 600 元")
                .createdAt(OffsetDateTime.parse("2026-09-01T10:00:00+08:00"))
                .build();
    }

    private static Map<String, Object> sets(String poNo, int total, int completed, String poStatus) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("processing_order_id", "po-" + poNo);
        row.put("processing_order_no", poNo);
        row.put("processing_order_status", poStatus);
        row.put("total_sets", total);
        row.put("completed_sets", completed);
        return row;
    }

    private void givenCandidates(Order... orders) {
        when(orderMapper.selectList(any())).thenReturn(List.of(orders));
    }

    private void givenCompletion(Map<String, Map<String, Object>> completion) {
        when(processingSetReadService.setCompletionByOrderIds(anyCollection(), any())).thenReturn(completion);
        when(processingSetReadService.setSummaryByOrderIds(anyCollection(), any())).thenReturn(completion);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> items(Map<String, Object> payload) {
        return (List<Map<String, Object>>) payload.get("items");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> scan(Map<String, Object> payload) {
        return (Map<String, Object>) payload.get("scan");
    }

    // ── ① 只有「多套全完工 + 作业单已完工」才进列表 ─────────────────────────────

    @Test
    @DisplayName("🔴 待出库列表只认「本单全部成品件已在库」：全部在库的单进列表，未全部在库的不得出现")
    void onlyOrdersWithAllFinishedGoodsInStockAreListed() {
        givenCandidates(order("o-1", "0901-000084"), order("o-2", "0901-000085"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-20260901-001", 3, 1, "in_processing"));
        completion.put("o-2", sets("JG-20260901-002", 3, 3, "completed"));
        givenCompletion(completion);
        when(finishedGoodsReadinessService.allPiecesInStock(
                org.mockito.ArgumentMatchers.argThat(o -> o != null && "o-2".equals(o.getId())),
                any(), anyList(), anyList(), anyList())).thenReturn(false);

        Map<String, Object> payload = service.listReadyOrders(TENANT);
        List<Map<String, Object>> rows = items(payload);

        assertThat(rows).as("o-1 全部成品在库 ⇒ 进列表；o-2 未全部在库（即使套都完工）⇒ 不进").hasSize(1);
        assertThat(rows.get(0))
                .as("行内要有发货标签要的全部事实（免去逐单回查）")
                .containsEntry("order_id", "o-1")
                .containsEntry("order_no", "0901-000084")
                .containsEntry("customer_name", "肖风伟")
                .containsEntry("customer_phone", "13849944707")
                .containsEntry("customer_address", "洛阳市涧西区某某路 18 号 3 单元 502")
                .containsEntry("logistics_type", "logistics")
                .containsEntry("logistics_type_label", "物流专线")
                .containsEntry("logistics_company", "四季安")
                .containsEntry("total_sets", 3)
                .containsEntry("processing_order_no", "JG-20260901-001")
                .doesNotContainKeys("completed_sets", "stock_bins");
        assertThat(payload.get("total")).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 没有活跃加工单/套数（如加工单已取消）但全部成品在库 ⇒ 仍进列表（issue #10458）")
    void ordersWithoutActiveProcessingOrderAreListedWhenGoodsInStock() {
        givenCandidates(order("o-1", "0901-000084"), order("o-2", "0901-000085"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 0, 0, "cancelled"));
        // o-2 完全没有活跃加工单 ⇒ setCompletionByOrderIds 里没有它的键
        givenCompletion(completion);

        assertThat(items(service.listReadyOrders(TENANT)))
                .as("出库只看成品在库；活跃加工单/套数不再是否决条件")
                .hasSize(2);
    }

    @Test
    @DisplayName("无活跃加工单时套数从在库成品行回读（列表不因加工单已取消显示缺值）")
    void totalSetsFallsBackToInStockRowsWhenNoActiveProcessingOrder() {
        givenCandidates(order("o-1", "0901-000084"));
        givenCompletion(new LinkedHashMap<>());
        List<FinishedGoodsStock> stockRows = new ArrayList<>(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1).build(),
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("2").setIndex(2).build(),
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("3").setIndex(3).build()));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(stockRows);

        List<Map<String, Object>> rows = items(service.listReadyOrders(TENANT));

        assertThat(rows).singleElement().satisfies(row -> {
            assertThat(row.get("total_sets")).isEqualTo(3);
            assertThat(row.get("processing_order_no")).isNull();
        });
    }

    @Test
    @DisplayName("待付款也在可发货状态集合里（issue #10458）")
    void pendingStatusIsShippable() {
        assertThat(OrderShipmentService.SHIPPABLE_FROM).contains("pending");
    }

    @Test
    @DisplayName("🔴 套都做完了、加工单 completed，但成品未全部入库 ⇒ 不进列表")
    void setsDoneButAllPiecesNotInStockIsHidden() {
        givenCandidates(order("o-1", "0901-000084"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 3, 3, "completed"));
        givenCompletion(completion);
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList(), anyList(), anyList()))
                .thenReturn(false);

        assertThat(items(service.listReadyOrders(TENANT)))
                .as("旧「多套全完工 + 加工单 completed」路径已撤 ⇒ 成品未全部在库不得进列表")
                .isEmpty();
    }

    @Test
    @DisplayName("🔴 #10071 工序没报满、加工单未完成，但全部成品已打包入库 ⇒ 仍进待出库列表")
    void allFinishedGoodsInStockIsListedEvenWhenOperationsIncomplete() {
        Order order = order("o-1", "0901-000084");
        givenCandidates(order);
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 3, 1, "in_processing"));
        givenCompletion(completion);
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList(), anyList(), anyList()))
                .thenReturn(true);

        List<Map<String, Object>> rows = items(service.listReadyOrders(TENANT));

        assertThat(rows).as("全部成品已打包入库 ⇒ 即使工序未报满也可出库").hasSize(1);
        assertThat(rows.get(0))
                .containsEntry("order_id", "o-1")
                .containsEntry("total_sets", 3)
                .doesNotContainKeys("completed_sets", "stock_bins");
    }

    @Test
    @DisplayName("🔴 #10071 只有部分成品在库（且工序未报满）⇒ 仍不进列表")
    void partialFinishedGoodsInStockStaysHidden() {
        givenCandidates(order("o-1", "0901-000084"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 3, 1, "in_processing"));
        givenCompletion(completion);
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList(), anyList(), anyList()))
                .thenReturn(false);

        assertThat(items(service.listReadyOrders(TENANT))).isEmpty();
    }

    @Test
    @DisplayName("🔴 待出库列表批量取数（issue #10639）：候选 N 单只做常数次查询，不逐单查订单行/专属件/工序")
    void listReadyOrdersIsConstantQueryBatchRead() {
        givenCandidates(order("o-1", "SO-1"), order("o-2", "SO-2"), order("o-3", "SO-3"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 1, 1, "completed"));
        completion.put("o-2", sets("JG-2", 1, 1, "completed"));
        completion.put("o-3", sets("JG-3", 1, 1, "completed"));
        givenCompletion(completion);

        assertThat(items(service.listReadyOrders(TENANT))).hasSize(3);

        verify(finishedGoodsStockMapper).selectInStockByOrderIds(eq(TENANT), anyList());
        verify(orderItemMapper).selectList(any());
        verify(tokenMapper).selectByOrderIds(eq(TENANT), anyList());
        verify(processingSetReadService).setSummaryByOrderIds(anyCollection(), any());
        verify(finishedGoodsReadinessService, times(3))
                .allPiecesInStock(any(Order.class), any(), anyList(), anyList(), anyList());
        verify(finishedGoodsReadinessService, never())
                .allPiecesInStock(any(Order.class), any(), anyList());
    }

    @Test
    @DisplayName("#7761 列表里没有「第二套完工口径」的字段：读的是 ProcessingSetReadService 的读数")
    void listConsumesTheSingleSourceOfSetCompletion() {
        givenCandidates(order("o-1", "0901-000084"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 2, 2, "completed"));
        givenCompletion(completion);

        Map<String, Object> row = items(service.listReadyOrders(TENANT)).get(0);
        assertThat(row).containsKey("total_sets")
                .as("列表按订单粒度展示：不展示各套完成明细/仓位明细")
                .doesNotContainKeys("completed_sets", "stock_bins");
        org.mockito.Mockito.verify(processingSetReadService)
                .setSummaryByOrderIds(anyCollection(), any());
    }

    // ── ③ 安装信息（issue #7856）：帘种 / 安装位置 / 安装小区 ─────────────────────
    //
    // 用户 2026-10-26 逐字：「这些水洗唛，入库单，发货联标签都要加上帘种，和安装信息」。
    // 三个键都是**服务端拼好的展示串**（前端只渲染），且**缺值不下发**（前端缺值不印）。

    /** 一行 = 一扇窗：帘种在**列**上（curtain_type），安装信息在 `processing_info` 顶层（已登记 JSONB）。 */
    private static OrderItem window(String id, String curtainType, String room, String community) {
        Map<String, Object> info = new LinkedHashMap<>();
        if (room != null) {
            info.put("installRoom", room);
        }
        if (community != null) {
            info.put("installCommunity", community);
        }
        return OrderItem.builder()
                .id(id)
                .tenantId(TENANT)
                .orderId("o-1")
                .productName("蜂巢帘")
                .curtainType(curtainType)
                .processingInfo(info)
                .build();
    }

    private void givenOrderItems(OrderItem... items) {
        when(orderItemMapper.selectList(any())).thenReturn(new ArrayList<>(List.of(items)));
    }

    private void givenAllSetsCompleted(String orderId) {
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put(orderId, sets("JG-1", 2, 2, "completed"));
        givenCompletion(completion);
    }

    @Test
    @DisplayName("🔴 #7856 发货标签三字段：帘种/安装位置按**部位序**去重、`/` 连接；小区取第一条非空")
    void installInfoFieldsAreDeDuplicatedInPositionOrder() {
        givenCandidates(order("o-1", "0901-000084"));
        givenAllSetsCompleted("o-1");
        givenOrderItems(
                window("i1", "布帘", "主卧", "春江花园 3栋2单元"),
                window("i2", "纱帘", "客厅", null),
                window("i3", "布帘", "主卧", "春江花园 3栋2单元"),
                window("i4", "帘头", "阳台", null));

        Map<String, Object> row = items(service.listReadyOrders(TENANT)).get(0);

        assertThat(row)
                .as("顺序 = 部位序（i1→i2→i4），去重保留首次出现的位置；排序 / 用 Set 丢掉顺序 ⇒ 红")
                .containsEntry("curtain_types", "布帘/纱帘/帘头")
                .containsEntry("install_rooms", "主卧/客厅/阳台")
                .containsEntry("install_community", "春江花园 3栋2单元");
    }

    @Test
    @DisplayName("🔴 #7856 三字段缺值 ⇒ 键**不下发**（不是空串；前端据此不印，避免孤立分隔符）")
    void installInfoKeysAreAbsentWhenNothingToPrint() {
        givenCandidates(order("o-1", "0901-000084"));
        givenAllSetsCompleted("o-1");
        givenOrderItems(
                window("i1", null, null, null),
                window("i2", "  ", "", null));

        Map<String, Object> row = items(service.listReadyOrders(TENANT)).get(0);

        assertThat(row).doesNotContainKeys("curtain_types", "install_rooms", "install_community");
        // 反空跑：行本身还在（这三个键的缺值不得把整行改坏）
        assertThat(row).containsEntry("order_id", "o-1").containsEntry("customer_name", "肖风伟");
    }

    // ── ② 截断不静默 ───────────────────────────────────────────────────────

    @Test
    @DisplayName("#7761 候选超过扫描上限 ⇒ scan.truncated = true 且只取上限条（截断不静默）")
    void truncationIsExplicit() {
        List<Order> many = new ArrayList<>();
        for (int i = 0; i < WorkerShipmentReadyService.CANDIDATE_SCAN_LIMIT + 1; i++) {
            many.add(order("o-" + i, "0901-" + i));
        }
        when(orderMapper.selectList(any())).thenReturn(many);
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        for (Order o : many) {
            completion.put(o.getId(), sets("JG-" + o.getId(), 1, 1, "completed"));
        }
        givenCompletion(completion);

        Map<String, Object> payload = service.listReadyOrders(TENANT);
        assertThat(items(payload)).hasSize(WorkerShipmentReadyService.CANDIDATE_SCAN_LIMIT);
        assertThat(scan(payload)).containsEntry("truncated", true)
                .containsEntry("limit", WorkerShipmentReadyService.CANDIDATE_SCAN_LIMIT);
    }

    @Test
    @DisplayName("#7761 未截断时 truncated = false（不是恒 true 的空判据）")
    void notTruncatedWhenUnderLimit() {
        givenCandidates(order("o-1", "0901-000084"));
        Map<String, Map<String, Object>> completion = new LinkedHashMap<>();
        completion.put("o-1", sets("JG-1", 1, 1, "completed"));
        givenCompletion(completion);
        assertThat(scan(service.listReadyOrders(TENANT))).containsEntry("truncated", false);
    }

    // ── ③ 物流方式：映射与「未知不编造」 ───────────────────────────────────────

    @Test
    @DisplayName("#7761 物流方式中文映射：express 快递 / logistics 物流专线；未知与 null 一律 null（不猜成快递）")
    void logisticsTypeLabels() {
        assertThat(WorkerShipmentReadyService.logisticsTypeLabel("express")).isEqualTo("快递");
        assertThat(WorkerShipmentReadyService.logisticsTypeLabel("logistics")).isEqualTo("物流专线");
        assertThat(WorkerShipmentReadyService.logisticsTypeLabel(null))
                .as("未采集 ⇒ null（纸面按「—」处理），不得编造成「快递」")
                .isNull();
        assertThat(WorkerShipmentReadyService.logisticsTypeLabel("air"))
                .as("未知取值 ⇒ null，不得回退默认值（回退会把物流专线发成快递）")
                .isNull();
    }

    // ── ④ 端点在工人面上、且不挂商家权限码 ──────────────────────────────────

    @Test
    @DisplayName("#7761 列表端点在 /api/worker/shipment/** 上、GET /orders、且无商家权限码注解")
    void endpointIsOnWorkerSurfaceWithoutMerchantPermissionCode() throws Exception {
        RequestMapping classMapping = WorkerShipmentController.class.getAnnotation(RequestMapping.class);
        assertThat(classMapping).isNotNull();
        assertThat(classMapping.value()).containsExactly("/api/worker/shipment");

        Method readyOrders = null;
        for (Method method : WorkerShipmentController.class.getDeclaredMethods()) {
            GetMapping mapping = method.getAnnotation(GetMapping.class);
            if (mapping != null && List.of(mapping.value()).contains("/orders")) {
                readyOrders = method;
            }
        }
        assertThat(readyOrders).as("GET /orders 不在 WorkerShipmentController 上（工人端走不到）").isNotNull();
        assertThat(readyOrders.getParameterTypes())
                .as("只读一次 session 头 + 不接收任何客户端声称的身份")
                .hasSize(1);
        assertThat(readyOrders.isAnnotationPresent(
                com.migao.admin.security.RequirePermission.class))
                .as("工人 permissions=[]，挂商家权限码只会恒 403（与 WorkerProductionController 同口径）")
                .isFalse();
    }

    @Test
    @DisplayName("#7761 无工人 session ⇒ 401（fail-closed，不降级成空列表）")
    void requiresWorkerSession() {
        WorkerSessionService sessions = org.mockito.Mockito.mock(WorkerSessionService.class);
        when(sessions.resolveIdentity(any())).thenReturn(null);
        WorkerShipmentController controller = new WorkerShipmentController(
                org.mockito.Mockito.mock(OrderShipmentService.class), service, sessions);

        assertThatThrownBy(() -> controller.readyOrders(null))
                .as("无 session 必须 401 —— 否则「谁发的货」这条责任凭证会失去前提")
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("登录");
    }
    // ── ⑨ 订单粒度：不展示各套细节（套号 / 各套仓位 / 各套完工进度一律不下发） ─────────────

    @Test
    @DisplayName("🔴 订单内多套成品帘仍按订单粒度返回一行：不展示各套细节")
    void orderLevelRowDoesNotExposePerSetDetail() {
        givenCandidates(order("o-1", "SO-1"));
        givenCompletion(Map.of("o-1", sets("PO-1", 3, 1, "in_processing")));

        List<Map<String, Object>> rows = items(service.listReadyOrders(TENANT));

        assertThat(rows).hasSize(1);
        assertThat(rows.get(0))
                .containsEntry("order_id", "o-1")
                .containsEntry("total_sets", 3)
                .doesNotContainKeys("completed_sets", "stock_bins");
    }

    @Test
    @DisplayName("🔴 #10122 待出库单详情返回本单全部成品帘：每件带入库标签号与仓位号")
    void orderDetailCarriesAllFinishedCurtainsWithInboundNoAndBinCode() {
        givenCandidates(order("o-1", "SO-1"));
        givenCompletion(Map.of("o-1", sets("PO-1", 3, 1, "in_processing")));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1)
                        .productName("布帘").inboundNo("RK-20261218-0001").binCode("A-01-03")
                        .status("in_stock").deleted(0).build(),
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("2").setIndex(2)
                        .productName("纱帘").inboundNo("RK-20261218-0002").binCode("A-01-03")
                        .status("in_stock").deleted(0).build(),
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("3").setIndex(3)
                        .productName("布帘").inboundNo("RK-20261218-0003").binCode("B-02-01")
                        .status("in_stock").deleted(0).build()));

        List<Map<String, Object>> rows = items(service.listReadyOrders(TENANT));

        assertThat(rows).as("列表仍按订单粒度一行").hasSize(1);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> curtains = (List<Map<String, Object>>) rows.get(0).get("finished_curtains");
        assertThat(curtains).as("详情列出本单全部成品帘（3 件）").hasSize(3);
        assertThat(curtains.get(0))
                .containsEntry("set_no", "1")
                .containsEntry("set_index", 1)
                .containsEntry("product_name", "布帘")
                .containsEntry("inbound_no", "RK-20261218-0001")
                .containsEntry("bin_code", "A-01-03");
        assertThat(curtains.get(2))
                .containsEntry("inbound_no", "RK-20261218-0003")
                .containsEntry("bin_code", "B-02-01");
    }


    @Test
    @DisplayName("#10438 待出库详情把余料带回 / 绑带也列进成品帘清单：统一打包时一起带走")
    void orderDetailIncludesOptionPiecesForUnifiedPacking() {
        givenCandidates(order("o-1", "SO-1"));
        givenCompletion(Map.of("o-1", sets("PO-1", 1, 1, "completed")));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1)
                        .productName("布帘").pieceKind(FinishedGoodsStock.PIECE_PART)
                        .inboundNo("RK-1").binCode("A-01").status("in_stock").deleted(0).build(),
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1)
                        .productName("余料带回").pieceKind(FinishedGoodsStock.PIECE_OPTION).optionName("余料带回")
                        .inboundNo("RK-2").binCode("A-02").status("in_stock").deleted(0).build()));

        List<Map<String, Object>> rows = items(service.listReadyOrders(TENANT));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> pieces = (List<Map<String, Object>>) rows.get(0).get("finished_curtains");
        assertThat(pieces).hasSize(2);
        assertThat(pieces).anySatisfy(piece -> assertThat(piece)
                .containsEntry("piece_kind", FinishedGoodsStock.PIECE_OPTION)
                .containsEntry("option_name", "余料带回")
                .containsEntry("product_name", "余料带回")
                .containsEntry("inbound_no", "RK-2")
                .containsEntry("bin_code", "A-02"));
    }

    @Test
    @DisplayName("#10438 套商品摘要：只有专属件在库、成品帘未入库 ⇒ 不能标已入库，且两类都列出")
    void outboundViewSetSummaryIsNotCompleteWhenOnlyOptionPieceInStock() {
        Order order = order("o-1", "SO-1");
        when(orderMapper.selectOne(any())).thenReturn(order);
        givenCompletion(Map.of("o-1", sets("PO-1", 1, 0, "in_processing")));
        givenOrderItems(OrderItem.builder().id("i1").tenantId(TENANT).orderId("o-1")
                .productName("蜂巢帘").curtainType("布帘").deleted(0).build());
        when(processingOrderSetMapper.selectList(any())).thenReturn(List.of(
                ProcessingOrderSet.builder().id("s1").tenantId(TENANT).processingOrderId("po-PO-1")
                        .setNo("1").setIndex(1).positionItemIds(List.of("i1")).build()));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").orderItemId("i1")
                        .setNo("1").setIndex(1).productName("余料带回")
                        .pieceKind(FinishedGoodsStock.PIECE_OPTION).optionName("余料带回")
                        .inboundNo("RK-2").binCode("A-02").status("in_stock").deleted(0).build()));
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList()))
                .thenReturn(false);

        Map<String, Object> view = service.orderOutboundView(TENANT, "o-1");

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> orderSets = (List<Map<String, Object>>) view.get("order_sets");
        assertThat(orderSets).singleElement().satisfies(set -> {
            assertThat(set).containsEntry("all_in_stock", false);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> products = (List<Map<String, Object>>) set.get("products");
            assertThat(products).hasSize(2);
            assertThat(products).anySatisfy(p -> assertThat(p)
                    .containsEntry("piece_kind", FinishedGoodsStock.PIECE_PART)
                    .containsEntry("in_stock", false));
            assertThat(products).anySatisfy(p -> assertThat(p)
                    .containsEntry("piece_kind", FinishedGoodsStock.PIECE_OPTION)
                    .containsEntry("option_name", "余料带回")
                    .containsEntry("in_stock", true));
        });
    }

    @Test
    @DisplayName("#10480 套商品摘要：成品帘在库但余料带回/绑带未入库 ⇒ 该套不能标已入库，并列出缺失专属件")
    void outboundViewSetSummaryRequiresOptionPiecesInStock() {
        Order order = order("o-1", "SO-1");
        when(orderMapper.selectOne(any())).thenReturn(order);
        givenCompletion(Map.of("o-1", sets("PO-1", 1, 0, "in_processing")));
        givenOrderItems(OrderItem.builder().id("i1").tenantId(TENANT).orderId("o-1")
                .productName("蜂巢帘").curtainType("布帘").deleted(0).build());
        when(processingOrderSetMapper.selectList(any())).thenReturn(List.of(
                ProcessingOrderSet.builder().id("s1").tenantId(TENANT).processingOrderId("po-PO-1")
                        .setNo("1").setIndex(1).positionItemIds(List.of("i1")).build()));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").orderItemId("i1")
                        .setNo("1").setIndex(1).productName("蜂巢帘")
                        .pieceKind(FinishedGoodsStock.PIECE_PART)
                        .inboundNo("RK-1").binCode("A-01").status("in_stock").deleted(0).build()));
        when(tokenMapper.selectByOrderId(TENANT, "o-1")).thenReturn(List.of(
                ProcessingSetPartToken.builder().id("opt-token-1")
                        .orderItemId("i1").pieceKind(ProcessingSetPartToken.KIND_OPTION)
                        .optionName("余料带回").tenantId(TENANT).deleted(0).build(),
                ProcessingSetPartToken.builder().id("opt-token-2")
                        .orderItemId("i1").pieceKind(ProcessingSetPartToken.KIND_OPTION)
                        .optionName("绑带").tenantId(TENANT).deleted(0).build()));
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList()))
                .thenReturn(false);

        Map<String, Object> view = service.orderOutboundView(TENANT, "o-1");

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> orderSets = (List<Map<String, Object>>) view.get("order_sets");
        assertThat(orderSets).singleElement().satisfies(set -> {
            assertThat(set).containsEntry("all_in_stock", false);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> products = (List<Map<String, Object>>) set.get("products");
            assertThat(products).hasSize(3);
            assertThat(products).anySatisfy(p -> assertThat(p)
                    .containsEntry("piece_kind", FinishedGoodsStock.PIECE_PART)
                    .containsEntry("in_stock", true));
            assertThat(products).anySatisfy(p -> assertThat(p)
                    .containsEntry("piece_kind", FinishedGoodsStock.PIECE_OPTION)
                    .containsEntry("option_name", "余料带回")
                    .containsEntry("in_stock", false));
            assertThat(products).anySatisfy(p -> assertThat(p)
                    .containsEntry("piece_kind", FinishedGoodsStock.PIECE_OPTION)
                    .containsEntry("option_name", "绑带")
                    .containsEntry("in_stock", false));
        });
    }

    @Test
    @DisplayName("🔴 #10270/#10299 出库页面可出库状态与待出库列表同一判据：全部成品在库才 true")
    void outboundViewReportsReadyWhenAllPiecesInStock() {
        Order order = order("o-1", "SO-1");
        when(orderMapper.selectOne(any())).thenReturn(order);
        givenCompletion(Map.of("o-1", sets("PO-1", 3, 2, "in_processing")));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1)
                        .productName("布帘").inboundNo("RK-1").binCode("A-01")
                        .status("in_stock").deleted(0).build()));

        Map<String, Object> view = service.orderOutboundView(TENANT, "o-1");

        assertThat(view)
                .containsEntry("total_sets", 3)
                .containsEntry("completed_sets", 2)
                .containsEntry("all_pieces_in_stock", true);
    }

    @Test
    @DisplayName("🔴 #10270 出库页面单订单详情：未全部入库的单也能看订单/已完成套数/成品帘与仓位")
    void outboundViewShowsOrderDetailEvenWhenNotReady() {
        Order order = order("o-1", "SO-1");
        when(orderMapper.selectOne(any())).thenReturn(order);
        givenCompletion(Map.of("o-1", sets("PO-1", 3, 1, "in_processing")));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1)
                        .productName("布帘").inboundNo("RK-1").binCode("A-01")
                        .status("in_stock").deleted(0).build()));
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList()))
                .thenReturn(false);

        Map<String, Object> view = service.orderOutboundView(TENANT, "o-1");

        assertThat(view)
                .containsEntry("order_id", "o-1")
                .containsEntry("order_no", "SO-1")
                .containsEntry("total_sets", 3)
                .containsEntry("completed_sets", 1)
                .containsEntry("all_pieces_in_stock", false);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> curtains = (List<Map<String, Object>>) view.get("finished_curtains");
        assertThat(curtains).singleElement()
                .satisfies(row -> assertThat(row)
                        .containsEntry("inbound_no", "RK-1")
                        .containsEntry("bin_code", "A-01"));

        when(orderMapper.selectOne(any())).thenReturn(null);
        assertThat(service.orderOutboundView(TENANT, "missing")).isNull();
    }

    @Test
    @DisplayName("#10712 成品标签短码深链 ?order=<订单号>：outbound-view 也能按订单号解析后返回同一订单")
    void outboundViewResolvesOrderNo() {
        Order order = order("o-1", "SO-1");
        // 第一次按 id 查不到，第二次按 orderNo 命中
        when(orderMapper.selectOne(any())).thenReturn(null, order);
        givenCompletion(Map.of("o-1", sets("PO-1", 2, 1, "in_processing")));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").setNo("1").setIndex(1)
                        .productName("布帘").inboundNo("RK-1").binCode("A-01")
                        .status("in_stock").deleted(0).build()));

        Map<String, Object> view = service.orderOutboundView(TENANT, "SO-1");

        assertThat(view)
                .containsEntry("order_id", "o-1")
                .containsEntry("order_no", "SO-1")
                .containsEntry("total_sets", 2)
                .containsEntry("completed_sets", 1);
    }

    @Test
    @DisplayName("🔴 #10270 出库页面订单套数商品摘要：每套列出商品与是否入库，未完成套也能看见")
    void outboundViewListsOrderSetsWithProductSummary() {
        Order order = order("o-1", "SO-1");
        when(orderMapper.selectOne(any())).thenReturn(order);
        givenCompletion(Map.of("o-1", sets("PO-1", 2, 1, "in_processing")));
        givenOrderItems(
                OrderItem.builder().id("i1").tenantId(TENANT).orderId("o-1").productName("蜂巢帘")
                        .curtainType("布帘").deleted(0).build(),
                OrderItem.builder().id("i2").tenantId(TENANT).orderId("o-1").productName("蜂巢帘")
                        .curtainType("纱帘").deleted(0).build(),
                OrderItem.builder().id("i3").tenantId(TENANT).orderId("o-1").productName("蜂巢帘")
                        .curtainType("布帘").deleted(0).build());
        when(processingOrderSetMapper.selectList(any())).thenReturn(List.of(
                ProcessingOrderSet.builder().id("s1").tenantId(TENANT).processingOrderId("po-PO-1")
                        .setNo("1").setIndex(1).positionItemIds(List.of("i1", "i2")).build(),
                ProcessingOrderSet.builder().id("s2").tenantId(TENANT).processingOrderId("po-PO-1")
                        .setNo("2").setIndex(2).positionItemIds(List.of("i3")).build()));
        when(finishedGoodsStockMapper.selectInStockByOrderIds(any(), anyList())).thenReturn(List.of(
                FinishedGoodsStock.builder().tenantId(TENANT).orderId("o-1").orderItemId("i1")
                        .setNo("1").setIndex(1).productName("蜂巢帘").inboundNo("RK-1").binCode("A-01")
                        .status("in_stock").deleted(0).build()));
        when(finishedGoodsReadinessService.allPiecesInStock(any(Order.class), any(), anyList()))
                .thenReturn(false);

        Map<String, Object> view = service.orderOutboundView(TENANT, "o-1");

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> orderSets = (List<Map<String, Object>>) view.get("order_sets");
        assertThat(orderSets).hasSize(2);
        assertThat(orderSets.get(0))
                .containsEntry("set_no", "1")
                .containsEntry("set_index", 1)
                .containsEntry("all_in_stock", false);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> firstProducts = (List<Map<String, Object>>) orderSets.get(0).get("products");
        assertThat(firstProducts).hasSize(2);
        assertThat(firstProducts.get(0))
                .containsEntry("product_name", "蜂巢帘")
                .containsEntry("curtain_type", "布帘")
                .containsEntry("in_stock", true)
                .containsEntry("inbound_no", "RK-1")
                .containsEntry("bin_code", "A-01");
        assertThat(firstProducts.get(1))
                .containsEntry("product_name", "蜂巢帘")
                .containsEntry("curtain_type", "纱帘")
                .containsEntry("in_stock", false);
        assertThat(orderSets.get(1))
                .containsEntry("set_no", "2")
                .containsEntry("all_in_stock", false);
    }
}