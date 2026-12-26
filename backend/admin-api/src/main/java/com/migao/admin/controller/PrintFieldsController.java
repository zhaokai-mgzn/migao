package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.TenantPrintFieldsMapper;
import com.migao.admin.security.RequirePermission;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 打印字段自定义（issue #10475）—— 企业设置里勾选「这张单据印哪些字段」。
 *
 * <p>存储：{@code tenant_print_fields}（租户主键一行，config = JSON 文本；键 = quotation / sales / processing / fabric，
 * 值 = 字段 id 数组）。空 / 缺省 / 坏值 ⇒ 前端按「全部字段」处理（既有单据纸面不变）。</p>
 *
 * <p>权限与单据抬头同口径：读面 {@code order:view}（能看订单就能打单，不要求 system:manage），
 * 管理面读 / 写 {@code system:manage}（企业设置里才能改）。租户只从 TenantContext 取。</p>
 */
@Slf4j
@RestController
@RequiredArgsConstructor
public class PrintFieldsController {

    /** 允许的单据键（与前端 lib/print-fields.ts 的 PRINT_FIELD_DOCS 同集合） */
    private static final Set<String> DOCS = Set.of("quotation", "sales", "processing", "fabric");
    private static final int MAX_FIELDS_PER_DOC = 200;

    private final TenantPrintFieldsMapper printFieldsMapper;
    private final ObjectMapper objectMapper;

    /** 打印面读：返回已保存的字段配置；未配置 ⇒ 空对象（前端按默认全字段处理） */
    @GetMapping("/api/admin/print-fields")
    @RequirePermission(value = "order:view", legacy = {"order:list", "order:detail"})
    public ApiResponse<Map<String, Object>> getPrintFields() {
        return ApiResponse.success(read(TenantContext.getTenantId()));
    }

    /** 管理面读（企业设置面板用；system:manage —— 只有企业设置权限、没有 order:view 的管理员也能读） */
    @GetMapping("/api/admin/settings/print-fields")
    @RequirePermission("system:manage")
    public ApiResponse<Map<String, Object>> getPrintFieldsForManage() {
        return ApiResponse.success(read(TenantContext.getTenantId()));
    }

    /** 管理面写：整份覆盖保存（未知单据键 / 非字符串项丢弃；写前归一） */
    @PutMapping("/api/admin/print-fields")
    @RequirePermission("system:manage")
    @AuditLog(action = "update", resourceType = "print_fields")
    public ApiResponse<Map<String, Object>> updatePrintFields(@RequestBody Map<String, Object> body) {
        Long tenantId = TenantContext.getTenantId();
        Map<String, Object> normalized = normalize(body);
        String json;
        try {
            json = objectMapper.writeValueAsString(normalized);
        } catch (Exception e) {
            throw BusinessException.validationError("打印字段配置格式不正确");
        }
        printFieldsMapper.upsert(tenantId, json);
        return ApiResponse.success(normalized);
    }

    private Map<String, Object> read(Long tenantId) {
        String raw = printFieldsMapper.selectConfig(tenantId);
        if (raw == null || raw.isBlank()) {
            return new LinkedHashMap<>();
        }
        try {
            Object parsed = objectMapper.readValue(raw, Object.class);
            return parsed instanceof Map<?, ?> map ? normalize(map) : new LinkedHashMap<>();
        } catch (Exception e) {
            // 坏值不崩、也不把「读失败」当成「没有配置」以外的语义：回落默认全字段
            log.warn("tenant {} print_fields 解析失败，按未配置处理", tenantId, e);
            return new LinkedHashMap<>();
        }
    }

    /** 只保留已知单据键 + 字符串数组（去重、保序、限长）；其余一律丢弃 */
    private static Map<String, Object> normalize(Map<?, ?> raw) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String doc : DOCS) {
            Object value = raw.get(doc);
            if (!(value instanceof List<?> list)) {
                continue;
            }
            List<String> ids = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof String id && !id.isBlank() && !ids.contains(id)) {
                    ids.add(id);
                    if (ids.size() >= MAX_FIELDS_PER_DOC) {
                        break;
                    }
                }
            }
            out.put(doc, ids);
        }
        return out;
    }
}
