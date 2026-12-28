package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.OutboundOrderCreateRequest;
import com.migao.admin.dto.OutboundOrderView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.OutboundOrderService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 出库单 Controller（V196，issue #7750）—— 与入库单对称：列表 / 详情 / **建单（即过账）**。
 *
 * <p>权限码**复用**入库域的 {@code inbound:view} / {@code inbound:create}（零授权 delta）：
 * 仓管这个岗位既收也发；新造 {@code outbound:*} 今天没有任何角色持有 ⇒ 菜单与接口对所有人
 * 不可见（#4203 同族坑）。真要拆分收发权限时，那是独立的一单。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/outbound-orders")
@RequiredArgsConstructor
public class OutboundOrderController {

    private final OutboundOrderService outboundOrderService;

    /** 操作人显示名解析（issue #10742）；字段注入不扩构造签名，旧单测缺它时跳过解析。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OperatorNameResolver operatorNameResolver;

    /**
     * 出库单列表（权限 inbound:view）
     * GET /api/admin/outbound-orders?keyword=&bizCategory=
     */
    @GetMapping
    @RequirePermission("stock:view")
    public ApiResponse<List<OutboundOrderView>> list(@RequestParam(required = false) String keyword,
                                                     @RequestParam(required = false) String bizCategory) {
        Long tenantId = TenantContext.getTenantId();
        List<OutboundOrderView> rows = outboundOrderService.list(keyword, bizCategory, tenantId);
        if (operatorNameResolver != null && rows != null) {
            java.util.Map<String, String> names = operatorNameResolver.resolveAll(tenantId,
                    rows.stream().map(OutboundOrderView::getPostedBy).toList());
            for (OutboundOrderView row : rows) {
                if (row.getPostedBy() != null) {
                    row.setPostedByName(names.get(row.getPostedBy().trim()));
                }
            }
        }
        return ApiResponse.success(rows);
    }

    /**
     * 出库单详情（权限 inbound:view）
     * GET /api/admin/outbound-orders/{id}
     */
    @GetMapping("/{id}")
    @RequirePermission("stock:view")
    public ApiResponse<OutboundOrderView> detail(@PathVariable String id) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(withOperatorName(outboundOrderService.detail(id, tenantId), tenantId));
    }

    /**
     * 建出库单（权限 inbound:create）—— **建单即过账**（出库单没有草稿态，见 V196 头注）。
     * POST /api/admin/outbound-orders
     */
    @PostMapping
    @RequirePermission(value = "inbound:manage", legacy = {"inbound:create"})
    public ApiResponse<OutboundOrderView> create(@RequestBody OutboundOrderCreateRequest request) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(withOperatorName(
                outboundOrderService.createAndPost(request, tenantId, currentOperator()), tenantId));
    }

    /** 读面补「过账人显示名」（issue #10742）：登录账号/手机号 → 员工姓名；解析不到留 null，前端回落原值。 */
    private OutboundOrderView withOperatorName(OutboundOrderView view, Long tenantId) {
        if (view != null && view.getPostedBy() != null && operatorNameResolver != null) {
            view.setPostedByName(operatorNameResolver.resolve(tenantId, view.getPostedBy()));
        }
        return view;
    }

    /** 操作人：登录用户名（手机号）；无认证上下文 = system（与入库单同口径）。 */
    private static String currentOperator() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser securityUser) {
            return StringUtils.hasText(securityUser.getUsername())
                    ? securityUser.getUsername() : securityUser.getUserId();
        }
        return "system";
    }
}
