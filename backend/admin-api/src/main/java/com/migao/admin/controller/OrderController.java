package com.migao.admin.controller;

import com.migao.admin.dto.*;
import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.OrderLogistics;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.OrderEntityWriteService;
import com.migao.admin.service.OrderLogisticsService;
import com.migao.admin.service.OrderLifecycleService;
import com.migao.admin.service.OrderLogisticsWriter;
import com.migao.admin.service.OrderSharedParts;
import com.migao.admin.service.OrderShipmentService;
import com.migao.admin.service.OrderStatsService;
import com.migao.admin.service.OrderStatusTransitions;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.TenantOwnedResource;
import jakarta.validation.Valid;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;

/**
 * 订单管理控制器
 * 提供订单 CRUD、状态更新、支付/取消/退款等管理接口
 *
 * 路由设计说明：
 * - 所有 {id} 路径变量添加正则约束 [0-9a-fA-F-]+，仅匹配 UUID 格式
 * - 避免 "statistics"、"follow-status" 等字面路径被 {id} 误匹配
 * - 字面路径声明在参数化路径之前，确保路由优先级正确
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/orders")
@RequiredArgsConstructor
public class OrderController {

    private final OrderSharedParts orderSharedParts;

    /**
     * 数据范围（issue #7372 段 1）：`order:list` / `order:detail` 两处读面都要按角色范围收窄。
     * 取数复用 {@code RoleService.getUserRoles}（「用户有哪些角色」的单一实现点）。
     */
    private final com.migao.admin.service.RoleService roleService;
    private final OrderLogisticsService orderLogisticsService;
    private final OrderShipmentService orderShipmentService;
    /**
     * 发货前置读面（issue #8681，P2-1e）：发货人取值的实现点在 {@code OrderLifecycleService}
     * ⇒ 直接依赖新服务，不再绕门面（门面的同名转发方法已删除）。
     */
    private final OrderLifecycleService orderLifecycleService;

    /**
     * 查询读面（issue #8681，P2-1e 第四批）：列表 / 详情（含数据范围收窄）的实现点在
     * {@link com.migao.admin.service.OrderQueryService} ⇒ 直接依赖实现点，门面的同名转发已删除。
     */
    private final com.migao.admin.service.OrderQueryService orderQueryService;

    /**
     * 建单编排（issue #8681，P2-1e 第五批）：实现点在 {@link com.migao.admin.service.OrderCreationService}
     * ⇒ 直接依赖实现点，门面的同名转发已删除。第三参是 {@link com.migao.admin.service.OrderSharedParts}
     * 实例（issue #8681 第九批起）：建单与改单共用的明细装配 / 取价 / 库存前置的唯一实现点住在那里，
     * 新服务复用**同一份**口径，门面实例不再进入这条调用链。
     */
    private final com.migao.admin.service.OrderCreationService orderCreationService;

    /**
     * 统计与跟进**读取**族（issue #8681，P2-1e 第五批）：实现点在 {@link OrderStatsService}
     * ⇒ 直接依赖实现点，门面的同名转发已删除。同族的**写面** {@code updateFollowStatus} 属下一批
     * 「实体实现搬家」，过渡期仍走门面。
     */
    private final OrderStatsService orderStatsService;

    /**
     * 订单**实体写面**（issue #8681，P2-1e 第七批）：删单 / 备注 / 手机号回填 / 跟进状态（读 + 写）/
     * 加急 / 待付款内容编辑的实现点在 {@link OrderEntityWriteService} ⇒ 直接依赖实现点，
     * 门面不再声明这批入口（同名转发已退休）。
     */
    private final OrderEntityWriteService orderEntityWriteService;

    /**
     * 订单作废（issue #10182）：管理员专用；取消订单并作废全部衍生数据（只标记不删除）。
     *
     * <p>字段注入而不是构造注入：OrderController 的构造器被多处既有单测显式 {@code new}
     * （参数表变动会让它们一并红），而本能力只在新增端点用 —— 不扩构造签名。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OrderVoidService orderVoidService;

    /**
     * 确认收款 + 收款方式（issue #10357）：字段注入理由同上（不扩构造签名）。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OrderPaymentService orderPaymentService;

    /** 改单截停并续产（issue #10418）：字段注入，理由同上（不扩构造签名）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OrderStopProductionService orderStopProductionService;

    // ==================== 字面路径（无路径变量） ====================

    /**
     * 分页查询订单列表
     *
     * GET /api/admin/orders?page=1&size=20&status=pending&keyword=xxx&followStatus=pending&hasProcessing=true&startDate=2025-01-01&endDate=2025-12-31
     */
    // 订单**列表**页的第一屏契约：页面节点码 = 本端点生效码（RBAC v2：order:view；旧码 order:list 走 legacy）。
    @RequirePermission(value = "order:view", legacy = {"order:list"})
    @GetMapping
    public ApiResponse<PageResponse<OrderListResponse>> getOrders(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String followStatus,
            @RequestParam(required = false) Boolean hasProcessing,
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(required = false) String orderId,
            @RequestParam(required = false) String receiver,
            @RequestParam(required = false) String productCode,
            @RequestParam(required = false) String productTitle,
            @RequestParam(required = false) String userId,
            // 制单人（issue #5835）：文本框**模糊**匹配 created_by_name 快照列
            @RequestParam(required = false) String creator) {
        log.info("查询订单列表: page={}, size={}, status={}, keyword={}, orderId={}, receiver={}, startDate={}, endDate={}", page, size, status, keyword, orderId, receiver, startDate, endDate);
        Long tenantId = TenantContext.getTenantId();
        // 数据范围（issue #7372）：本人范围 ⇒ 只取自己创建的单据（null = 不收窄）
        String scopeOwnerId = com.migao.admin.security.DataScope.ownerFilter(
                roleService.resolveDataScope(currentUserId()), currentUserId());
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(page, size, status, keyword, followStatus, hasProcessing, startDate, endDate, orderId, receiver, productCode, productTitle, tenantId, userId, creator, scopeOwnerId);
        return ApiResponse.success(result);
    }

    /**
     * 创建订单
     *
     * POST /api/admin/orders
     */
    @RequirePermission(value = "order:manage", legacy = {"order:create"})  // issue #5246 追加单：建单与改单是两种授权粒度
    @AuditLog(action = "create", resourceType = "order")
    @PostMapping
    public ApiResponse<OrderDetailResponse> createOrder(@Valid @RequestBody OrderCreateRequest request) {
        requireFormOnlyFields(request);
        log.info("创建订单: customerName={}", request.getCustomerName());
        Long tenantId = TenantContext.getTenantId();
        OrderDetailResponse order = orderCreationService.createOrder(request, tenantId, orderSharedParts);
        return ApiResponse.success(order);
    }

    /**
     * **表单路径专属**的必填闸门（issue #5840）。
     *
     * <p>用户 2026-10-01 逐字：「物流信息改成客户信息，不能只校验物流，**客户信息都是必填**」，
     * 并就本题选定「两个物流字段也必填」。收敛前这三项在服务端**零校验**
     * （{@code customerAddress} / {@code logisticsType} / {@code logisticsCompany} 都没有注解）
     * ⇒ 绕过前端直调本端点即可落一张没有收货地址、没有物流信息的单 —— 而地址是发货的唯一依据。</p>
     *
     * <p>🔴 <b>为什么判在这里，而不是 {@link OrderCreateRequest} 上的 {@code @NotBlank}</b>（实测踩过）：
     * 那张 DTO 是**表单与 agent 共用的 wire 契约**，而 {@code OrderDtoContractTest} 钉着
     * 「**工具侧合法载荷在服务端必须零违规**」。C 端米宝/生意管家的自助下单**不采集**地址与物流
     * （{@code order_create} 工具 schema 的 required 只有 name/phone/items）⇒ 把 {@code @NotBlank}
     * 加到共用 DTO 上，会让「合法 agent 载荷」当场变成非法（实测：该契约的 2 条判据 +
     * {@code OrderControllerTest} 5 条 + {@code AgentOrderControllerTest} 3 条 +
     * {@code AgentOrderCreateBoundaryTest} 4 条，共 14 条判红）。
     * ⇒ 这是**表单路径专属**的准入，Controller 才是它该在的层。</p>
     *
     * <p>前端 {@code orders/new/page.tsx} 的同名校验只是**即时反馈**；权威在这里
     * （直调 API 同样被拦）。逐条理由走既有信封字段 {@code error.details}（issue #4308）。</p>
     */
    private void requireFormOnlyFields(OrderCreateRequest request) {
        List<ApiResponse.ErrorDetail> missing = new ArrayList<>();
        if (!StringUtils.hasText(request.getCustomerAddress())) {
            missing.add(new ApiResponse.ErrorDetail("customerAddress", "客户地址不能为空"));
        }
        if (!StringUtils.hasText(request.getLogisticsType())) {
            missing.add(new ApiResponse.ErrorDetail("logisticsType", "常用物流/快递不能为空"));
        }
        if (!StringUtils.hasText(request.getLogisticsCompany())) {
            missing.add(new ApiResponse.ErrorDetail("logisticsCompany", "常用物流公司不能为空"));
        }
        if (!missing.isEmpty()) {
            throw BusinessException.validationError(
                    missing.get(0).getMessage(),
                    missing,
                    "请补齐收货信息（收货地址 / 常用物流 / 常用物流公司）后重试");
        }
    }

    /**
     * **修改订单内容**（issue #5842 起；issue #10387 起放宽到「关联加工单仍是初始化态」也可改）。
     *
     * <pre>PUT /api/admin/orders/{id}/content</pre>
     *
     * <p>改三面：收货信息（姓名/电话/地址）+ 商品明细（商品/数量/单价/宽高）+ 加工项 +
     * 订单级字段（物流 / 加急 / 外发 / 到货日 / 备注 / 安装小区）；金额**服务端重算**
     * （请求体里根本没有小计/总额字段 —— 见 {@link OrderContentUpdateRequest}）。</p>
     *
     * <p>🔴 <b>待付款可改；活跃加工单为 {@code generated}（初始化态）且订单未到已发货/已完成/已取消
     * 时也可改</b>，其余 422 + 中文文案（判定 = {@code OrderStatusTransitions.assertContentEditable}，
     * 状态机唯一实现点）。初始化态加工单会在改单同事务自动作废并回补批次库存。
     * 权限码复用既有写码 {@code order:update}（与 status / payment / cancel / remark 同码，
     * 不新造权限）；{@code order:create} 是**建单**粒度，改单属于"改"。</p>
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})
    @TenantOwnedResource("order")
    @AuditLog(action = "update_content", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/content")
    public ApiResponse<OrderDetailResponse> updateOrderContent(
            @PathVariable String id,
            @Valid @RequestBody OrderContentUpdateRequest request) {
        log.info("修改订单内容: id={}, customerName={}, items={}",
                id, request.getCustomerName(), request.getItems() != null ? request.getItems().size() : 0);
        return ApiResponse.success(orderEntityWriteService.updatePendingOrderContent(id, request, orderSharedParts));
    }

    /**
     * 改单后截停生产流程并重新生成加工单（issue #10418）。
     *
     * <pre>POST /api/admin/orders/{id}/stop-production</pre>
     *
     * <p>body：{@code {"revokeOperationIds":["工序实例 id"...]}}（可选）。
     * 勾选的已报工工序会被撤销（旧报工作废、可重新报工），未勾选的已报工进度继承到新加工单；
     * 旧加工单作废（旧码明确失效），新加工单自动生成（新水洗唛）。</p>
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})
    @TenantOwnedResource("order")
    @AuditLog(action = "stop_production", resourceType = "order")
    @PostMapping("/{id:[0-9a-fA-F-]+}/stop-production")
    public ApiResponse<Map<String, Object>> stopProduction(
            @PathVariable String id,
            @RequestBody(required = false) OrderStopProductionRequest request) {
        if (orderStopProductionService == null) {
            throw BusinessException.validationError("截停生产流程服务暂不可用，请稍后重试");
        }
        return ApiResponse.success(orderStopProductionService.stopProduction(
                id, request, TenantContext.getTenantId(), currentUserId()));
    }

    /**
     * 获取订单统计
     *
     * GET /api/admin/orders/statistics
     */
    @RequirePermission(value = "order:view", legacy = {"order:list"})
    @GetMapping("/statistics")
    public ApiResponse<OrderStatisticsResponse> getOrderStatistics() {
        log.info("获取订单统计");
        Long tenantId = TenantContext.getTenantId();
        OrderStatisticsResponse statistics = orderStatsService.getOrderStatistics(tenantId);
        return ApiResponse.success(statistics);
    }

    /**
     * 获取跟进状态统计
     *
     * GET /api/admin/orders/follow-status/stats
     */
    @RequirePermission(value = "order:view", legacy = {"order:list"})
    @GetMapping("/follow-status/stats")
    public ApiResponse<FollowStatusStatsResponse> getFollowStatusStats() {
        log.info("获取跟进状态统计");
        Long tenantId = TenantContext.getTenantId();
        FollowStatusStatsResponse stats = orderStatsService.getFollowStatusStats(tenantId);
        return ApiResponse.success(stats);
    }

    // ==================== 参数化路径（含 {id} 路径变量） ====================

    /**
     * 查询订单详情
     *
     * GET /api/admin/orders/{id}
     *
     * <h3>🔴 权限码 = {@code order:detail}（issue #7276；人类 2026-10-18 裁定「让它真正生效」）</h3>
     * <p>改前挂 {@code order:list} ⇒「订单列表」与「订单详情」是**同一把锁**：岗位权限页里
     * 「订单详情」那个勾选项**勾了不生效**（census 端点数现取 = 0，登记在
     * {@code test_agent_permission_parity.py} 的「权限码零消费」条目；去向单 #5236 已关闭
     * ⇒ 该缺口此后无人承接）。用户现场逐字：「虽然页面上提示我没权限操作，但是我仍然能访问，
     * RBAC权限没控制住？」——「提示没权限」来自**页内子读面**（加工单块）的 403，
     * 「仍能访问」则因为本端点只认 {@code order:list}。</p>
     * <p>现改为**真正生效**：读详情要 {@code order:detail}，读**列表**仍是 {@code order:list}
     * （{@link #getOrders}）。🔴 **零回归口径**：八个种子岗位里持 {@code order:list} 的四个
     * （客服 / 运营 / 销售 / 财务）**本来就都持本码**（{@code rbac/manifest.json} 的
     * {@code roles.seed}）⇒ 现网种子岗位零 delta；只有「只勾订单列表、不勾订单详情」的
     * **自定义岗位**会开始打不开详情 —— 那正是本单要的效果，**不做存量回填**。</p>
     * <p>⚠️ 本码同时被同页发货读面 {@link #getOrderShipments} 与三条页外消费方（发货单页 /
     * 发货操作页）共用 ⇒ 改码必须同批对齐，判据 =
     * {@code test_agent_permission_parity.py} 判据 2。</p>
     */
    @RequirePermission(value = "order:view", legacy = {"order:detail"})
    @GetMapping("/{id:[0-9a-fA-F-]+}")
    public ApiResponse<OrderDetailResponse> getOrderById(@PathVariable String id) {
        log.info("查询订单详情: id={}", id);
        // 数据范围（issue #7372）：范围外 ⇒ 与「不存在」同一个 404（不 403，不泄露存在性）
        String scopeOwnerId = com.migao.admin.security.DataScope.ownerFilter(
                roleService.resolveDataScope(currentUserId()), currentUserId());
        OrderDetailResponse order = orderQueryService.getOrderById(id, scopeOwnerId);
        return ApiResponse.success(order);
    }

    /**
     * 查询订单的**发货读面**（发货单 + 逐行**实发**套/件/卷 + 汇总）—— issue #5651 收口。
     *
     * <pre>GET /api/admin/orders/{id}/shipments</pre>
     *
     * <h3>它补的是哪个洞（issue #5651 原话：「挂链差一步且原因已实测」）</h3>
     * <p>{@code order_shipment_items}（issue #5648）是「这一单实际发了多少」的<b>唯一真值载体</b>，
     * 但落地时只有<b>工人读面</b>（{@code GET /api/worker/shipment/orders/{orderId}}，工人 session
     * 准入）⇒ 跑在 admin-web 的销售单（三联纸 241mm × 140mm）拿不到实发数量，数量列只能退回
     * 订单行数量。<b>本端点就是那一步</b>。</p>
     *
     * <h3>🔴 响应形状：与工人读面**逐字同源**，不新造第二套</h3>
     * <p>直接回 {@link OrderShipmentService#readShipment}（该表 owner 指定的消费入口）——
     * 两个面共用一份实现 ⇒ 工人 H5 与桌面纸面看到的实发数量逐字相同。任何"顺手改一下字段名"
     * 都会让两份投影分叉（守卫：{@code tests/unit_ci_workflows/test_shipment_read_surface_guard.py}）。</p>
     *
     * <h3>🔴 权限码 = {@code order:detail}（issue #7276 起与本页详情读面**逐字同码**）</h3>
     * <p>与<b>同页详情读面</b> {@link #getOrderById} 同码：订单详情页读得开、页内单据读不开
     * 是比"没有读面"更坏的形态。#4727 权限注解面审计的口径是「该放行的登记为有意放行」，
     * 而本面<b>有</b>语义正确的既有码 ⇒ 挂注解、<b>不</b>登记豁免（漏注解会被
     * {@code test_agent_permission_parity.py} 判据 8 判红）。</p>
     * <p>⚠️ 改前本面与详情读面都挂 {@code order:list}，理由是「{@code order:detail} 没有任何端点
     * 在承载」；issue #7276（人类 2026-10-18 裁定「让它真正生效」）把这个死码变成真读码 ⇒
     * 本面与详情读面**同批**改挂 {@code order:detail}，两条读面仍同码（判据 = 同族
     * {@code AdminOrderShipmentReadTest} 的「两读面同码」断言）。</p>
     *
     * <h3>🔴 租户隔离：跨租户 = <b>404</b>（不是 403），且与「订单不存在」逐字同一形态</h3>
     * <p>403 等于承认「这个 id 存在，只是不给你看」= 存在性泄露（P2 刚落的口径）。
     * 判定在 {@link OrderShipmentService#readShipment} 内（{@code loadOrder}）：
     * 订单查不到与租户不匹配走<b>同一个</b> {@code BusinessException.notFound("订单")}。</p>
     *
     * <p><b>只读</b>：本单只补读面，不新增任何写面（写面归 #5648 的 {@code /api/worker/shipment/**}）。</p>
     */
    @RequirePermission(value = "order:view", legacy = {"order:detail"})
    @GetMapping("/{id:[0-9a-fA-F-]+}/shipments")
    public ApiResponse<Map<String, Object>> getOrderShipments(@PathVariable String id) {
        log.info("查询订单发货读面: id={}", id);
        return ApiResponse.success(orderShipmentService.readShipment(id, TenantContext.getTenantId()));
    }

    /**
     * 更新订单状态
     *
     * PUT /api/admin/orders/{id}/status
     *
     * issue #5246 追加单：改状态是**写** ⇒ order:update（原挂在读码 order:list 上，
     * 于是「能看订单列表」=「能改状态/取消/删除」，只读持有者被动拿到写能力）。
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})
    @TenantOwnedResource("order")
    @AuditLog(action = "update_status", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/status")
    public ApiResponse<Void> updateOrderStatus(
            @PathVariable String id,
            @Valid @RequestBody OrderStatusUpdateRequest request) {
        log.info("更新订单状态: id={}, status={}", id, request.getStatus());
        orderLifecycleService.updateOrderStatus(id, request.getStatus(), orderSharedParts);
        return ApiResponse.success();
    }

    /**
     * 确认支付
     *
     * PUT /api/admin/orders/{id}/payment
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})
    @AuditLog(action = "confirm_payment", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/payment")
    public ApiResponse<Void> confirmPayment(
            @PathVariable String id,
            @RequestBody(required = false) OrderConfirmPaymentRequest request) {
        log.info("确认支付: orderId={}, paymentMethod={}", id,
                request != null ? request.getPaymentMethod() : null);
        if (request == null || orderPaymentService == null) {
            orderLifecycleService.confirmPayment(id);
        } else {
            orderPaymentService.confirmPayment(id, request.getPaymentMethod(), request.getPaymentMethodRemark());
        }
        return ApiResponse.success();
    }

    /**
     * 订单收款方式历史候选（issue #10357）：历史用过的（方式 + 银行 / 自定义备注）供下拉直接选择。
     *
     * <p>GET /api/admin/orders/payment-method-options</p>
     */
    @RequirePermission(value = "order:view", legacy = {"order:list"})
    @GetMapping("/payment-method-options")
    public ApiResponse<List<OrderPaymentMethodOption>> getPaymentMethodOptions() {
        if (orderPaymentService == null) {
            return ApiResponse.success(List.of());
        }
        return ApiResponse.success(orderPaymentService.listHistoryOptions(TenantContext.getTenantId()));
    }

    /**
     * 取消/关闭订单
     *
     * PUT /api/admin/orders/{id}/cancel
     * Body: { "closeReason": "缺货" } (可选)
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})  // issue #5246：取消是写（同 status/payment）
    @AuditLog(action = "cancel", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/cancel")
    public ApiResponse<Void> cancelOrder(
            @PathVariable String id,
            @RequestBody(required = false) java.util.Map<String, String> body) {
        String closeReason = (body != null && body.containsKey("closeReason")) ? body.get("closeReason") : null;
        log.info("取消订单: orderId={}, closeReason={}", id, closeReason);
        orderLifecycleService.cancelOrder(id, closeReason, orderSharedParts);
        return ApiResponse.success();
    }

    /**
     * 订单作废（issue #10182，**仅企业管理员**）。
     *
     * <p>POST /api/admin/orders/{id}/void　Body: {"reason": "..."}</p>
     *
     * <p>作废 = 取消订单 + 作废加工单 / 报工 / 质检 / 返工 / 计件结算等衍生数据（只打作废标记，不删除）。
     * 真正的管理员校验在 {@code OrderVoidService}（{@code AdminGate.hasAllAdminPermissionCodes}）；
     * 这里再挂 {@code order:manage} 是常规端点授权（管理员走通配）。</p>
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})
    @TenantOwnedResource("order")
    @AuditLog(action = "void", resourceType = "order")
    @PostMapping("/{id:[0-9a-fA-F-]+}/void")
    public ApiResponse<Void> voidOrder(@PathVariable String id,
                                       @RequestBody(required = false) Map<String, String> body) {
        String reason = body != null && body.get("reason") != null ? body.get("reason") : null;
        log.info("订单作废: orderId={}, reason={}", id, reason);
        orderVoidService.voidOrder(id, reason, TenantContext.getTenantId(), currentUserId());
        return ApiResponse.success();
    }

    /**
     * 添加订单备注
     *
     * POST /api/admin/orders/{id}/remark
     * Body: { "content": "备注内容" }
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})  // issue #5246：写备注是写
    @AuditLog(action = "add_remark", resourceType = "order")
    @PostMapping("/{id:[0-9a-fA-F-]+}/remark")
    public ApiResponse<Void> addRemark(
            @PathVariable String id,
            @RequestBody java.util.Map<String, String> body) {
        String content = (body != null && body.containsKey("content")) ? body.get("content") : null;
        log.info("添加订单备注: orderId={}", id);
        orderEntityWriteService.addRemark(id, content);
        return ApiResponse.success();
    }

    /**
     * 退款
     *
     * PUT /api/admin/orders/{id}/refund
     * body 可选字段：refund_reason（退款原因）、refund_amount（退款金额，缺省=全额）
     */
    @RequirePermission(value = "order:manage", legacy = {"order:refund"})
    @AuditLog(action = "refund", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/refund")
    public ApiResponse<Void> refundOrder(@PathVariable String id,
                                         @RequestBody(required = false) Map<String, Object> body) {
        String refundReason = null;
        BigDecimal refundAmount = null;
        if (body != null) {
            if (body.containsKey("refund_reason")) {
                Object reason = body.get("refund_reason");
                if (reason != null && !reason.toString().isBlank()) {
                    refundReason = reason.toString().trim();
                }
            }
            if (body.containsKey("refund_amount")) {
                Object amount = body.get("refund_amount");
                if (amount != null && !amount.toString().isBlank()) {
                    try {
                        refundAmount = new BigDecimal(amount.toString().trim());
                    } catch (NumberFormatException e) {
                        throw BusinessException.validationError("退款金额格式不正确");
                    }
                }
            }
        }
        log.info("退款: orderId={}, refundAmount={}, refundReason={}", id, refundAmount, refundReason);
        orderLifecycleService.refundOrder(id, refundAmount, refundReason);
        return ApiResponse.success();
    }

    /**
     * 获取订单跟进状态
     *
     * GET /api/admin/orders/{id}/follow-status
     */
    @RequirePermission(value = "order:view", legacy = {"order:list"})
    @GetMapping("/{id:[0-9a-fA-F-]+}/follow-status")
    public ApiResponse<FollowStatusResponse> getFollowStatus(@PathVariable String id) {
        log.info("获取订单跟进状态: orderId={}", id);
        FollowStatusResponse response = orderEntityWriteService.getFollowStatus(id);
        return ApiResponse.success(response);
    }

    /**
     * 更新跟进状态
     *
     * PUT /api/admin/orders/{id}/follow-status
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})  // issue #5246：改跟进状态是写（其 GET 仍是 order:list）
    @TenantOwnedResource("order")
    @AuditLog(action = "update_follow_status", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/follow-status")
    public ApiResponse<Void> updateFollowStatus(
            @PathVariable String id,
            @Valid @RequestBody FollowStatusUpdateRequest request) {
        log.info("更新跟进状态: orderId={}, followStatus={}", id, request.getFollowStatus());
        orderEntityWriteService.updateFollowStatus(id, request.getFollowStatus());
        return ApiResponse.success();
    }

    /**
     * 更新订单级**加急标记 / 客户要求到货日**（V120，issue #5177）。
     *
     * <p>PUT /api/admin/orders/{id}/urgency</p>
     *
     * <p>权限复用 {@code order:list}（与订单其它写面 {@code follow-status} / {@code remark}
     * 同码，不新造权限点 —— 新权限点需要配角色/种子数据，本单不含权限模型变更）。</p>
     *
     * <p>🔴 两个字段**各自**遵循「不传 = 不改」；{@code requiredDeliveryDate} 传**空串**才表示
     * 清空（见 {@link OrderUrgencyUpdateRequest} 的三态语义）。</p>
     */
    // issue #5246 追加单：第 8 个写动作（加急 + 到货日，V120）此前也挂在读码 `order:list` 上
    // —— 与 status/logistics/cancel 同类，一并收口到写码 `order:update`。
    @RequirePermission(value = "order:manage", legacy = {"order:update"})
    @AuditLog(action = "update_urgency", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/urgency")
    public ApiResponse<Void> updateUrgency(
            @PathVariable String id,
            @RequestBody OrderUrgencyUpdateRequest request) {
        log.info("更新订单加急/到货日: orderId={}, isUrgent={}, requiredDeliveryDate={}",
                id, request.getIsUrgent(), request.getRequiredDeliveryDate());
        orderEntityWriteService.updateUrgency(id, request.getIsUrgent(), request.getIsOutsourced(),
                request.getRequiredDeliveryDate());
        return ApiResponse.success();
    }

    /**
     * 删除订单
     *
     * DELETE /api/admin/orders/{id}
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})  // issue #5246：删除订单是写
    @AuditLog(action = "delete", resourceType = "order")
    @DeleteMapping("/{id:[0-9a-fA-F-]+}")
    public ApiResponse<Void> deleteOrder(@PathVariable String id) {
        log.info("删除订单: id={}", id);
        orderEntityWriteService.deleteOrder(id);
        return ApiResponse.success();
    }

    /**
     * 更新订单物流信息
     *
     * PUT /api/admin/orders/{id}/logistics
     */
    @RequirePermission(value = "order:manage", legacy = {"order:update"})  // issue #5246：改物流是写
    @AuditLog(action = "update_logistics", resourceType = "order")
    @PutMapping("/{id:[0-9a-fA-F-]+}/logistics")
    public ApiResponse<Void> updateLogistics(
            @PathVariable String id,
            @RequestBody java.util.Map<String, String> body) {
        log.info("更新订单物流: orderId={}", id);
        Long tenantId = TenantContext.getTenantId();

        // 检查订单是否存在并校验状态
        // 数据范围（issue #7372）：改单前也要按范围放行 —— 范围外 = 不存在（同一个 404）
        String scopedOwner = com.migao.admin.security.DataScope.ownerFilter(
                roleService.resolveDataScope(currentUserId()), currentUserId());
        OrderDetailResponse orderDetail = orderQueryService.getOrderById(id, scopedOwner);
        String orderStatus = orderDetail.getStatus();
        if (!OrderStatusTransitions.SHIPPED.equals(orderStatus)
                && !OrderStatusTransitions.CONFIRMED.equals(orderStatus)
                && !OrderStatusTransitions.PRODUCING.equals(orderStatus)) {
            throw com.migao.admin.exception.BusinessException.validationError(
                    "仅已确认/生产中/已发货状态可更新物流，当前状态: " + orderStatus);
        }

        String logisticsCompany = body.get("logisticsCompany");
        String trackingNo = body.get("trackingNo");
        String logisticsType = body.get("logisticsType"); // express / logistics（issue #3984，V47）
        // 发货方式（issue #6239，V147）：logistics 物流发货 / none 无需物流。
        // ⇒ 服务端白名单 fail-closed：**非空**取值只许这两个；非法值**显式拒绝、不静默兜底**。
        // ⚠️ 缺席 / 空串**不拒绝**（老客户端根本不发这个键，那是「没这句话」而不是「说了个坏值」）
        //   —— 「非法入参显式拒绝」只覆盖**有缺陷证据的取值**，不覆盖现状被宽容且无害的取值。
        String shippingMethod = body.get("shippingMethod");
        if (org.springframework.util.StringUtils.hasText(shippingMethod)
                && !"logistics".equals(shippingMethod) && !"none".equals(shippingMethod)) {
            throw com.migao.admin.exception.BusinessException.validationError(
                    "无效的发货方式: " + shippingMethod + "（只接受 logistics 物流发货 / none 无需物流）");
        }
        // 发货人（issue #3768）：显式传入优先，否则取当前登录用户姓名兜底
        String providedShipper = body.get("shipperName");
        String shipperName = orderLifecycleService.resolveShipperName(providedShipper);

        // 查询现有物流记录
        java.util.List<OrderLogistics> existing = orderLogisticsService.getByOrderId(id);

        // ── 服务端权威（issue #6239）：发货方式落库 + 「物流发货 ⇒ 运单号必填」在服务端成立 ──
        // 取「本次请求生效后」的运单号（更新 = 显式优先、否则保留原值；新建 = 只有请求值）。
        String storedTrackingNo = existing.isEmpty() ? null : existing.get(0).getTrackingNo();
        String effectiveTrackingNo = trackingNo != null ? trackingNo : storedTrackingNo;
        // 🔴 最小破坏形态（**先量后定**，见 PR body「兼容性判断」）：**仅**当本次请求**显式**给出
        // shippingMethod=logistics **且**生效后的运单号为空时才拒绝。三条被保护的路径：
        //   ① 不发 shippingMethod 的老客户端（含智能体补单号）⇒ 整条规则不触发；
        //   ② 订单详情「编辑物流」弹窗（`components/orders/LogisticsForm.tsx` 的 validate 要求运单号必填，
        //      且回填 `order.logistics.trackingNo`）⇒ 带非空运单号过来，不触发；
        //   ③ 发货页「无需物流」（shippingMethod=none + 空运单号）⇒ 不触发（这正是本单要支持的新形态）。
        // 会改变行为的：**直调 API** 声明「物流发货」却不给运单号 —— 此前被接受（且把运单号置空），
        // 现在 422。它就是把前端那条规则搬到服务端所要挡的唯一形态。
        if ("logistics".equals(shippingMethod)
                && (effectiveTrackingNo == null || effectiveTrackingNo.isBlank())) {
            throw com.migao.admin.exception.BusinessException.validationError(
                    "物流发货必须填写快递单号（shippingMethod=logistics 且运单号为空）");
        }

        if (!existing.isEmpty()) {
            // 更新第一条物流记录
            OrderLogistics logistics = existing.get(0);
            if (logisticsCompany != null) logistics.setLogisticsCompany(logisticsCompany);
            if (trackingNo != null) logistics.setTrackingNo(trackingNo);
            if (logisticsType != null) logistics.setLogisticsType(logisticsType);
            if (shippingMethod != null) logistics.setShippingMethod(shippingMethod);
            // 仅显式传入才覆盖：改运单号/纠错 ≠ 换发货人，也不为存量历史订单猜经手人
            if (org.springframework.util.StringUtils.hasText(providedShipper)) {
                logistics.setShipperName(shipperName);
            }
            // 🔴 首次发货时刻（issue #6276）：与 OrderLogisticsWriter 的更新分支**同一份口径** ——
            // 本行没有首次发货时刻时补上（取值 = 该行自己的 created_at），已有值绝不覆盖。
            // 本路是**第二个**「读-改-写」物流写面：只修 writer 一处，会在本路留下同一个缺口。
            // ⚠️ 必须在 updateById **之前**（否则实体里读到的旧值会把刚补的盖回去）。
            orderLogisticsService.backfillShippedAtIfAbsent(id, tenantId);
            orderLogisticsService.updateById(logistics);
        } else {
            // 创建新的物流记录（issue #7398：建行写面**收敛到** OrderLogisticsWriter 唯一入口）——
            // 并发两次「首次建行」撞 (tenant_id, order_id) 部分唯一索引时收敛为更新，不冒泡成 5xx；
            // 顺带把首次发货时刻写进 shipped_at（与 #6276 口径、与 writer 的 insert 分支同一件事）。
            orderLogisticsService.createLogistics(id, tenantId, logisticsCompany, trackingNo,
                    new OrderLogisticsWriter.ShippingDetails(shipperName,
                            logisticsType != null ? logisticsType : "express", shippingMethod));
        }

        return ApiResponse.success();
    }

    /**
     * 当前登录用户 id（数据范围的判定主体）。
     *
     * <p>⚠️ **只**从服务端安全上下文取（`SecurityUser.userId`）—— 不接受客户端递交的用户/角色；
     * 拿不到（内部服务令牌 / 匿名）⇒ 返回 null ⇒ 范围解析按最宽处理（`DataScope.resolve` 的既有口径）。</p>
     */
    private String currentUserId() {
        var authentication = org.springframework.security.core.context.SecurityContextHolder
                .getContext().getAuthentication();
        if (authentication != null
                && authentication.getPrincipal() instanceof com.migao.admin.security.SecurityUser user) {
            return user.getUserId();
        }
        return null;
    }
}
