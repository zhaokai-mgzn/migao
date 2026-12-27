package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrintDefault;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.service.PrintStationService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 打印站工作台的租户内只读面（issue #10665）。
 *
 * <p>终端（企业员工登录态）与 admin-web 打印预览要能「看到本租户有哪些打印站、某站的默认出纸」，
 * 但这两类调用方不一定有 {@code system:manage}。⇒ 本控制器**有意不挂 @RequirePermission**，
 * 只做只读且严格按 {@code TenantContext} 隔离；管理面（配对码 / 撤销 / 下发）仍在
 * {@link PrintStationController}，权限码不变。</p>
 *
 * <p>安全边界：{@code /api/admin/**} 仍由 SecurityConfig 的管理面身份闸拦截 B 端顾客与工人角色；
 * 本控制器只回「本站打印机清单 + 默认出纸映射」，不返回设备 token / 配对码 / 任务。</p>
 */
@RestController
@RequestMapping("/api/admin/print-stations/team")
@RequiredArgsConstructor
public class PrintStationTeamController {

    private final PrintStationService printStationService;

    /** 本租户所有未撤销打印站（含在线态、版本、已上报打印机）。 */
    @GetMapping
    public ApiResponse<List<PrintStationView>> list() {
        return ApiResponse.success(printStationService.list(TenantContext.getTenantId()));
    }

    /** 某个打印站的站点级默认出纸映射（只读；打印预览在无浏览器记忆时使用）。 */
    @GetMapping("/{stationId}/defaults")
    public ApiResponse<List<PrintDefault>> defaults(@PathVariable("stationId") Long stationId) {
        return ApiResponse.success(
                printStationService.defaultsForTenant(TenantContext.getTenantId(), stationId));
    }
}
