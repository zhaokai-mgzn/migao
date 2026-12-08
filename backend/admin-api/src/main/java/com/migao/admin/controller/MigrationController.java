package com.migao.admin.controller;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.MigrationReport;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.InventoryImportService;
import com.migao.admin.service.OrderImportService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * 迁移助手 HTTP 入口（issue #9761）：期初库存 / 历史订单的「分析 → 试运行 → 正式导入」。
 *
 * <p>客户迁移仍走既有的 {@code /api/admin/customers/import/*}（#8295），本控制器不复制它 ——
 * 三类资源共用的是**服务层内核**（解析 / 映射 / 报告），不是同一个 URL。</p>
 *
 * <p>权限按资源分开：库存要 {@code inbound:create}（会动库存），订单要 {@code order:create}
 * （会写订单）；预览同样要求写权限 —— 预览会读到 SKU/客户/旧单号，不能给只读角色。</p>
 */
@Slf4j
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/admin/migration")
public class MigrationController {

    private final InventoryImportService inventoryImportService;
    private final OrderImportService orderImportService;

    // ==================== 期初库存 ====================

    /** 上传任意表头 Excel，返回表头/样本/AI + 确定性映射建议；不写库。 */
    @PostMapping("/inventory/analyze")
    @RequirePermission("inbound:create")
    public ApiResponse<MigrationAnalysis> inventoryAnalyze(@RequestParam("file") MultipartFile file) {
        MigrationAnalysis analysis = inventoryImportService.analyze(file);
        log.info("库存迁移分析: headers={}, rows={}, suggestions={}, aiDegraded={}",
                analysis.getHeaders().size(), analysis.getTotalRows(),
                analysis.getSuggestions().size(), analysis.isAiDegraded());
        return ApiResponse.success(analysis);
    }

    /** 试运行：只读校验，绝不建账/动库存。 */
    @PostMapping("/inventory/preview")
    @RequirePermission("inbound:create")
    public ApiResponse<MigrationReport> inventoryPreview(@RequestParam("file") MultipartFile file,
                                                         @RequestParam("mapping") String mapping) {
        MigrationReport report = inventoryImportService.preview(file, mapping);
        log.info("库存迁移试运行: total={}, new={}, error={}, runId={}",
                report.getTotal(), report.getNewCount(), report.getErrorCount(), report.getRunId());
        return ApiResponse.success(report);
    }

    /** 正式导入：全或无建一张期初入库单并过账；同一份文件重跑命中幂等。 */
    @PostMapping("/inventory/commit")
    @RequirePermission("inbound:create")
    public ApiResponse<MigrationReport> inventoryCommit(@RequestParam("file") MultipartFile file,
                                                        @RequestParam("mapping") String mapping) {
        MigrationReport report = inventoryImportService.commit(file, mapping, currentOperator());
        log.info("库存迁移提交: total={}, created={}, skipped={}, failed={}, runId={}",
                report.getTotal(), report.getCreatedCount(), report.getSkippedCount(),
                report.getFailedCount(), report.getRunId());
        return ApiResponse.success(report);
    }

    // ==================== 历史订单 ====================

    /** 上传任意表头 Excel，返回表头/样本/AI + 确定性映射建议；不写库。 */
    @PostMapping("/orders/analyze")
    @RequirePermission("order:create")
    public ApiResponse<MigrationAnalysis> orderAnalyze(@RequestParam("file") MultipartFile file) {
        MigrationAnalysis analysis = orderImportService.analyze(file);
        log.info("订单迁移分析: headers={}, rows={}, suggestions={}, aiDegraded={}",
                analysis.getHeaders().size(), analysis.getTotalRows(),
                analysis.getSuggestions().size(), analysis.isAiDegraded());
        return ApiResponse.success(analysis);
    }

    /** 试运行：只读校验，绝不写订单/动库存。 */
    @PostMapping("/orders/preview")
    @RequirePermission("order:create")
    public ApiResponse<MigrationReport> orderPreview(@RequestParam("file") MultipartFile file,
                                                     @RequestParam("mapping") String mapping) {
        MigrationReport report = orderImportService.preview(file, mapping);
        log.info("订单迁移试运行: total={}, new={}, skip={}, error={}",
                report.getTotal(), report.getNewCount(), report.getSkipCount(), report.getErrorCount());
        return ApiResponse.success(report);
    }

    /** 正式导入：逐单幂等写入历史订单（已完成、来源=迁移；不扣库存、不进生产）。 */
    @PostMapping("/orders/commit")
    @RequirePermission("order:create")
    public ApiResponse<MigrationReport> orderCommit(@RequestParam("file") MultipartFile file,
                                                    @RequestParam("mapping") String mapping) {
        MigrationReport report = orderImportService.commit(file, mapping);
        log.info("订单迁移提交: total={}, created={}, skipped={}, failed={}",
                report.getTotal(), report.getCreatedCount(), report.getSkippedCount(), report.getFailedCount());
        return ApiResponse.success(report);
    }

    /** 操作人：登录用户名（手机号）；无认证上下文 = system（同 InboundOrderController 口径）。 */
    private static String currentOperator() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser securityUser) {
            return StringUtils.hasText(securityUser.getUsername())
                    ? securityUser.getUsername() : securityUser.getUserId();
        }
        return "system";
    }
}
