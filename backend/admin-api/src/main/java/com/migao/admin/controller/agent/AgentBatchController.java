package com.migao.admin.controller.agent;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.agent.AgentBatchCreateRequest;
import com.migao.admin.dto.agent.AgentBatchViews;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AgentBatchService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 批量更新的批次资源（issue #5314 服务端包；冻结契约逐字见 issue #5314 评论 2026-09-24）。
 *
 * <pre>
 * POST /api/admin/agent/batches                  创建批次（= 预演）
 *                                                req  {batchType, items:[{resourceId, field, oldValue, newValue}]}
 *                                                resp {batchId, itemCount, status:"preview"}
 *                                                batchType ∈ product_price | product_status | inventory_stock（#5950）
 * POST /api/admin/agent/batches/{batchId}/execute 执行（同步，保留冻结契约）→ {batchId, status, results:[...]}
 * POST /api/admin/agent/batches/{batchId}/execute-async 后台执行（issue #8283）→ {batchId, status:"executing"}
 * POST /api/admin/agent/batches/{batchId}/revert  撤销（同步，保留冻结契约）→ {batchId, status, results:[...]}
 * POST /api/admin/agent/batches/{batchId}/revert-async  后台撤销（issue #8283）→ {batchId, status:"executing"}
 * GET  /api/admin/agent/batches/{batchId}         查询进度 / 结果 / 可撤销性（异步路径的进度面）
 * </pre>
 *
 * <h2>权限码：与逐条写**同码**，不新开权限面</h2>
 * <p>类级 {@code @RequirePermission(value = "product:manage", legacy = {"product:create"})} —— 与 {@code AgentProductController} 的逐条写
 * 端点（改价 / 上下架 / 改库存）**逐字同码**：批量不是新权限面，是同一件事的多条形态，
 * 能改一条的人才能改一批。⚠️ 契约文本里写的 {@code product:update} 在本仓库**不存在**
 * （全仓零命中）⇒ 照字面落码会让端点在所有角色上永久 403；此处按契约的**意图**
 * （「与逐条写同码」）落码，差异已在 PR body 登记。</p>
 *
 * <p>身份（tenant_id / created_by）一律取自认证上下文
 * （{@code X-Tenant-Id} / {@code X-User-Id} 经 ServiceTokenFilter 透传），**body 伪造不了**。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/agent/batches")
@RequiredArgsConstructor
@RequirePermission(value = "product:manage", legacy = {"product:create"})
public class AgentBatchController {

    private final AgentBatchService batchService;

    /** POST /api/admin/agent/batches —— 创建批次（= 预演，逐条采集 old_value）。 */
    @PostMapping
    public ApiResponse<AgentBatchViews.Batch> create(@Valid @RequestBody AgentBatchCreateRequest request) {
        Long tenantId = TenantContext.getTenantId();
        String userId = currentUserId();
        log.info("[Agent] 创建批量更新批次: type={}, items={}, tenantId={}",
                request.getBatchType(), request.getItems().size(), tenantId);
        return ApiResponse.success(batchService.create(tenantId, userId, request));
    }

    /** POST /api/admin/agent/batches/{batchId}/execute —— 执行（同步；逐条落 status / error）。 */
    @PostMapping("/{batchId}/execute")
    public ApiResponse<AgentBatchViews.Batch> execute(@PathVariable String batchId) {
        return ApiResponse.success(batchService.execute(TenantContext.getTenantId(), batchId));
    }

    /**
     * POST /api/admin/agent/batches/{batchId}/execute-async —— 提交后台执行（issue #8283）。
     *
     * <p>立即返回 {@code status=executing}；进度 / 终态用 {@code GET /{batchId}} 查询。
     * 与同步端点共用同一套 CAS 准入与逐条执行逻辑，区别只在「在哪条线程上跑」。</p>
     */
    @PostMapping("/{batchId}/execute-async")
    public ApiResponse<AgentBatchViews.Batch> executeAsync(@PathVariable String batchId) {
        return ApiResponse.success(batchService.executeAsync(TenantContext.getTenantId(), batchId));
    }

    /** POST /api/admin/agent/batches/{batchId}/revert —— 撤销（同步；逐条还原 old_value）。 */
    @PostMapping("/{batchId}/revert")
    public ApiResponse<AgentBatchViews.Batch> revert(@PathVariable String batchId) {
        return ApiResponse.success(batchService.revert(TenantContext.getTenantId(), batchId));
    }

    /** POST /api/admin/agent/batches/{batchId}/revert-async —— 提交后台撤销（issue #8283）。 */
    @PostMapping("/{batchId}/revert-async")
    public ApiResponse<AgentBatchViews.Batch> revertAsync(@PathVariable String batchId) {
        return ApiResponse.success(batchService.revertAsync(TenantContext.getTenantId(), batchId));
    }

    /** GET /api/admin/agent/batches/{batchId} —— 查询进度 / 结果 / 可撤销性。 */
    @GetMapping("/{batchId}")
    public ApiResponse<AgentBatchViews.Batch> get(@PathVariable String batchId) {
        return ApiResponse.success(batchService.get(TenantContext.getTenantId(), batchId));
    }

    /**
     * 发起人（{@code X-User-Id} 透传后由 ServiceTokenFilter 写入 SecurityUser）。
     *
     * <p>为什么不留空：批次是「谁按下了这一键」的取证面（批量 = 盲签的主要来源）。</p>
     */
    private String currentUserId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof SecurityUser securityUser) {
            return securityUser.getUserId();
        }
        return null;
    }
}