package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.CustomerPaymentIdentityRequest;
import com.migao.admin.dto.CustomerPaymentIdentityResponse;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.security.TenantOwnedResource;
import com.migao.admin.service.CustomerPaymentIdentityService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** 客户付款身份维护（issue #10479）。 */
@Slf4j
@RestController
@RequestMapping("/api/admin/customers/{id}/payment-identities")
@RequiredArgsConstructor
public class CustomerPaymentIdentityController {

    private final CustomerPaymentIdentityService identityService;

    @GetMapping
    @RequirePermission("customer:view")
    public ApiResponse<List<CustomerPaymentIdentityResponse>> list(@PathVariable String id) {
        return ApiResponse.success(identityService.list(TenantContext.getTenantId(), id));
    }

    @PostMapping
    @RequirePermission(value = "customer:manage", legacy = {"customer:create"})
    @AuditLog(action = "add_payment_identity", resourceType = "customer")
    @TenantOwnedResource("customer")
    public ApiResponse<CustomerPaymentIdentityResponse> add(@PathVariable String id,
                                                            @Valid @RequestBody CustomerPaymentIdentityRequest request) {
        return ApiResponse.success(identityService.add(
                TenantContext.getTenantId(), id, request, currentOperator()));
    }

    @DeleteMapping("/{identityId}")
    @RequirePermission(value = "customer:manage", legacy = {"customer:create"})
    @AuditLog(action = "delete_payment_identity", resourceType = "customer")
    @TenantOwnedResource("customer")
    public ApiResponse<Void> delete(@PathVariable String id, @PathVariable String identityId) {
        identityService.delete(TenantContext.getTenantId(), id, identityId);
        return ApiResponse.success(null);
    }

    private String currentOperator() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser user) {
            return user.getUsername();
        }
        return "系统";
    }
}
