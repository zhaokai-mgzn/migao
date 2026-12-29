package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.ProcessingItem;
import com.migao.admin.entity.ProductionOption;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionOptionMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 把「本轮订单选中的加工项 / 特殊选项」解析成算料引擎消费的通用规则列表（V280）。
 *
 * <p><b>单一真值</b>：规则存在目录项上（processing_items / production_special_options 的
 * calc_rule / fee_rule）；Java 只读目录、组装请求，不在本层复制任何算料公式。引擎收到
 * {@code calc_rules} 后按类型求值并返回 {@code calc_extras}。</p>
 *
 * <p>兼容：旧规则字段为空时按既有列推导（特殊选项 auto_material_*）；旧客户端只传
 * {@code join_band_requested} 时补一条默认 join_band 规则，保证行为不变。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderAddonRuleResolver {

    private static final String LEGACY_JOIN_BAND_KEY = "接高布带";

    private final ProcessingItemMapper processingItemMapper;
    private final ProductionOptionMapper optionMapper;

    /**
     * @param request 原始算料请求（读 processing_items / special_options / join_band_requested）
     * @return calc_rules 列表；无任何规则 ⇒ 空列表
     */
    public List<Map<String, Object>> resolveCalcRules(Long tenantId, Map<String, Object> request) {
        if (tenantId == null || request == null) {
            return List.of();
        }
        List<Map<String, Object>> rules = new ArrayList<>();
        boolean hasJoinBandRule = false;

        List<String> processingNames = stringList(request.get("processing_items"));
        if (!processingNames.isEmpty()) {
            List<ProcessingItem> items = processingItemMapper.selectList(
                    new LambdaQueryWrapper<ProcessingItem>()
                            .eq(ProcessingItem::getTenantId, tenantId)
                            .eq(ProcessingItem::getDeleted, 0)
                            .in(ProcessingItem::getName, processingNames));
            Map<String, ProcessingItem> byName = new HashMap<>();
            if (items != null) {
                for (ProcessingItem item : items) {
                    byName.putIfAbsent(item.getName(), item);
                }
            }
            for (String name : new LinkedHashSet<>(processingNames)) {
                ProcessingItem item = byName.get(name);
                if (item == null) {
                    continue;
                }
                Map<String, Object> rule = calcRuleOf(item);
                if (rule == null) {
                    continue;
                }
                String type = String.valueOf(rule.get("type"));
                if (OrderAddonRuleSchema.CALC_JOIN_BAND.equals(type)) {
                    hasJoinBandRule = true;
                }
                rules.add(entry(name, name, "processing", rule));
            }
        }

        List<String> optionNames = stringList(request.get("special_options"));
        if (!optionNames.isEmpty()) {
            List<ProductionOption> rows = optionMapper.selectList(
                    new LambdaQueryWrapper<ProductionOption>()
                            .eq(ProductionOption::getTenantId, tenantId)
                            .eq(ProductionOption::getDeleted, 0)
                            .in(ProductionOption::getName, optionNames));
            Map<String, ProductionOption> byName = new HashMap<>();
            if (rows != null) {
                for (ProductionOption row : rows) {
                    byName.putIfAbsent(row.getName(), row);
                }
            }
            Map<String, List<String>> groupNames = new LinkedHashMap<>();
            for (String name : new LinkedHashSet<>(optionNames)) {
                ProductionOption row = byName.get(name);
                if (row == null || !ProductionOperationDefinition.STATUS_ACTIVE.equals(row.getStatus())) {
                    continue;
                }
                String display = OptionFamilyNames.displayName(row.getName());
                if (display == null || display.isBlank()) {
                    continue;
                }
                groupNames.computeIfAbsent(display, k -> new ArrayList<>()).add(name);
            }
            for (Map.Entry<String, List<String>> group : groupNames.entrySet()) {
                Map<String, Object> rule = null;
                for (String name : group.getValue()) {
                    ProductionOption row = byName.get(name);
                    if (row == null) {
                        continue;
                    }
                    rule = OrderAddonRuleSchema.deriveCalcRule(
                            row.getCalcRule(), row.getAutoMaterialPerPiece(), row.getAutoMaterialMinHeight());
                    if (rule != null) {
                        break;
                    }
                }
                if (rule == null) {
                    continue;
                }
                Map<String, Object> entry = entry(group.getKey(), group.getKey(), "special", rule);
                entry.put("option_keys", group.getValue());
                rules.add(entry);
            }
        }

        // 兼容旧客户端：只传 join_band_requested 布尔时补默认规则（迁移后目录已有规则，但旧请求
        // 可能没有 processing_items 列表）。
        boolean legacyJoinBand = Boolean.TRUE.equals(request.get("join_band_requested"));
        if (legacyJoinBand && !hasJoinBandRule) {
            Map<String, Object> params = new LinkedHashMap<>();
            params.put("strip_height", new BigDecimal("0.15"));
            Map<String, Object> rule = new LinkedHashMap<>();
            rule.put("type", OrderAddonRuleSchema.CALC_JOIN_BAND);
            rule.put("params", params);
            rules.add(entry(LEGACY_JOIN_BAND_KEY, LEGACY_JOIN_BAND_KEY, "processing", rule));
        }
        return rules;
    }

    private Map<String, Object> calcRuleOf(ProcessingItem item) {
        if (item.getCalcRule() instanceof Map<?, ?> map && !map.isEmpty()) {
            Map<String, Object> rule = new LinkedHashMap<>();
            map.forEach((k, v) -> rule.put(String.valueOf(k), v));
            return rule;
        }
        // 迁移前/新建但未写规则字段的「接高布带」：按既有语义补默认规则（行为不变）
        if (LEGACY_JOIN_BAND_KEY.equals(item.getName())) {
            Map<String, Object> params = new LinkedHashMap<>();
            params.put("strip_height", new BigDecimal("0.15"));
            Map<String, Object> rule = new LinkedHashMap<>();
            rule.put("type", OrderAddonRuleSchema.CALC_JOIN_BAND);
            rule.put("params", params);
            return rule;
        }
        return null;
    }

    private static Map<String, Object> entry(String key, String label, String sourceKind,
                                             Map<String, Object> rule) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("key", key);
        entry.put("label", label);
        entry.put("source_kind", sourceKind);
        entry.put("type", rule.get("type"));
        entry.put("params", rule.get("params") instanceof Map<?, ?> params
                ? params : Map.of());
        return entry;
    }

    private static List<String> stringList(Object raw) {
        if (!(raw instanceof List<?> list)) {
            return List.of();
        }
        Set<String> out = new LinkedHashSet<>();
        for (Object element : list) {
            if (element != null && !String.valueOf(element).isBlank()) {
                out.add(String.valueOf(element).trim());
            }
        }
        return new ArrayList<>(out);
    }
}
