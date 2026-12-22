package com.migao.admin.service;

import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * 余料带回 / 绑带专属件码的生成与读面整形（V260 / issue #10438）。
 *
 * <p>从 {@link ProductionService} 拆出的独立承载：专属码的触发口径（租户
 * {@code wash_label_print} + 快照 {@code specialOptions}）、短码分配、读面
 * {@code option_codes} 与撤销补码只有这一份实现（生产 / 单测共用同一份）。</p>
 */
final class ProductionOptionTokens {

    private ProductionOptionTokens() {
    }

    /** 实例化（含存量单重新实例化）时按快照补专属件码；已存在行不动，缺失列只补缺。 */
    static void ensure(ProcessingOrder po, ProcessingSetPartTokenMapper mapper,
                       ProductionOptionCatalogService catalog,
                       Map<String, ProcessingOrderSet> setByGroup,
                       Map<String, String> itemGroupKey,
                       Map<String, String> positionKindByItem, Long tenantId) {
        if (po == null || mapper == null) {
            return;
        }
        Map<String, List<String>> labelsByItem = labelsByItem(po);
        if (labelsByItem.isEmpty()) {
            return;
        }
        Set<String> enabled = enabledLabels(catalog, tenantId);
        for (Map.Entry<String, List<String>> entry : labelsByItem.entrySet()) {
            String itemId = entry.getKey();
            String derivedKey = itemGroupKey.get(itemId);
            ProcessingOrderSet set = derivedKey == null ? null : setByGroup.get(derivedKey);
            if (set == null) {
                continue;
            }
            for (String label : entry.getValue()) {
                if (label == null || label.isBlank() || !enabled.contains(label)) {
                    continue;
                }
                int inserted = mapper.insertOptionIgnoreConflict(
                        new ProcessingSetPartTokenMapper.OptionTokenRow(
                                UUID.randomUUID().toString().replace("-", ""), tenantId, po.getId(),
                                set.getId(), itemId, positionKindByItem.get(itemId), label,
                                UUID.randomUUID().toString().replace("-", ""),
                                WorkerShortLinkService.allocateUnique(mapper),
                                OffsetDateTime.now(), OffsetDateTime.now(), 0));
                if (inserted == 0) {
                    mapper.fillMissingOptionShortCode(tenantId, set.getId(), itemId, label,
                            WorkerShortLinkService.allocateUnique(mapper), OffsetDateTime.now());
                    mapper.fillMissingOptionToken(tenantId, set.getId(), itemId, label,
                            UUID.randomUUID().toString().replace("-", ""), OffsetDateTime.now());
                }
            }
        }
    }

    /** 本加工单的全部件码（成品帘 + 专属件）：一次查询。 */
    static List<ProcessingSetPartToken> pieceTokenRows(ProcessingSetPartTokenMapper mapper,
                                                        ProcessingOrder po, Long tenantId) {
        if (po == null || mapper == null) {
            return List.of();
        }
        List<ProcessingSetPartToken> rows = mapper.selectList(
                new com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<ProcessingSetPartToken>()
                        .eq(ProcessingSetPartToken::getProcessingOrderId, po.getId())
                        .eq(ProcessingSetPartToken::getTenantId, tenantId)
                        .eq(ProcessingSetPartToken::getDeleted, 0));
        return rows == null ? List.of() : rows;
    }

    static Map<String, ProcessingSetPartToken> partTokensByItemId(List<ProcessingSetPartToken> rows) {
        Map<String, ProcessingSetPartToken> byItemId = new LinkedHashMap<>();
        for (ProcessingSetPartToken row : rows == null ? List.<ProcessingSetPartToken>of() : rows) {
            if (org.springframework.util.StringUtils.hasText(row.getOrderItemId()) && !row.isOptionPiece()) {
                byItemId.putIfAbsent(row.getOrderItemId(), row);
            }
        }
        return byItemId;
    }

