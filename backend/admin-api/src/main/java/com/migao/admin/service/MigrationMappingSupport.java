package com.migao.admin.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.dto.MigrationField;
import com.migao.admin.exception.BusinessException;
import org.springframework.util.StringUtils;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 「旧表头 → 规范字段」映射建议的**唯一算法实现点**（issue #9761，从客户导入抽出）。
 *
 * <p>客户 / 期初库存 / 历史订单三类迁移共用同一套排序与去重规则：
 * ① <b>精确表头匹配优先于包含匹配</b>（否则「客户」这种泛别名会抢走「客户等级 / 客户电话」）；
 * ② 同一源列只映射一次、同一目标字段只映射一次；③ AI 只补空位，**非法索引 / 未知字段 / 低置信度一律丢弃**。</p>
 *
 * <p>为什么必须收敛到一处：三份迁移各写一份「谁赢」的规则，必然出现「同一份表头在库存页和订单页
 * 得到不同映射」—— 而两边都"看起来能用"，没有任何断言会因此变红。</p>
 */
final class MigrationMappingSupport {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private MigrationMappingSupport() {
    }

    /**
     * 校验并规范化页面提交的 mapping JSON（`{"targetField": sourceIndex}`）。
     *
     * <p>失败一律 422（调用方 bug 或用户漏映射），且**早于任何解析/写入**：未知字段、
     * 下标越界、同一源列映射到两个目标、必填字段未映射 —— 四条都在这里挡住。</p>
     */
    static Map<String, Integer> parseMapping(String mappingJson, List<String> headers,
                                             List<MigrationField> fields) {
        if (!StringUtils.hasText(mappingJson)) {
            throw BusinessException.validationError("缺少列映射；请先分析并确认映射");
        }
        Map<String, Integer> raw;
        try {
            raw = MAPPER.readValue(mappingJson, new TypeReference<Map<String, Integer>>() {
            });
        } catch (Exception e) {
            throw BusinessException.validationError("列映射不是合法 JSON");
        }
        if (raw == null || raw.isEmpty()) {
            throw BusinessException.validationError("列映射为空");
        }
        Set<String> supported = new HashSet<>();
        for (MigrationField field : fields) {
            supported.add(field.key());
        }
        Map<String, Integer> mapping = new LinkedHashMap<>();
        Set<Integer> usedSources = new HashSet<>();
        for (Map.Entry<String, Integer> entry : raw.entrySet()) {
            String target = entry.getKey();
            Integer source = entry.getValue();
            if (!supported.contains(target)) {
                throw BusinessException.validationError("未知目标字段：" + target);
            }
            if (source == null || source < 0 || source >= headers.size()) {
                throw BusinessException.validationError("列映射下标越界：" + target);
            }
            if (!usedSources.add(source)) {
                throw BusinessException.validationError("同一源列不能映射到多个目标字段");
            }
            mapping.put(target, source);
        }
        for (MigrationField field : fields) {
            if (field.required() && !mapping.containsKey(field.key())) {
                throw BusinessException.validationError("缺少必填字段映射：" + field.label() + "（" + field.key() + "）");
            }
        }
        return mapping;
    }

    /** 取一行里某个目标字段的值（未映射 / 越界 ⇒ 空串，不抛）。 */
    static String value(List<String> row, Map<String, Integer> mapping, String key) {
        Integer index = mapping.get(key);
        if (index == null || index < 0 || index >= row.size()) {
            return "";
        }
        String value = row.get(index);
        return value == null ? "" : value.trim();
    }

