package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.*;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.FinanceStatementService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 账单流水对账控制器（issue #10479）。
 *
 * <p>识别与匹配阶段不改订单；只有 {@code POST /statement-lines/finalize} 是最终写入口。</p>
 */
@Slf4j
@RequirePermission("finance:view")
@RestController
@RequestMapping("/api/admin/finance")
@RequiredArgsConstructor
public class FinanceStatementController {

    private final FinanceStatementService statementService;

    @PostMapping("/statement-imports/recognize")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "recognize_statement", resourceType = "finance")
    public ApiResponse<StatementRecognitionResponse> recognize(@Valid @RequestBody StatementRecognizeRequest request) {
        log.info("账单图片识别: channel={}, images={}", request.getChannel(),
                request.getImageUrls() == null ? 0 : request.getImageUrls().size());
        return ApiResponse.success(statementService.recognize(request.getChannel(), request.getImageUrls()));
    }

    @PostMapping("/statement-imports")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "import_statement", resourceType = "finance")
    public ApiResponse<StatementImportResponse> importRows(@Valid @RequestBody StatementImportRequest request) {
        return ApiResponse.success(statementService.importRows(
                TenantContext.getTenantId(), request, currentOperator()));
    }

    @GetMapping("/statement-lines")
    public ApiResponse<PageResponse<StatementLineView>> list(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String channel,
            @RequestParam(required = false) String keyword) {
        return ApiResponse.success(statementService.list(
                TenantContext.getTenantId(), page, size, status, channel, keyword));
    }

    @GetMapping("/statement-lines/order-search")
    public ApiResponse<List<StatementCandidateView>> searchOrders(
            @RequestParam(required = false) String keyword) {
        return ApiResponse.success(statementService.searchOrders(TenantContext.getTenantId(), keyword));
    }

    @PostMapping("/statement-lines/auto-match")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "auto_match_statement", resourceType = "finance")
    public ApiResponse<StatementAutoMatchResponse> autoMatch() {
        return ApiResponse.success(statementService.autoMatch(TenantContext.getTenantId()));
    }

    @PostMapping("/statement-lines/{id}/match")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "manual_match_statement", resourceType = "finance")
    public ApiResponse<StatementActionResponse> manualMatch(@PathVariable String id,
                                                             @Valid @RequestBody StatementManualMatchRequest request) {
        return ApiResponse.success(new StatementActionResponse(statementService.manualMatch(
                TenantContext.getTenantId(), id, request, currentOperator())));
    }

    @PostMapping("/statement-lines/{id}/unmatch")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "unmatch_statement", resourceType = "finance")
    public ApiResponse<StatementActionResponse> unmatch(@PathVariable String id) {
        return ApiResponse.success(new StatementActionResponse(
                statementService.unmatch(TenantContext.getTenantId(), id)));
    }

    @PostMapping("/statement-lines/{id}/ignore")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "ignore_statement", resourceType = "finance")
    public ApiResponse<StatementActionResponse> ignore(@PathVariable String id) {
        return ApiResponse.success(new StatementActionResponse(
                statementService.ignore(TenantContext.getTenantId(), id)));
    }

    @PostMapping("/statement-lines/finalize")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "finalize_statement", resourceType = "finance")
    public ApiResponse<StatementFinalizeResponse> finalizeReconciliation(
            @Valid @RequestBody StatementFinalizeRequest request) {
        return ApiResponse.success(statementService.finalizeReconciliation(
                TenantContext.getTenantId(), request, currentOperator()));
    }

    private String currentOperator() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser user) {
            return user.getUsername();
        }
        return "系统";
    }
}
