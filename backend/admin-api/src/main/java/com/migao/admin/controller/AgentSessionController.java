package com.migao.admin.controller;

import com.migao.admin.dto.*;
import com.migao.admin.entity.AgentMessage;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.config.TenantContext;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.AgentSeatService;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.kf.KfCustomerBindingService;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 客服工作台会话管理控制器
 * 提供会话列表查询、详情、分配、结束、监控等管理接口
 *
 * 前端对齐：agentSessionApi (frontend/admin-web/src/lib/api.ts)
 * - GET    /api/admin/agent-sessions             → getSessions
 * - GET    /api/admin/agent-sessions/monitor      → getMonitorStats
 * - GET    /api/admin/agent-sessions/{id}         → getSession
 * - POST   /api/admin/agent-sessions/{id}/assign  → assignSession
 * - POST   /api/admin/agent-sessions/{id}/end     → endSession
 */
@Slf4j
@RequirePermission(value = "agent:session:view", legacy = {"agent:session"})
@RestController
@RequestMapping("/api/admin/agent-sessions")
@RequiredArgsConstructor
public class AgentSessionController {

    private final AgentSessionService agentSessionService;
    private final AgentSeatService agentSeatService;

    /** 顾客档案绑定（issue #9574）；微信客服未启用时为 null。 */
    @Autowired(required = false)
    private KfCustomerBindingService kfCustomerBindingService;

    /**
     * 分页查询客服工作台会话列表
     *
     * GET /api/admin/agent-sessions?page=1&size=20&status=waiting&employeeId=xxx&keyword=xxx
     */
    @GetMapping
    public ApiResponse<PageResponse<AgentSessionListResponse>> getSessions(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String employeeId,
            @RequestParam(required = false) String keyword) {
        log.info("查询客服会话列表: page={}, size={}, status={}, employeeId={}, keyword={}", page, size, status, employeeId, keyword);
        Long tenantId = TenantContext.getTenantId();
        PageResponse<AgentSessionListResponse> result = agentSessionService.getSessionPage(page, size, status, employeeId, keyword, tenantId);
        return ApiResponse.success(result);
    }

    /**
     * 获取监控面板数据（在线员工数、活跃会话数、排队数、今日统计）
     * 注意：此路由必须放在 /{id} 之前，避免 Spring 将 "monitor" 当作 id 匹配
     *
     * GET /api/admin/agent-sessions/monitor
     */
    @GetMapping("/monitor")
    public ApiResponse<AgentMonitorResponse> getMonitorStats() {
        Long tenantId = TenantContext.getTenantId();
        log.info("查询监控面板数据: tenantId={}", tenantId);
        AgentMonitorResponse result = agentSessionService.getMonitorStats(tenantId);
        return ApiResponse.success(result);
    }

    /**
     * 当前登录人的坐席（issue #9567）：首次访问按 {@code (tenant_id, user_id)} 懒开通。
     *
     * <p>放在 {@code /{id}} 之前（与 {@code /monitor} 同理），避免被当成会话 id。
     * 权限沿用类级 {@code agent:session} —— 能进工作台的人就是坐席，不额外要管理码；
     * 切自己的值班状态属于自助设置，不涉及跨人写。</p>
     */
    @GetMapping("/me")
    public ApiResponse<AgentSeatView> mySeat() {
        SecurityUser user = currentSecurityUser();
        return ApiResponse.success(
                agentSeatService.ensureSeat(user.getTenantId(), user.getUserId(), user.getDisplayName()));
    }

