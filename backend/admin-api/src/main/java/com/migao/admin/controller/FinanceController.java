package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.*;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.FinanceService;
import com.migao.admin.security.RequirePermission;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * 财务对账控制器
 *
 * 前端对齐：financeApi (frontend/admin-web/src/lib/api.ts)
 * - GET  /api/admin/finance/summary        → getSummary（收支汇总）
 * - GET  /api/admin/finance/transactions   → getTransactions（资金流水）
 * - POST /api/admin/finance/transactions   → createTransaction（手动登记）
 * - GET  /api/admin/finance/reconciliation → getReconciliation（应收对账）
 */
@Slf4j
@RequirePermission("finance:view")
@RestController
@RequestMapping("/api/admin/finance")
@RequiredArgsConstructor
public class FinanceController {

    private final FinanceService financeService;

    /** 客户收款核销（issue #7370 段 3）：现金真值仍只认 finance_transactions，本服务只记核销去向。 */
    private final com.migao.admin.service.ReceiptAllocationService receiptAllocationService;

    /** 订单毛利（issue #7371 段 1）：只读算得出，不落派生列。 */
    private final com.migao.admin.service.OrderMarginService orderMarginService;

    /** 操作人显示名解析（issue #10742）；字段注入不扩构造签名，旧单测缺它时跳过解析。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OperatorNameResolver operatorNameResolver;

    /** 导出频次闸（#10465）：字段注入不扩构造签名（控制器单测 / 切片上下文可能没有它）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.security.ExportRateLimiter exportRateLimiter;

    /** 应收对账后批量确认收款（#10465）。字段注入不扩构造签名（既有控制器单测不受影响）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.ReconciliationConfirmService reconciliationConfirmService;

    // issue #5246 追加单：写面（登记收支流水）用方法级 finance:create 覆盖类级读码 ——
    // PermissionInterceptor 的解析顺序是**方法级优先、其次类级**，故 GET 三个读面仍吃 finance:view，
    // 而记账不再需要把 finance:view 当写权用（原形态：能看账 = 能记账）。
    // 有意**不**新造 finance:update：财务域目前只有「登记流水」这一个写动作，多造一个码没有持有者。

    /**
     * 收支汇总
     *
     * GET /api/admin/finance/summary?startDate=2025-01-01&endDate=2025-12-31
     */
    @GetMapping("/summary")
    public ApiResponse<FinanceSummaryResponse> getSummary(
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate) {
        log.info("查询收支汇总: startDate={}, endDate={}", startDate, endDate);
        Long tenantId = TenantContext.getTenantId();
        FinanceSummaryResponse summary = financeService.getSummary(startDate, endDate, tenantId);
        return ApiResponse.success(summary);
    }

    /**
     * 分页查询资金流水
     *
     * GET /api/admin/finance/transactions?page=1&size=20&type=income&paymentMethod=wechat&keyword=xxx
     */
    @GetMapping("/transactions")
    public ApiResponse<PageResponse<FinanceTransactionListResponse>> getTransactions(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size,
            @RequestParam(required = false) String type,
            @RequestParam(required = false) String paymentMethod,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(required = false) String keyword) {
        log.info("查询资金流水: page={}, size={}, type={}, paymentMethod={}, keyword={}", page, size, type, paymentMethod, keyword);
        Long tenantId = TenantContext.getTenantId();
        PageResponse<FinanceTransactionListResponse> result = financeService.getTransactionPage(
                page, size, type, paymentMethod, status, startDate, endDate, keyword, tenantId);
        enrichOperatorNames(tenantId, result.getItems());
        return ApiResponse.success(result);
    }

    /**
     * 手动登记一笔收支（线下收款/退款）
     *
     * POST /api/admin/finance/transactions
     *
     * issue #5246 追加单：登记流水是**写** ⇒ finance:create（覆盖类级读码 finance:view）。
     */
    @AuditLog(action = "create", resourceType = "finance")
    @PostMapping("/transactions")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    public ApiResponse<FinanceTransactionListResponse> createTransaction(
            @Valid @RequestBody FinanceTransactionCreateRequest request) {
        log.info("登记资金流水: type={}, amount={}, paymentMethod={}", request.getType(), request.getAmount(), request.getPaymentMethod());
        Long tenantId = TenantContext.getTenantId();
        String operator = getCurrentOperator();
        FinanceTransactionListResponse txn = financeService.createTransaction(request, tenantId, operator);
        if (txn != null && txn.getOperator() != null && operatorNameResolver != null) {
            txn.setOperatorName(operatorNameResolver.resolve(tenantId, txn.getOperator()));
        }
        return ApiResponse.success(txn);
    }

    /**
     * 客户收款核销（issue #7370，P0-2 段 3）：把一笔收入流水冲抵到一张或多张订单。
     *
     * <p>两条硬约束都在服务层（纯函数 `ReceiptAllocationPolicy` 判定）：
     * 同一流水 Σ核销 ≤ 流水金额（差额 = 预收 / 待勾对）、同一订单 Σ核销 ≤ 货值 − 退款。</p>
     */
    @AuditLog(action = "allocate_receipt", resourceType = "finance")
    @PostMapping("/receipts/{transactionId}/allocations")
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @com.migao.admin.security.TenantOwnedResource("receiptTransaction")
    public ApiResponse<ReceiptAllocationView> allocateReceipt(
            @PathVariable String transactionId,
            @RequestBody ReceiptAllocationRequest request) {
        String operator = currentOperator();
        return ApiResponse.success(receiptAllocationService.allocate(
                transactionId, request, TenantContext.getTenantId(), operator));
    }

