// case_ids: OR-001, OR-002, OR-003, OR-004, OR-005, OR-006, OR-011, OR-058, OR-064, OR-079

package com.migao.admin.controller;

import com.migao.admin.dto.*;
import com.migao.admin.entity.OrderLogistics;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.OrderLifecycleService;
import com.migao.admin.service.OrderLogisticsService;
import com.migao.admin.service.OrderSharedParts;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * OrderController 单元测试 — 覆盖统计/跟单/支付/退款等未在 OrderIntegrationTest 中覆盖的端点。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("OrderController 订单管理测试")
class OrderControllerTest extends BaseControllerTest {

    private MockMvc mockMvc;

    @Mock private OrderSharedParts orderSharedParts;
    /** 数据范围解析（issue #7372）：本类只验控制器接线，范围解析本身的判据在 DataScopeTest / RoleServiceTest。 */
    @Mock private com.migao.admin.service.RoleService roleService;
    @Mock private OrderLogisticsService orderLogisticsService;
    /** 发货人取值的实现点（issue #8681，P2-1e）：控制器直接依赖新服务，不再绕门面。 */
    @Mock private OrderLifecycleService orderLifecycleService;
    /** 查询族的实现点（issue #8681，P2-1e 第四批）：控制器直接依赖实现点，门面同名转发已删除。 */
    @Mock private com.migao.admin.service.OrderQueryService orderQueryService;
    /**
     * 建单编排的实现点（issue #8681，P2-1e 第五批）：控制器直连实现点，门面的 {@code createOrder} 转发已删除；
     * 第三参仍是门面实例（共享部件留在门面）⇒ 断言里用 {@code eq(orderSharedParts)} 钉住「传的是同一份」。
     */
    @Mock private com.migao.admin.service.OrderCreationService orderCreationService;
    /**
     * 统计与跟进读取的实现点（issue #8681，P2-1e 第五批）：控制器直连实现点，门面同名转发已删除。
     * 写面 {@code updateFollowStatus} 仍走门面（下一批「实体实现搬家」）。
     */
    @Mock private com.migao.admin.service.OrderStatsService orderStatsService;
    /** 实体写面的实现点（issue #8681，P2-1e 第七批）：控制器直连实现点，门面声明已退休。 */
    @Mock private com.migao.admin.service.OrderEntityWriteService orderEntityWriteService;
    /** 确认收款 + 收款方式（issue #10357）：控制器直连该服务（字段注入，不扩构造签名）。 */
    @Mock private com.migao.admin.service.OrderPaymentService orderPaymentService;

    @InjectMocks
    private OrderController orderController;