    /**
     * 切换本人值班状态（online / busy / offline）。
     *
     * <p>**刻意不带 `@Valid`**：本端点没有 `{id}`（只改当前登录人），不适用
     * `@TenantOwnedResource` 的归属前置；载荷校验在 service 内完成（非法状态 ⇒ 422 + 可读文案）。
     * 判据 = `TenantOwnedWriteEndpointGuardTest` 的面只收「写端点 + @Valid 请求体」。</p>
     *
     * <p>权限 = `agent:session:manage`（写码）：RBAC 的 I4 台账「写动作挂读码」只许缩短，
     * 新增自助端点不得走读码 —— 只读坐席本就发不出消息，不能切状态是可接受的行为。</p>
     */
    @PutMapping("/me/status")
    @RequirePermission("agent:session:manage")  // 写动作挂写码（I4 台账只许缩短）
    public ApiResponse<AgentSeatView> updateMyStatus(@RequestBody AgentSeatStatusRequest request) {
        SecurityUser user = currentSecurityUser();
        return ApiResponse.success(agentSeatService.updateStatus(
                user.getTenantId(), user.getUserId(), user.getDisplayName(), request.getStatus()));
    }

    /** 本租户坐席列表（转接选人）。只读，不含手机号等敏感字段。 */
    @GetMapping("/agents")
    public ApiResponse<List<AgentSeatView>> seats() {
        return ApiResponse.success(agentSeatService.listSeats(TenantContext.getTenantId()));
    }

    /**
     * 获取会话详情（含消息列表）
     *
     * GET /api/admin/agent-sessions/{id}
     */
    @GetMapping("/{id}")
    public ApiResponse<AgentSessionDetailResponse> getSession(@PathVariable String id) {
        log.info("查询会话详情: id={}", id);
        AgentSessionDetailResponse detail = agentSessionService.getSessionDetail(id);
        return ApiResponse.success(detail);
    }

    /**
     * 工作台「顾客档案」（issue #9574）：新客户 = 没有客户档案；绑定后 stage=old。
     *
     * GET /api/admin/agent-sessions/{id}/customer
     */
    @GetMapping("/{id}/customer")
    public ApiResponse<AgentSessionCustomerView> getCustomer(@PathVariable String id) {
        return ApiResponse.success(requireCustomerBinding().view(id));
    }

    /** 关联已有客户的候选（手机号精确 / 姓名或手机号模糊）；必须人工确认。 */
    @GetMapping("/{id}/customer/candidates")
    public ApiResponse<List<KfCustomerCandidate>> customerCandidates(
            @PathVariable String id, @RequestParam String keyword) {
        return ApiResponse.success(requireCustomerBinding().candidates(id, keyword));
    }

    /** 关联已有客户档案（写）。 */
    @PostMapping("/{id}/customer/bind")
    @RequirePermission("agent:session:manage")
    public ApiResponse<AgentSessionCustomerView> bindCustomer(
            @PathVariable String id, @RequestBody KfCustomerBindRequest request) {
        log.info("关联客户档案: sessionId={}, customerId={}", id, request.getCustomerId());
        return ApiResponse.success(requireCustomerBinding().bind(id, request.getCustomerId()));
    }

    /** 新建客户档案并绑定（新客户的唯一入口，写）。 */
    @PostMapping("/{id}/customer/create")
    @RequirePermission("agent:session:manage")
    public ApiResponse<AgentSessionCustomerView> createCustomer(
            @PathVariable String id, @RequestBody KfCustomerCreateRequest request) {
        log.info("新建客户档案并绑定: sessionId={}", id);
        return ApiResponse.success(requireCustomerBinding().createAndBind(id, request));
    }

    private KfCustomerBindingService requireCustomerBinding() {
        if (kfCustomerBindingService == null) {
            throw BusinessException.notFound("微信客服");
        }
        return kfCustomerBindingService;
    }

    /**
     * 手动分配会话给客服员工
     *
     * POST /api/admin/agent-sessions/{id}/assign
     *
     * issue #5246 追加单：转接是**写** ⇒ 方法级 agent:session:manage 覆盖类级读码 agent:session
     * （解析顺序 = 方法级优先，见 PermissionInterceptor.resolveRequirePermission）。
     * 原形态下「能看会话监控」=「能替客服转接」，客服岗位靠一个读码就拿到了操作权。
     */
    @PostMapping("/{id}/assign")
    @RequirePermission("agent:session:manage")
    public ApiResponse<Void> assignSession(
            @PathVariable String id,
            @Valid @RequestBody AgentSessionAssignRequest request) {
        log.info("分配会话: sessionId={}, employeeId={}", id, request.getEmployeeId());
        agentSessionService.assignSession(id, request.getEmployeeId());
        return ApiResponse.success();
    }