    /**
     * 订单毛利（issue #7371，P0-3 段 1）：收入 − 退款 − **面料成本**。
     *
     * <p>🔴 成本未知（有扣料行缺批次进价）⇒ `grossMargin` / `marginRate` 返回 null、
     * `costKnown=false`，前端显示「成本未知」。**绝不当 0**：那会让毛利率虚高。</p>
     *
     * <p>本段只算面料毛利（`scope` 自述）：加工费与运费尚未计入。</p>
     */
    @GetMapping("/orders/{orderId}/margin")
    public ApiResponse<OrderMarginView> orderMargin(@PathVariable String orderId) {
        return ApiResponse.success(orderMarginService.margin(orderId));
    }

    /** 核销读面：这笔收款已核销多少、还剩多少未核销（预收 / 待勾对）。 */
    @GetMapping("/receipts/{transactionId}/allocations")
    public ApiResponse<ReceiptAllocationView> receiptAllocations(@PathVariable String transactionId) {
        return ApiResponse.success(receiptAllocationService.view(transactionId));
    }

    /**
     * 应收对账（订单维度）
     *
     * GET /api/admin/finance/reconciliation?page=1&size=20&startDate=&endDate=&keyword=
     */
    @GetMapping("/reconciliation")
    public ApiResponse<PageResponse<ReceivableReconciliationResponse>> getReconciliation(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size,
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String creator,
            @RequestParam(required = false) String paymentMethod) {
        log.info("查询应收对账: page={}, size={}, startDate={}, endDate={}, keyword={}, creator={}, paymentMethod={}",
                page, size, startDate, endDate, keyword, creator, paymentMethod);
        Long tenantId = TenantContext.getTenantId();
        PageResponse<ReceivableReconciliationResponse> result = financeService.getReconciliation(
                page, size, startDate, endDate, keyword, creator, paymentMethod, tenantId);
        return ApiResponse.success(result);
    }

    /**
     * 应收对账导出（#10465）：与列表同筛选（下单时间 / 关键词 / 制单人 / 收款方式），
     * 全量导出、不分页；排除已取消 / 已作废；商品摘要一单一行。
     *
     * GET /api/admin/finance/reconciliation/export?startDate=&endDate=&keyword=&creator=&paymentMethod=
     */
    @AuditLog(action = "export", resourceType = "finance")
    @GetMapping("/reconciliation/export")
    public void exportReconciliation(
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String creator,
            @RequestParam(required = false) String paymentMethod,
            HttpServletResponse response) throws IOException {
        Long tenantId = TenantContext.getTenantId();
        log.info("导出应收对账: startDate={}, endDate={}, creator={}, paymentMethod={}, tenantId={}",
                startDate, endDate, creator, paymentMethod, tenantId);
        if (exportRateLimiter != null) {
            exportRateLimiter.acquire(tenantId, "finance-reconciliation");
        }
        financeService.exportReconciliation(
                startDate, endDate, keyword, creator, paymentMethod, tenantId, response);
    }

    /**
     * 应收对账后批量确认收款（#10465）：对勾选的待付款订单逐单确认收款（沿用订单收款方式、
     * 扣库存、登记收款流水；每单独立事务，失败单带原因返回）。权限走财务写码 finance:manage。
     *
     * POST /api/admin/finance/reconciliation/confirm-payments  body: { "orderIds": ["..."] }
     */
    @RequirePermission(value = "finance:manage", legacy = {"finance:create"})
    @AuditLog(action = "batch_confirm_payment", resourceType = "finance")
    @PostMapping("/reconciliation/confirm-payments")
    public ApiResponse<ReconciliationConfirmResult> confirmReconciliationPayments(
            @Valid @RequestBody ReconciliationConfirmRequest request) {
        Long tenantId = TenantContext.getTenantId();
        log.info("应收对账批量确认收款: count={}, tenantId={}",
                request.getOrderIds() == null ? 0 : request.getOrderIds().size(), tenantId);
        if (reconciliationConfirmService == null) {
            throw new IllegalStateException("ReconciliationConfirmService 未装配");
        }
        return ApiResponse.success(reconciliationConfirmService.confirm(request.getOrderIds(), tenantId));
    }

    /** 读面补「操作人显示名」（issue #10742）：登录账号/手机号 → 员工姓名；解析不到留 null，前端回落原值。 */
    private void enrichOperatorNames(Long tenantId, List<FinanceTransactionListResponse> items) {
        if (operatorNameResolver == null || items == null || items.isEmpty()) {
            return;
        }
        Map<String, String> names = operatorNameResolver.resolveAll(tenantId,
                items.stream().map(FinanceTransactionListResponse::getOperator).toList());
        for (FinanceTransactionListResponse tx : items) {
            if (tx.getOperator() != null) {
                tx.setOperatorName(names.get(tx.getOperator().trim()));
            }
        }
    }

    /** 从 SecurityContext 提取当前操作人信息 */
    private String getCurrentOperator() {
        try {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth != null && auth.getPrincipal() instanceof SecurityUser securityUser) {
                return securityUser.getUsername();
            }
        } catch (Exception ignored) {
            // 非 Web 上下文或无认证信息时降级
        }
        return "系统";
    }

    /** 当前登录用户名（核销要能追到人；与流水登记的取法同源）。 */
    private String currentOperator() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser user) {
            return user.getUsername();
        }
        return null;
    }
}
