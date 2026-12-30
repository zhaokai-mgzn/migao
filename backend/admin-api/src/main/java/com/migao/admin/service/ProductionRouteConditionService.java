package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.entity.ProductionCraft;
import com.migao.admin.entity.ProductionOperationCondition;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.entity.ProductionOption;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationConditionMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import com.migao.admin.mapper.ProductionOptionMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * 生产配置域 P2a（V252，issue #10206）：条件 / 特殊选项的**运行面真值源**。
 *
 * <p>过渡形态（expand-contract）：旧 {@code production_route_rules} 仍是 API 写面的兼容镜像；
 * 每次旧写面落库后在**同一事务**里调 {@link #sync(Long)} 把规则映射成
 * {@link ProductionOperationCondition} / {@link ProductionOption}。运行面（路线解析、
 * 对客价）改读本服务的投影，不再把旧名称字符串当条件身份；新表用定义/工艺/加工项/选项的 ID。
 * P3 清旧表时只需把写面切到这里，读面不再需要改。</p>
 *
 * <p>旧规则里的 {@code action='factor'} 计件系数档已无消费者（#4589），不进入条件模型；
 * NULL 对客价继续是未定价，不折 0。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionRouteConditionService {

    private static final String LEGACY_TRIGGER_CRAFT = "craft";
    private static final String LEGACY_TRIGGER_OPTION = "option";
    private static final String LEGACY_TRIGGER_PROCESSING_ITEM = "processing_item";
    private static final String LEGACY_TRIGGER_SALES_FORM = "sales_form";
    private static final String LEGACY_TRIGGER_POSITION = "position";
    private static final String SOURCE_ROUTE_RULES = "route_rules";
    private static final String UNIT_SET = "套";

    private final ProductionOperationConditionMapper conditionMapper;
    private final ProductionOptionMapper specialOptionMapper;
    private final ProductionRouteRuleMapper routeRuleMapper;
    private final ProductionOperationDefinitionMapper definitionMapper;
    private final ProductionCraftMapper craftMapper;
    private final ProcessingItemMapper processingItemMapper;

    /**
     * 把旧规则镜像同步为条件 / 特殊选项（幂等；由旧写面在事务内调用）。
     * 未解析的旧规则显式失败（回滚整个事务），不静默丢弃配置。
     */
    @Transactional(rollbackFor = Exception.class)
    public void sync(Long tenantId) {
        OffsetDateTime now = OffsetDateTime.now();
        List<ProductionRouteRule> rules = nonDeletedRules(tenantId);

        List<ProductionOperationDefinition> definitions = definitionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationDefinition>().eq(ProductionOperationDefinition::getTenantId, tenantId));
        Map<String, String> definitionIdByName = new HashMap<>();
        for (ProductionOperationDefinition d : definitions) {
            if (d.getName() != null) definitionIdByName.put(d.getName(), d.getId());
        }
        Map<String, String> craftIdByName = new HashMap<>();
        List<ProductionCraft> crafts = craftMapper.selectList(
                new LambdaQueryWrapper<ProductionCraft>().eq(ProductionCraft::getTenantId, tenantId));
        for (ProductionCraft c : crafts) {
            if (c.getName() != null) craftIdByName.put(c.getName(), c.getId());
        }
        // 旧种子/存量规则可能引用不在工艺词表里的 craft 名（V70 种子就有 打孔/穿杆/平幔）。
        // 条件用 craft_id（FK）⇒ 为这些触发值补非默认活跃工艺；与 V252 同式（稳定 id）。
        for (ProductionRouteRule rule : rules) {
            if (!LEGACY_TRIGGER_CRAFT.equals(rule.getTriggerKind())
                    || rule.getTriggerValue() == null || rule.getTriggerValue().isBlank()
                    || craftIdByName.containsKey(rule.getTriggerValue())) {
                continue;
            }
            String craftId = craftId(tenantId, rule.getTriggerValue());
            try {
                craftMapper.insert(ProductionCraft.builder()
                        .id(craftId).tenantId(tenantId).name(rule.getTriggerValue())
                        .isDefault(false).status(ProductionOperationDefinition.STATUS_ACTIVE)
                        .createdAt(now).updatedAt(now).deleted(0).build());
            } catch (DuplicateKeyException e) {
                log.info("工艺已由并发同步创建，跳过重复插入: tenantId={}, name={}", tenantId, rule.getTriggerValue());
            }
            craftIdByName.put(rule.getTriggerValue(), craftId);
        }
        Map<String, String> processingItemIdByName = new HashMap<>();
        List<Map<String, Object>> items = processingItemMapper.selectIdNameIncludingDeletedByTenant(tenantId);
        for (Map<String, Object> item : items) {
            Object name = item.get("name");
            Object id = item.get("id");
            if (name != null && id != null) processingItemIdByName.put(String.valueOf(name), String.valueOf(id));
        }

        // ── 特殊选项目录 + 对客价 ─────────────────────────────────────────────
        Map<String, List<ProductionRouteRule>> optionRulesByName = new LinkedHashMap<>();
        for (ProductionRouteRule rule : rules) {
            if (LEGACY_TRIGGER_OPTION.equals(rule.getTriggerKind())
                    && ("insert".equals(rule.getAction()) || "remove".equals(rule.getAction()))
                    && rule.getTriggerValue() != null) {
                optionRulesByName.computeIfAbsent(rule.getTriggerValue(), k -> new ArrayList<>()).add(rule);
            }
        }
        Map<String, ProductionOption> existingOptions = new LinkedHashMap<>();
        for (ProductionOption option : specialOptionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>().eq(ProductionOption::getTenantId, tenantId))) {
            existingOptions.put(option.getId(), option);
        }
        Set<String> desiredOptionIds = new LinkedHashSet<>();
        Map<String, String> specialOptionIdByName = new HashMap<>();
        for (Map.Entry<String, List<ProductionRouteRule>> entry : optionRulesByName.entrySet()) {
            String optionId = specialOptionId(tenantId, entry.getKey());
            desiredOptionIds.add(optionId);
            specialOptionIdByName.put(entry.getKey(), optionId);
            List<ProductionRouteRule> activeRules = entry.getValue().stream()
                    .filter(r -> ProductionOperationDefinition.STATUS_ACTIVE.equals(r.getStatus()))
                    .toList();
            // 与旧取价口径一致：有 active 规则时只看 active 规则里的价；全部停用时仍保留可配置价（行本身 disabled）
            List<ProductionRouteRule> priceRules = activeRules.isEmpty() ? entry.getValue() : activeRules;
            BigDecimal price = priceRules.stream()
                    .filter(r -> r.getCustomerUnitPrice() != null)
                    .max(Comparator
                            .comparing(ProductionRouteRule::getUpdatedAt,
                                    Comparator.nullsLast(Comparator.naturalOrder()))
                            .thenComparing(r -> Objects.toString(r.getId(), "")))
                    .map(ProductionRouteRule::getCustomerUnitPrice).orElse(null);
            boolean anyActive = !activeRules.isEmpty();
            String status = anyActive ? ProductionOperationDefinition.STATUS_ACTIVE
                    : ProductionOperationDefinition.STATUS_DISABLED;
            ProductionOption existing = existingOptions.get(optionId);
            if (existing == null) {
                try {
                    specialOptionMapper.insert(ProductionOption.builder()
                            .id(optionId).tenantId(tenantId).name(entry.getKey()).unit(UNIT_SET)
                            .customerUnitPrice(price).status(status).sortOrder(0)
                            .orderEnabled(true)
                            .washLabelPrint(ProductionOptionCatalogService.defaultWashLabelPrint(entry.getKey()))
                            .source(SOURCE_ROUTE_RULES)
                            .createdAt(now).updatedAt(now).deleted(0).build());
                } catch (DuplicateKeyException e) {
                    log.info("特殊选项已由并发同步创建，跳过重复插入: tenantId={}, name={}", tenantId, entry.getKey());
                }
            } else {
                // 面板里手工新增的选项（source=manual）由商家管理：规则同步可以改价/复活，
                // 但不接管它的来源，否则删掉这条规则时 sync 会把手工选项一起软删。
                String source = ProductionOptionCatalogService.SOURCE_MANUAL.equals(existing.getSource())
                        ? ProductionOptionCatalogService.SOURCE_MANUAL : SOURCE_ROUTE_RULES;
                specialOptionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                        .eq(ProductionOption::getId, optionId)
                        .eq(ProductionOption::getTenantId, tenantId)
                        .set(ProductionOption::getName, entry.getKey())
                        .set(ProductionOption::getCustomerUnitPrice, price)
                        .set(ProductionOption::getStatus, status)
                        .set(ProductionOption::getSortOrder, 0)
                        .set(ProductionOption::getSource, source)
                        .set(ProductionOption::getUpdatedAt, now)
                        .set(ProductionOption::getDeleted, 0));
            }
        }
        for (ProductionOption existing : existingOptions.values()) {
            if (!desiredOptionIds.contains(existing.getId())
                    && Integer.valueOf(0).equals(existing.getDeleted())
                    && (existing.getSource() == null || SOURCE_ROUTE_RULES.equals(existing.getSource()))) {
                specialOptionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                        .eq(ProductionOption::getId, existing.getId())
                        .eq(ProductionOption::getTenantId, tenantId)
                        .set(ProductionOption::getDeleted, 1)
                        .set(ProductionOption::getUpdatedAt, now));
            }
        }

        // ── 条件 ─────────────────────────────────────────────────────────────
        Map<String, ProductionOperationCondition> existingConditions = new LinkedHashMap<>();
        for (ProductionOperationCondition condition : conditionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationCondition>().eq(ProductionOperationCondition::getTenantId, tenantId))) {
            existingConditions.put(condition.getId(), condition);
        }
        Set<String> desiredConditionIds = new LinkedHashSet<>();
        List<String> unresolved = new ArrayList<>();
        for (ProductionRouteRule rule : rules) {
            if (!"insert".equals(rule.getAction()) && !"remove".equals(rule.getAction())) {
                continue;
            }
            String operationId = definitionIdByName.get(
                    ProductionOperationQueryService.logicalOperationName(rule.getOperation()));
            if (operationId == null) {
                unresolved.add(rule.getId() + " 找不到工序定义「" + rule.getOperation() + "」");
                continue;
            }
            String triggerKind = null;
            String craftId = null;
            String processingItemId = null;
            String specialOptionId = null;
            String salesForm = null;
            String position = blankToNull(rule.getPosition());
            String triggerValue = rule.getTriggerValue();
            if (LEGACY_TRIGGER_CRAFT.equals(rule.getTriggerKind())) {
                triggerKind = ProductionOperationCondition.TRIGGER_CRAFT;
                craftId = craftIdByName.get(triggerValue);
                if (craftId == null) {
                    unresolved.add(rule.getId() + " 找不到工艺「" + triggerValue + "」");
                    continue;
                }
            } else if (LEGACY_TRIGGER_OPTION.equals(rule.getTriggerKind())) {
                triggerKind = ProductionOperationCondition.TRIGGER_SPECIAL_OPTION;
                specialOptionId = specialOptionIdByName.get(triggerValue);
                if (specialOptionId == null) {
                    unresolved.add(rule.getId() + " 找不到特殊选项「" + triggerValue + "」");
                    continue;
                }
            } else if (LEGACY_TRIGGER_PROCESSING_ITEM.equals(rule.getTriggerKind())) {
                triggerKind = ProductionOperationCondition.TRIGGER_PROCESSING_ITEM;
                processingItemId = processingItemIdByName.get(triggerValue);
                if (processingItemId == null) {
                    unresolved.add(rule.getId() + " 找不到加工项「" + triggerValue + "」");
                    continue;
                }
            } else if (LEGACY_TRIGGER_SALES_FORM.equals(rule.getTriggerKind())) {
                triggerKind = ProductionOperationCondition.TRIGGER_SALES_FORM;
                salesForm = blankToNull(triggerValue);
                if (salesForm == null) {
                    unresolved.add(rule.getId() + " 售卖方式触发值为空");
                    continue;
                }
            } else if (LEGACY_TRIGGER_POSITION.equals(rule.getTriggerKind())) {
                position = blankToNull(rule.getPosition()) == null ? blankToNull(triggerValue) : position;
                if (position == null) {
                    unresolved.add(rule.getId() + " 部位条件缺部位值");
                    continue;
                }
            } else {
                unresolved.add(rule.getId() + " 触发类型「" + rule.getTriggerKind() + "」无法映射");
                continue;
            }
            String status = rule.getStatus() == null
                    ? ProductionOperationDefinition.STATUS_ACTIVE : rule.getStatus();
            desiredConditionIds.add(rule.getId());
            ProductionOperationCondition existing = existingConditions.get(rule.getId());
            if (existing == null) {
                conditionMapper.insert(ProductionOperationCondition.builder()
                        .id(rule.getId()).tenantId(tenantId).operationId(operationId)
                        .triggerKind(triggerKind).craftId(craftId).processingItemId(processingItemId)
                        .specialOptionId(specialOptionId).salesForm(salesForm).position(position)
                        .action(rule.getAction()).status(status)
                        .createdAt(rule.getCreatedAt() == null ? now : rule.getCreatedAt())
                        .updatedAt(now).deleted(0).build());
            } else {
                conditionMapper.update(null, new LambdaUpdateWrapper<ProductionOperationCondition>()
                        .eq(ProductionOperationCondition::getId, rule.getId())
                        .eq(ProductionOperationCondition::getTenantId, tenantId)
                        .set(ProductionOperationCondition::getOperationId, operationId)
                        .set(ProductionOperationCondition::getTriggerKind, triggerKind)
                        .set(ProductionOperationCondition::getCraftId, craftId)
                        .set(ProductionOperationCondition::getProcessingItemId, processingItemId)
                        .set(ProductionOperationCondition::getSpecialOptionId, specialOptionId)
                        .set(ProductionOperationCondition::getSalesForm, salesForm)
                        .set(ProductionOperationCondition::getPosition, position)
                        .set(ProductionOperationCondition::getAction, rule.getAction())
                        .set(ProductionOperationCondition::getStatus, status)
                        .set(ProductionOperationCondition::getUpdatedAt, now)
                        .set(ProductionOperationCondition::getDeleted, 0));
            }
        }
        if (!unresolved.isEmpty()) {
            throw new IllegalStateException("条件同步未解析（不静默丢配置）：" + String.join("；", unresolved));
        }
        for (ProductionOperationCondition existing : existingConditions.values()) {
            if (!desiredConditionIds.contains(existing.getId())
                    && Integer.valueOf(0).equals(existing.getDeleted())) {
                conditionMapper.update(null, new LambdaUpdateWrapper<ProductionOperationCondition>()
                        .eq(ProductionOperationCondition::getId, existing.getId())
                        .eq(ProductionOperationCondition::getTenantId, tenantId)
                        .set(ProductionOperationCondition::getDeleted, 1)
                        .set(ProductionOperationCondition::getUpdatedAt, now));
            }
        }
    }

    /** 运行面投影：条件 → 旧 {@link ProductionRouteRule} 形态（仅 active；兼容既有解析器的字段契约）。 */
    public List<ProductionRouteRule> legacyRules(Long tenantId) {
        List<ProductionOperationCondition> conditions = conditionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationCondition>()
                        .eq(ProductionOperationCondition::getTenantId, tenantId)
                        .eq(ProductionOperationCondition::getDeleted, 0)
                        .eq(ProductionOperationCondition::getStatus, ProductionOperationDefinition.STATUS_ACTIVE));
        if (conditions == null || conditions.isEmpty()) return List.of();
        Map<String, ProductionOperationDefinition> definitions = new HashMap<>();
        for (ProductionOperationDefinition d : definitionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationDefinition>().eq(ProductionOperationDefinition::getTenantId, tenantId))) {
            definitions.put(d.getId(), d);
        }
        Map<String, ProductionCraft> crafts = new HashMap<>();
        for (ProductionCraft c : craftMapper.selectList(
                new LambdaQueryWrapper<ProductionCraft>().eq(ProductionCraft::getTenantId, tenantId))) {
            crafts.put(c.getId(), c);
        }
        Map<String, String> itemNames = new HashMap<>();
        for (Map<String, Object> item : processingItemMapper.selectIdNameIncludingDeletedByTenant(tenantId)) {
            Object name = item.get("name");
            Object id = item.get("id");
            if (name != null && id != null) itemNames.put(String.valueOf(id), String.valueOf(name));
        }
        Map<String, ProductionOption> options = new HashMap<>();
        for (ProductionOption option : specialOptionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>().eq(ProductionOption::getTenantId, tenantId))) {
            options.put(option.getId(), option);
        }
        List<ProductionRouteRule> rows = new ArrayList<>();
        for (ProductionOperationCondition condition : conditions) {
            if (!Integer.valueOf(0).equals(condition.getDeleted())
                    || !ProductionOperationDefinition.STATUS_ACTIVE.equals(condition.getStatus())) {
                continue;
            }
            ProductionOperationDefinition definition = definitions.get(condition.getOperationId());
            if (definition == null) continue;
            String triggerKind;
            String triggerValue;
            BigDecimal customerPrice = null;
            if (condition.getTriggerKind() == null) {
                triggerKind = LEGACY_TRIGGER_POSITION;
                triggerValue = condition.getPosition();
            } else if (ProductionOperationCondition.TRIGGER_CRAFT.equals(condition.getTriggerKind())) {
                triggerKind = LEGACY_TRIGGER_CRAFT;
                ProductionCraft craft = crafts.get(condition.getCraftId());
                if (craft == null) continue;
                triggerValue = craft.getName();
            } else if (ProductionOperationCondition.TRIGGER_PROCESSING_ITEM.equals(condition.getTriggerKind())) {
                triggerKind = LEGACY_TRIGGER_PROCESSING_ITEM;
                triggerValue = itemNames.get(condition.getProcessingItemId());
                if (triggerValue == null) continue;
            } else if (ProductionOperationCondition.TRIGGER_SPECIAL_OPTION.equals(condition.getTriggerKind())) {
                triggerKind = LEGACY_TRIGGER_OPTION;
                ProductionOption option = options.get(condition.getSpecialOptionId());
                if (option == null) continue;
                triggerValue = option.getName();
                customerPrice = option.getCustomerUnitPrice();
            } else if (ProductionOperationCondition.TRIGGER_SALES_FORM.equals(condition.getTriggerKind())) {
                triggerKind = LEGACY_TRIGGER_SALES_FORM;
                triggerValue = condition.getSalesForm();
            } else {
                continue;
            }
            rows.add(ProductionRouteRule.builder()
                    .id(condition.getId())
                    .tenantId(tenantId)
                    .triggerKind(triggerKind)
                    .triggerValue(triggerValue)
                    .position(condition.getPosition())
                    .action(condition.getAction())
                    .operation(definition.getName())
                    .customerUnitPrice(customerPrice)
                    .status(condition.getStatus())
                    .createdAt(condition.getCreatedAt())
                    .updatedAt(condition.getUpdatedAt())
                    .deleted(0)
                    .build());
        }
        rows.sort(Comparator.comparing(ProductionRouteRule::getId, Comparator.nullsLast(Comparator.naturalOrder())));
        return rows;
    }

    /** 特殊选项对客价（active + 已定价；NULL 不进 map，不折 0）。 */
    public Map<String, BigDecimal> optionPrices(Long tenantId) {
        Map<String, BigDecimal> out = new LinkedHashMap<>();
        List<ProductionOption> rows = specialOptionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>()
                        .eq(ProductionOption::getTenantId, tenantId)
                        .eq(ProductionOption::getDeleted, 0)
                        .eq(ProductionOption::getStatus, ProductionOperationDefinition.STATUS_ACTIVE));
        if (rows != null) {
            for (ProductionOption option : rows) {
                if (Integer.valueOf(0).equals(option.getDeleted())
                        && ProductionOperationDefinition.STATUS_ACTIVE.equals(option.getStatus())
                        && option.getName() != null && option.getCustomerUnitPrice() != null) {
                    out.put(option.getName(), option.getCustomerUnitPrice());
                }
            }
        }
        return out;
    }

    /** 特殊选项对客价的计价单位（active 行；缺省 / 非法值按「套」）。 */
    public Map<String, String> optionUnits(Long tenantId) {
        Map<String, String> out = new LinkedHashMap<>();
        List<ProductionOption> rows = specialOptionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>()
                        .eq(ProductionOption::getTenantId, tenantId)
                        .eq(ProductionOption::getDeleted, 0)
                        .eq(ProductionOption::getStatus, ProductionOperationDefinition.STATUS_ACTIVE));
        if (rows != null) {
            for (ProductionOption option : rows) {
                if (Integer.valueOf(0).equals(option.getDeleted())
                        && ProductionOperationDefinition.STATUS_ACTIVE.equals(option.getStatus())
                        && option.getName() != null) {
                    String unit = option.getUnit() == null ? "" : option.getUnit().trim();
                    out.put(option.getName(),
                            ProductionOptionCatalogService.PRICE_UNITS.contains(unit) ? unit : "套");
                }
            }
        }
        return out;
    }

    /**
     * 特殊选项行的稳定 id（与 V252 迁移 `'sp-' || md5(tenant_id || '|' || name)` 逐字同式）。
     * 稳定 id 让 sync 在选项停用/重启时能复活同一行，而不是反复新增。
     */
    static String craftId(Long tenantId, String name) {
        try {
            byte[] digest = MessageDigest.getInstance("MD5")
                    .digest((tenantId + "|" + name).getBytes(StandardCharsets.UTF_8));
            return "pc-v252-" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("MD5 不可用", e);
        }
    }

    static String specialOptionId(Long tenantId, String name) {
        try {
            byte[] digest = MessageDigest.getInstance("MD5")
                    .digest((tenantId + "|" + name).getBytes(StandardCharsets.UTF_8));
            return "sp-" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("MD5 不可用", e);
        }
    }

    private List<ProductionRouteRule> nonDeletedRules(Long tenantId) {
        List<ProductionRouteRule> rows = routeRuleMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteRule>().eq(ProductionRouteRule::getTenantId, tenantId));
        List<ProductionRouteRule> out = new ArrayList<>();
        if (rows != null) {
            for (ProductionRouteRule row : rows) {
                if (Integer.valueOf(0).equals(row.getDeleted())) out.add(row);
            }
        }
        return out;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
