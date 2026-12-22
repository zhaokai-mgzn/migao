package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionOperationDefinitionVersion;
import com.migao.admin.entity.ProductionOperationPosition;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionVersionMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 工序定义读 / 写面（V249，issue #10181 = 总单 #10172 的 P1b）。
 *
 * <p>新模型：{@code production_operation_definitions} 是一租户一道逻辑工序一行的**唯一配置真值源**
 * （身份 / 单价 / 启停 / 作用域）；旧的 {@code production_operations} 降为**执行兼容表**
 * （工人端快照名 / 数量引擎变体名），本类只把它当作兼容镜像读写。</p>
 *
 * <p>过渡期刻意保留的兼容：旧变体表仍存在时，新增 / 修改 / 删除定义会同步镜像旧行；
 * 旧表里已有的变体名（{@code 精裁-布} / {@code 布三边}）继续供实例化侧解析执行名。
 * 这不改变配置真值源：价与身份只从定义表读。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionOperationDefinitionService {

    private static final Set<String> STATUSES = Set.of("active", "disabled");
    private static final Set<String> SCOPES = Set.of("position", "set");
    private static final String DEFAULT_SCOPE = "position";
    private static final Set<String> PRICE_WRITABLE_KEYS = Set.of("unit_price");
    private static final Set<String> PRICE_RETIRED_KEYS = Set.of("applicable");
    private static final BigDecimal ZERO = BigDecimal.ZERO;
    private static final String STATUS_ACTIVE = ProductionOperationDefinition.STATUS_ACTIVE;
    private static final String STATUS_DISABLED = ProductionOperationDefinition.STATUS_DISABLED;

    private final ProductionOperationDefinitionMapper definitionMapper;
    private final ProductionOperationDefinitionVersionMapper versionMapper;
    private final ProductionOperationMapper legacyOperationMapper;
    private final ProductionOperationCommandService legacyCommandService;
    private final ProductionOperationQueryService productionOperationQueryService;

    // ══════════════════════════ 读面 ══════════════════════════

    /** 工序目录（与旧 {@code operations-catalog} 同形；一租户一道逻辑工序一行）。 */
    public Map<String, Object> catalog(Long tenantId, boolean includeDisabled) {
        List<ProductionOperationDefinition> rows = definitions(tenantId, includeDisabled);
        Map<String, List<Map<String, Object>>> grouped = new LinkedHashMap<>();
        for (ProductionOperationDefinition def : rows) {
            String group = def.getGroupName() == null ? "其他" : def.getGroupName();
            grouped.computeIfAbsent(group, key -> new ArrayList<>()).add(catalogItemView(def));
        }
        List<Map<String, Object>> groups = new ArrayList<>();
        grouped.forEach((group, items) -> {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("group", group);
            entry.put("operations", items);
            groups.add(entry);
        });
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("total", rows.size());
        result.put("groups", groups);
        return result;
    }

    /**
     * 价目列表投影（10 键，与旧读面同形）：一行 = 一道工序，不再有部位矩阵行。
     * {@code variant_operation_id} 暂沿用键名，值 = 定义 id（与目录 {@code id} 同一个寻址键）。
     */
    public List<Map<String, Object>> operationPositions(Long tenantId) {
        List<ProductionOperationDefinition> rows = new ArrayList<>(definitions(tenantId, true));
        rows.sort(Comparator.comparing(ProductionOperationDefinition::getName,
                Comparator.nullsLast(String::compareTo)));
        List<Map<String, Object>> items = new ArrayList<>();
        for (ProductionOperationDefinition def : rows) {
            items.add(positionRowView(def));
        }
        return items;
    }

    /** 工序定义按名索引（供路线分层按 scope 分区；值为目录同形读面）。 */
    public Map<String, Map<String, Object>> definitionsByName(Long tenantId) {
        Map<String, Map<String, Object>> views = new LinkedHashMap<>();
        for (ProductionOperationDefinition def : definitions(tenantId, true)) {
            views.put(def.getName(), catalogItemView(def));
        }
        return views;
    }

    /**
     * 实例化 / 补价共用的价行适配：把定义投影成旧 {@link ProductionOperationPosition} 形态，
     * 让既有 {@code collapseToLogical} 与路线解析代码零改动地读到唯一价源（NULL 仍为未定价）。
     */
    public List<ProductionOperationPosition> priceRows(Long tenantId) {
        List<ProductionOperationDefinition> rows = definitions(tenantId, true);
        List<ProductionOperationPosition> out = new ArrayList<>();
        for (ProductionOperationDefinition def : rows) {
            out.add(ProductionOperationPosition.builder()
                    .id(def.getId())
                    .tenantId(def.getTenantId())
                    .logicalName(def.getName())
                    .position(ProductionOperationQueryService.COLLAPSE_NEUTRAL_POSITION)
                    .unitPrice(def.getUnitPrice())
                    .applicable(true)
                    .createdAt(def.getCreatedAt())
                    .updatedAt(def.getUpdatedAt())
                    .deleted(0)
                    .build());
        }
        return out;
    }

    // ══════════════════════════ 写面：工序定义 ══════════════════════════

    /**
     * 新增工序：验证 / 旧行镜像沿用旧写面（保留位置/单位/状态等既有校验），随后提升为定义行。
     * 对外寻址一律返回定义 id；旧变体 id 仅作为迁移期兼容镜像存在。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> create(Map<String, Object> body, Long tenantId) {
        String name = requiredName(body == null ? null : body.get("name"));
        if (definitionByName(tenantId, name) != null) {
            throw BusinessException.conflict("工序「" + name + "」已存在",
                    "同名工序只能有一条：改它的单价/状态，或换一个工序名");
        }
        Map<String, Object> legacyView = legacyCommandService.create(body, tenantId);
        ensureDefinitions(tenantId);
        ProductionOperationDefinition def = definitionByName(tenantId, name);
        if (def == null) {
            throw BusinessException.validationError("新增工序未生成定义行，请刷新后重试");
        }
        Map<String, Object> view = catalogItemView(def);
        copyCompatKeys(legacyView, view, "created_positions", "skipped_positions");
        withQtyHint(view);
        return view;
    }

    /**
     * 更新工序设置（部分更新）：由旧写面先做字段/取值校验并同步旧镜像，再把结果落到定义。
     * 定义单价只在 body 显式带 {@code unit_price} 时跟随旧行（无 body 价则保持定义当前价，
     * 不让旧工序库行价把新真值覆盖回去）。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> update(String id, Map<String, Object> body, Long tenantId) {
        ProductionOperationDefinition def = requireDefinition(id, tenantId);
        ProductionOperation legacy = representativeLegacy(tenantId, def);
        Map<String, Object> legacyView = legacyCommandService.update(legacy.getId(), body, tenantId);
        ProductionOperation refreshed = legacyOperationMapper.selectById(legacy.getId());
        ProductionOperationDefinition next = definitionWithLegacy(def, refreshed,
                body != null && body.containsKey("unit_price"));
        boolean changed = !sameDefinition(def, next);
        if (changed) {
            persistDefinition(next);
            appendVersion(next);
            mirrorLegacy(next, tenantId);
        }
        Map<String, Object> view = catalogItemView(next);
        copyCompatKeys(legacyView, view, "created_positions", "skipped_positions");
        withQtyHint(view);
        return view;
    }

    /**
     * 删除工序（两参 = 保留旧校验；一键 = 摘格/删规则后删）。
     * 旧变体逐条走既有删除面（那里有主线 / 规则 / 矩阵护栏），最后软删定义行。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> delete(String id, Long tenantId, boolean detach) {
        ProductionOperationDefinition def = requireDefinition(id, tenantId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", def.getId());
        result.put("deleted", true);
        result.put("detached_positions", 0);
        result.put("deleted_positions", 0);
        result.put("deleted_rules", 0);
        if (Integer.valueOf(1).equals(def.getDeleted())) {
            return result;
        }
        List<ProductionOperation> variants = legacyVariants(tenantId, def.getName());
        for (ProductionOperation variant : variants) {
            Map<String, Object> one = detach
                    ? legacyCommandService.deleteDetaching(variant.getId(), tenantId)
                    : legacyCommandService.delete(variant.getId(), tenantId);
            result.put("detached_positions", intOf(result.get("detached_positions")) + intOf(one.get("detached_positions")));
            result.put("deleted_positions", intOf(result.get("deleted_positions")) + intOf(one.get("deleted_positions")));
            result.put("deleted_rules", intOf(result.get("deleted_rules")) + intOf(one.get("deleted_rules")));
        }
        OffsetDateTime now = OffsetDateTime.now();
        int rows = definitionMapper.update(null, new LambdaUpdateWrapper<ProductionOperationDefinition>()
                .eq(ProductionOperationDefinition::getId, def.getId())
                .eq(ProductionOperationDefinition::getTenantId, tenantId)
                .eq(ProductionOperationDefinition::getDeleted, 0)
                .set(ProductionOperationDefinition::getDeleted, 1)
                .set(ProductionOperationDefinition::getUpdatedAt, now));
        if (rows == 0) {
            throw BusinessException.conflict("工序已被其他请求删除（并发操作）",
                    "刷新页面后重试；该工序已由另一个请求删除");
        }
        log.info("软删工序定义: tenantId={}, definitionId={}, name={}, variants={}",
                tenantId, def.getId(), def.getName(), variants.size());
        return result;
    }

    /** 价目行改价（唯一可写键 = unit_price；NULL = 未定价，0 = 明确定价 0 元）。 */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> updatePrice(String id, Map<String, Object> body, Long tenantId) {
        if (id != null) {
            definitionMapper.lockById(id);
        }
        ProductionOperationDefinition def = requireDefinition(id, tenantId);
        BigDecimal previous = def.getUnitPrice();
        BigDecimal next = previous;
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        if (body != null) {
            for (String key : body.keySet()) {
                if (PRICE_WRITABLE_KEYS.contains(key)) {
                    continue;
                }
                if (PRICE_RETIRED_KEYS.contains(key)) {
                    details.add(BusinessException.detail(key,
                            "部位适用性已退场，不再受理该字段 —— 价目只承载一道工序的计件单价；请只传 unit_price"));
                } else {
                    details.add(BusinessException.detail(key,
                            "不是价目写面的可写键（合法键：" + PRICE_WRITABLE_KEYS + "）；词表外的键一律拒绝"));
                }
            }
            if (body.containsKey("unit_price")) {
                next = parsePrice(body.get("unit_price"), details);
            }
        }
        if (!details.isEmpty()) {
            throw BusinessException.validationError(
                    "价目更新未通过校验（" + details.size() + " 条问题）", details,
                    "可写键只有 unit_price；要表示「未定价」请传 null，**不要**传 0");
        }
        OffsetDateTime now = OffsetDateTime.now();
        definitionMapper.update(null, new LambdaUpdateWrapper<ProductionOperationDefinition>()
                .eq(ProductionOperationDefinition::getId, def.getId())
                .eq(ProductionOperationDefinition::getTenantId, tenantId)
                .eq(ProductionOperationDefinition::getDeleted, 0)
                .set(ProductionOperationDefinition::getUnitPrice, next)
                .set(ProductionOperationDefinition::getUpdatedAt, now));
        def.setUnitPrice(next);
        def.setUpdatedAt(now);
        if (!samePrice(previous, next)) {
            appendVersion(def);
        }
        mirrorLegacyPrice(def, tenantId);
        return positionRowView(def);
    }

    /**
     * 新模型下每道工序天然有且仅有一个单价（可为未定价），旧「补一行」入口不再适用。
     * 显式 422 而不是静默写旧矩阵：避免调用方以为补价生效而新读面仍是一行。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> createPriceRow(Map<String, Object> body, Long tenantId) {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        String logicalName = "";
        if (body != null && body.get("logical_name") != null) {
            logicalName = String.valueOf(body.get("logical_name")).trim();
        }
        if (logicalName.isEmpty()) {
            details.add(BusinessException.detail("logical_name", "必须给工序的逻辑名（如「配料」）"));
        }
        if (details.isEmpty() && definitionByName(tenantId, logicalName) != null) {
            details.add(BusinessException.detail("logical_name",
                    "「" + logicalName + "」已有单价行 —— 新模型每道工序自带一行，请直接改价"));
        } else if (details.isEmpty()) {
            details.add(BusinessException.detail("logical_name",
                    "工序库里没有「" + logicalName + "」这道工序 —— 先新建工序"));
        }
        throw BusinessException.validationError(
                "补价目行已不适用（" + details.size() + " 条问题）", details,
                "新模型每道工序自带唯一单价：直接改该工序的计件单价即可；要新增工序，请先在工序设置里新增它");
    }

    /** 新模型下不存在独立单价行：残留清理入口显式拒绝，不静默写回旧矩阵。 */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> deletePriceRow(String id, Long tenantId) {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        details.add(BusinessException.detail("id",
                "新模型每道工序自带唯一单价行，不存在可单独清理的残留行 —— 删除工序请到工序设置里删除该工序"));
        throw BusinessException.validationError("清理单价行已不适用（1 条问题）", details,
                "要删除某道工序，请到工序设置里删除；要改价，直接改该工序的计件单价");
    }

    /**
     * 把旧工序库中尚无定义行的逻辑工序补成定义（新租户种子 / 迁移后补种）。
     * 只补缺、不覆盖既有定义；价取旧读面同一份 {@code collapseToLogical} 结果（NULL 保留）。
     */
    @Transactional(rollbackFor = Exception.class)
    public int ensureDefinitions(Long tenantId) {
        List<ProductionOperation> legacy = legacyRows(tenantId);
        if (legacy.isEmpty()) {
            return 0;
        }
        Map<String, List<ProductionOperation>> byLogical = new LinkedHashMap<>();
        for (ProductionOperation op : legacy) {
            String logical = logicalNameOf(op);
            if (logical == null || logical.isBlank()) {
                continue;
            }
            byLogical.computeIfAbsent(logical, key -> new ArrayList<>()).add(op);
        }
        Map<String, BigDecimal> prices = new LinkedHashMap<>();
        for (ProductionOperationPosition row : ProductionOperationQueryService.collapseToLogical(
                productionOperationQueryService.operationPositions(tenantId))) {
            prices.put(row.getLogicalName(), row.getUnitPrice());
        }
        Set<String> existing = new LinkedHashSet<>();
        for (ProductionOperationDefinition def : definitions(tenantId, true)) {
            existing.add(def.getName());
        }
        int inserted = 0;
        for (Map.Entry<String, List<ProductionOperation>> entry : byLogical.entrySet()) {
            if (existing.contains(entry.getKey())) {
                continue;
            }
            ProductionOperation rep = representative(entry.getValue(), entry.getKey());
            ProductionOperationDefinition def = ProductionOperationDefinition.builder()
                    .tenantId(tenantId)
                    .name(entry.getKey())
                    .groupName(rep.getGroupName() == null ? "其他" : rep.getGroupName())
                    .unit(rep.getUnit() == null ? "米" : ProductionOperationQueryService.displayUnit(rep.getUnit()))
                    .scope(rep.getScope() == null ? DEFAULT_SCOPE : rep.getScope())
                    .unitPrice(prices.get(entry.getKey()))
                    .isStartMarker(Boolean.TRUE.equals(rep.getIsStartMarker()))
                    .sortOrder(rep.getSortOrder() == null ? 0 : rep.getSortOrder())
                    .status(STATUS_ACTIVE.equals(rep.getStatus()) ? STATUS_ACTIVE : STATUS_DISABLED)
                    .source(rep.getSource())
                    .createdAt(rep.getCreatedAt() == null ? OffsetDateTime.now() : rep.getCreatedAt())
                    .updatedAt(OffsetDateTime.now())
                    .deleted(0)
                    .build();
            try {
                definitionMapper.insert(def);
            } catch (DuplicateKeyException e) {
                // 并发 / 重跑窗口：同名定义已由另一请求或 V250 插入 ⇒ 不重复造版本行
                log.info("工序定义已存在，跳过补齐: tenantId={}, name={}", tenantId, def.getName());
                continue;
            }
            appendVersion(def);
            inserted++;
        }
        if (inserted > 0) {
            log.info("补齐工序定义: tenantId={}, inserted={}", tenantId, inserted);
        }
        return inserted;
    }

    // ══════════════════════════ 内部 ══════════════════════════

    private List<ProductionOperationDefinition> definitions(Long tenantId, boolean includeDisabled) {
        LambdaQueryWrapper<ProductionOperationDefinition> query =
                new LambdaQueryWrapper<ProductionOperationDefinition>()
                        .eq(ProductionOperationDefinition::getTenantId, tenantId)
                        .eq(ProductionOperationDefinition::getDeleted, 0);
        if (!includeDisabled) {
            query.eq(ProductionOperationDefinition::getStatus, "active");
        }
        query.orderByAsc(ProductionOperationDefinition::getSortOrder)
                .orderByAsc(ProductionOperationDefinition::getName);
        List<ProductionOperationDefinition> rows = definitionMapper.selectList(query);
        return rows == null ? List.of() : rows;
    }

    private ProductionOperationDefinition requireDefinition(String id, Long tenantId) {
        ProductionOperationDefinition def = id == null ? null : definitionMapper.selectById(id);
        if (def == null || !tenantId.equals(def.getTenantId())
                || !Integer.valueOf(0).equals(def.getDeleted())) {
            throw BusinessException.notFound("工序");
        }
        return def;
    }

    private ProductionOperationDefinition definitionByName(Long tenantId, String name) {
        if (tenantId == null || name == null) {
            return null;
        }
        ProductionOperationDefinition def = definitionMapper.selectOne(
                new LambdaQueryWrapper<ProductionOperationDefinition>()
                        .eq(ProductionOperationDefinition::getTenantId, tenantId)
                        .eq(ProductionOperationDefinition::getName, name)
                        .eq(ProductionOperationDefinition::getDeleted, 0));
        return def;
    }

    private Map<String, Object> catalogItemView(ProductionOperationDefinition def) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("id", def.getId());
        view.put("name", def.getName());
        view.put("library_name", def.getName());
        view.put("group", def.getGroupName());
        view.put("position", null);
        view.put("scope", def.getScope());
        view.put("unit", ProductionOperationQueryService.displayUnit(def.getUnit()));
        // 未定价必须是 null（不是 0）；旧读面这里做过 nz(...)，新模型不再折 0。
        view.put("unit_price", def.getUnitPrice());
        view.put("is_must_finish", false);
        view.put("is_start_marker", Boolean.TRUE.equals(def.getIsStartMarker()));
        view.put("source", def.getSource());
        view.put("status", def.getStatus());
        view.put("qty_rule_missing", ProductionOperationQueryService.qtyRuleMissing(def.getName(), ProductionOperationQueryService.displayUnit(def.getUnit())));
        return view;
    }

    private Map<String, Object> positionRowView(ProductionOperationDefinition def) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("id", def.getId());
        view.put("operation", def.getName());
        view.put("position", ProductionOperationQueryService.COLLAPSE_NEUTRAL_POSITION);
        view.put("unit_price", def.getUnitPrice());
        view.put("applicable", true);
        view.put("variant_operation_id", def.getId());
        view.put("unit", ProductionOperationQueryService.displayUnit(def.getUnit()));
        view.put("group", def.getGroupName());
        view.put("scope", def.getScope());
        view.put("is_must_finish", false);
        return view;
    }

    private void withQtyHint(Map<String, Object> view) {
        if (Boolean.TRUE.equals(view.get(ProductionOperationQueryService.QTY_RULE_MISSING_KEY))) {
            view.put("qty_rule_hint", ProductionOperationQueryService.QTY_RULE_MISSING_HINT);
        }
    }

    private static void copyCompatKeys(Map<String, Object> from, Map<String, Object> to, String... keys) {
        if (from == null) {
            return;
        }
        for (String key : keys) {
            if (from.containsKey(key)) {
                to.put(key, from.get(key));
            }
        }
    }

    private List<ProductionOperation> legacyRows(Long tenantId) {
        List<ProductionOperation> rows = legacyOperationMapper.selectList(
                new LambdaQueryWrapper<ProductionOperation>()
                        .eq(ProductionOperation::getTenantId, tenantId)
                        .eq(ProductionOperation::getDeleted, 0)
                        .orderByAsc(ProductionOperation::getSortOrder)
                        .orderByAsc(ProductionOperation::getName));
        return rows == null ? List.of() : rows;
    }

    private List<ProductionOperation> legacyVariants(Long tenantId, String logicalName) {
        List<ProductionOperation> out = new ArrayList<>();
        for (ProductionOperation op : legacyRows(tenantId)) {
            if (logicalName.equals(logicalNameOf(op))) {
                out.add(op);
            }
        }
        return out;
    }

    private static String logicalNameOf(ProductionOperation op) {
        return op == null ? null : ProductionOperationQueryService.logicalOperationName(op.getName());
    }

    private ProductionOperation representativeLegacy(Long tenantId, ProductionOperationDefinition def) {
        List<ProductionOperation> variants = legacyVariants(tenantId, def.getName());
        if (!variants.isEmpty()) {
            return representative(variants, def.getName());
        }
        // 理论不应发生（定义必来自旧行或有镜像）；仍补一条，避免定义成为无执行名可用的孤岛。
        insertLegacyMirror(def, tenantId);
        variants = legacyVariants(tenantId, def.getName());
        return representative(variants, def.getName());
    }

    private static ProductionOperation representative(List<ProductionOperation> rows, String logicalName) {
        return rows.stream().min(Comparator
                .comparingInt((ProductionOperation op) -> "active".equals(op.getStatus()) ? 0 : 1)
                .thenComparingInt(op -> "布帘".equals(op.getPosition()) ? 0 : 1)
                .thenComparingInt(op -> logicalName.equals(op.getName()) ? 0 : 1)
                .thenComparingInt(op -> op.getPosition() == null ? 1 : 0)
                .thenComparing(op -> op.getId() == null ? "" : op.getId())).orElseThrow();
    }

    private ProductionOperationDefinition definitionWithLegacy(ProductionOperationDefinition def,
                                                              ProductionOperation legacy,
                                                              boolean takePrice) {
        return ProductionOperationDefinition.builder()
                .id(def.getId())
                .tenantId(def.getTenantId())
                .name(def.getName())
                .groupName(legacy.getGroupName() == null ? "其他" : legacy.getGroupName())
                .unit(legacy.getUnit() == null ? "米" : ProductionOperationQueryService.displayUnit(legacy.getUnit()))
                .scope(legacy.getScope() == null ? DEFAULT_SCOPE : legacy.getScope())
                .unitPrice(takePrice && legacy.getUnitPrice() != null ? legacy.getUnitPrice() : def.getUnitPrice())
                .isStartMarker(Boolean.TRUE.equals(legacy.getIsStartMarker()))
                .sortOrder(legacy.getSortOrder() == null ? 0 : legacy.getSortOrder())
                .status(STATUS_ACTIVE.equals(legacy.getStatus()) ? STATUS_ACTIVE : STATUS_DISABLED)
                .source(legacy.getSource())
                .createdAt(def.getCreatedAt())
                .updatedAt(OffsetDateTime.now())
                .deleted(0)
                .build();
    }

    private void persistDefinition(ProductionOperationDefinition def) {
        int rows = definitionMapper.update(null, new LambdaUpdateWrapper<ProductionOperationDefinition>()
                .eq(ProductionOperationDefinition::getId, def.getId())
                .eq(ProductionOperationDefinition::getTenantId, def.getTenantId())
                .eq(ProductionOperationDefinition::getDeleted, 0)
                .set(ProductionOperationDefinition::getGroupName, def.getGroupName())
                .set(ProductionOperationDefinition::getUnit, def.getUnit())
                .set(ProductionOperationDefinition::getScope, def.getScope())
                .set(ProductionOperationDefinition::getUnitPrice, def.getUnitPrice())
                .set(ProductionOperationDefinition::getIsStartMarker, def.getIsStartMarker())
                .set(ProductionOperationDefinition::getSortOrder, def.getSortOrder())
                .set(ProductionOperationDefinition::getStatus, def.getStatus())
                .set(ProductionOperationDefinition::getSource, def.getSource())
                .set(ProductionOperationDefinition::getUpdatedAt, def.getUpdatedAt()));
        if (rows == 0) {
            throw BusinessException.notFound("工序");
        }
    }

    private void mirrorLegacy(ProductionOperationDefinition def, Long tenantId) {
        List<ProductionOperation> variants = legacyVariants(tenantId, def.getName());
        if (variants.isEmpty()) {
            insertLegacyMirror(def, tenantId);
            return;
        }
        OffsetDateTime now = OffsetDateTime.now();
        for (ProductionOperation variant : variants) {
            LambdaUpdateWrapper<ProductionOperation> update = new LambdaUpdateWrapper<ProductionOperation>()
                    .eq(ProductionOperation::getId, variant.getId())
                    .eq(ProductionOperation::getTenantId, tenantId)
                    .eq(ProductionOperation::getDeleted, 0)
                    .set(ProductionOperation::getGroupName, def.getGroupName())
                    .set(ProductionOperation::getUnit, def.getUnit())
                    .set(ProductionOperation::getScope, def.getScope())
                    .set(ProductionOperation::getIsStartMarker, Boolean.TRUE.equals(def.getIsStartMarker()))
                    .set(ProductionOperation::getSortOrder, def.getSortOrder())
                    .set(ProductionOperation::getStatus, def.getStatus())
                    .set(ProductionOperation::getSource, def.getSource())
                    .set(ProductionOperation::getUpdatedAt, now);
            if (def.getUnitPrice() != null) {
                update.set(ProductionOperation::getUnitPrice, def.getUnitPrice());
            }
            legacyOperationMapper.update(null, update);
        }
    }

    private void mirrorLegacyPrice(ProductionOperationDefinition def, Long tenantId) {
        if (def.getUnitPrice() == null) {
            // 旧列 NOT NULL：未定价只在定义表表达；旧兼容行留原值（不再被任何取价读面消费）。
            return;
        }
        OffsetDateTime now = OffsetDateTime.now();
        for (ProductionOperation variant : legacyVariants(tenantId, def.getName())) {
            legacyOperationMapper.update(null, new LambdaUpdateWrapper<ProductionOperation>()
                    .eq(ProductionOperation::getId, variant.getId())
                    .eq(ProductionOperation::getTenantId, tenantId)
                    .eq(ProductionOperation::getDeleted, 0)
                    .set(ProductionOperation::getUnitPrice, def.getUnitPrice())
                    .set(ProductionOperation::getUpdatedAt, now));
        }
    }

    private void insertLegacyMirror(ProductionOperationDefinition def, Long tenantId) {
        OffsetDateTime now = OffsetDateTime.now();
        try {
            legacyOperationMapper.insert(ProductionOperation.builder()
                .tenantId(tenantId)
                .name(def.getName())
                .groupName(def.getGroupName() == null ? "其他" : def.getGroupName())
                .position(null)
                .scope(def.getScope() == null ? DEFAULT_SCOPE : def.getScope())
                .unit(def.getUnit() == null ? "米" : def.getUnit())
                .unitPrice(def.getUnitPrice() == null ? ZERO : def.getUnitPrice())
                .isMustFinish(false)
                .isStartMarker(Boolean.TRUE.equals(def.getIsStartMarker()))
                .sortOrder(def.getSortOrder() == null ? 0 : def.getSortOrder())
                .status(def.getStatus() == null ? STATUS_ACTIVE : def.getStatus())
                .source(def.getSource())
                .createdAt(now)
                .updatedAt(now)
                .deleted(0)
                .build());
        } catch (DuplicateKeyException e) {
            // 旧表兼容镜像的唯一键冲突：已有同名旧行即满足兼容寻址，不重复插
            log.info("旧工序兼容镜像已存在: tenantId={}, name={}", tenantId, def.getName());
        }
    }

    private void appendVersion(ProductionOperationDefinition def) {
        versionMapper.insert(ProductionOperationDefinitionVersion.builder()
                .tenantId(def.getTenantId())
                .operationId(def.getId())
                .name(def.getName())
                .groupName(def.getGroupName())
                .unit(def.getUnit())
                .scope(def.getScope())
                .unitPrice(def.getUnitPrice())
                .isStartMarker(Boolean.TRUE.equals(def.getIsStartMarker()))
                .sortOrder(def.getSortOrder())
                .status(def.getStatus())
                .source(def.getSource())
                .createdAt(OffsetDateTime.now())
                .deleted(0)
                .build());
    }

    private static boolean sameDefinition(ProductionOperationDefinition a, ProductionOperationDefinition b) {
        return java.util.Objects.equals(a.getGroupName(), b.getGroupName())
                && java.util.Objects.equals(a.getUnit(), b.getUnit())
                && java.util.Objects.equals(a.getScope(), b.getScope())
                && samePrice(a.getUnitPrice(), b.getUnitPrice())
                && java.util.Objects.equals(a.getIsStartMarker(), b.getIsStartMarker())
                && java.util.Objects.equals(a.getSortOrder(), b.getSortOrder())
                && java.util.Objects.equals(a.getStatus(), b.getStatus())
                && java.util.Objects.equals(a.getSource(), b.getSource());
    }

    private static boolean samePrice(BigDecimal a, BigDecimal b) {
        return a == null ? b == null : b != null && a.compareTo(b) == 0;
    }

    private static String requiredName(Object raw) {
        String name = raw == null ? "" : String.valueOf(raw).trim();
        if (name.isEmpty()) {
            throw BusinessException.validationError("name 不能为空");
        }
        return name;
    }

    private static int intOf(Object value) {
        if (value instanceof Number number) {
            return number.intValue();
        }
        try {
            return value == null ? 0 : Integer.parseInt(String.valueOf(value));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static BigDecimal parsePrice(Object raw, List<ApiResponse.ErrorDetail> details) {
        String text = raw == null ? "" : String.valueOf(raw).trim();
        if (text.isEmpty()) {
            return null;
        }
        BigDecimal parsed;
        try {
            parsed = new BigDecimal(text);
        } catch (NumberFormatException e) {
            details.add(BusinessException.detail("unit_price",
                    "单价必须是数字（元/单位）；要表示「未定价」请传 null 或空串，**不要**传 0"));
            return null;
        }
        if (parsed.signum() < 0) {
            details.add(BusinessException.detail("unit_price",
                    "单价不能为负（这是付工人的**计件**单价，不是对客加工费）"));
            return null;
        }
        try {
            return parsed.setScale(2, RoundingMode.UNNECESSARY);
        } catch (ArithmeticException e) {
            details.add(BusinessException.detail("unit_price",
                    "单价最多两位小数（列是 NUMERIC(10,2)）—— 不接受静默四舍五入，请自己改到两位"));
            return null;
        }
    }

    // 供测试与诊断（不参与写面）
    static Set<String> statuses() { return STATUSES; }
    static Set<String> scopes() { return SCOPES; }
}