    static Map<String, List<ProcessingSetPartToken>> optionTokensByItemId(List<ProcessingSetPartToken> rows) {
        Map<String, List<ProcessingSetPartToken>> byItemId = new LinkedHashMap<>();
        for (ProcessingSetPartToken row : rows == null ? List.<ProcessingSetPartToken>of() : rows) {
            if (row.isOptionPiece() && org.springframework.util.StringUtils.hasText(row.getOrderItemId())) {
                byItemId.computeIfAbsent(row.getOrderItemId(), key -> new ArrayList<>()).add(row);
            }
        }
        return byItemId;
    }

    /** 读面 {@code positions[].option_codes[]}：键恒在（无专属件 = 空数组）。 */
    static List<Map<String, Object>> optionCodeViews(List<ProcessingSetPartToken> optionTokens,
                                                     Function<ProcessingSetPartToken, String> scanUrl) {
        List<Map<String, Object>> codes = new ArrayList<>();
        if (optionTokens == null) {
            return codes;
        }
        for (ProcessingSetPartToken token : optionTokens) {
            Map<String, Object> code = new LinkedHashMap<>();
            code.put("label", token.getOptionName());
            code.put("part_token", token.getToken());
            code.put("part_short_code", token.getShortCode());
            code.put("scan_url", scanUrl == null ? null : scanUrl.apply(token));
            codes.add(code);
        }
        return codes;
    }

    /** 撤销后重新发码：按件类型只补缺；不改任何已存在的码。 */
    static int fillRevoked(ProcessingSetPartTokenMapper mapper, ProcessingSetPartToken row,
                           Long tenantId, OffsetDateTime now) {
        if (row.isOptionPiece()) {
            return mapper.fillMissingOptionToken(tenantId, row.getSetId(), row.getOrderItemId(),
                    row.getOptionName(), UUID.randomUUID().toString().replace("-", ""), now);
        }
        return mapper.fillMissingToken(tenantId, row.getSetId(), row.getOrderItemId(),
                UUID.randomUUID().toString().replace("-", ""), now);
    }

    /** 快照每一行勾选的专属唛语义名（去重、保序）；无快照 / 坏值 ⇒ 空。 */
    private static Map<String, List<String>> labelsByItem(ProcessingOrder po) {
        Map<String, List<String>> labelsByItem = new LinkedHashMap<>();
        if (po == null || !(po.getItemsSnapshot() instanceof List<?> rows)) {
            return labelsByItem;
        }
        for (Object rawRow : rows) {
            if (!(rawRow instanceof Map<?, ?> row)) {
                continue;
            }
            Object rawId = row.get("itemId") != null ? row.get("itemId") : row.get("item_id");
            if (rawId == null) {
                continue;
            }
            Object rawOptions = row.get("specialOptions") != null
                    ? row.get("specialOptions") : row.get("special_options");
            if (!(rawOptions instanceof List<?> options)) {
                continue;
            }
            LinkedHashSet<String> labels = new LinkedHashSet<>();
            for (Object raw : options) {
                if (!(raw instanceof String name) || name.isBlank()) {
                    continue;
                }
                String display = OptionFamilyNames.displayName(name.trim());
                if (display != null && !display.isBlank()) {
                    labels.add(display);
                }
            }
            if (!labels.isEmpty()) {
                labelsByItem.put(String.valueOf(rawId), new ArrayList<>(labels));
            }
        }
        return labelsByItem;
    }

    /** 本租户打开了「专属水洗唛」的语义名；服务未装配 ⇒ 回落内置两类（与默认开关同口径）。 */
    private static Set<String> enabledLabels(ProductionOptionCatalogService catalog, Long tenantId) {
        if (catalog == null) {
            return Set.of(OptionFamilyNames.TAKE_AWAY_BASE, OptionFamilyNames.BANDING_BASE);
        }
        LinkedHashSet<String> enabled = new LinkedHashSet<>();
        for (Map<String, Object> group : catalog.list(tenantId)) {
            if (Boolean.TRUE.equals(group.get("wash_label_print")) && group.get("key") != null) {
                enabled.add(String.valueOf(group.get("key")));
            }
        }
        return enabled;
    }
}
