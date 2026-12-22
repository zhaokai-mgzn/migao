package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.print.PrintStationDtos.CreateLocalPrintPageRequest;
import com.migao.admin.dto.print.PrintStationDtos.LocalPrintPageResponse;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.PrintStationJobService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 本机直打（issue #10157）：生成一次性打印页，不绑定打印站。
 *
 * <p>页面 URL 交给这台电脑上运行着的「生意管家终端」本机打印服务加载出纸 —— 本机不需要配对。
 * 授权码同打印流水 = {@code order:detail}（能看这张单的人就能打），不新造权限码。</p>
 */
@RestController
@RequestMapping("/api/admin/print/local-pages")
@RequiredArgsConstructor
@RequirePermission("order:detail")
public class LocalPrintController {

    private final PrintStationJobService printStationJobService;

    @PostMapping
    public ApiResponse<LocalPrintPageResponse> create(@RequestBody CreateLocalPrintPageRequest request) {
        return ApiResponse.success(printStationJobService.createLocalPrintPage(
                TenantContext.getTenantId(), currentUserId(), request));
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
