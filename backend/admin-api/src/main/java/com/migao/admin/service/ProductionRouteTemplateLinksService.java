package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.ProcessingItem;
import com.migao.admin.entity.ProductionCraft;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionRouteTemplate;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionRouteTemplateMapper;
import com.migao.admin.mapper.ProductionRouteTemplateLinksMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * P2b（V253，issue #10207）：路线模板的 {@code mainline} / {@code positions} 关系化真值源。
 *
 * <p>过渡形态（expand-contract）：写面仍写旧 JSONB 镜像；每次写后同一事务调 {@link #sync(Long)}
 * 把模板映射成孩子表（无序集合，无 seq）。运行面 {@link #activeTemplates(Long)} 从孩子表投影回
 * 既有 {@link ProductionRouteTemplate} 形状（顺序只是稳定显示序，不承载语义）。P3 删旧 JSONB。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionRouteTemplateLinksService {

    private final ProductionRouteTemplateMapper templateMapper;
    private final ProductionRouteTemplateLinksMapper structureMapper;
    private final ProductionOperationDefinitionMapper definitionMapper;
    private final ProcessingItemMapper processingItemMapper;
    private final ProductionCraftMapper craftMapper;

    /**
     * 把租户路线模板（含已软删）同步为子表：软删模板清空其子行；未解析的工序名 fail-closed。
     */
    @Transactional(rollbackFor = Exception.class)
    public void sync(Long tenantId) {
        List<ProductionRouteTemplate> templates = templateMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteTemplate>()
                        .eq(ProductionRouteTemplate::getTenantId, tenantId));
        Map<String, ProductionOperationDefinition> defsByName = new HashMap<>();
        for (ProductionOperationDefinition d : definitionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationDefinition>()
                        .eq(ProductionOperationDefinition::getTenantId, tenantId))) {
            if (d.getName() != null) defsByName.put(d.getName(), d);
        }
        List<String> unresolved = new ArrayList<>();
        for (ProductionRouteTemplate template : templates == null ? List.<ProductionRouteTemplate>of() : templates) {
            structureMapper.deleteOperationsByRoute(tenantId, template.getId());
            structureMapper.deletePositionsByRoute(tenantId, template.getId());
            if (template.getDeleted() != null && template.getDeleted() != 0) {
                continue;
            }
            Set<String> operationIds = new LinkedHashSet<>();
            for (String raw : stringList(template.getMainline())) {
                String name = ProductionOperationQueryService.logicalOperationName(raw);
                ProductionOperationDefinition definition = defsByName.get(name);
                if (definition == null) {
                    unresolved.add(template.getId() + " 主线工序「" + raw + "」找不到定义");
                } else {
                    operationIds.add(definition.getId());
                }
            }
            Set<String> positions = new LinkedHashSet<>(stringList(template.getPositions()));
            for (String operationId : operationIds) {
                structureMapper.insertOperationIgnoreConflict(tenantId, template.getId(), operationId);
            }
            for (String position : positions) {
                structureMapper.insertPositionIgnoreConflict(tenantId, template.getId(), position);
            }
        }
        if (!unresolved.isEmpty()) {
            throw new IllegalStateException("路线模板结构化未解析（不静默丢配置）：" + String.join("；", unresolved));
        }
        // 新租户：加工项目录先于生产种子播种 ⇒ craft_id 在种子完成后补；只认已存在的工艺词表行。
        Map<String, String> craftIdByName = new HashMap<>();
        for (ProductionCraft craft : craftMapper.selectList(
                new LambdaQueryWrapper<ProductionCraft>()
                        .eq(ProductionCraft::getTenantId, tenantId)
                        .eq(ProductionCraft::getDeleted, 0))) {
            if (craft.getName() != null) craftIdByName.put(craft.getName(), craft.getId());
        }
        for (ProcessingItem item : processingItemMapper.selectList(
                new LambdaQueryWrapper<ProcessingItem>().eq(ProcessingItem::getTenantId, tenantId))) {
            if (item.getCraftId() != null || item.getCraftHint() == null || item.getCraftHint().isBlank()) continue;
            String craftId = craftIdByName.get(item.getCraftHint().trim());
            if (craftId != null) {
                item.setCraftId(craftId);
                processingItemMapper.updateById(item);
            }
        }
    }

    /**
     * 运行面投影（替代读旧 JSONB）：active 路线按既有排序；子表是集合，显示序按定义的 sort_order/name 稳定。
     */
    public List<ProductionRouteTemplate> activeTemplates(Long tenantId) {
        List<ProductionRouteTemplate> rows = templateMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteTemplate>()
                        .eq(ProductionRouteTemplate::getTenantId, tenantId)
                        .eq(ProductionRouteTemplate::getDeleted, 0)
                        .eq(ProductionRouteTemplate::getStatus, "active")
                        .orderByDesc(ProductionRouteTemplate::getIsDefault)
                        .orderByAsc(ProductionRouteTemplate::getCreatedAt)
                        .orderByAsc(ProductionRouteTemplate::getId));
        if (rows == null || rows.isEmpty()) return List.of();
        Map<String, ProductionOperationDefinition> defsById = new HashMap<>();
        for (ProductionOperationDefinition d : definitionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationDefinition>()
                        .eq(ProductionOperationDefinition::getTenantId, tenantId))) {
            defsById.put(d.getId(), d);
        }
        for (ProductionRouteTemplate template : rows) {
            List<ProductionOperationDefinition> defs = new ArrayList<>();
            for (String operationId : structureMapper.selectOperationIdsByRoute(tenantId, template.getId())) {
                ProductionOperationDefinition d = defsById.get(operationId);
                if (d != null) defs.add(d);
            }
            defs.sort(Comparator
                    .comparingInt((ProductionOperationDefinition d) -> d.getSortOrder() == null ? Integer.MAX_VALUE : d.getSortOrder())
                    .thenComparing(d -> d.getName() == null ? "" : d.getName()));
            template.setMainline(defs.stream().map(ProductionOperationDefinition::getName).toList());
            template.setPositions(new ArrayList<>(structureMapper.selectPositionsByRoute(tenantId, template.getId())));
        }
        return rows;
    }

    private static List<String> stringList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            if (item != null && !String.valueOf(item).isBlank()) out.add(String.valueOf(item));
        }
        return out;
    }
}