    private static final String BASE = "/api/admin/orders";
    private static final String ORDER_ID = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        mockMvc = buildMockMvc(orderController);
    }

    @Override
    @org.junit.jupiter.api.AfterEach
    void baseTearDown() {
        super.baseTearDown();
    }

    private OrderDetailResponse buildOrder(String id, String status) {
        OrderDetailResponse d = new OrderDetailResponse();
        d.setId(id);
        d.setOrderNo("ORD20250616001");
        d.setCustomerName("张三");
        d.setCustomerPhone("13800138000");
        d.setTotalAmount(new BigDecimal("1500.00"));
        d.setStatus(status);
        d.setCreatedAt(OffsetDateTime.now());
        d.setUpdatedAt(OffsetDateTime.now());
        return d;
    }

    // ==================== GET /api/admin/orders/statistics ====================

    @Nested
    @DisplayName("GET /api/admin/orders/statistics — 订单统计")
    class Statistics {

        @Test
        @DisplayName("获取统计 -> 200 + 完整字段")
        void getStatistics() throws Exception {
            OrderStatisticsResponse stats = OrderStatisticsResponse.builder()
                    .totalCount(100L)
                    .pendingCount(10L)
                    .confirmedCount(30L)
                    .shippedCount(25L)
                    .build();

            when(orderStatsService.getOrderStatistics(eq(TEST_TENANT_ID))).thenReturn(stats);

            mockMvc.perform(get(BASE + "/statistics"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalCount").value(100))
                    .andExpect(jsonPath("$.data.pendingCount").value(10));
        }
    }

    // ==================== GET /api/admin/orders/follow-status/stats ====================

    @Nested
    @DisplayName("GET /api/admin/orders/follow-status/stats — 跟单统计")
    class FollowStatusStats {

        @Test
        @DisplayName("获取跟单状态统计 -> 200")
        void getFollowStatusStats() throws Exception {
            FollowStatusStatsResponse stats = FollowStatusStatsResponse.builder()
                    .pending(5L).following(20L).build();

            when(orderStatsService.getFollowStatusStats(eq(TEST_TENANT_ID))).thenReturn(stats);

            mockMvc.perform(get(BASE + "/follow-status/stats"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.pending").value(5));
        }
    }

    // ==================== PUT /api/admin/orders/{id}/payment ====================

    @Nested
    @DisplayName("PUT /api/admin/orders/{id}/payment — 确认收款")
    class Payment {

        @Test
        @DisplayName("确认收款成功 -> 200")
        void confirmPayment() throws Exception {
            doNothing().when(orderLifecycleService).confirmPayment(ORDER_ID);

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/payment"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true));

            verify(orderLifecycleService).confirmPayment(ORDER_ID);
        }

        @Test
        @DisplayName("确认收款携带收款方式（issue #10357）-> 200，且走 OrderPaymentService")
        void confirmPaymentWithMethod() throws Exception {
            org.springframework.test.util.ReflectionTestUtils.setField(
                    orderController, "orderPaymentService", orderPaymentService);
            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/payment")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"paymentMethod\":\"wechat\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true));

            verify(orderPaymentService).confirmPayment(ORDER_ID, "wechat", null);
            verify(orderLifecycleService, never()).confirmPayment(ORDER_ID);
        }

        @Test
        @DisplayName("收款方式历史候选（issue #10357）-> 200 + method/remark 列表")
        void paymentMethodOptions() throws Exception {
            org.springframework.test.util.ReflectionTestUtils.setField(
                    orderController, "orderPaymentService", orderPaymentService);
            when(orderPaymentService.listHistoryOptions(1L)).thenReturn(List.of(
                    new OrderPaymentMethodOption("bank_transfer", "郑州银行")));

            mockMvc.perform(get(BASE + "/payment-method-options"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data[0].method").value("bank_transfer"))
                    .andExpect(jsonPath("$.data[0].remark").value("郑州银行"));
        }

        @Test
        @DisplayName("订单不存在时确认收款 -> 404")
        void confirmPaymentNotFound() throws Exception {
            doThrow(new BusinessException("NOT_FOUND", "订单不存在", 404))
                    .when(orderLifecycleService).confirmPayment("nonexistent");

            mockMvc.perform(put(BASE + "/nonexistent/payment"))
                    .andExpect(status().isNotFound());
        }
    }

    // ==================== PUT /api/admin/orders/{id}/refund ====================

    @Nested
    @DisplayName("PUT /api/admin/orders/{id}/refund — 退款")
    class Refund {

        @Test
        @DisplayName("退款成功 -> 200")
        void refund() throws Exception {
            doNothing().when(orderLifecycleService).refundOrder(eq(ORDER_ID), isNull(), isNull());

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/refund"))
                    .andExpect(status().isOk());

            verify(orderLifecycleService).refundOrder(eq(ORDER_ID), isNull(), isNull());
        }

        @Test
        @DisplayName("退款成功 - 携带金额与原因 -> 200")
        void refundWithAmountAndReason() throws Exception {
            doNothing().when(orderLifecycleService).refundOrder(eq(ORDER_ID),
                    argThat(bd -> bd != null && bd.compareTo(new BigDecimal("100.00")) == 0),
                    eq("部分退款"));

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/refund")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"refund_amount\": 100.00, \"refund_reason\": \"部分退款\"}"))
                    .andExpect(status().isOk());

            verify(orderLifecycleService).refundOrder(eq(ORDER_ID),
                    argThat(bd -> bd != null && bd.compareTo(new BigDecimal("100.00")) == 0),
                    eq("部分退款"));
        }

        @Test
        @DisplayName("非可退款状态退款 -> 400")
        void refundInvalidStatus() throws Exception {
            doThrow(new BusinessException("INVALID_STATUS", "当前状态不允许退款", 400))
                    .when(orderLifecycleService).refundOrder(eq(ORDER_ID), isNull(), isNull());

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/refund"))
                    .andExpect(status().isBadRequest());
        }
    }

    // ==================== GET/PUT /api/admin/orders/{id}/follow-status ====================

    @Nested
    @DisplayName("GET/PUT /api/admin/orders/{id}/follow-status — 跟单状态")
    class FollowStatus {

        @Test
        @DisplayName("获取跟单状态 -> 200")
        void getFollowStatus() throws Exception {
            FollowStatusResponse resp = FollowStatusResponse.builder()
                    .followStatus("pending")
                    .updatedAt(OffsetDateTime.now())
                    .build();

            when(orderEntityWriteService.getFollowStatus(ORDER_ID)).thenReturn(resp);

            mockMvc.perform(get(BASE + "/" + ORDER_ID + "/follow-status"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.followStatus").value("pending"));
        }

        @Test
        @DisplayName("更新跟单状态 -> 200")
        void updateFollowStatus() throws Exception {
            doNothing().when(orderEntityWriteService).updateFollowStatus(eq(ORDER_ID), eq("followed"));

            String body = "{\"followStatus\":\"followed\",\"remark\":\"已联系客户\"}";

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/follow-status")
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk());
        }
    }

    // ==================== 租户隔离 ====================

    @Nested
    @DisplayName("租户隔离验证")
    class TenantIsolation {

        @Test
        @DisplayName("列表查询携带租户 ID")
        void listPassesTenantId() throws Exception {
            when(orderQueryService.getOrderPage(anyLong(), anyLong(), isNull(), isNull(), isNull(),
                    isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), eq(TEST_TENANT_ID), isNull(), isNull(), isNull()))
                    .thenReturn(PageResponse.of(0L, 1L, 20L, List.of()));

            mockMvc.perform(get(BASE));

            verify(orderQueryService).getOrderPage(anyLong(), anyLong(), isNull(), isNull(), isNull(),
                    isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), eq(TEST_TENANT_ID), isNull(), isNull(), isNull());
        }

        @Test
        @DisplayName("列表查询支持按 userId 过滤（C 端数据隔离）")
        void listPassesUserIdFilter() throws Exception {
            when(orderQueryService.getOrderPage(anyLong(), anyLong(), isNull(), isNull(), isNull(),
                    isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), eq(TEST_TENANT_ID), eq("user-abc"), isNull(), isNull()))
                    .thenReturn(PageResponse.of(0L, 1L, 20L, List.of()));

            mockMvc.perform(get(BASE).param("userId", "user-abc"));

            verify(orderQueryService).getOrderPage(anyLong(), anyLong(), isNull(), isNull(), isNull(),
                    isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), eq(TEST_TENANT_ID), eq("user-abc"), isNull(), isNull());
        }

        @Test
        @DisplayName("创建订单携带租户 ID")
        void createPassesTenantId() throws Exception {
            when(orderCreationService.createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts)))
                    .thenReturn(buildOrder(ORDER_ID, "pending"));

            // 收货地址 + 物流两项（issue #5840 表单路径必填）——本用例验的是租户透传 ⇒ 给完整表单
            String body = """
                    {"customerName":"张三","customerPhone":"13800138000","customerAddress":"北京市朝阳区","logisticsType":"express","logisticsCompany":"顺丰","items":[{"productId":"prod-001","productName":"窗帘","quantity":1,"unitPrice":100,"subtotal":100}]}
                    """;

            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON).content(body));

            verify(orderCreationService).createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts));
        }

        @Test
        @DisplayName("创建订单 — 手机号格式非法 -> 400（订单必须携带有效手机号）")
        void createRejectsInvalidPhone() throws Exception {
            String body = """
                    {"customerName":"张三","customerPhone":"12345","items":[{"productId":"prod-001","productName":"窗帘","quantity":1,"unitPrice":100,"subtotal":100}]}
                    """;

            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isUnprocessableEntity());

            verifyNoInteractions(orderSharedParts, orderCreationService);
        }
    }

    // ==================== POST /api/admin/orders 数量下限（issue #3682） ====================

    /**
     * 表单路径的**订单数量下限**（issue #3682 方案 A：下限 = 1）。
     *
     * <p>为什么表单路径也要拦：`items[].quantity` 直接驱动服务端库存/销量，而
     * `OrderService` 对 `BigDecimal quantity` 取整数部分（`:1051` 库存校验 / `:1408`
     * `deductStock` / `:1409` `increaseSalesCount`）——数量 0.5 → `needed=0` 校验恒通过、
     * `deductStock(0)` 不减库存、销量 +0，**订单成交但库存/销量零变动且无告警**。</p>
     *
     * <p>表单页虽有 `min={1}`，但该页面**没有 `&lt;form&gt;` 元素**（提交按钮是
     * `Button onClick={handleSubmit}`），原生 `min` 不参与校验，页面 JS 判据是
     * `quantity &lt;= 0` → 0.5 在表单路径同样可达。故服务端下限是这条路径的唯一硬拦。</p>
     */
    @Nested
    @DisplayName("POST /api/admin/orders — 数量下限 1（#3682）")
    class QuantityLowerBound {

        private String bodyWithQuantity(String quantity, String subtotal) {
            // 收货地址 + 物流两项（issue #5840 起**表单路径必填**，判在
            // `OrderController.createOrder::requireFormOnlyFields`）：本 helper 代表「一份填完整的表单」
            // ⇒ 随之一并补齐，否则会被闸门 422 挡在数量校验之前
            // （那是闸门在起作用，不是这些用例坏了）。
            return String.format("""
                    {"customerName":"张三","customerPhone":"13800138000","customerAddress":"北京市朝阳区","logisticsType":"express","logisticsCompany":"顺丰","items":[{"productId":"prod-001","productName":"窗帘","quantity":%s,"unitPrice":100,"subtotal":%s}]}
                    """, quantity, subtotal);
        }

        @Test
        @DisplayName("quantity=0.5 → 422「数量不能小于 1」（0.5 会被库存/销量按 0 件计 → 静默漏扣）")
        void subOneQuantityRejected() throws Exception {
            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON)
                            .content(bodyWithQuantity("0.5", "50")))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.success").value(false))
                    .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                    .andExpect(jsonPath("$.error.details[0].field").value("items[0].quantity"))
                    .andExpect(jsonPath("$.error.details[0].message").value("数量不能小于 1"));

            verifyNoInteractions(orderSharedParts, orderCreationService);
        }

        @Test
        @DisplayName("quantity=0 → 422（0 元明细与 <1 同口径）")
        void zeroQuantityRejected() throws Exception {
            // 小计用正值：否则 subtotal 的 @Positive 也会失败，字段错误顺序不确定 → 断言不稳
            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON)
                            .content(bodyWithQuantity("0", "100")))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.error.details[0].field").value("items[0].quantity"))
                    .andExpect(jsonPath("$.error.details[0].message").value("数量不能小于 1"));

            verifyNoInteractions(orderSharedParts, orderCreationService);
        }

        @Test
        @DisplayName("quantity=1 → 200（下限值本身必须放行）")
        void minimumQuantityOnePasses() throws Exception {
            when(orderCreationService.createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts)))
                    .thenReturn(buildOrder(ORDER_ID, "pending"));

            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON)
                            .content(bodyWithQuantity("1", "100")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true));

            verify(orderCreationService).createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts));
        }

        @Test
        @DisplayName("quantity=3 → 200（整数数量不误伤）")
        void integerQuantityPasses() throws Exception {
            when(orderCreationService.createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts)))
                    .thenReturn(buildOrder(ORDER_ID, "pending"));

            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON)
                            .content(bodyWithQuantity("3", "300")))
                    .andExpect(status().isOk());

            verify(orderCreationService).createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts));
        }

        @Test
        @DisplayName("quantity=8.4 → 200（OR-028 小数数量 ≥1 不误伤，仍走 DECIMAL 口径）")
        void decimalQuantityPasses() throws Exception {
            when(orderCreationService.createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts)))
                    .thenReturn(buildOrder(ORDER_ID, "pending"));

            mockMvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON)
                            .content(bodyWithQuantity("8.4", "840")))
                    .andExpect(status().isOk());

            verify(orderCreationService).createOrder(any(OrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts));
        }
    }

    // ==================== PUT /api/admin/orders/{id}/logistics ====================

    @Nested
    @DisplayName("PUT /api/admin/orders/{id}/logistics — 更新物流 + 发货人（issue #3768 / UI-040）")
    class UpdateLogistics {

        private OrderDetailResponse orderWithStatus(String status) {
            return buildOrder(ORDER_ID, status);
        }

        private String logisticsBody(String company, String trackingNo, String shipperName) {
            StringBuilder sb = new StringBuilder("{\"logisticsCompany\":\"").append(company)
                    .append("\",\"trackingNo\":\"").append(trackingNo).append("\"");
            if (shipperName != null) {
                sb.append(",\"shipperName\":\"").append(shipperName).append("\"");
            }
            return sb.append("}").toString();
        }

        /** 与上面同源，额外带 {@code shippingMethod}（issue #6239）；{@code null} = 不下发该键。 */
        private String logisticsBody(String company, String trackingNo, String shipperName,
                                     String shippingMethod) {
            String base = logisticsBody(company, trackingNo, shipperName);
            if (shippingMethod == null) {
                return base;
            }
            return base.substring(0, base.length() - 1)
                    + ",\"shippingMethod\":\"" + shippingMethod + "\"}";
        }

        // ══════════════ 发货方式接线（issue #6239，V147；用例 OR-058）══════════════
        // 服务端权威的四条：① 落库并回吐 ② 非法值显式拒绝 ③ 规则命中 ⇒ 拒绝且**无写入**
        // ④ 正对照 ⑤ 兼容性钉子（必须保持原行为的那条路径）。

        @Test
        @DisplayName("发货方式 none：新建物流 ⇒ 落库 'none'（服务端开始记录用户的选择）")
        void persistsNoneShippingMethodOnCreate() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("confirmed"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of());
            when(orderLifecycleService.resolveShipperName(null)).thenReturn("李四");

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("", "", null, "none")))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).createLogistics(eq(ORDER_ID), any(), eq(""), eq(""),
                    org.mockito.ArgumentMatchers.argThat(d -> "none".equals(d.shippingMethod())));
        }

        @Test
        @DisplayName("发货方式非法值（如 express）⇒ 422 显式拒绝、不静默兜底、**不写库**")
        void rejectsInvalidShippingMethodWithoutWriting() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("confirmed"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of());

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SF1", null, "express")))
                    .andExpect(status().isUnprocessableEntity());

            verify(orderLogisticsService, never()).createLogistics(any(), any(), any(), any(), any());
            verify(orderLogisticsService, never()).updateById(any(OrderLogistics.class));
        }

        @Test
        @DisplayName("服务端规则：显式 logistics + 运单号为空 ⇒ 422 且**无写入**（前端那条校验搬到了服务端）")
        void rejectsLogisticsWithoutTrackingNoAndWritesNothing() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("confirmed"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of());
            when(orderLifecycleService.resolveShipperName(null)).thenReturn("李四");

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "", null, "logistics")))
                    .andExpect(status().isUnprocessableEntity());

            verify(orderLogisticsService, never()).createLogistics(any(), any(), any(), any(), any());
            verify(orderLogisticsService, never()).updateById(any(OrderLogistics.class));
        }

        @Test
        @DisplayName("正对照：logistics + 有单号 ⇒ 成功且落库 'logistics'")
        void acceptsLogisticsWithTrackingNo() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("confirmed"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of());
            when(orderLifecycleService.resolveShipperName("王五")).thenReturn("王五");

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SF20260915001", "王五", "logistics")))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).createLogistics(eq(ORDER_ID), any(), eq("顺丰速运"),
                    eq("SF20260915001"), org.mockito.ArgumentMatchers.argThat(d ->
                            "logistics".equals(d.shippingMethod()) && "王五".equals(d.shipperName())));
        }

        // ── ⑤ 兼容性钉子（别人收紧规则时会**当场红**）──────────────────────────────
        // 两条「必须保持原行为」的路径。它们在本单之前就是绿的，本单**不得**改变其行为。

        @Test
        @DisplayName("兼容钉子 A：订单详情「编辑物流」路径 —— 存量行未采集(Null) + 带单号 + 显式 logistics ⇒ 仍成功")
        void editLogisticsDialogPathStillSucceeds() throws Exception {
            // 存量物流行：shippingMethod = null（V147 之前写入的行，未采集）
            OrderLogistics legacy = OrderLogistics.builder()
                    .id("log-003").orderId(ORDER_ID).tenantId(TEST_TENANT_ID)
                    .logisticsCompany("顺丰速运").trackingNo("SFOLD")
                    .shipperName("李四").status("in_transit").build();

            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("shipped"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of(legacy));

            // 弹窗本体（components/orders/LogisticsForm.tsx）的 validate 要求运单号必填、
            // 且 initialData 回填 order.logistics.trackingNo ⇒ 它**总是**带非空单号过来。
            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SFOLD", "李四", "logistics")))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).updateById(org.mockito.ArgumentMatchers.<OrderLogistics>argThat(l ->
                    "logistics".equals(l.getShippingMethod()) && "SFOLD".equals(l.getTrackingNo())));
        }

        @Test
        @DisplayName("兼容钉子 B：老客户端 / 智能体补单号**不发 shippingMethod** ⇒ 规则与白名单一律不触发，原行为不变")
        void legacyCallersWithoutShippingMethodKeepWorking() throws Exception {
            OrderLogistics existing = OrderLogistics.builder()
                    .id("log-004").orderId(ORDER_ID).tenantId(TEST_TENANT_ID)
                    .logisticsCompany("顺丰速运").trackingNo("SFOLD")
                    .shippingMethod("none")   // 已记录「无需物流」
                    .shipperName("李四").status("in_transit").build();

            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("shipped"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of(existing));

            // 不传 shippingMethod 键：既不因白名单被拒，也不因「logistics 缺单号」被拒
            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SFNEW", null)))
                    .andExpect(status().isOk());

            // 未传 ⇒ **保留**原值，不被清成 null（「不传 = 不改」）
            verify(orderLogisticsService).updateById(org.mockito.ArgumentMatchers.<OrderLogistics>argThat(l ->
                    "none".equals(l.getShippingMethod()) && "SFNEW".equals(l.getTrackingNo())));
        }

        @Test
        @DisplayName("新建物流：显式传入发货人 → 原样落库")
        void createsLogisticsWithExplicitShipper() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("confirmed"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of());
            when(orderLifecycleService.resolveShipperName("王五")).thenReturn("王五");

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SF20260915001", "王五")))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).createLogistics(eq(ORDER_ID), any(), eq("顺丰速运"),
                    eq("SF20260915001"), org.mockito.ArgumentMatchers.argThat(d -> "王五".equals(d.shipperName())));
        }

        @Test
        @DisplayName("新建物流：未传发货人 → 用后端兜底（当前登录用户姓名）")
        void createsLogisticsWithFallbackShipper() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("producing"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of());
            when(orderLifecycleService.resolveShipperName(null)).thenReturn("李四");

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("中通快递", "ZT20260915002", null)))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).createLogistics(eq(ORDER_ID), any(), eq("中通快递"),
                    eq("ZT20260915002"), org.mockito.ArgumentMatchers.argThat(d -> "李四".equals(d.shipperName())));
        }

        @Test
        @DisplayName("已有物流：未传发货人 → 保留原发货人（改运单号 ≠ 换经手人）")
        void keepsExistingShipperWhenNotProvided() throws Exception {
            OrderLogistics existing = OrderLogistics.builder()
                    .id("log-001").orderId(ORDER_ID).tenantId(TEST_TENANT_ID)
                    .logisticsCompany("顺丰速运").trackingNo("SFOLD")
                    .shipperName("李四").status("in_transit").build();

            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("shipped"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of(existing));

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("德邦快递", "DB20260915003", null)))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).updateById(org.mockito.ArgumentMatchers.<OrderLogistics>argThat(l ->
                    "DB20260915003".equals(l.getTrackingNo()) && "李四".equals(l.getShipperName())));
        }

        @Test
        @DisplayName("🔴 已有物流：更新前必须补「首次发货时刻」（issue #6276，本路是第二个读-改-写写面）")
        void existingLogisticsUpdateBackfillsFirstShipMoment() throws Exception {
            OrderLogistics existing = OrderLogistics.builder()
                    .id("log-005").orderId(ORDER_ID).tenantId(TEST_TENANT_ID)
                    .logisticsCompany("顺丰速运").trackingNo("SFOLD").status("in_transit").build();

            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("shipped"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of(existing));

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SF20260915005", null)))
                    .andExpect(status().isOk());

            // 只修 OrderLogisticsWriter 一处 ⇒ 本路会成为同一个缺口的第二个入口（老行永远补不上）
            verify(orderLogisticsService).backfillShippedAtIfAbsent(ORDER_ID, TEST_TENANT_ID);
            verify(orderLogisticsService).updateById(any(OrderLogistics.class));
        }

        @Test
        @DisplayName("已有物流：显式传入发货人 → 覆盖（存量订单可人工纠正）")
        void overwritesShipperWhenExplicitlyProvided() throws Exception {
            OrderLogistics legacy = OrderLogistics.builder()
                    .id("log-002").orderId(ORDER_ID).tenantId(TEST_TENANT_ID)
                    .logisticsCompany("顺丰速运").trackingNo("SFOLD")
                    .status("in_transit").build(); // 存量：shipperName = null

            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("shipped"));
            when(orderLogisticsService.getByOrderId(ORDER_ID)).thenReturn(List.of(legacy));
            when(orderLifecycleService.resolveShipperName("赵六")).thenReturn("赵六");

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SF20260915004", "赵六")))
                    .andExpect(status().isOk());

            verify(orderLogisticsService).updateById(org.mockito.ArgumentMatchers.<OrderLogistics>argThat(l ->
                    "赵六".equals(l.getShipperName())));
        }

        @Test
        @DisplayName("状态守卫：待付款订单拒绝更新物流")
        void rejectsNonShippableStatus() throws Exception {
            when(orderQueryService.getOrderById(eq(ORDER_ID), isNull())).thenReturn(orderWithStatus("pending"));

            mockMvc.perform(put(BASE + "/" + ORDER_ID + "/logistics")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(logisticsBody("顺丰速运", "SF20260915005", "王五")))
                    .andExpect(status().isUnprocessableEntity());

            verify(orderLogisticsService, never()).createLogistics(any(), any(), any(), any(), any());
        }
    }
}
