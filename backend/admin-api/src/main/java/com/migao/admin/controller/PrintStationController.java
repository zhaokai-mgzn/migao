package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.print.PrintStationDtos.CreateJobRequest;
import com.migao.admin.dto.print.PrintStationDtos.PairCodeResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationJobView;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.PrintStationJobService;
import com.migao.admin.service.PrintStationService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 生意管家打印站 · 管理面（issue #9871；设计 docs/design/print-station.md）。
 *
 * <ul>
 *   <li>{@code POST /api/admin/print-stations/pair-codes} —— 生成一次性配对码（10 分钟）</li>
 *   <li>{@code GET  /api/admin/print-stations} —— 本租户打印站列表（含在线态 + 本机打印机）</li>
 *   <li>{@code DELETE /api/admin/print-stations/{id}} —— 撤销（软删 + 断开长连接）</li>
 *   <li>{@code POST /api/admin/print-stations/jobs} —— 发起打印（打印站离线 ⇒ 409，不排队）</li>
 *   <li>{@code GET  /api/admin/print-stations/jobs} —— 本租户打印任务列表</li>
 * </ul>
 *
 * <p>权限码统一为 {@code system:manage}（设置面写操作）。租户**只**取自 {@code TenantContext}，
 * 不接受请求参数传入。</p>
 */
@RestController
@RequestMapping("/api/admin/print-stations")
@RequiredArgsConstructor
@RequirePermission("system:manage")
public class PrintStationController {

    private final PrintStationService printStationService;
    private final PrintStationJobService printStationJobService;

    @PostMapping("/pair-codes")
    public ApiResponse<PairCodeResponse> createPairCode() {
        return ApiResponse.success(printStationService.createPairCode(TenantContext.getTenantId(), currentUserId()));
    }

    @GetMapping
    public ApiResponse<List<PrintStationView>> list() {
        return ApiResponse.success(printStationService.list(TenantContext.getTenantId()));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> revoke(@PathVariable("id") Long id) {
        printStationService.revoke(TenantContext.getTenantId(), id);
        return ApiResponse.success();
    }

    @PostMapping("/jobs")
    public ApiResponse<PrintStationJobView> createJob(@RequestBody CreateJobRequest request) {
        return ApiResponse.success(
                printStationJobService.createJob(TenantContext.getTenantId(), currentUserId(), request));
    }

    @GetMapping("/jobs")
    public ApiResponse<List<PrintStationJobView>> listJobs(
            @RequestParam(value = "stationId", required = false) Long stationId,
            @RequestParam(value = "limit", required = false) Integer limit) {
        return ApiResponse.success(
                printStationJobService.list(TenantContext.getTenantId(), stationId, limit));
    }

    /** 当前操作人 id（只从服务端安全上下文取）。 */
    private String currentUserId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof SecurityUser user) {
            return user.getUserId();
        }
        return null;
    }
}