    /**
     * 结束会话
     *
     * POST /api/admin/agent-sessions/{id}/end
     */
    @PostMapping("/{id}/end")
    @RequirePermission("agent:session:manage")  // issue #5246：结束会话是写
    public ApiResponse<Void> endSession(@PathVariable String id,
                                        @RequestBody(required = false) AgentSessionEndRequest request) {
        String reason = request == null ? null : request.getReason();
        log.info("结束会话: sessionId={}, reason={}", id, reason);
        agentSessionService.endSession(id, reason);
        return ApiResponse.success();
    }

    /**
     * 转人工创建会话（AI 客服 → 人工客服桥接）
     *
     * 由 ai-agent-service 的 human_handoff 工具调用（service token 或管理员）。
     * POST /api/admin/agent-sessions
     */
    @PostMapping
    public ApiResponse<AgentSessionDetailResponse> createSessionForHandoff(
            @Valid @RequestBody AgentSessionCreateRequest request) {
        Long tenantId = TenantContext.getTenantId();
        log.info("转人工创建会话: aiSessionId={}, customerId={}, tenantId={}, aiContextTurns={}",
                request.getAiSessionId(), request.getCustomerId(), tenantId,
                request.getAiContextMessages() == null ? 0 : request.getAiContextMessages().size());
        AgentSession session = agentSessionService.createSessionForHandoff(
                request.getAiSessionId(), request.getCustomerId(), tenantId, request.getReason(),
                request.getAiContextSummary(), request.getAiContextMessages());
        AgentSessionDetailResponse detail = agentSessionService.getSessionDetail(session.getId());
        return ApiResponse.success(detail);
    }

    /**
     * 客服发送消息（人工会话）
     *
     * POST /api/admin/agent-sessions/{id}/messages
     */
    @PostMapping("/{id}/messages")
    @RequirePermission("agent:session:manage")  // issue #5246：以客服身份发言是写
    public ApiResponse<AgentMessageResponse> sendMessage(
            @PathVariable String id,
            @Valid @RequestBody AgentMessageSendRequest request) {
        log.info("客服发送消息: sessionId={}, isInternal={}", id, request.getIsInternal());
        // 从 SecurityContext 取当前员工（客服）
        String employeeId = getCurrentOperator();
        AgentMessage msg = agentSessionService.sendMessage(
                id, "agent", employeeId, request.getContent(), request.getIsInternal());
        return ApiResponse.success(buildMessageResponse(msg));
    }

    /** 取当前登录用户（工作台坐席身份的真值来源）。 */
    private SecurityUser currentSecurityUser() {
        var auth = org.springframework.security.core.context.SecurityContextHolder
                .getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser securityUser) {
            return securityUser;
        }
        throw BusinessException.authFailed("请先登录后再使用工作台");
    }

    /** 从 SecurityContext 提取当前操作人信息 */
    private String getCurrentOperator() {
        try {
            var auth = org.springframework.security.core.context.SecurityContextHolder
                    .getContext().getAuthentication();
            if (auth != null && auth.getPrincipal() instanceof com.migao.admin.security.SecurityUser securityUser) {
                return securityUser.getUsername();
            }
        } catch (Exception ignored) {
            // 非 Web 上下文或无认证信息时降级
        }
        return "system";
    }

    private AgentMessageResponse buildMessageResponse(AgentMessage msg) {
        return AgentMessageResponse.builder()
                .id(msg.getId())
                .senderType(msg.getSenderType())
                .senderId(msg.getSenderId())
                .contentType(msg.getContentType())
                .content(msg.getContent())
                .isInternal(msg.getIsInternal())
                .createdAt(msg.getCreatedAt())
                .build();
    }
}
