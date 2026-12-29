package com.migao.admin.service;

import com.migao.admin.dto.*;
import com.migao.admin.entity.ProcessingCategory;
import com.migao.admin.entity.ProductionCraft;
import com.migao.admin.entity.ProcessingItem;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProcessingCategoryMapper;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * 加工项服务类
 * 处理加工项的增删改查（issue #4882：计价方式与价格计算随加工项目录单价一并退场）
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProcessingItemService extends ServiceImpl<ProcessingItemMapper, ProcessingItem> {

    private final ProcessingItemMapper processingItemMapper;
    private final ProcessingCategoryMapper processingCategoryMapper;

    /** P2b（#10207）：craft_hint 名 → craft_id；空 = 既有直接 new 单测（craft_id 保持 null）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProductionCraftMapper productionCraftMapper;

    /**
     * 分页查询加工项列表
     *
     * @param query 查询参数
     * @return 分页响应
     */
    public PageResponse<ProcessingItemResponse> getProcessingItems(ProcessingItemQueryRequest query, Long tenantId) {
        // 构建查询条件
        LambdaQueryWrapper<ProcessingItem> wrapper = new LambdaQueryWrapper<>();
        
        // 关键词搜索
        if (StringUtils.hasText(query.getKeyword())) {
            wrapper.like(ProcessingItem::getName, query.getKeyword());
        }
        
        // 分类筛选
        if (StringUtils.hasText(query.getCategoryId())) {
            wrapper.eq(ProcessingItem::getCategoryId, query.getCategoryId());
        }

        // 状态筛选
        if (StringUtils.hasText(query.getStatus())) {
            wrapper.eq(ProcessingItem::getStatus, query.getStatus());
        }
        
        // 按创建时间倒序
        wrapper.orderByDesc(ProcessingItem::getCreatedAt);
        
        // 执行分页查询
        Page<ProcessingItem> page = new Page<>(query.getPage(), query.getSize());
        Page<ProcessingItem> itemPage = processingItemMapper.selectPage(page, wrapper);
        
        // 获取分类名称映射
        Map<String, String> categoryNameMap = getCategoryNameMap(itemPage.getRecords());
        
        // 转换为响应 DTO
        List<ProcessingItemResponse> responses = itemPage.getRecords().stream()
                .map(item -> convertToResponse(item, categoryNameMap.get(item.getCategoryId())))
                .collect(Collectors.toList());
        
        return PageResponse.of(itemPage.getTotal(), itemPage.getCurrent(), itemPage.getSize(), responses);
    }

    /**
     * 根据ID查询加工项详情
     *
     * @param id 加工项ID
     * @return 加工项响应
     */
    public ProcessingItemResponse getProcessingItemById(String id, Long tenantId) {
        ProcessingItem item = processingItemMapper.selectById(id);
        if (item == null) {
            throw BusinessException.notFound("加工项");
        }
        
        // 获取分类名称
        String categoryName = null;
        if (StringUtils.hasText(item.getCategoryId())) {
            ProcessingCategory category = processingCategoryMapper.selectById(item.getCategoryId());
            if (category != null) {
                categoryName = category.getName();
            }
        }
        
        return convertToResponse(item, categoryName);
    }

    /**
     * 创建加工项
     *
     * @param request 创建请求
     * @return 加工项响应
     */
    @Transactional(rollbackFor = Exception.class)
    public ProcessingItemResponse createProcessingItem(ProcessingItemCreateRequest request, Long tenantId) {
        // 校验分类是否存在
        validateCategory(request.getCategoryId());
        
        java.util.Map<String, Object> calcRule = validateAddonRule(request.getCalcRule(), "calcRule");
        java.util.Map<String, Object> feeRule = validateAddonRule(request.getFeeRule(), "feeRule");

        // 创建加工项实体
        ProcessingItem item = new ProcessingItem();
        BeanUtils.copyProperties(request, item);
        item.setCalcRule(calcRule);
        item.setFeeRule(feeRule);
        item.setTenantId(tenantId);
        item.setCraftId(resolveCraftId(tenantId, item.getCraftHint()));
        
        // 处理选项（转换为 JSON）
        if (request.getOptions() != null && !request.getOptions().isEmpty()) {
            item.setOptions(request.getOptions());
        }
        
        // 保存加工项
        processingItemMapper.insert(item);
        
        log.info("创建加工项成功: id={}, name={}", item.getId(), item.getName());
        
        return getProcessingItemById(item.getId(), tenantId);
    }

    /**
     * 更新加工项
     *
     * @param id      加工项ID
     * @param request 更新请求
     * @return 加工项响应
     */
    @Transactional(rollbackFor = Exception.class)
    public ProcessingItemResponse updateProcessingItem(String id, ProcessingItemUpdateRequest request, Long tenantId) {
        // 查询加工项是否存在
        ProcessingItem item = processingItemMapper.selectById(id);
        if (item == null) {
            throw BusinessException.notFound("加工项");
        }
        
        // 校验分类是否存在
        validateCategory(request.getCategoryId());
        
        java.util.Map<String, Object> calcRule = validateAddonRule(request.getCalcRule(), "calcRule");
        java.util.Map<String, Object> feeRule = validateAddonRule(request.getFeeRule(), "feeRule");

        // 更新加工项属性
        BeanUtils.copyProperties(request, item);
        item.setId(id);
        item.setCraftId(resolveCraftId(tenantId, item.getCraftHint()));
        
        // 处理选项（转换为 JSON）
        if (request.getOptions() != null) {
            item.setOptions(request.getOptions());
        }
        
        // 更新加工项
        processingItemMapper.updateById(item);
        // 规则字段允许清空：前端传 {} 表示「不配置」，updateById 的 NOT_NULL 策略会忽略 null
        // ⇒ 这里对「请求里显式给了规则字段」的行再按 JSON handler 显式写一次（含 null 清理）。
        if (request.getCalcRule() != null || request.getFeeRule() != null) {
            LambdaUpdateWrapper<ProcessingItem> ruleWrapper = new LambdaUpdateWrapper<ProcessingItem>()
                    .eq(ProcessingItem::getId, id)
                    .eq(ProcessingItem::getTenantId, tenantId);
            if (request.getCalcRule() != null) {
                ruleWrapper.set(ProcessingItem::getCalcRule, calcRule, JSON_TYPE_HANDLER);
            }
            if (request.getFeeRule() != null) {
                ruleWrapper.set(ProcessingItem::getFeeRule, feeRule, JSON_TYPE_HANDLER);
            }
            processingItemMapper.update(null, ruleWrapper);
        }

        log.info("更新加工项成功: id={}, name={}", id, item.getName());
        
        return getProcessingItemById(id, tenantId);
    }

    /**
     * 删除加工项
     *
     * @param id 加工项ID
     */
    @Transactional(rollbackFor = Exception.class)
    public void deleteProcessingItem(String id, Long tenantId) {
        ProcessingItem item = processingItemMapper.selectById(id);
        if (item == null) {
            throw BusinessException.notFound("加工项");
        }
        
        // issue #6956 · 现象 C：判影响行数（并发双删只许一次成功）
        if (processingItemMapper.deleteById(id) == 0) {
            throw BusinessException.notFound("加工项");
        }
        log.info("删除加工项成功: id={}", id);
    }

    /** craft_hint 名 → craft_id；查不到保持 null（不猜、不发明工艺）。 */
    private String resolveCraftId(Long tenantId, String craftHint) {
        if (productionCraftMapper == null || !StringUtils.hasText(craftHint)) return null;
        List<ProductionCraft> crafts = productionCraftMapper.selectList(
                new LambdaQueryWrapper<ProductionCraft>()
                        .eq(ProductionCraft::getTenantId, tenantId)
                        .eq(ProductionCraft::getDeleted, 0)
                        .eq(ProductionCraft::getName, craftHint.trim())
                        .last("LIMIT 1"));
        return crafts == null || crafts.isEmpty() ? null : crafts.get(0).getId();
    }

    /**
     * 校验分类是否存在
     *
     * @param categoryId 分类ID
     */
    private void validateCategory(String categoryId) {
        if (!StringUtils.hasText(categoryId)) {
            return;
        }
        
        ProcessingCategory category = processingCategoryMapper.selectById(categoryId);
        if (category == null) {
            throw BusinessException.validationError("加工分类不存在");
        }
    }

    /**
     * 获取分类名称映射
     *
     * @param items 加工项列表
     * @return 分类ID -> 分类名称 映射
     */
    private Map<String, String> getCategoryNameMap(List<ProcessingItem> items) {
        List<String> categoryIds = items.stream()
                .map(ProcessingItem::getCategoryId)
                .filter(StringUtils::hasText)
                .distinct()
                .collect(Collectors.toList());
        
        if (categoryIds.isEmpty()) {
            // #6226：空集分支**必须**返回容忍空键的表。此前是 `Map.of()`（不可变空表）—— 它的
            // `get(null)` 会抛 NPE（`ImmutableCollections$MapN.get` 先 requireNonNull），
            // 而调用点 `categoryNameMap.get(item.getCategoryId())` 的键**未过**上面那道
            // `StringUtils::hasText` 过滤 ⇒ 该页只要有一行 `category_id` 为 NULL 就整页 500。
            // 非空分支是 `Collectors.toMap(...)`（HashMap，`get(null)` 返 null 不抛）；
            // 这里取同一形态，两个分支的类型契约一致（可容忍空键是这条修复的全部内容）。
            return new HashMap<>();
        }
        
        LambdaQueryWrapper<ProcessingCategory> wrapper = new LambdaQueryWrapper<>();
        wrapper.in(ProcessingCategory::getId, categoryIds);
        List<ProcessingCategory> categories = processingCategoryMapper.selectList(wrapper);
        
        return categories.stream()
                .collect(Collectors.toMap(ProcessingCategory::getId, ProcessingCategory::getName));
    }

    /**
     * 转换为响应 DTO
     *
     * @param item         加工项实体
     * @param categoryName 分类名称
     * @return 加工项响应
     */
    /** JSON 列在 Wrapper 写面上要显式点名同一 handler。 */
    private static final String JSON_TYPE_HANDLER =
            "typeHandler=com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler";

    /** 通用规则校验（V280）：形状不合法当场 422；空对象 ⇒ null（清空）。 */
    private java.util.Map<String, Object> validateAddonRule(
            java.util.Map<String, Object> raw, String field) {
        java.util.List<com.migao.admin.dto.ApiResponse.ErrorDetail> details = new java.util.ArrayList<>();
        java.util.Map<String, Object> normalized = "calcRule".equals(field)
                ? OrderAddonRuleSchema.validateCalcRule(raw, field, details)
                : OrderAddonRuleSchema.validateFeeRule(raw, field, details);
        if (!details.isEmpty()) {
            throw BusinessException.validationError("加工项规则校验未通过", details,
                    "算料规则传 {type:'extra_material'|'join_band', params:{...}}；收费规则传 {mode, enabled, count_basis, unit, price}");
        }
        return normalized;
    }

    @SuppressWarnings("unchecked")
    private ProcessingItemResponse convertToResponse(ProcessingItem item, String categoryName) {
        ProcessingItemResponse response = new ProcessingItemResponse();
        BeanUtils.copyProperties(item, response);
        response.setCategoryName(categoryName);
        
        // 处理选项
        if (item.getOptions() instanceof List) {
            response.setOptions((List<Map<String, Object>>) item.getOptions());
        }
        // 规则字段（实体是 Object / 响应是 Map，BeanUtils 类型不可赋值 ⇒ 显式转）
        if (item.getCalcRule() instanceof Map<?, ?> calcRule) {
            response.setCalcRule((Map<String, Object>) calcRule);
        }
        if (item.getFeeRule() instanceof Map<?, ?> feeRule) {
            response.setFeeRule((Map<String, Object>) feeRule);
        }
        
        return response;
    }
}
