package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.OrderStockPreviewRequest;
import com.migao.admin.dto.OrderStockPreviewView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.OrderStockPreviewService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 下单库存**预览**控制器（issue #10422）。
 *
 * <p>{@code POST /api/admin/orders/stock-preview} —— 按将提交的 items**试算**批次库存可满足性
 * （**不落库**，与 {@code orders/fee-preview} 同一形态：页面把「即将提交的那一份」原样送来）。
 * 口径本身在 {@link OrderStockPreviewService}（快照构建与派单同一个构建器、可满足性与派单池同源）。</p>
 *
 * <p>权限：{@code order:list}（与订单读域 / 计价预览同权限 —— 下单页商家本就持有）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/orders/stock-preview")
@RequiredArgsConstructor
public class OrderStockPreviewController {

    private final OrderStockPreviewService orderStockPreviewService;

    @RequirePermission("order:list")
    @PostMapping
    public ApiResponse<OrderStockPreviewView> preview(
            @RequestBody(required = false) OrderStockPreviewRequest request) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(orderStockPreviewService.preview(
                request == null ? null : request.getItems(), tenantId));
    }
}
