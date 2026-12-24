// case_ids: OR-045, OR-046, OR-049, DF-017, WH-014
package com.migao.admin.shipment;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.OrderLogistics;
import com.migao.admin.entity.OrderShipment;
import com.migao.admin.entity.OrderShipmentItem;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderLogisticsMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.OrderShipmentItemMapper;
import com.migao.admin.mapper.OrderShipmentMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.service.ClientRequestIdService;
import com.migao.admin.service.ImageRecognitionClient;
import com.migao.admin.service.OrderShipmentService;
import com.migao.admin.service.OrderStatusTransitions;
import com.migao.admin.worker.WorkerIdentity;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * 🔴 工人发货链的**核心判据**（issue #5648）：打包 / 发货 / 撤销 / 实发明细 / 守卫 / 幂等 / 跨租户。
 *
 * <p>本类不碰 Spring 上下文（纯 Mockito）—— 它断言的是**服务层口径**：状态流转、写序、
 * 守卫位置、留痕内容。路由与门禁面（工人到得了 {@code /api/worker/**}、
 * 工人到不了 {@code /api/admin/**}）在 {@code WorkerShipmentContractTest}。</p>
 *
 * <p><b>本单必须显式回答的两个问题</b>（issue #5648 裁定要求，判据在这里）：</p>
 * <ol>
 *   <li>{@code packed → shipped} 能不能由工人**一步**完成？——
 *       {@link #shipFromConfirmedIsStillAllowedAndBackfillsPackedAt()}：能，但服务端**补记**
 *       {@code packed_at}（「发出去的货必然已经被打包过」是物理事实，不补记就留下"跳过打包"的无痕形态）。</li>
 *   <li>打包打错了**能不能撤销**？—— {@link #unpackLeavesTraceAndRequiresReason()} +
 *       {@link #merchantPathCannotRevertPackedWithoutReason()}：能，但**只能由工人**、
 *       **必须带理由**、且**留痕**；商家侧那条无理由的状态端点**做不到**（目标状态不在状态表里）。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("工人发货链：打包 / 发货 / 撤销 / 实发明细 / 守卫 / 幂等 / 跨租户")
class OrderShipmentServiceTest {

    private static final Long TENANT = 1L;
    private static final Long OTHER_TENANT = 2L;
    private static final String ORDER_ID = "order-1";
    private static final String ORDER_NO = "ORD-20260926-0001";
    private static final String ITEM_ID = "item-1";
    private static final String WORKER_ID = "worker-zhang";
    private static final String WORKER_NAME = "张三";
    private static final String KEY = "key-1";

    @Mock private OrderMapper orderMapper;
    @Mock private OrderItemMapper orderItemMapper;
    @Mock private OrderLogisticsMapper orderLogisticsMapper;
    @Mock private OrderShipmentMapper orderShipmentMapper;
    @Mock private OrderShipmentItemMapper orderShipmentItemMapper;
    @Mock private ProcessingOrderMapper processingOrderMapper;
    @Mock private ClientRequestIdService clientRequestIdService;
    @Mock private ImageRecognitionClient imageRecognitionClient;
    /** 真实 ObjectMapper（`processing_info` 的 JSON 字符串兼容解析要用它 —— 用 mock 会把那条路测成空跑）。 */
    @Mock private ObjectMapper objectMapper;

    // 成品入/出库（V196，issue #7750）：打包 ⇒ 成品入库、发货 ⇒ 成品出库；纯 Mockito 测试里
    // 若不 mock，`@InjectMocks` 会给 null ⇒ 打包/发货路径直接 NPE（本文件 8 条用例会红）。
    @Mock private com.migao.admin.service.FinishedGoodsService finishedGoodsService;
    /** 新出库判定（issue #10071）：全部成品件已打包入库 ⇒ 可发货。 */
    @Mock private com.migao.admin.service.FinishedGoodsReadinessService finishedGoodsReadinessService;
    /** 未付款发货（issue #10458）：pending 订单发货时补扣库存/销量（后续阶段迁到建单占用）。 */
    @Mock private com.migao.admin.service.OrderStockService orderStockService;

    @InjectMocks private OrderShipmentService service;

    /**
     * MyBatis-Plus 的 lambda 列名缓存（`LambdaUpdateWrapper` 要靠它把 `Order::getId` 翻成列名）。
     * 纯 Mockito 单测里没有 mapper 注册流程 ⇒ 必须手工初始化，否则每次 `transition()` 都抛
     * `can not find lambda cache for this entity`（那不是被测行为，是测试夹具缺一步）。
     */
    @BeforeAll
    static void initLambdaCache() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Order.class);
        // issue #6157：撤销打包改用 LambdaUpdateWrapper（显式 SET 列 = NULL）⇒ OrderShipment 也要注册
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""),
                OrderShipment.class);
    }

    @BeforeEach
    void setUp() {
        when(clientRequestIdService.claim(any(), any(), any())).thenReturn(true);
        when(orderMapper.update(isNull(), any())).thenReturn(1);
        when(orderShipmentMapper.insert(any(OrderShipment.class))).thenAnswer(inv -> {
            OrderShipment s = inv.getArgument(0);
            if (s.getId() == null) {
                s.setId("ship-1");
            }
            return 1;
        });
    }

    // ── fixtures ─────────────────────────────────────────────────────────────

    private WorkerIdentity worker() {
        return new WorkerIdentity(WORKER_ID, WORKER_NAME,
                WorkerIdentity.SOURCE_SERVER_SESSION, "sess-1");
    }

    private Order order(String status) {
        return Order.builder().id(ORDER_ID).tenantId(TENANT).orderNo(ORDER_NO)
                .status(status).build();
    }

    /** 无加工项的普通订单行（`processing_info` 为空 ⇒ 加工单守卫放行）。 */
    private OrderItem plainItem() {
        return OrderItem.builder().id(ITEM_ID).orderId(ORDER_ID).tenantId(TENANT)
                .productName("遮光窗帘").quantity(new BigDecimal("12.00")).deleted(0).build();
    }

    /** 含加工项的订单行（`processing_info.processingItems` 非空 ⇒ 守卫要查加工单）。 */
    private OrderItem processingItem() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingItems", List.of(Map.of("id", "pi-1", "name", "韩褶-布", "quantity", 3)));
        return OrderItem.builder().id(ITEM_ID).orderId(ORDER_ID).tenantId(TENANT)
                .productName("遮光窗帘").quantity(new BigDecimal("12.00"))
                .processingInfo(info).deleted(0).build();
    }

    private void givenOrderItems(OrderItem... items) {
        when(orderItemMapper.selectList(any())).thenReturn(new ArrayList<>(List.of(items)));
    }

    private Map<String, Object> shipBody() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("trackingNo", "SF123456");
        body.put("logisticsCompany", "顺丰");
        body.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID,
                "product_name", "遮光窗帘",
                "shipped_quantity", new BigDecimal("10.00"),
                "unit", "米"))));
        return body;
    }

    private List<OrderShipmentItem> capturedItems() {
        org.mockito.ArgumentCaptor<OrderShipmentItem> captor =
                org.mockito.ArgumentCaptor.forClass(OrderShipmentItem.class);
        verify(orderShipmentItemMapper, org.mockito.Mockito.atLeastOnce()).insert(captor.capture());
        return captor.getAllValues();
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ① 工人身份：fail-closed（**不降级到 body 口径**）
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 无工人身份 ⇒ 拒绝（发货留痕是责任凭证，不能由前端自称）")
    void workerIdentityIsMandatory() {
        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), TENANT, KEY, null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("工人身份");
        // body 口径的身份（client_body）**不算**工人身份 —— 本路径没有第二条身份来源
        WorkerIdentity fromBody = WorkerIdentity.fromClientBody(WORKER_ID, WORKER_NAME);
        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), TENANT, KEY, fromBody))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("工人身份");
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ② 打包：状态机 + 留痕
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("打包：confirmed → packed，并留下「谁在何时打的包」")
    void packMovesConfirmedToPackedWithTrace() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("confirmed"));
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        Map<String, Object> result = service.pack(ORDER_ID, TENANT, KEY, worker());

        assertThat(result.get("status")).isEqualTo("packed");
        org.mockito.ArgumentCaptor<OrderShipment> captor =
                org.mockito.ArgumentCaptor.forClass(OrderShipment.class);
        verify(orderShipmentMapper).insert(captor.capture());
        assertThat(captor.getValue().getShipmentNo()).as("单号压缩为 SH-yyMMdd-NNN")
                .matches("SH-\\d{6}-\\d{3,4}");
        assertThat(captor.getValue().getPackedByWorkerId()).isEqualTo(WORKER_ID);
        assertThat(captor.getValue().getPackedByWorkerName()).isEqualTo(WORKER_NAME);
        assertThat(captor.getValue().getPackedAt()).isNotNull();
        verify(orderMapper).update(isNull(), any());
    }

    @Test
    @DisplayName("🔴 整单打包不再生成成品入库（issue #10348）")
    void packDoesNotReceiveFinishedGoods() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("confirmed"));
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        service.pack(ORDER_ID, TENANT, KEY, worker());

        verifyNoInteractions(finishedGoodsService);
    }

    @Test
    @DisplayName("🔴 非法流转仍被拒：pending → packed 必须拒绝（状态机不许被绕过）")
    void packRejectsIllegalTransition() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("pending"));

        assertThatThrownBy(() -> service.pack(ORDER_ID, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许");
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ③ 发货：实发明细 + 原子流转 + 一步到底补记 packed_at
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("发货：packed → shipped，实发明细落库（实发 10 米 ≠ 下单 12 米）")
    void shipWritesActualDetailsAndTransitions() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        OrderShipment packed = OrderShipment.builder().id("ship-1").tenantId(TENANT)
                .orderId(ORDER_ID).shipmentNo("SH1").source(OrderShipmentService.SOURCE_WORKER)
                .packedAt(OffsetDateTime.now()).build();
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT))
                .thenReturn(new ArrayList<>(List.of(packed)));

        Map<String, Object> result = service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker());

        assertThat(result.get("status")).isEqualTo("shipped");
        List<OrderShipmentItem> items = capturedItems();
        assertThat(items).hasSize(1);
        assertThat(items.get(0).getShippedQuantity()).isEqualByComparingTo(new BigDecimal("10.00"));
        assertThat(items.get(0).getUnit()).isEqualTo("米");
        assertThat(items.get(0).getOrderItemId()).isEqualTo(ITEM_ID);
        // 缺值不填 0：套数/卷数没给 ⇒ null（0 是「一件都没发」的另一个意思）
        assertThat(items.get(0).getSetCount()).isNull();
        assertThat(items.get(0).getRollCount()).isNull();
        verify(orderLogisticsMapper).insert(any(OrderLogistics.class));
        verify(orderMapper).update(isNull(), any());
    }

    // ── 物流类型（issue #8071）：用户 2026-10-29 裁定「工人端也要区分物流和快递」──────────────

    @Test
    @DisplayName("🔴 工人发货带 logisticsType ⇒ 落库该值（新建物流行）")
    void shipPersistsWorkerLogisticsTypeOnCreate() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        Map<String, Object> body = shipBody();
        body.put("logisticsType", "logistics");

        service.ship(ORDER_ID, body, TENANT, KEY, worker());

        org.mockito.ArgumentCaptor<OrderLogistics> captor =
                org.mockito.ArgumentCaptor.forClass(OrderLogistics.class);
        verify(orderLogisticsMapper).insert(captor.capture());
        assertThat(captor.getValue().getLogisticsType())
                .as("工人选了「物流专线」就必须落 logistics —— 否则物流单在对账里被当成快递（issue #8071）")
                .isEqualTo("logistics");
    }

    @Test
    @DisplayName("已有物流行 ⇒ 物流类型走**同一份**写入器（存在则更新，不另写一份落库口径）")
    void shipUpdatesLogisticsTypeOnExistingRow() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderLogisticsMapper.updateShippingDetails(
                any(), any(), any(), any(), any(), any(), any())).thenReturn(1);
        Map<String, Object> body = shipBody();
        body.put("logisticsType", "logistics");

        service.ship(ORDER_ID, body, TENANT, KEY, worker());

        verify(orderLogisticsMapper).updateShippingDetails(
                TENANT, ORDER_ID, "顺丰", "SF123456", WORKER_NAME, "logistics", null);
        verify(orderLogisticsMapper, never()).insert(any(OrderLogistics.class));
    }

    @Test
    @DisplayName("🔴 负控：不传 logisticsType（老工人端）⇒ 落库口径逐字不变（null = 本次没说，不覆盖）")
    void shipWithoutLogisticsTypeKeepsExistingWriteBehaviour() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        // 与改动前逐字同形：body 里没有 logisticsType 这个键
        service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker());

        org.mockito.ArgumentCaptor<OrderLogistics> captor =
                org.mockito.ArgumentCaptor.forClass(OrderLogistics.class);
        verify(orderLogisticsMapper).insert(captor.capture());
        assertThat(captor.getValue().getLogisticsType())
                .as("不传 ⇒ null（= 不覆盖既有值），与 issue #8071 之前的行为逐字一致")
                .isNull();
        // 更新路径同样传 null：老客户端不会因为本单把既有 logistics_type 抹掉
        verify(orderLogisticsMapper).updateShippingDetails(
                TENANT, ORDER_ID, "顺丰", "SF123456", WORKER_NAME, null, null);
    }

    @Test
    @DisplayName("空串 = 「没说这件事」⇒ 不拒绝也不写（与商家路「缺席/空串不拒绝」同口径）")
    void blankLogisticsTypeIsTreatedAsAbsent() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        Map<String, Object> body = shipBody();
        body.put("logisticsType", "   ");

        service.ship(ORDER_ID, body, TENANT, KEY, worker());

        org.mockito.ArgumentCaptor<OrderLogistics> captor =
                org.mockito.ArgumentCaptor.forClass(OrderLogistics.class);
        verify(orderLogisticsMapper).insert(captor.capture());
        assertThat(captor.getValue().getLogisticsType()).isNull();
    }

    @Test
    @DisplayName("🔴 非法 logisticsType ⇒ 422 且**一个字节都没写**（不静默落默认值）")
    void invalidLogisticsTypeIsRejectedBeforeAnyWrite() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        Map<String, Object> body = shipBody();
        body.put("logisticsType", "air");

        BusinessException error = catchThrowableOfType(
                () -> service.ship(ORDER_ID, body, TENANT, KEY, worker()), BusinessException.class);

        assertThat(error).isNotNull();
        assertThat(error.getHttpStatus()).as("白名单外取值 ⇒ 422（不是静默落默认值）").isEqualTo(422);
        assertThat(error.getMessage()).contains("物流类型");
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
        verify(orderLogisticsMapper, never()).insert(any(OrderLogistics.class));
        verify(orderLogisticsMapper, never())
                .updateShippingDetails(any(), any(), any(), any(), any(), any(), any());
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("🔴 工人发货只出库已在库成品，不再补整单入库（issue #10348）")
    void shipDoesNotReceiveWholeOrderInbound() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker());

        verify(finishedGoodsService).issueOnShip(any(Order.class), eq(TENANT), anyString());
        verifyNoMoreInteractions(finishedGoodsService);
    }

    @Test
    @DisplayName("🔴 一步到底（confirmed → shipped）允许，但服务端**补记** packed_at（不留「跳过打包」的无痕形态）")
    void shipFromConfirmedIsStillAllowedAndBackfillsPackedAt() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("confirmed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker());

        org.mockito.ArgumentCaptor<OrderShipment> captor =
                org.mockito.ArgumentCaptor.forClass(OrderShipment.class);
        verify(orderShipmentMapper).insert(captor.capture());
        OrderShipment saved = captor.getValue();
        assertThat(saved.getPackedAt()).as("发货必然已经打包过 —— 不补记就查不出谁打的包").isNotNull();
        assertThat(saved.getPackedByWorkerName()).isEqualTo(WORKER_NAME);
        assertThat(saved.getShippedAt()).isNotNull();
        assertThat(saved.getShippedByWorkerName()).isEqualTo(WORKER_NAME);
    }

    @Test
    @DisplayName("🔴 待付款订单成品在库也可发货（issue #10458）：pending → shipped，且补扣库存/销量一次")
    void shipPendingOrderDeductsStockOnce() {
        org.springframework.test.util.ReflectionTestUtils.setField(service, "orderStockService", orderStockService);
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("pending"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        Map<String, Object> result = service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker());

        assertThat(result.get("status")).isEqualTo(OrderStatusTransitions.SHIPPED);
        // 方法本身是包内实现点（外部包不可直接调用），这里按调用记录核对「补扣了一次」
        assertThat(org.mockito.Mockito.mockingDetails(orderStockService).getInvocations())
                .anySatisfy(invocation -> {
                    assertThat(invocation.getMethod().getName()).isEqualTo("deductStockAndIncreaseSales");
                    assertThat(invocation.getArguments()).containsExactly(ORDER_ID);
                });
        verify(finishedGoodsService).issueOnShip(any(Order.class), eq(TENANT), anyString());
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ④ 加工单守卫（issue #3340）**不许被绕过** + 守卫在写之前
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 含加工项且加工单未完成 ⇒ 拒绝发货，且**一个字节都没写**（守卫在写之前）")
    void shipBlockedByProcessingGuardBeforeAnyWrite() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(processingItem());
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(0L);

        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("须先完成加工单");

        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderShipmentMapper, never()).updateById(any(OrderShipment.class));
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
        verify(orderLogisticsMapper, never()).insert(any(OrderLogistics.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("反向护栏：加工单已完成 ⇒ 放行（守卫不是「含加工项就一律拒」）")
    void shipAllowedWhenProcessingOrderCompleted() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(processingItem());
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(1L);
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        assertThat(service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker()).get("status"))
                .isEqualTo("shipped");
    }

    @Test
    @DisplayName("🔴 #10071 工序未报满但全部成品已打包入库 ⇒ 可发货")
    void shipAllowedWhenAllFinishedGoodsInStock() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(processingItem());
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(0L);
        when(finishedGoodsReadinessService.finishedCurtainReady(any(Order.class), any())).thenReturn(true);
        // @InjectMocks 走构造器注入时不会回填可选字段（字段注入）⇒ 测试自己接线。
        org.springframework.test.util.ReflectionTestUtils.setField(
                service, "finishedGoodsReadinessService", finishedGoodsReadinessService);
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        assertThat(service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker()).get("status"))
                .isEqualTo("shipped");
    }

    @Test
    @DisplayName("🔴 成品帘订单未全部入库 ⇒ 加工单 completed 也拦截发货（与列表同一口径）")
    void shipBlockedWhenFinishedCurtainNotAllInStockEvenIfProcessingOrderCompleted() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(processingItem());
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(1L);
        when(finishedGoodsReadinessService.finishedCurtainReady(any(Order.class), any())).thenReturn(false);
        org.springframework.test.util.ReflectionTestUtils.setField(
                service, "finishedGoodsReadinessService", finishedGoodsReadinessService);

        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("成品");
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ④b 发货写面不变式（issue #6157）：累计已发 ≤ 订单量 / 请求内聚合 / 精度
    //     （判定本体 = ShipmentInvariantsTest；这里钉**这条路的接线 + 拒绝即零写**）
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 超发 ⇒ 4xx 且**一个字节都没写**（修前实测：quantity=10 传 999 ⇒ 200、Σ已发=999）")
    void overShipmentIsRejectedWithZeroWrites() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem()); // 订单量 12.00
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        Map<String, Object> body = shipBody();
        body.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", new BigDecimal("999"), "unit", "米"))));

        assertThatThrownBy(() -> service.ship(ORDER_ID, body, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("累计实发超过订单量");
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("两侧夹住：恰好发满 12 ⇒ 200；12.01 ⇒ 4xx（超一分就拒，不是「>= 上限就拒」）")
    void exactlyAtLimitPassesAndOneCentOverIsRejected() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        Map<String, Object> exactly = shipBody();
        exactly.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", new BigDecimal("12.00"), "unit", "米"))));
        assertThat(service.ship(ORDER_ID, exactly, TENANT, KEY, worker()).get("status")).isEqualTo("shipped");

        Map<String, Object> over = shipBody();
        over.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", new BigDecimal("12.01"), "unit", "米"))));
        assertThatThrownBy(() -> service.ship(ORDER_ID, over, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("超出 0.01");
    }

    @Test
    @DisplayName("🔴 请求内同一 order_item_id 两行 ⇒ 按求和判上限（6+6=12 恰好放行、7+6=13 ⇒ 4xx 且不写两行）")
    void duplicateOrderItemLinesInOneRequestAreSummed() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem()); // ⚠️ 订单量 12；用 6+6=12 恰好放行、7+6=13 拒绝
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        Map<String, Object> summed = shipBody();
        summed.put("items", List.of(
                new LinkedHashMap<>(Map.of("order_item_id", ITEM_ID,
                        "shipped_quantity", new BigDecimal("6"), "unit", "米")),
                new LinkedHashMap<>(Map.of("order_item_id", ITEM_ID,
                        "shipped_quantity", new BigDecimal("6"), "unit", "米"))));
        assertThat(service.ship(ORDER_ID, summed, TENANT, KEY, worker()).get("status")).isEqualTo("shipped");

        // 换一场（清调用史）：下面的「不写两行」判据不该被上面那次的合法 insert 喂红
        clearInvocations(orderShipmentItemMapper, orderShipmentMapper, orderMapper);
        Map<String, Object> dup = shipBody();
        dup.put("items", List.of(
                new LinkedHashMap<>(Map.of("order_item_id", ITEM_ID,
                        "shipped_quantity", new BigDecimal("7"), "unit", "米")),
                new LinkedHashMap<>(Map.of("order_item_id", ITEM_ID,
                        "shipped_quantity", new BigDecimal("6"), "unit", "米"))));
        assertThatThrownBy(() -> service.ship(ORDER_ID, dup, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("超出 1");
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
    }

    @Test
    @DisplayName("累计口径含已落库明细：上一张单已发 5，本次 8（合计 13 > 12）⇒ 4xx")
    void cumulativeCountsAlreadyPersistedDetails() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderShipmentItemMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>(
                List.of(OrderShipmentItem.builder().orderItemId(ITEM_ID)
                        .shippedQuantity(new BigDecimal("5.00")).unit("米").build())));
        Map<String, Object> body = shipBody();
        body.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", new BigDecimal("8"), "unit", "米"))));

        assertThatThrownBy(() -> service.ship(ORDER_ID, body, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("累计实发超过订单量");
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
    }

    @Test
    @DisplayName("🔴 越界精度 0.001 ⇒ 4xx 且零写（修前被 numeric(10,2) 吃成 0.00 且仍 200）")
    void subCentPrecisionIsRejectedWithZeroWrites() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        Map<String, Object> body = shipBody();
        body.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", new BigDecimal("0.001"), "unit", "米"))));

        assertThatThrownBy(() -> service.ship(ORDER_ID, body, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("列精度");
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑤ 原子性（结构判据 + 失败传播）：@Transactional 边界 + 状态流转在最后一步
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 整单出库完成：订单 → shipped + 加工单 → outbound_completed + 成品出库（issue #10135）")
    void completeOutboundTransitionsOrderAndProcessingOrderTogether() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        Map<String, Object> result = service.completeOutbound(ORDER_ID, TENANT, KEY, worker());

        assertThat(result.get("status")).isEqualTo("shipped");
        assertThat(result.get("processing_status")).isEqualTo("outbound_completed");
        verify(processingOrderMapper).markOutboundCompletedByOrderId(eq(ORDER_ID), eq(TENANT), any());
        verify(finishedGoodsService).issueOnShip(any(Order.class), eq(TENANT), eq(WORKER_NAME));
        verify(orderMapper).update(isNull(), any());
        org.mockito.ArgumentCaptor<OrderShipment> captor =
                org.mockito.ArgumentCaptor.forClass(OrderShipment.class);
        verify(orderShipmentMapper).insert(captor.capture());
        assertThat(captor.getValue().getShippedByWorkerName()).isEqualTo(WORKER_NAME);
        assertThat(captor.getValue().getPackedByWorkerName())
                .as("快速出库同样补记打包留痕（物理上货必然已经打包过）").isEqualTo(WORKER_NAME);
    }

    @Test
    @DisplayName("🔴 待付款订单成品在库也可整单出库（issue #10458），且补扣库存/销量一次")
    void completeOutboundPendingOrderDeductsStockOnce() {
        org.springframework.test.util.ReflectionTestUtils.setField(service, "orderStockService", orderStockService);
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("pending"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());

        Map<String, Object> result = service.completeOutbound(ORDER_ID, TENANT, KEY, worker());

        assertThat(result.get("status")).isEqualTo("shipped");
        assertThat(org.mockito.Mockito.mockingDetails(orderStockService).getInvocations())
                .anySatisfy(invocation -> {
                    assertThat(invocation.getMethod().getName()).isEqualTo("deductStockAndIncreaseSales");
                    assertThat(invocation.getArguments()).containsExactly(ORDER_ID);
                });
        verify(finishedGoodsService).issueOnShip(any(Order.class), eq(TENANT), eq(WORKER_NAME));
    }

    @Test
    @DisplayName("🔴 成品未全部入库 ⇒ 整单出库完成被拒且零写入（守卫在任何写之前）")
    void completeOutboundBlockedBeforeAnyWrite() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(processingItem());
        when(finishedGoodsReadinessService.finishedCurtainReady(any(Order.class), any())).thenReturn(false);
        org.springframework.test.util.ReflectionTestUtils.setField(
                service, "finishedGoodsReadinessService", finishedGoodsReadinessService);

        assertThatThrownBy(() -> service.completeOutbound(ORDER_ID, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("成品");
        verify(processingOrderMapper, never()).markOutboundCompletedByOrderId(any(), any(), any());
        verify(finishedGoodsService, never()).issueOnShip(any(Order.class), any(), any());
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("🔴 已发货订单再点出库完成 ⇒ 拒绝（不出第二张出库单）")
    void completeOutboundRejectedWhenAlreadyShipped() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("shipped"));

        assertThatThrownBy(() -> service.completeOutbound(ORDER_ID, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不可出库");
        verify(processingOrderMapper, never()).markOutboundCompletedByOrderId(any(), any(), any());
        verify(finishedGoodsService, never()).issueOnShip(any(Order.class), any(), any());
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("🔴 原子性：pack/ship/completeOutbound/unpack 各自是**一个** @Transactional(rollbackFor=Exception) 方法")
    void mutatingEntryPointsAreTransactional() throws Exception {
        for (String name : List.of("pack", "ship", "completeOutbound", "unpack")) {
            java.lang.reflect.Method method = java.util.Arrays.stream(
                            OrderShipmentService.class.getDeclaredMethods())
                    .filter(m -> m.getName().equals(name) && !m.isSynthetic())
                    .findFirst()
                    .orElseThrow(() -> new AssertionError("OrderShipmentService 缺方法 " + name));
            org.springframework.transaction.annotation.Transactional tx =
                    method.getAnnotation(org.springframework.transaction.annotation.Transactional.class);
            assertThat(tx).as("%s 必须是一个事务边界（否则「明细写了但状态没变」会出现）", name).isNotNull();
            assertThat(tx.rollbackFor())
                    .as("%s 必须对所有异常回滚（默认只回滚 RuntimeException —— 漏了 checked 就是半状态）", name)
                    .contains(Exception.class);
        }
    }

    @Test
    @DisplayName("🔴 原子性：状态流转失败（并发变更）⇒ 抛 ⇒ 整笔回滚（不吞成「发货成功」）")
    void shipPropagatesStatusTransitionFailure() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderMapper.update(isNull(), any())).thenReturn(0); // 并发变更：状态没被改

        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("并发变更");
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑥ 幂等：同键重放不重复记明细、不重复流转
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 幂等：同键重放 ⇒ 不重复记明细、不重复流转，回放首次结果并打 replayed 标记")
    void sameKeyReplaysWithoutDuplicateWrites() {
        when(clientRequestIdService.claim(TENANT, KEY, OrderShipmentService.ENDPOINT_SHIP))
                .thenReturn(false);
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("status", "shipped");
        when(clientRequestIdService.replay(TENANT, KEY, Map.class))
                .thenReturn(java.util.Optional.of(snapshot));

        Map<String, Object> result = service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker());

        assertThat(result.get(OrderShipmentService.REPLAYED_KEY)).isEqualTo(Boolean.TRUE);
        assertThat(result.get("status")).isEqualTo("shipped");
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("幂等 fail-closed：占位在飞/已失败（无快照）⇒ 409，不返回空结果（不静默当成功）")
    void inFlightKeyFailsClosed() {
        when(clientRequestIdService.claim(TENANT, KEY, OrderShipmentService.ENDPOINT_SHIP))
                .thenReturn(false);
        when(clientRequestIdService.replay(TENANT, KEY, Map.class))
                .thenReturn(java.util.Optional.empty());

        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("正在处理中");
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑦ 跨租户：A 租户的工人发不了 B 租户的单
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 跨租户：租户 A 的工人不能为租户 B 的订单发货（查不到 ⇒ 零写）")
    void crossTenantShipmentIsRejectedWithZeroWrites() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed")); // 属于 TENANT
        assertThatThrownBy(() -> service.ship(ORDER_ID, shipBody(), OTHER_TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class);

        verify(orderShipmentMapper, never()).insert(any(OrderShipment.class));
        verify(orderShipmentItemMapper, never()).insert(any(OrderShipmentItem.class));
        verify(orderMapper, never()).update(isNull(), any());
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑧ 撤销打包：可撤销，但必须带理由 + 留痕；商家侧无理由回退做不到
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 撤销打包：packed → producing 且留下理由 + 谁拆的包")
    void unpackLeavesTraceAndRequiresReason() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        OrderShipment packed = OrderShipment.builder().id("ship-1").tenantId(TENANT)
                .orderId(ORDER_ID).shipmentNo("SH1").source(OrderShipmentService.SOURCE_WORKER)
                .packedAt(OffsetDateTime.now()).packedByWorkerId(WORKER_ID).build();
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT))
                .thenReturn(new ArrayList<>(List.of(packed)));

        Map<String, Object> result = service.unpack(ORDER_ID, "装错单了，拆开重打", TENANT, KEY, worker());

        assertThat(result.get("status")).isEqualTo("producing");
        // 🔴 issue #6157：置空必须走**显式 SET 列 = NULL** 的 UPDATE，不能用 updateById
        // （MyBatis-Plus 默认更新策略跳过 null ⇒ 三处置空静默无效，实测撤销后仍标着 packed_at）
        org.mockito.ArgumentCaptor<Wrapper<OrderShipment>> captor = captorOf(OrderShipment.class);
        verify(orderShipmentMapper).update(isNull(), captor.capture());
        verify(orderShipmentMapper, never()).updateById(any(OrderShipment.class));
        String sql = String.valueOf(captor.getValue().getSqlSet());
        assertThat(sql).contains("packed_at").contains("packed_by_worker_id").contains("packed_by_worker_name");
        assertThat(sql).contains("unpacked_at").contains("unpack_reason");
        // 响应里的留痕也必须已对齐（内存态不能留着旧值）
        assertThat(result.get("packed_at")).isNull();
        assertThat(result.get("packed_by")).isNull();
        verify(orderMapper).update(isNull(), any());
    }

    /** 强类型的 wrapper 捕获器（{@code ArgumentCaptor<Wrapper<E>>} 的泛型写法收敛在一处）。 */
    @SuppressWarnings("unchecked")
    private static <E> org.mockito.ArgumentCaptor<Wrapper<E>> captorOf(Class<E> entity) {
        return (org.mockito.ArgumentCaptor<Wrapper<E>>) (org.mockito.ArgumentCaptor<?>)
                org.mockito.ArgumentCaptor.forClass(Wrapper.class);
    }

    @Test
    @DisplayName("🔴 撤销打包后 packed_* 真的为空（读面复读：状态与留痕一致，不是只清内存）")
    void unpackActuallyClearsPackedColumns() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        OrderShipment packed = OrderShipment.builder().id("ship-1").tenantId(TENANT)
                .orderId(ORDER_ID).shipmentNo("SH1").source(OrderShipmentService.SOURCE_WORKER)
                .packedAt(OffsetDateTime.now()).packedByWorkerId(WORKER_ID)
                .packedByWorkerName(WORKER_NAME).build();
        List<OrderShipment> rows = new ArrayList<>(List.of(packed));
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(rows);

        Map<String, Object> result = service.unpack(ORDER_ID, "装错单了", TENANT, KEY, worker());

        // 响应里直接回答「谁在何时打的包」——撤销后必须是空，而不是过期事实
        assertThat(result.get("packed_at")).isNull();
        assertThat(result.get("packed_by")).isNull();
        assertThat(result.get("unpacked_at")).isNotNull();
        org.mockito.ArgumentCaptor<Wrapper<OrderShipment>> captor = captorOf(OrderShipment.class);
        verify(orderShipmentMapper).update(isNull(), captor.capture());
        assertThat(String.valueOf(captor.getValue().getSqlSet()))
                .contains("packed_at=#{").contains("packed_by_worker_name=#{");
    }

    @Test
    @DisplayName("🔴 撤销打包必须带理由（不留痕不给撤 —— 已打包是涉责任状态）")
    void unpackWithoutReasonIsRejected() {
        assertThatThrownBy(() -> service.unpack(ORDER_ID, "  ", TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("理由");
        verify(orderShipmentMapper, never()).updateById(any(OrderShipment.class));
    }

    @Test
    @DisplayName("🔴 商家侧那条无理由的状态端点**做不到**撤销打包（目标状态不在状态表里）")
    void merchantPathCannotRevertPackedWithoutReason() {
        assertThatThrownBy(() -> OrderStatusTransitions.assertTransitionAllowed("packed", "producing"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许");
        // 反向护栏：packed → shipped 仍在表里（撤销打包**不是**为了绕开发货）
        OrderStatusTransitions.assertTransitionAllowed("packed", "shipped");
    }

    @Test
    @DisplayName("仅「已打包」可撤销（producing/shipped 都拒 —— 撤销不是万能回退）")
    void unpackOnlyFromPacked() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("producing"));
        assertThatThrownBy(() -> service.unpack(ORDER_ID, "理由", TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已打包");
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑨ 缺值不猜：数量 / 单位 / 订单行归属
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 缺值不猜：实发数量非正 / 单位缺失 / 明细为空 ⇒ 一律拒（不编造）")
    void missingValuesAreNeverGuessed() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        givenOrderItems(plainItem());

        Map<String, Object> empty = shipBody();
        empty.put("items", List.of());
        assertThatThrownBy(() -> service.ship(ORDER_ID, empty, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class).hasMessageContaining("发货明细不能为空");

        Map<String, Object> zero = shipBody();
        zero.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", BigDecimal.ZERO, "unit", "米"))));
        assertThatThrownBy(() -> service.ship(ORDER_ID, zero, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class).hasMessageContaining("正数");

        Map<String, Object> noUnit = shipBody();
        noUnit.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID, "shipped_quantity", new BigDecimal("10")))));
        assertThatThrownBy(() -> service.ship(ORDER_ID, noUnit, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class).hasMessageContaining("单位");

        Map<String, Object> foreignItem = shipBody();
        foreignItem.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", "item-from-another-order",
                "shipped_quantity", new BigDecimal("1"), "unit", "件"))));
        assertThatThrownBy(() -> service.ship(ORDER_ID, foreignItem, TENANT, KEY, worker()))
                .isInstanceOf(BusinessException.class).hasMessageContaining("不属于该订单");
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑩ 读面：实发套/件/卷（#5651 消费的**唯一**真值）
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 读面直接回答「实际发了几套/几件/几卷」：套数、卷数只对填过的行求和，空值不当 0")
    void readShipmentAnswersActualShippedTotals() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("shipped"));
        OrderShipment s = OrderShipment.builder().id("ship-1").tenantId(TENANT).orderId(ORDER_ID)
                .shipmentNo("SH1").source(OrderShipmentService.SOURCE_WORKER_PHOTO)
                .photoRefs(List.of("https://cdn/x.jpg")).build();
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT))
                .thenReturn(new ArrayList<>(List.of(s)));
        when(orderShipmentItemMapper.selectByShipmentId("ship-1", TENANT)).thenReturn(new ArrayList<>(List.of(
                OrderShipmentItem.builder().tenantId(TENANT).orderId(ORDER_ID).orderItemId(ITEM_ID)
                        .productName("遮光窗帘").shippedQuantity(new BigDecimal("10.00"))
                        .unit("米").rollCount(2).build(),
                OrderShipmentItem.builder().tenantId(TENANT).orderId(ORDER_ID).orderItemId("item-2")
                        .productName("纱帘").shippedQuantity(new BigDecimal("3.00"))
                        .unit("件").setCount(3).build())));

        Map<String, Object> read = service.readShipment(ORDER_ID, TENANT);

        assertThat(read.get("status")).isEqualTo("shipped");
        @SuppressWarnings("unchecked")
        Map<String, Object> totals = (Map<String, Object>) read.get("shipped_totals");
        assertThat(totals.get("set_count")).isEqualTo(new BigDecimal("3"));
        assertThat(totals.get("roll_count")).isEqualTo(new BigDecimal("2"));
        @SuppressWarnings("unchecked")
        Map<String, BigDecimal> byUnit = (Map<String, BigDecimal>) totals.get("by_unit");
        assertThat(byUnit.get("米")).isEqualByComparingTo("10.00");
        assertThat(byUnit.get("件")).isEqualByComparingTo("3.00");
        assertThat(read.get("shipments")).isNotNull();
    }

    @Test
    @DisplayName("🔴 读面带出订单收货与物流信息（定位订单后展示/可修改；缺值不编造，issue #10104）")
    void readShipmentCarriesOrderConsigneeAndLogistics() {
        Order order = order("packed");
        order.setCustomerName("李女士");
        order.setCustomerPhone("13456800919");
        order.setCustomerAddress("郑州市伊河湾6-2-2201");
        order.setLogisticsCompany("订单默认物流");
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order);
        when(orderLogisticsMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>(List.of(
                OrderLogistics.builder().tenantId(TENANT).orderId(ORDER_ID)
                        .logisticsCompany("四季安物流").trackingNo("SA26121813107001")
                        .logisticsType("logistics").build())));

        Map<String, Object> read = service.readShipment(ORDER_ID, TENANT);

        assertThat(read).containsEntry("customer_name", "李女士")
                .containsEntry("customer_phone", "13456800919")
                .containsEntry("customer_address", "郑州市伊河湾6-2-2201")
                .containsEntry("logistics_company", "四季安物流")
                .containsEntry("tracking_no", "SA26121813107001")
                .containsEntry("logistics_type", "logistics");

        // 没有物流行且订单没带公司/单号 ⇒ 原样 null（不编造默认值）
        when(orderLogisticsMapper.selectByOrderId("order-2", TENANT)).thenReturn(new ArrayList<>());
        Order bare = order("packed");
        bare.setId("order-2");
        when(orderMapper.selectById("order-2")).thenReturn(bare);
        Map<String, Object> bareRead = service.readShipment("order-2", TENANT);
        assertThat(bareRead.get("logistics_company")).isNull();
        assertThat(bareRead.get("tracking_no")).isNull();
        assertThat(bareRead.get("customer_name")).isNull();
    }

    // ══════════════════════════════════════════════════════════════════════════
    // ⑪ 识别链：复用 #5321/#5052 的 vision 基建，只换 target（只认 shipment）
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 识别走**同一份** vision 基建（不新造第二条链），target 只认 shipment")
    void recognizeReusesTheSharedVisionKernelWithShipmentTarget() {
        when(imageRecognitionClient.recognize(any(), any())).thenReturn(null);

        service.recognize(List.of("https://cdn/label.jpg"));

        verify(imageRecognitionClient).recognize("shipment", List.of("https://cdn/label.jpg"));
    }
}
