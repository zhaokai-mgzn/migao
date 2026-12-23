package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderRequest;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.TenantOwnedResource;
import com.migao.admin.service.DocHeaderService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 单据抬头（V256，issue #10373）—— 企业信息里管理多条抬头 + 打印预览读取。
 *
 * <p>两个读面刻意分开：</p>
 * <ul>
 *   <li>{@code GET /api/admin/doc-headers}：**打印用**，权限 {@code order:view}（legacy order:list / order:detail）
 *       —— 能打订单的人（客服/运营/销售/财务）都能读，避免无 {@code system:manage} 的岗位打单时 403；</li>
 *   <li>{@code GET /api/admin/settings/doc-headers}：**管理面**，权限 {@code system:manage}，只在企业信息域挂载。</li>
 * </ul>
 * <p>写端点统一 {@code system:manage}。租户只从 {@code TenantContext} 取，不接受请求参数传入。</p>
 */
@RestController
@RequiredArgsConstructor
public class DocHeaderController {

    private final DocHeaderService docHeaderService;

    /** 打印面读：能看订单的人都能拿到抬头列表（打印预览默认选默认抬头、可切换） */
    @GetMapping("/api/admin/doc-headers")
    @RequirePermission(value = "order:view", legacy = {"order:list", "order:detail"})
    public ApiResponse<List<DocHeaderView>> listForPrint() {
        return ApiResponse.success(docHeaderService.listForPrint(TenantContext.getTenantId()));
    }

    /** 管理面读：企业信息（system:manage）里的抬高列表 */
    @GetMapping("/api/admin/settings/doc-headers")
    @RequirePermission("system:manage")
    public ApiResponse<List<DocHeaderView>> listForManage() {
        return ApiResponse.success(docHeaderService.list(TenantContext.getTenantId()));
    }

    @PostMapping("/api/admin/settings/doc-headers")
    @RequirePermission("system:manage")
    @AuditLog(action = "create", resourceType = "doc_header")
    public ApiResponse<DocHeaderView> create(@RequestBody DocHeaderRequest request) {
        return ApiResponse.success(docHeaderService.create(TenantContext.getTenantId(), request));
    }

    @PutMapping("/api/admin/settings/doc-headers/{id}")
    @RequirePermission("system:manage")
    @TenantOwnedResource("docHeader")
    @AuditLog(action = "update", resourceType = "doc_header")
    public ApiResponse<DocHeaderView> update(@PathVariable("id") Long id,
                                            @RequestBody DocHeaderRequest request) {
        return ApiResponse.success(docHeaderService.update(TenantContext.getTenantId(), id, request));
    }

    @DeleteMapping("/api/admin/settings/doc-headers/{id}")
    @RequirePermission("system:manage")
    @TenantOwnedResource("docHeader")
    @AuditLog(action = "delete", resourceType = "doc_header")
    public ApiResponse<Void> delete(@PathVariable("id") Long id) {
        docHeaderService.delete(TenantContext.getTenantId(), id);
        return ApiResponse.success();
    }
}