    /**
     * 确定性表头别名匹配（不依赖 AI）。AI 不可用/返回垃圾时仍能给出一版建议。
     * 同一 source 只映射一次、同一 target 只映射一次；精确匹配优先于包含匹配。
     */
    static List<MappingSuggestion> deterministic(List<MigrationField> fields, List<String> headers) {
        Map<String, MappingSuggestion> byTarget = new LinkedHashMap<>();
        Set<Integer> usedSources = new HashSet<>();
        List<String> normalizedHeaders = headers.stream().map(MigrationMappingSupport::normalize).toList();

        // 第一遍：只认**精确表头**。必须先于包含匹配跑，否则 displayName 的泛别名「客户」
        // 会抢走「客户等级 / 客户电话 / 客户备注」这类更具体的列；而更具体字段的精确别名
        // 才是更强证据。同一字段有多个精确候选时取最长别名（更具体）。
        for (MigrationField field : fields) {
            int bestSource = -1;
            int bestAliasLength = -1;
            String bestAlias = null;
            for (int i = 0; i < normalizedHeaders.size(); i++) {
                if (usedSources.contains(i)) {
                    continue;
                }
                String header = normalizedHeaders.get(i);
                if (header.isEmpty()) {
                    continue;
                }
                for (String alias : field.aliases()) {
                    String normalizedAlias = normalize(alias);
                    if (normalizedAlias.isEmpty() || !header.equals(normalizedAlias)) {
                        continue;
                    }
                    if (normalizedAlias.length() > bestAliasLength) {
                        bestAliasLength = normalizedAlias.length();
                        bestSource = i;
                        bestAlias = alias;
                    }
                }
            }
            if (bestSource >= 0) {
                usedSources.add(bestSource);
                byTarget.put(field.key(), new MappingSuggestion(
                        bestSource,
                        headers.get(bestSource),
                        field.key(),
                        0.99,
                        "表头精确匹配「" + bestAlias + "」"
                ));
            }
        }

        // 第二遍：模糊匹配（包含 / 反向包含），只补还没被精确匹配占用的 target/source。
        for (MigrationField field : fields) {
            if (byTarget.containsKey(field.key())) {
                continue;
            }
            int bestSource = -1;
            int bestScore = 0;
            String bestAlias = null;
            boolean exact = false;
            for (int i = 0; i < normalizedHeaders.size(); i++) {
                if (usedSources.contains(i)) {
                    continue;
                }
                String header = normalizedHeaders.get(i);
                if (header.isEmpty()) {
                    continue;
                }
                for (String alias : field.aliases()) {
                    String a = normalize(alias);
                    if (a.isEmpty()) {
                        continue;
                    }
                    int score;
                    boolean isExact;
                    if (header.equals(a)) {
                        score = 1000 + a.length();
                        isExact = true;
                    } else if (header.contains(a)) {
                        score = 100 + a.length();
                        isExact = false;
                    } else if (a.contains(header) && header.length() >= 2) {
                        score = 50 + header.length();
                        isExact = false;
                    } else {
                        continue;
                    }
                    if (score > bestScore) {
                        bestScore = score;
                        bestSource = i;
                        bestAlias = alias;
                        exact = isExact;
                    }
                }
            }
            if (bestSource >= 0) {
                usedSources.add(bestSource);
                byTarget.put(field.key(), new MappingSuggestion(
                        bestSource,
                        headers.get(bestSource),
                        field.key(),
                        exact ? 0.99 : 0.9,
                        "表头" + (exact ? "精确匹配" : "包含") + "「" + bestAlias + "」"
                ));
            }
        }
        return sortedBySource(byTarget.values());
    }

    /** 确定性建议优先；AI 只补未占用的 source/target，非法索引/未知字段丢弃。 */
    static List<MappingSuggestion> merge(List<MappingSuggestion> deterministic,
                                         MigrationAiClient.Result ai,
                                         List<String> headers,
                                         List<MigrationField> fields) {
        Set<String> supported = new HashSet<>();
        for (MigrationField field : fields) {
            supported.add(field.key());
        }
        Map<String, MappingSuggestion> byTarget = new LinkedHashMap<>();
        Set<Integer> usedSources = new HashSet<>();
        for (MappingSuggestion s : deterministic) {
            byTarget.put(s.targetField(), s);
            usedSources.add(s.sourceIndex());
        }
        if (ai != null) {
            for (MappingSuggestion s : ai.suggestions()) {
                if (!supported.contains(s.targetField())) {
                    continue;
                }
                if (s.sourceIndex() < 0 || s.sourceIndex() >= headers.size()) {
                    continue;
                }
                if (usedSources.contains(s.sourceIndex()) || byTarget.containsKey(s.targetField())) {
                    continue;
                }
                if (s.confidence() < 0.4) {
                    continue;
                }
                double confidence = Math.max(0.0, Math.min(1.0, s.confidence()));
                byTarget.put(s.targetField(), new MappingSuggestion(
                        s.sourceIndex(), headers.get(s.sourceIndex()), s.targetField(), confidence,
                        StringUtils.hasText(s.reason()) ? s.reason() : "AI 建议"));
                usedSources.add(s.sourceIndex());
            }
        }
        return sortedBySource(byTarget.values());
    }

    private static List<MappingSuggestion> sortedBySource(java.util.Collection<MappingSuggestion> values) {
        List<MappingSuggestion> sorted = new ArrayList<>(values);
        sorted.sort((a, b) -> Integer.compare(a.sourceIndex(), b.sourceIndex()));
        return sorted;
    }

    static String normalize(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        String normalized = Normalizer.normalize(value.trim(), Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT);
        return normalized.replaceAll("[\\s_\\-—（）()\\[\\]【】:：*/,，.。]+", "");
    }
}
