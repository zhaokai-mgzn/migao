package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.MemoryAdminService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 管理端 AI 记忆（issue #9725 F2）：按租户 + 用户查看、删除。
 *
 * <p>权限 = {@code system:manage}（与操作日志同口径：只有管理员能看顾客/员工的记忆画像）。
 * 删除写 {@code audit_logs}（action=delete / resource_type=user_memory），满足「删除写审计」。</p>
 *
 * <p>不提供「按租户全量导出」：记忆是个人画像，管理端按用户抽查/清删即可，避免批量外泄。</p>
 */
@RestController
@RequestMapping("/api/admin/settings/memories")
@RequiredArgsConstructor
public class MemoryAdminController {

    private final MemoryAdminService memoryAdminService;

    /**
     * GET /api/admin/settings/memories?userId=...&agentType=xiaobu
     *
     * @param userId    C 端 = external_userid；B 端 = 员工用户 ID
     * @param agentType 可选；xiaobu（C 端）/ mibao（B 端）
     */
    @GetMapping
    @RequirePermission("system:manage")
    public ApiResponse<List<Map<String, Object>>> list(
            @RequestParam String userId,
            @RequestParam(required = false) String agentType) {
        return ApiResponse.success(
                memoryAdminService.list(TenantContext.getTenantId(), userId, agentType));
    }

    /**
     * GET /api/admin/settings/memories/stats —— 租户级读数（F4）。
     *
     * <p>只回聚合（总量 / 维度分布 / 高频键 Top10），**不含任何记忆值**：读数是页面长期展示面，
     * 带 value 等于把个人画像铺在仪表盘上。</p>
     */
    @GetMapping("/stats")
    @RequirePermission("system:manage")
    public ApiResponse<Map<String, Object>> stats() {
        return ApiResponse.success(memoryAdminService.stats(TenantContext.getTenantId()));
    }

    /** DELETE /api/admin/settings/memories/{id} —— 删除单条并写审计。 */
    @DeleteMapping("/{id}")
    @RequirePermission("system:manage")
    @AuditLog(action = "delete", resourceType = "user_memory")
    public ApiResponse<Map<String, Object>> delete(@PathVariable String id) {
        if (!memoryAdminService.delete(TenantContext.getTenantId(), id)) {
            throw BusinessException.notFound("记忆");
        }
        return ApiResponse.success(Map.of("deleted", true));
    }
}
