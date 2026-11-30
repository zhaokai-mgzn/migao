package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.KfStatsResponse;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.kf.KfStatsService;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 微信客服运营指标（issue #9376）：工作台顶部 4 个数字的数据源。
 *
 * <p><b>租户只来自登录上下文</b>（{@link TenantContext}），**没有** tenantId 查询参数 ——
 * 指标是聚合读数，一旦允许从 query 取租户，越权读到的不是一条记录而是别家商家的经营全景，
 * 且页面上看不出任何异常。权限与工作台（人工会话列表）同域（{@code agent:session}）。</p>
 */
@RestController
@RequestMapping("/api/admin/kf/stats")
@RequiredArgsConstructor
@RequirePermission("agent:session")
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfStatsController {

    private final KfStatsService service;

    /** 时间窗只允许 1/7/30（其它值由 service 归一为 7）。 */
    @GetMapping
    public ApiResponse<KfStatsResponse> stats(@RequestParam(name = "days", defaultValue = "7") int days) {
        return ApiResponse.success(service.stats(TenantContext.getTenantId(), days));
    }
}