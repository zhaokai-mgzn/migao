package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.dto.kf.KfSessionMessageView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.kf.KfSessionAdminService;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 在线接待工作台的「AI 接待中」会话（issue #9414）。
 *
 * <p>三个端点都只读/接管，权限与人工会话列表同域（{@code agent:session}）；租户一律来自
 * {@link TenantContext}，**没有** tenantId 参数（否则越权读到的就是别家顾客的真实对话）。</p>
 */
@RestController
@RequestMapping("/api/admin/kf/sessions")
@RequiredArgsConstructor
@RequirePermission("agent:session")
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfSessionAdminController {

    private final KfSessionAdminService service;

    /** AI 接待中的会话（当前段未结束、且没有等待/进行中的人工会话）。 */
    @GetMapping("/ai")
    public ApiResponse<List<KfAiSessionRow>> aiSessions(@RequestParam(name = "limit", defaultValue = "50") int limit) {
        return ApiResponse.success(service.listAi(TenantContext.getTenantId(), limit));
    }

    /** 只读对话（坐席看 AI 答得对不对）。 */
    @GetMapping("/{sessionId}/messages")
    public ApiResponse<List<KfSessionMessageView>> messages(@PathVariable String sessionId,
                                                            @RequestParam(name = "limit", defaultValue = "100") int limit) {
        return ApiResponse.success(service.messages(TenantContext.getTenantId(), sessionId, limit));
    }

    /** 接管转人工：与顾客自己点「转人工」同一条链路。 */
    /**
     * 交还智能客服（issue #9436）：把会话从「由人工接待」切回「由智能助手接待」。
     *
     * <p>没有这个出口，被切到 state=2 的会话就是**永久哑巴**：企微只在 state 0/1 允许
     * `kf/send_msg`，AI 让位、坐席也发不出去。</p>
     */
    @PostMapping("/{sessionId}/return-to-ai")
    public ApiResponse<Map<String, Object>> returnToAi(@PathVariable String sessionId) {
        return ApiResponse.success(service.returnToAi(TenantContext.getTenantId(), sessionId));
    }

    @PostMapping("/{sessionId}/takeover")
    public ApiResponse<Map<String, String>> takeover(@PathVariable String sessionId) {
        String agentSessionId = service.takeover(TenantContext.getTenantId(), sessionId);
        return ApiResponse.success(Map.of("agentSessionId", agentSessionId));
    }
}
