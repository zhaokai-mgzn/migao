package com.migao.admin.controller.agent;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.OrderDetailResponse;
import com.migao.admin.dto.OrderFunnelResponse;
import com.migao.admin.dto.OrderFunnelThresholds;
import com.migao.admin.dto.OrderSessionStageResponse;
import com.migao.admin.dto.OrderListResponse;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.dto.agent.AgentOrderCreateRequest;
import com.migao.admin.dto.agent.AgentOrderResolveResponse;
import com.migao.admin.dto.agent.AgentOrderUpdateRequest;
import com.migao.admin.dto.agent.OrderFunnelEnabledRequest;
import com.migao.admin.dto.agent.OrderFunnelGatesRequest;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.security.PermissionInterceptor;
import com.migao.admin.service.ClientRequestIdService;
import com.migao.admin.service.OrderAgentFacade;
import com.migao.admin.service.OrderCreationService;
import com.migao.admin.service.OrderFunnelService;
import com.migao.admin.service.OrderSessionEventService;
import com.migao.admin.service.OrderQueryService;
import com.migao.admin.service.OrderSharedParts;
import com.migao.admin.service.OrderStatusTransitions;
import com.migao.admin.security.RequirePermission;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * Agent 专用订单管理控制器。
 * 与表单 API (/api/admin/orders) 的关键差异：
 * - ID 可传 UUID 或订单号（ORD-xxx），服务端自动解析
 * - 统一 PATCH 端点（一个接口覆盖 status/logistics/payment/cancel/refund）
 * - 提供订单号→UUID 解析端点
 *
 * <p>类级 {@code @RequirePermission(value = "order:view", legacy = {"order:list"})} 覆盖全部 action；**退款**是唯一的例外：
 * 它额外要求 {@code order:refund}（见 {@link #updateOrder}），与表单路径
 * {@code OrderController} 的退款路由同码。</p>
 *
 * <p>issue #5246 追加单（读写拆码）：上面那段**只对读面成立**了 —— 本类两个写端点改用方法级写码
 * （{@code POST} = {@code order:create}、{@code PATCH /{id}} = {@code order:update}，
 * 方法级优先于类级，见 {@link PermissionInterceptor#resolveRequirePermission}），
 * 类级 {@code order:list} 从此**只覆盖两个 GET**（{@code /resolve}、{@code /mine}）。
 * 保留类级而不是逐端点标注，是为了让「本类新增的读端点」仍默认吃读码、不会静默变成无码放行。
 * {@code PATCH} 里的 {@code order:refund} 复检**原样保留**（退款是 update 之上的额外要求，
 * 与表单路径 {@code OrderController} 的 {@code /{id}/refund} 同口径）。</p>
 */
@Slf4j
@RequirePermission(value = "order:view", legacy = {"order:list"})
@RestController
@RequestMapping("/api/admin/agent/orders")
@RequiredArgsConstructor
public class AgentOrderController {

    /**
     * 来源会话请求头（V228，issue #9690，父单 #9682）：ai-agent 的 {@code order_create} 工具注入
     * {@code context.session_id}，服务端据此写 {@code orders.source='ai'} + {@code source_session_id}。
     * 缺省（老客户端 / 人工调用）⇒ 不归因（NULL = 未采集）。
     */
    public static final String SOURCE_SESSION_HEADER = "X-Source-Session-Id";

    /**
     * 建单 / 改单共用的<b>共享部件</b>（明细装配 / 取价 / 总额 / 库存前置 / 批次台账访问器）的唯一实现点。
     *
     * <p>issue #8681（P2-1e 第八批）：门面的 {@code createOrderForAgent} / {@code updateOrderForAgent}
     * 两个转发都退休了 ⇒ 本类<b>不再经门面调用任何业务入口</b>；这个字段只剩一个用途 —— 作为两个实现点入口的
     * <b>第三参</b>传过去（与 {@code createOrder(request, tenantId, orderSharedParts)} 同一条既有口径，
     * 不重搭第二份共享部件）。</p>
     */
    private final OrderSharedParts orderSharedParts;
    /**
     * 建单的**实现点**（issue #8681，P2-1e 第八批）：{@code POST /agent/orders} 直接依赖
     * {@code OrderCreationService}（幂等键 claim/complete/discard/replay 与事务边界都在它那一侧），
     * 不再绕门面。
     */
    private final OrderCreationService orderCreationService;
    /**
     * 改单的**实现点**（issue #8681，P2-1e 第八批）：{@code PATCH /agent/orders/{id}} 的 action 路由
     * （status / logistics / payment / cancel / refund）整体搬到 {@link OrderAgentFacade}。
     */
    private final OrderAgentFacade orderAgentFacade;
    /**
     * 单号/UUID 解析的**实现点**（issue #8681，P2-1e）：{@code GET /agent/orders/resolve} 直接依赖
     * {@code OrderQueryService}，不再绕门面（门面的同名转发方法已删除）。
     */
    private final OrderQueryService orderQueryService;
    private final com.migao.admin.mapper.UserMapper userMapper;
    /**
     * 权限判定复用点（issue #4148）：统一 PATCH 里的 action 级权限复检。
     * 不在此类另写授权逻辑 —— 见 {@link PermissionInterceptor#requirePermission(String)}。
     */
    private final PermissionInterceptor permissionInterceptor;
    /** 下单漏斗只读聚合（issue #9692，父单 #9682）：GET /funnel。 */
    private final OrderFunnelService orderFunnelService;
    /** 订单会话事件（V230，issue #9710）：建单成功落 created 事件（best-effort）。 */
    private final OrderSessionEventService orderSessionEventService;

    /**
     * Agent 专用创建订单。
     * POST /api/admin/agent/orders
     *
     * <p>`@Valid`（issue #3622，收敛于 #4089）：请求类型 {@link AgentOrderCreateRequest} 是表单路径
     * {@code OrderCreateRequest} 的**子类型**（只多一个幂等键），故两条路径共用同一组 Bean Validation
     * 约束与同一条文案 —— 这里是真的执行点，Service 不再手工 {@code new} 一个 DTO 再判一遍
     * （那正是「校验双写」）。校验失败由 {@code GlobalExceptionHandler} 统一返回 422
     * VALIDATION_ERROR（与表单路径 `/api/admin/orders` 同口径）。</p>
     *
     * <p>幂等键（issue #4037）：请求头 {@code X-Client-Request-Id} 透传到
     * {@link AgentOrderCreateRequest#getClientRequestId()}，由
     * {@code OrderCreationService#createOrderForAgent} 做 (tenantId, 键) 去重与结果回放。
     * **缺省不报错**（向后兼容未升级的调用方，走原路径）。</p>
     */
    @PostMapping
    @RequirePermission(value = "order:manage", legacy = {"order:create"})  // issue #5246：建单写码（覆盖类级读码）
    public ApiResponse<OrderDetailResponse> createOrder(
            @Valid @RequestBody AgentOrderCreateRequest request,
            @RequestHeader(value = ClientRequestIdService.HEADER, required = false) String clientRequestId,
            @RequestHeader(value = SOURCE_SESSION_HEADER, required = false) String sourceSessionId) {
        Long tenantId = TenantContext.getTenantId();
        // C 端数据隔离：绑定当前真实用户（ServiceTokenFilter 从 X-User-Id 透传）
        request.setUserId(currentUserId());
        // 幂等键只认请求头（DTO 上 @JsonIgnore ⇒ body 里的同名字段被忽略，无法伪造）
        request.setClientRequestId(clientRequestId);
        log.info("[Agent] 创建订单: customer={}, items={}, tenantId={}, userId={}, clientRequestId={}",
                request.getCustomerName(),
                request.getItems() != null ? request.getItems().size() : 0, tenantId,
                request.getUserId(), clientRequestId);
        try {
            OrderDetailResponse result = orderCreationService.createOrderForAgent(request, tenantId, orderSharedParts,
                    sourceSessionId);
            // 会话事件（V230，issue #9710）：无会话头（B 端/后台）不记，有会话才落 created。
            orderSessionEventService.record(tenantId, sourceSessionId, "created", result.getOrderNo());
            return ApiResponse.success(result);
        } catch (Exception e) {
            log.warn("[Agent] 创建订单失败: {}", e.getMessage());
            throw e;
        }
    }

    /**
     * Agent 专用统一订单更新。
     * PATCH /api/admin/agent/orders/{id}
     * id 可为 UUID 或订单号（ORD-xxx），服务端自动解析。
     *
     * <p><b>action 级权限复检（issue #4148）</b>：本入口覆盖 status/logistics/payment/cancel/<b>refund</b>
     * 五个 action。issue #5246 起本端点的**门槛码**是写码 {@code order:update}（不再是读码
     * {@code order:list}），但「能改单」**不等于**「能退款」 ⇒ 不复检就等于「持有 order:update 的
     * 商户员工可借生意管家退款」，与表单路径 {@code OrderController} 的 {@code order:refund} 口径不一致。
     * 判据与注解**同一处**（{@link PermissionInterceptor#requirePermission(String)}）：
     * 旁路角色（平台管理员/内部服务）、{@code *} 通配、取码来源逐条一致；其余 action 不收窄。</p>
     */
    @PatchMapping("/{id}")
    @RequirePermission(value = "order:manage", legacy = {"order:update"})  // issue #5246：改单写码；退款在其上**额外**复检 order:refund
    public ApiResponse<OrderDetailResponse> updateOrder(@PathVariable String id,
                                                         @RequestBody AgentOrderUpdateRequest request) {
        if ("refund".equals(request.getAction())) {
            permissionInterceptor.requirePermission("order:manage", new String[]{"order:refund"});
        }
        Long tenantId = TenantContext.getTenantId();
        log.info("[Agent] 更新订单: id={}, action={}, tenantId={}", id, request.getAction(), tenantId);
        try {
            OrderDetailResponse result = (OrderDetailResponse)
                    orderAgentFacade.updateOrderForAgent(id, request, tenantId);
            // 取消链路落 cancelled 事件（V230，issue #9712 第二写点）：这里在**门面事务返回之后**，
            // 订单已提交 ⇒ 事件不会先于事实落库。归因与「无会话不记」由事件服务单点负责。
            if (isCancellation(request)) {
                orderSessionEventService.recordCancellation(tenantId, result.getId(), result.getOrderNo());
            }
            return ApiResponse.success(result);
        } catch (Exception e) {
            log.warn("[Agent] 更新订单失败: id={}, error={}", id, e.getMessage());
            throw e;
        }
    }

    /**
     * 是否**取消链路**：显式 {@code cancel}，或 {@code update_status} 的目标状态是 cancelled
     * —— 后者在 {@code OrderLifecycleService.updateOrderStatus} 里同样路由到取消实现点。
     */
    private static boolean isCancellation(AgentOrderUpdateRequest request) {
        return "cancel".equals(request.getAction())
                || ("update_status".equals(request.getAction())
                    && OrderStatusTransitions.CANCELLED.equals(request.getStatus()));
    }

    /**
     * 解析订单号/UUID/关键词 → 订单摘要。
     * GET /api/admin/agent/orders/resolve?keyword=ORD-xxx
     */
    @GetMapping("/resolve")
    public ApiResponse<AgentOrderResolveResponse> resolveOrder(@RequestParam String keyword) {
        Long tenantId = TenantContext.getTenantId();
        log.info("[Agent] 解析订单: keyword={}, tenantId={}", keyword, tenantId);
        try {
            AgentOrderResolveResponse result = orderQueryService.resolveOrderId(keyword, tenantId);
            return ApiResponse.success(result);
        } catch (Exception e) {
            log.warn("[Agent] 解析订单失败: keyword={}, error={}", keyword, e.getMessage());
            throw e;
        }
    }

    /**
     * C 端（米宝/customer 角色）"我的订单"查询。
     * GET /api/admin/agent/orders/mine?page=1&size=10&status=shipped
     *
     * 数据隔离强制点：无论调用方传什么筛选参数，都强制按当前登录用户（X-User-Id
     * 透传的 SecurityUser.userId）过滤，用户只能看到自己的订单。
     * 缺省 userId（内部服务占位）时直接拒绝，避免跨用户数据泄露。
     */
    @GetMapping("/mine")
    public ApiResponse<PageResponse<OrderListResponse>> getMyOrders(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "10") long size,
            @RequestParam(required = false) String status) {
        Long tenantId = TenantContext.getTenantId();
        String userId = currentUserId();
        if (userId == null || userId.isBlank() || "internal-service".equals(userId)) {
            log.warn("[Agent] 拒绝 C 端订单查询: 缺少真实用户标识 tenantId={}", tenantId);
            throw com.migao.admin.exception.BusinessException.authFailed("缺少用户标识，无法查询订单");
        }
        log.info("[Agent] 查询我的订单: userId={}, page={}, size={}, status={}, tenantId={}",
                userId, page, size, status, tenantId);
        // 取当前用户已绑定手机号（用于名下商户代录订单的 phone 兜底；未绑定则仅 user_id 匹配）
        String userPhone = null;
        try {
            com.migao.admin.entity.User currentUser = userMapper.selectById(userId);
            if (currentUser != null && org.springframework.util.StringUtils.hasText(currentUser.getPhone())) {
                userPhone = currentUser.getPhone();
            }
        } catch (Exception e) {
            log.warn("[Agent] 查询当前用户手机号失败（不影响 user_id 直配查询）: userId={}", userId);
        }
        // 强制用户隔离 + 仅允许状态筛选（不允许 keyword/receiver 等模糊条件，避免跨用户试探）；
        // phone 兜底仅作用于 user_id IS NULL 且 customer_phone=本人绑定号的订单（商户代录/历史订单）
        // issue #8681（P2-1e 第二批）：门面的同名转发已退休 ⇒ 直连实现点（参数/响应逐字不变）。
        PageResponse<OrderListResponse> result = orderQueryService.getMyOrderPage(
                page, size, status, tenantId, userId, userPhone);
        return ApiResponse.success(result);
    }

    /**
     * 下单漏斗读数（issue #9692，父单 #9682）。
     *
     * <p>GET /api/admin/agent/orders/funnel?days=7 —— 只读；类级 {@code order:list} 覆盖。
     * 只覆盖已有数据的段（会话 → AI 建单 → 支付 + 人工介入 + 未归因）；意图/槽位/选品段
     * 需要先埋点，不在本端点里假装有。</p>
     */
    @GetMapping("/funnel")
    public ApiResponse<OrderFunnelResponse> funnel(
            @RequestParam(value = "days", required = false) Integer days) {
        return ApiResponse.success(orderFunnelService.funnel(TenantContext.getTenantId(), days));
    }

    /**
     * 每会话阶段（issue #9708，父单 #9682）：只读推导。
     *
     * <p>GET /api/admin/agent/orders/funnel/sessions?days=7&amp;limit=50 —— 类级 {@code order:list}。
     * `stage` = paid / created / human / ai_replied / arrived（取最远到达；人工介入另给布尔位）。</p>
     */
    @GetMapping("/funnel/sessions")
    public ApiResponse<List<OrderSessionStageResponse>> funnelSessions(
            @RequestParam(value = "days", required = false) Integer days,
            @RequestParam(value = "limit", required = false) Integer limit) {
        return ApiResponse.success(
                orderFunnelService.sessions(TenantContext.getTenantId(), days, limit));
    }

    /**
     * 保存开闸门槛（issue #9700，父单 #9682）。
     *
     * <p>PUT /api/admin/agent/orders/funnel/gates —— 方法级 {@code system:manage} 覆盖类级
     * {@code order:list}：门槛是**企业设置**，不是看订单的读权限。</p>
     *
     * <p>🔴 刻意**不用** {@code @Valid}：本端点没有 {@code {id}}（写的是当前租户自己的配置），
     * 不适用 {@code @TenantOwnedResource} 的「按 id 先做归属认定」；范围校验在
     * {@link OrderFunnelService#updateThresholds} 里手工做（非法值仍 422），
     * 由 {@code TenantOwnedWriteEndpointGuardTest} 的面（只收 {@code @Valid}）不会误伤。</p>
     */
    @AuditLog(action = "update_ordering_gates", resourceType = "settings")
    @PutMapping("/funnel/gates")
    @RequirePermission("system:manage")
    public ApiResponse<OrderFunnelThresholds> updateFunnelGates(
            @RequestBody OrderFunnelGatesRequest request) {
        return ApiResponse.success(
                orderFunnelService.updateThresholds(TenantContext.getTenantId(), request));
    }

    /**
     * 开闸 / 关闸（issue #9702，父单 #9682）。
     *
     * <p>PUT /api/admin/agent/orders/funnel/enabled —— `{enabled:true}` 需三条门槛全达标
     * （服务端当场重算，未达标 422 并逐条说明）；`{enabled:false}` 随时可。
     * 本轮只落决策/审计状态，`order_create` 行为不变。</p>
     */
    @AuditLog(action = "update_ai_ordering_enabled", resourceType = "settings")
    @PutMapping("/funnel/enabled")
    @RequirePermission("system:manage")
    public ApiResponse<OrderFunnelThresholds> updateFunnelEnabled(
            @RequestBody OrderFunnelEnabledRequest request) {
        return ApiResponse.success(
                orderFunnelService.updateEnabled(TenantContext.getTenantId(), request));
    }

    /** 从 SecurityContext 提取当前真实用户 ID（ServiceTokenFilter 已透传 X-User-Id） */
    private String currentUserId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof SecurityUser securityUser) {
            return securityUser.getUserId();
        }
        return null;
    }
}
