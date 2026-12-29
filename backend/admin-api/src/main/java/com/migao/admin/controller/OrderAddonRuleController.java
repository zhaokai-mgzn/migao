package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.OrderAddonRuleResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 订单附加项通用算料规则解析读面（V280）。
 *
 * <p>给 AI 工具 / 其它读面用：传入本轮选中的加工项 / 特殊选项名称，返回按目录
 * {@code calc_rule} 解析好的 {@code calc_rules}；算料公式仍在 ai-agent 引擎一处实现。</p>
 */
@RestController
@RequestMapping("/api/admin/production/order-addons")
@RequiredArgsConstructor
public class OrderAddonRuleController {

    private final OrderAddonRuleResolver resolver;

    @RequirePermission("production:view")
    @GetMapping("/calc-rules")
    public ApiResponse<Map<String, Object>> calcRules(
            @RequestParam(value = "processing_items", required = false) List<String> processingItems,
            @RequestParam(value = "special_options", required = false) List<String> specialOptions) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("processing_items", processingItems == null ? List.of() : processingItems);
        request.put("special_options", specialOptions == null ? List.of() : specialOptions);
        List<Map<String, Object>> rules =
                resolver.resolveCalcRules(TenantContext.getTenantId(), request);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("rules", rules);
        return ApiResponse.success(data);
    }
}
