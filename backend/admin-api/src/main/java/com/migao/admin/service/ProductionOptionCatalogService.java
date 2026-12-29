package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.ProductionOperationCondition;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionOption;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProductionOperationConditionMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import com.migao.admin.mapper.ProductionOptionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 特殊选项目录的配置面（V258，issue #10393）。
 *
 * <p>目录真值源仍是 {@code production_special_options}（V252，#10206）——本类不造第二份目录，
 * 只把前端一直写死的「固定词表 + 余料带回/绑带专属唛」做成租户级配置：对客价、下单可选、
 * 是否打印专属水洗唛。运行面已有两个消费者：订单页读 {@code order_enabled}、
 * 水洗唛读 {@code wash_label_print}；对客价仍由 {@link #list} / 路线同步把
 * {@code customer_unit_price} 写回该表。</p>
 *
 * <p><b>布/纱派生族按语义名成组</b>：{@code 余料带回-布} / {@code 余料带回-纱} 是一个语义选项
 * （{@code 余料带回}），写入时整组一起改、读取时整组合并——界面不把材料再问商家一次（#8007 / #8108）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionOptionCatalogService {

    /**
     * 平台内置的 19 个 join key（与前端 {@code SPECIAL_OPTIONS} / Python 真值源逐字同源）。
     * 只在开租和迁移时用来补齐目录行；已有行（含自定义选项）一律不动。
     */
    public static final List<String> BUILTIN_OPTION_NAMES = List.of(
            "余料带回-布", "余料带回-纱", "布绑带", "纱绑带", "加logo条", "加立边", "加花边",
            "拼1次", "拼2次", "拼3次", "加铅块", "接高", "双眼皮接高", "扣环", "抱枕", "防翘扣",
            "一分为二", "余料做绑带", "余料做帘头");

    /**
     * 客户自定义的新式/老式绑带选项名。默认种子不再种它们；保留识别面，客户新增后仍能走
     * 自动加工费/额外用料（issue #10530 / #10532）。
     */
    public static final List<String> TIEBACK_OPTION_NAMES = List.of("新式绑带", "老式绑带");
    /** 既有「绑带」族的两个落库键：默认唯一「绑带」选项由它们承载（显示名仍是「绑带」）。 */
    private static final List<String> BANDING_FAMILY_OPTION_NAMES = List.of("布绑带", "纱绑带");
    /** 绑带族 + 客户自定义新式/老式的路由触发名。 */
    private static final List<String> TIEBACK_ROUTE_TRIGGER_NAMES =
            List.of("布绑带", "纱绑带", "新式绑带", "老式绑带");
    /** 旧绑带目录中继续隐藏的独立项（不是「绑带」族成员）。 */
    private static final List<String> HIDDEN_BUILTIN_OPTION_NAMES = List.of("余料做绑带");

    private static final String UNIT_SET = "套";
    /** JSON 列在 Wrapper 写面上要显式点名同一 handler（同 ProductService 的既有做法）。 */
    private static final String JSON_TYPE_HANDLER =
            "typeHandler=com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler";
    private static final String SOURCE_BUILTIN = "builtin";
    /** 商家在「特殊选项」面板里新增的选项：与路线规则同步互不覆盖（sync 只清理 source=route_rules 的行）。 */
    public static final String SOURCE_MANUAL = "manual";
    private static final Set<String> UPDATABLE_KEYS = Set.of(
            "order_enabled", "wash_label_print", "customer_unit_price",
            "auto_fee_enabled", "auto_fee_unit_price", "auto_fee_count_mode",
            "auto_material_per_piece", "auto_material_min_height",
            "calc_rule", "fee_rule");
    private static final Set<String> CREATABLE_KEYS = Set.of(
            "name", "order_enabled", "wash_label_print", "customer_unit_price",
            "calc_rule", "fee_rule");

    private final ProductionOptionMapper optionMapper;
    private final ProductionOperationMapper operationMapper;
    private final ProductionRouteRuleMapper routeRuleMapper;
    private final ProductionOperationConditionMapper conditionMapper;

    /** 默认「专属水洗唛」开关：保留 2026-10-28 / 10-29 的既有口径（余料带回、绑带）。 */
    static boolean defaultWashLabelPrint(String name) {
        return OptionFamilyNames.TAKE_AWAY_FABRIC.equals(name)
                || OptionFamilyNames.TAKE_AWAY_SHEER.equals(name)
                || OptionFamilyNames.BANDING_FABRIC.equals(name)
                || OptionFamilyNames.BANDING_SHEER.equals(name)
                || TIEBACK_OPTION_NAMES.contains(name);
    }

    /**
     * 配置面板读面：按语义名合并布/纱派生族。
     *
     * <p>返回键：{@code key}（展示名）、{@code names}（该组全部 join key）、
     * {@code customer_unit_price}（组内定价一致时有值；null = 未定价或组内多价）、
     * {@code price_mixed}（组内存在多个不同非空价）、{@code order_enabled}、
     * {@code wash_label_print}。</p>
     */
    public List<Map<String, Object>> list(Long tenantId) {
        return groupsOf(activeRows(tenantId));
    }

    /**
     * 按语义名部分更新（只写 body 里出现的字段）。对客价同时写回该选项的全部现存路线规则，
     * 否则下一次 {@link ProductionRouteConditionService#sync} 会用旧规则价把目录价覆盖回去。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> update(Long tenantId, String key, Map<String, Object> body) {
        String displayKey = key == null ? "" : key.trim();
        if (displayKey.isEmpty()) {
            throw BusinessException.notFound("特殊选项");
        }
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        if (body == null || body.isEmpty()) {
            throw BusinessException.validationError("特殊选项没有可保存的字段",
                    List.of(BusinessException.detail("body", "至少传 order_enabled / wash_label_print / customer_unit_price / 自动加工费字段之一")),
                    "按可写字段重试");
        }
        for (String field : body.keySet()) {
            if (!UPDATABLE_KEYS.contains(field)) {
                details.add(BusinessException.detail(field,
                        "特殊选项不接收字段「" + field + "」（可写：order_enabled / wash_label_print / customer_unit_price / auto_fee_* / auto_material_*）"));
            }
        }
        boolean hasOrderEnabled = body.containsKey("order_enabled");
        boolean hasWashLabelPrint = body.containsKey("wash_label_print");
        boolean hasPrice = body.containsKey("customer_unit_price");
        boolean hasAutoFeeEnabled = body.containsKey("auto_fee_enabled");
        boolean hasAutoFeeUnitPrice = body.containsKey("auto_fee_unit_price");
        boolean hasAutoFeeCountMode = body.containsKey("auto_fee_count_mode");
        boolean hasAutoMaterialPerPiece = body.containsKey("auto_material_per_piece");
        boolean hasAutoMaterialMinHeight = body.containsKey("auto_material_min_height");
        boolean hasCalcRule = body.containsKey("calc_rule");
        boolean hasFeeRule = body.containsKey("fee_rule");
        Boolean orderEnabled = null;
        Boolean washLabelPrint = null;
        BigDecimal price = null;
        Boolean autoFeeEnabled = null;
        BigDecimal autoFeeUnitPrice = null;
        String autoFeeCountMode = null;
        BigDecimal autoMaterialPerPiece = null;
        BigDecimal autoMaterialMinHeight = null;
        Map<String, Object> calcRule = null;
        Map<String, Object> feeRule = null;
        if (hasOrderEnabled) {
            orderEnabled = optionalBoolean(body.get("order_enabled"), "order_enabled", details);
            hasOrderEnabled = orderEnabled != null;
        }
        if (hasWashLabelPrint) {
            washLabelPrint = optionalBoolean(body.get("wash_label_print"), "wash_label_print", details);
            hasWashLabelPrint = washLabelPrint != null;
        }
        if (hasPrice) {
            price = optionalPrice(body.get("customer_unit_price"), details);
        }
        if (hasAutoFeeEnabled) {
            autoFeeEnabled = optionalBoolean(body.get("auto_fee_enabled"), "auto_fee_enabled", details);
            hasAutoFeeEnabled = autoFeeEnabled != null;
        }
        if (hasAutoFeeUnitPrice) {
            autoFeeUnitPrice = optionalMoney(body.get("auto_fee_unit_price"), "auto_fee_unit_price",
                    "自动加工费单价必须是 ≥ 0 且最多两位小数的数字（元/套）", details);
        }
        if (hasAutoFeeCountMode) {
            Object rawMode = body.get("auto_fee_count_mode");
            if (rawMode == null) {
                autoFeeCountMode = null;
            } else {
                autoFeeCountMode = String.valueOf(rawMode).trim();
                if (!"per_set".equals(autoFeeCountMode) && !"per_open".equals(autoFeeCountMode)) {
                    details.add(BusinessException.detail("auto_fee_count_mode",
                            "自动加工费计费数量只支持 per_set / per_open"));
                    autoFeeCountMode = null;
                }
            }
        }
        if (hasAutoMaterialPerPiece) {
            autoMaterialPerPiece = optionalDecimal(body.get("auto_material_per_piece"), "auto_material_per_piece",
                    3, "每个绑带额外用料必须是 ≥ 0 且最多三位小数的数字（米）", details);
        }
        if (hasAutoMaterialMinHeight) {
            autoMaterialMinHeight = optionalDecimal(body.get("auto_material_min_height"), "auto_material_min_height",
                    3, "窗高门槛必须是 ≥ 0 且最多三位小数的数字（米）", details);
        }
        if (hasCalcRule) {
            calcRule = OrderAddonRuleSchema.validateCalcRule(body.get("calc_rule"), "calc_rule", details);
        }
        if (hasFeeRule) {
            feeRule = OrderAddonRuleSchema.validateFeeRule(body.get("fee_rule"), "fee_rule", details);
        }
        if (!details.isEmpty()) {
            throw BusinessException.validationError("特殊选项校验未通过", details,
                    "按上面每一条改：开关传布尔值、金额/米数传 ≥ 0 且最多对应小数位（空 = 未设置）");
        }

        List<ProductionOption> rows = activeRows(tenantId).stream()
                .filter(row -> displayKey.equals(OptionFamilyNames.displayName(row.getName())))
                .toList();
        if (rows.isEmpty()) {
            throw BusinessException.notFound("特殊选项");
        }
        OffsetDateTime now = OffsetDateTime.now();
        List<String> names = new ArrayList<>();
        for (ProductionOption row : rows) {
            LambdaUpdateWrapper<ProductionOption> wrapper = new LambdaUpdateWrapper<ProductionOption>()
                    .eq(ProductionOption::getId, row.getId())
                    .eq(ProductionOption::getTenantId, tenantId)
                    .set(ProductionOption::getUpdatedAt, now);
            if (hasOrderEnabled) {
                wrapper.set(ProductionOption::getOrderEnabled, orderEnabled);
                row.setOrderEnabled(orderEnabled);
            }
            if (hasWashLabelPrint) {
                wrapper.set(ProductionOption::getWashLabelPrint, washLabelPrint);
                row.setWashLabelPrint(washLabelPrint);
            }
            if (hasPrice) {
                wrapper.set(ProductionOption::getCustomerUnitPrice, price);
                row.setCustomerUnitPrice(price);
            }
            if (hasAutoFeeEnabled) {
                wrapper.set(ProductionOption::getAutoFeeEnabled, autoFeeEnabled);
                row.setAutoFeeEnabled(autoFeeEnabled);
            }
            if (hasAutoFeeUnitPrice) {
                wrapper.set(ProductionOption::getAutoFeeUnitPrice, autoFeeUnitPrice);
                row.setAutoFeeUnitPrice(autoFeeUnitPrice);
            }
            if (hasAutoFeeCountMode) {
                wrapper.set(ProductionOption::getAutoFeeCountMode, autoFeeCountMode);
                row.setAutoFeeCountMode(autoFeeCountMode);
            }
            if (hasAutoMaterialPerPiece) {
                wrapper.set(ProductionOption::getAutoMaterialPerPiece, autoMaterialPerPiece);
                row.setAutoMaterialPerPiece(autoMaterialPerPiece);
            }
            if (hasAutoMaterialMinHeight) {
                wrapper.set(ProductionOption::getAutoMaterialMinHeight, autoMaterialMinHeight);
                row.setAutoMaterialMinHeight(autoMaterialMinHeight);
            }
            if (hasCalcRule) {
                wrapper.set(ProductionOption::getCalcRule, calcRule, JSON_TYPE_HANDLER);
                row.setCalcRule(calcRule);
                BigDecimal perPiece = null;
                BigDecimal minHeight = null;
                if (calcRule != null && OrderAddonRuleSchema.CALC_EXTRA_MATERIAL.equals(calcRule.get("type"))) {
                    Object rawParams = calcRule.get("params");
                    if (rawParams instanceof Map<?, ?> params) {
                        perPiece = OrderAddonRuleSchema.decimal(params.get("meters_per_unit"));
                        Object rawCondition = params.get("condition");
                        if (rawCondition instanceof Map<?, ?> condition) {
                            minHeight = OrderAddonRuleSchema.decimal(condition.get("value"));
                        }
                    }
                }
                wrapper.set(ProductionOption::getAutoMaterialPerPiece, perPiece);
                wrapper.set(ProductionOption::getAutoMaterialMinHeight, minHeight);
                row.setAutoMaterialPerPiece(perPiece);
                row.setAutoMaterialMinHeight(minHeight);
            }
            if (hasFeeRule) {
                wrapper.set(ProductionOption::getFeeRule, feeRule, JSON_TYPE_HANDLER);
                row.setFeeRule(feeRule);
                Map<String, Object> legacy = OrderAddonRuleSchema.legacyAutoFeeFields(feeRule);
                Object enabled = legacy.get("auto_fee_enabled");
                Object autoFeePrice = legacy.get("auto_fee_unit_price");
                Object mode = legacy.get("auto_fee_count_mode");
                wrapper.set(ProductionOption::getAutoFeeEnabled, enabled);
                wrapper.set(ProductionOption::getAutoFeeUnitPrice, autoFeePrice);
                wrapper.set(ProductionOption::getAutoFeeCountMode, mode);
                row.setAutoFeeEnabled(Boolean.TRUE.equals(enabled));
                row.setAutoFeeUnitPrice(autoFeePrice instanceof BigDecimal b ? b : null);
                row.setAutoFeeCountMode(mode instanceof String m ? m : null);
            }
            optionMapper.update(null, wrapper);
            names.add(row.getName());
        }
        if (hasPrice && !names.isEmpty()) {
            // 规则价是旧写面的镜像来源：同步一起改，避免下一次 route-rules 写面 sync 把目录价冲掉。
            routeRuleMapper.update(null, new LambdaUpdateWrapper<ProductionRouteRule>()
                    .eq(ProductionRouteRule::getTenantId, tenantId)
                    .eq(ProductionRouteRule::getDeleted, 0)
                    .eq(ProductionRouteRule::getTriggerKind, "option")
                    .in(ProductionRouteRule::getTriggerValue, names)
                    .set(ProductionRouteRule::getCustomerUnitPrice, price)
                    .set(ProductionRouteRule::getUpdatedAt, now));
        }
        log.info("更新特殊选项配置: tenantId={}, key={}, names={}, orderEnabled={}, washLabelPrint={}, price={}",
                tenantId, displayKey, names, orderEnabled, washLabelPrint, price);
        return groupView(displayKey, rows);
    }

    /**
     * 新增特殊选项（POST /special-options）。名称 = 语义名；布/纱派生族按既定展开写入派生键两行，
     * 改一次整组生效。source=manual（路线规则同步只清理 source=route_rules 的行，不会把它删掉）。
     * 同名有效选项已存在 ⇒ 409；同名软删行 ⇒ 复活（沿用原行 id，不新增行）。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> create(Long tenantId, Map<String, Object> body) {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        if (body == null || body.isEmpty()) {
            throw BusinessException.validationError("特殊选项没有可保存的字段",
                    List.of(BusinessException.detail("name", "至少传 name（选项名称）")),
                    "传选项名称后重试");
        }
        for (String field : body.keySet()) {
            if (!CREATABLE_KEYS.contains(field)) {
                details.add(BusinessException.detail(field,
                        "特殊选项不接收字段「" + field + "」（可写：name / order_enabled / wash_label_print / customer_unit_price）"));
            }
        }
        Object rawName = body.get("name");
        String name;
        if (rawName instanceof String text) {
            name = text.trim();
        } else {
            name = "";
            if (rawName != null) {
                details.add(BusinessException.detail("name", "选项名称必须是文本"));
            }
        }
        if (name.isEmpty()) {
            details.add(BusinessException.detail("name", "选项名称不能为空"));
        } else if (name.length() > 64) {
            details.add(BusinessException.detail("name", "选项名称最多 64 个字"));
        } else if (!name.equals(OptionFamilyNames.displayName(name))) {
            details.add(BusinessException.detail("name",
                    "「" + name + "」自动归到「" + OptionFamilyNames.displayName(name) + "」，请直接填「"
                            + OptionFamilyNames.displayName(name) + "」"));
        }
        Boolean orderEnabled = null;
        if (body.containsKey("order_enabled")) {
            orderEnabled = optionalBoolean(body.get("order_enabled"), "order_enabled", details);
        }
        Boolean washLabelPrint = null;
        if (body.containsKey("wash_label_print")) {
            washLabelPrint = optionalBoolean(body.get("wash_label_print"), "wash_label_print", details);
        }
        BigDecimal price = null;
        if (body.containsKey("customer_unit_price")) {
            price = optionalPrice(body.get("customer_unit_price"), details);
        }
        Map<String, Object> calcRule = null;
        if (body.containsKey("calc_rule")) {
            calcRule = OrderAddonRuleSchema.validateCalcRule(body.get("calc_rule"), "calc_rule", details);
        }
        Map<String, Object> feeRule = null;
        if (body.containsKey("fee_rule")) {
            feeRule = OrderAddonRuleSchema.validateFeeRule(body.get("fee_rule"), "fee_rule", details);
        }
        if (!details.isEmpty()) {
            throw BusinessException.validationError("特殊选项校验未通过", details,
                    "按上面每一条改：名称非空、开关传布尔值、单价传 ≥ 0 且最多两位小数（空 = 未定价）");
        }

        List<ProductionOption> allRows = optionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>().eq(ProductionOption::getTenantId, tenantId));
        if (allRows == null) {
            allRows = List.of();
        }
        boolean exists = allRows.stream()
                .filter(row -> Integer.valueOf(0).equals(row.getDeleted()))
                .anyMatch(row -> name.equals(OptionFamilyNames.displayName(row.getName())));
        if (exists) {
            throw BusinessException.conflict("特殊选项「" + name + "」已存在",
                    "换个名称，或直接编辑列表里已有的选项");
        }

        boolean finalOrderEnabled = orderEnabled == null || orderEnabled;
        boolean finalWashLabelPrint = Boolean.TRUE.equals(washLabelPrint);
        OffsetDateTime now = OffsetDateTime.now();
        List<ProductionOption> rows = new ArrayList<>();
        for (String storageName : OptionFamilyNames.storageNames(name)) {
            // 全局 logic-delete 会把普通 select 自动过滤 deleted=1 ⇒ 软删行走自定义查询（issue #10435）。
            ProductionOption softDeleted = optionMapper.selectDeletedByName(tenantId, storageName);
            if (softDeleted != null) {
                ProductionOption revived = ProductionOption.builder()
                        .id(softDeleted.getId()).tenantId(tenantId).name(storageName).unit(UNIT_SET)
                        .customerUnitPrice(price).status(ProductionOperationDefinition.STATUS_ACTIVE)
                        .sortOrder(0).source(SOURCE_MANUAL).orderEnabled(finalOrderEnabled)
                        .washLabelPrint(finalWashLabelPrint).createdAt(softDeleted.getCreatedAt())
                        .calcRule(calcRule).feeRule(feeRule)
                        .updatedAt(now).deleted(0).build();
                if (optionMapper.reviveDeleted(revived.getId(), tenantId, now) == 0) {
                    throw BusinessException.conflict("特殊选项「" + name + "」已被其他操作修改",
                            "刷新后重试");
                }
                optionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                        .eq(ProductionOption::getId, revived.getId())
                        .eq(ProductionOption::getTenantId, tenantId)
                        .set(ProductionOption::getUnit, UNIT_SET)
                        .set(ProductionOption::getCustomerUnitPrice, price)
                        .set(ProductionOption::getStatus, ProductionOperationDefinition.STATUS_ACTIVE)
                        .set(ProductionOption::getSortOrder, 0)
                        .set(ProductionOption::getOrderEnabled, finalOrderEnabled)
                        .set(ProductionOption::getWashLabelPrint, finalWashLabelPrint)
                        .set(ProductionOption::getSource, SOURCE_MANUAL)
                        .set(ProductionOption::getCalcRule, calcRule, JSON_TYPE_HANDLER)
                        .set(ProductionOption::getFeeRule, feeRule, JSON_TYPE_HANDLER)
                        .set(ProductionOption::getUpdatedAt, now));
                rows.add(revived);
            } else {
                ProductionOption created = ProductionOption.builder()
                        .id(ProductionRouteConditionService.specialOptionId(tenantId, storageName))
                        .tenantId(tenantId).name(storageName).unit(UNIT_SET)
                        .customerUnitPrice(price).status(ProductionOperationDefinition.STATUS_ACTIVE)
                        .sortOrder(0).source(SOURCE_MANUAL)
                        .orderEnabled(finalOrderEnabled).washLabelPrint(finalWashLabelPrint)
                        .calcRule(calcRule).feeRule(feeRule)
                        .createdAt(now).updatedAt(now).deleted(0).build();
                try {
                    optionMapper.insert(created);
                } catch (DuplicateKeyException e) {
                    throw BusinessException.conflict("特殊选项「" + name + "」已存在",
                            "换个名称，或直接编辑列表里已有的选项");
                }
                rows.add(created);
            }
        }
        log.info("新增特殊选项: tenantId={}, key={}, names={}, orderEnabled={}, washLabelPrint={}, price={}",
                tenantId, name, rows.stream().map(ProductionOption::getName).toList(),
                finalOrderEnabled, finalWashLabelPrint, price);
        List<String> tiebackNames = rows.stream().map(ProductionOption::getName)
                .filter(TIEBACK_ROUTE_TRIGGER_NAMES::contains).toList();
        if (!tiebackNames.isEmpty()) {
            ensureTiebackRouteRules(tenantId, now, tiebackNames);
        }
        return groupView(name, rows);
    }

    /**
     * 删除特殊选项（DELETE /special-options/{key}）：整组软删，并同时软删引用它的路线规则与适用条件
     * （否则下一次 sync 会按残留规则把选项复活）。订单一字不改（历史单按落库快照结算）。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> delete(Long tenantId, String key) {
        String displayKey = key == null ? "" : key.trim();
        if (displayKey.isEmpty()) {
            throw BusinessException.notFound("特殊选项");
        }
        List<ProductionOption> rows = activeRows(tenantId).stream()
                .filter(row -> displayKey.equals(OptionFamilyNames.displayName(row.getName())))
                .toList();
        if (rows.isEmpty()) {
            throw BusinessException.notFound("特殊选项");
        }
        OffsetDateTime now = OffsetDateTime.now();
        List<String> names = new ArrayList<>();
        List<String> ids = new ArrayList<>();
        for (ProductionOption row : rows) {
            if (row.getName() != null && !names.contains(row.getName())) {
                names.add(row.getName());
            }
            ids.add(row.getId());
            optionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                    .eq(ProductionOption::getId, row.getId())
                    .eq(ProductionOption::getTenantId, tenantId)
                    .set(ProductionOption::getDeleted, 1)
                    .set(ProductionOption::getUpdatedAt, now));
        }
        // 族语义名（绑带 / 余料带回）也可能直接写在规则 trigger_value 上 ⇒ 与落库键一起匹配。
        Set<String> triggerValues = new LinkedHashSet<>(names);
        triggerValues.add(displayKey);
        routeRuleMapper.update(null, new LambdaUpdateWrapper<ProductionRouteRule>()
                .eq(ProductionRouteRule::getTenantId, tenantId)
                .eq(ProductionRouteRule::getDeleted, 0)
                .eq(ProductionRouteRule::getTriggerKind, "option")
                .in(ProductionRouteRule::getTriggerValue, triggerValues)
                .set(ProductionRouteRule::getDeleted, 1)
                .set(ProductionRouteRule::getUpdatedAt, now));
        conditionMapper.update(null, new LambdaUpdateWrapper<ProductionOperationCondition>()
                .eq(ProductionOperationCondition::getTenantId, tenantId)
                .eq(ProductionOperationCondition::getDeleted, 0)
                .in(ProductionOperationCondition::getSpecialOptionId, ids)
                .set(ProductionOperationCondition::getDeleted, 1)
                .set(ProductionOperationCondition::getUpdatedAt, now));
        log.info("删除特殊选项: tenantId={}, key={}, names={}, conditionRows={}",
                tenantId, displayKey, names, ids.size());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("key", displayKey);
        result.put("deleted", true);
        return result;
    }

    /** 当前租户是否存在该语义名的有效特殊选项；供写端点归属认定前置复用同一份查询。 */
    public boolean existsForCurrentTenant(String key) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null || key == null || key.isBlank()) {
            return false;
        }
        String displayKey = key.trim();
        return activeRows(tenantId).stream()
                .anyMatch(row -> displayKey.equals(OptionFamilyNames.displayName(row.getName())));
    }

    /**
     * 开租补齐内置目录（幂等）。新租户由 {@code RegistrationService} 调用；历史租户由 V258 迁移补齐。
     * 不覆盖已存在行的开关/单价（那是商家配置）。
     */
    public int ensureBuiltinCatalog(Long tenantId) {
        if (tenantId == null) {
            return 0;
        }
        OffsetDateTime now = OffsetDateTime.now();
        List<ProductionOption> existing = optionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>().eq(ProductionOption::getTenantId, tenantId));
        Map<String, ProductionOption> byName = new LinkedHashMap<>();
        if (existing != null) {
            for (ProductionOption option : existing) {
                if (option.getName() != null) {
                    byName.putIfAbsent(option.getName(), option);
                }
            }
        }
        Set<String> inserted = new LinkedHashSet<>();
        for (String name : BUILTIN_OPTION_NAMES) {
            ProductionOption current = byName.get(name);
            if (current != null) {
                if (Integer.valueOf(1).equals(current.getDeleted())) {
                    optionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                            .eq(ProductionOption::getId, current.getId())
                            .eq(ProductionOption::getTenantId, tenantId)
                            .set(ProductionOption::getDeleted, 0)
                            .set(ProductionOption::getStatus, ProductionOperationDefinition.STATUS_ACTIVE)
                            .set(ProductionOption::getUpdatedAt, now));
                }
                if (HIDDEN_BUILTIN_OPTION_NAMES.contains(name)
                        && !Boolean.FALSE.equals(current.getOrderEnabled())) {
                    optionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                            .eq(ProductionOption::getId, current.getId())
                            .eq(ProductionOption::getTenantId, tenantId)
                            .set(ProductionOption::getOrderEnabled, false)
                            .set(ProductionOption::getUpdatedAt, now));
                }
                continue;
            }
            String id = ProductionRouteConditionService.specialOptionId(tenantId, name);
            boolean bandingFamily = BANDING_FAMILY_OPTION_NAMES.contains(name);
            try {
                optionMapper.insert(ProductionOption.builder()
                        .id(id).tenantId(tenantId).name(name).unit(UNIT_SET)
                        .customerUnitPrice(bandingFamily ? new BigDecimal("10.00") : null)
                        .status(ProductionOperationDefinition.STATUS_ACTIVE)
                        .sortOrder(0).source(SOURCE_BUILTIN)
                        .createdAt(now).updatedAt(now).deleted(0)
                        .orderEnabled(!HIDDEN_BUILTIN_OPTION_NAMES.contains(name))
                        .washLabelPrint(defaultWashLabelPrint(name))
                        .exclusiveGroup(bandingFamily ? "绑带" : null)
                        .autoFeeEnabled(bandingFamily)
                        .autoFeeUnitPrice(bandingFamily ? new BigDecimal("10.00") : null)
                        .autoFeeCountMode(bandingFamily ? "per_open" : null)
                        .autoMaterialPerPiece(bandingFamily ? new BigDecimal("0.200") : null)
                        .autoMaterialMinHeight(bandingFamily ? new BigDecimal("2.400") : null)
                        .calcRule(bandingFamily ? bandingCalcRule() : null)
                        .feeRule(bandingFamily ? bandingFeeRule() : null)
                        .build());
                inserted.add(name);
            } catch (DuplicateKeyException e) {
                log.info("特殊选项已由并发补齐，跳过: tenantId={}, name={}", tenantId, name);
            }
        }
        // 旧「余料做绑带」仍是独立项，继续隐藏；布/纱绑带是唯一通用「绑带」族的落库键，保留可选。
        for (String name : HIDDEN_BUILTIN_OPTION_NAMES) {
            ProductionOption legacy = byName.get(name);
            if (legacy == null) {
                legacy = optionMapper.selectOne(new LambdaQueryWrapper<ProductionOption>()
                        .eq(ProductionOption::getTenantId, tenantId)
                        .eq(ProductionOption::getName, name)
                        .last("LIMIT 1"));
            }
            if (legacy != null && !Integer.valueOf(1).equals(legacy.getDeleted())) {
                optionMapper.update(null, new LambdaUpdateWrapper<ProductionOption>()
                        .eq(ProductionOption::getId, legacy.getId())
                        .eq(ProductionOption::getTenantId, tenantId)
                        .set(ProductionOption::getOrderEnabled, false)
                        .set(ProductionOption::getUpdatedAt, now));
            }
        }
        log.info("开租补齐特殊选项目录: tenantId={}, inserted={}", tenantId, inserted.size());
        ensureTiebackRouteRules(tenantId, now, BANDING_FAMILY_OPTION_NAMES);
        return inserted.size();
    }

    /**
     * 绑带族与客户自定义新式/老式的路由规则：按「绑带-布 / 绑带-纱」工序是否存在落
     * 布帘/纱帘两个部位，不再从 legacy 规则反推（legacy 可能只落了布帘，issue #10532）。
     */
    private void ensureTiebackRouteRules(Long tenantId, OffsetDateTime now, List<String> triggerNames) {
        if (triggerNames == null || triggerNames.isEmpty()) return;
        List<ProductionOperation> ops = operationMapper.selectList(
                new LambdaQueryWrapper<ProductionOperation>()
                        .eq(ProductionOperation::getTenantId, tenantId)
                        .eq(ProductionOperation::getDeleted, 0)
                        .eq(ProductionOperation::getStatus, ProductionOperationDefinition.STATUS_ACTIVE)
                        .in(ProductionOperation::getName, List.of("绑带-布", "绑带-纱")));
        if (ops == null || ops.isEmpty()) return;
        Set<String> positions = new LinkedHashSet<>();
        for (ProductionOperation op : ops) {
            if ("绑带-布".equals(op.getName())) positions.add("布帘");
            if ("绑带-纱".equals(op.getName())) positions.add("纱帘");
        }
        if (positions.isEmpty()) return;
        List<ProductionRouteRule> existing = routeRuleMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteRule>()
                        .eq(ProductionRouteRule::getTenantId, tenantId)
                        .eq(ProductionRouteRule::getDeleted, 0)
                        .eq(ProductionRouteRule::getTriggerKind, "option")
                        .in(ProductionRouteRule::getTriggerValue, TIEBACK_ROUTE_TRIGGER_NAMES));
        Set<String> triggers = new LinkedHashSet<>();
        if (existing != null) {
            existing.forEach(rule -> triggers.add(rule.getTriggerValue() + "|" + rule.getPosition()));
        }
        for (String name : triggerNames) {
            for (String position : positions) {
                if (triggers.contains(name + "|" + position)) continue;
                try {
                    routeRuleMapper.insert(ProductionRouteRule.builder()
                            .id("rr-tieback-" + java.util.UUID.randomUUID())
                            .tenantId(tenantId)
                            .triggerKind("option")
                            .triggerValue(name)
                            .position(position)
                            .action("insert")
                            .operation("绑带")
                            .status(ProductionOperationDefinition.STATUS_ACTIVE)
                            .createdAt(now)
                            .updatedAt(now)
                            .deleted(0)
                            .build());
                } catch (DuplicateKeyException e) {
                    log.info("绑带族路线规则已由并发补齐，跳过: tenantId={}, name={}, position={}",
                            tenantId, name, position);
                }
            }
        }
    }

    private List<ProductionOption> activeRows(Long tenantId) {
        List<ProductionOption> rows = optionMapper.selectList(
                new LambdaQueryWrapper<ProductionOption>()
                        .eq(ProductionOption::getTenantId, tenantId)
                        .eq(ProductionOption::getDeleted, 0)
                        .orderByAsc(ProductionOption::getSortOrder)
                        .orderByAsc(ProductionOption::getName));
        return rows == null ? List.of() : rows;
    }

    private List<Map<String, Object>> groupsOf(List<ProductionOption> rows) {
        Map<String, List<ProductionOption>> groups = new LinkedHashMap<>();
        for (ProductionOption row : rows) {
            String key = OptionFamilyNames.displayName(row.getName());
            if (key == null || key.isBlank()) {
                continue;
            }
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(row);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, List<ProductionOption>> entry : groups.entrySet()) {
            out.add(groupView(entry.getKey(), entry.getValue()));
        }
        return out;
    }

    private Map<String, Object> groupView(String key, List<ProductionOption> rows) {
        List<String> names = new ArrayList<>();
        BigDecimal price = null;
        boolean priceMixed = false;
        boolean orderEnabled = false;
        boolean washLabelPrint = false;
        String exclusiveGroup = null;
        boolean autoFeeEnabled = false;
        BigDecimal autoFeeUnitPrice = null;
        String autoFeeCountMode = null;
        BigDecimal autoMaterialPerPiece = null;
        BigDecimal autoMaterialMinHeight = null;
        Map<String, Object> calcRule = null;
        Map<String, Object> feeRule = null;
        for (ProductionOption row : rows) {
            if (row.getName() != null && !names.contains(row.getName())) {
                names.add(row.getName());
            }
            if (row.getCustomerUnitPrice() != null) {
                if (price == null) {
                    price = row.getCustomerUnitPrice();
                } else if (price.compareTo(row.getCustomerUnitPrice()) != 0) {
                    priceMixed = true;
                }
            }
            orderEnabled = orderEnabled || Boolean.TRUE.equals(row.getOrderEnabled());
            washLabelPrint = washLabelPrint || Boolean.TRUE.equals(row.getWashLabelPrint());
            if (exclusiveGroup == null && row.getExclusiveGroup() != null
                    && !row.getExclusiveGroup().isBlank()) {
                exclusiveGroup = row.getExclusiveGroup().trim();
            }
            autoFeeEnabled = autoFeeEnabled || Boolean.TRUE.equals(row.getAutoFeeEnabled());
            if (autoFeeUnitPrice == null) {
                autoFeeUnitPrice = row.getAutoFeeUnitPrice();
            }
            if (autoFeeCountMode == null && row.getAutoFeeCountMode() != null) {
                autoFeeCountMode = row.getAutoFeeCountMode();
            }
            if (autoMaterialPerPiece == null) {
                autoMaterialPerPiece = row.getAutoMaterialPerPiece();
            }
            if (autoMaterialMinHeight == null) {
                autoMaterialMinHeight = row.getAutoMaterialMinHeight();
            }
            if (calcRule == null) {
                calcRule = OrderAddonRuleSchema.deriveCalcRule(
                        row.getCalcRule(), row.getAutoMaterialPerPiece(), row.getAutoMaterialMinHeight());
            }
            if (feeRule == null) {
                feeRule = OrderAddonRuleSchema.deriveFeeRule(
                        row.getFeeRule(), row.getAutoFeeEnabled(), row.getAutoFeeUnitPrice(),
                        row.getAutoFeeCountMode(), row.getUnit());
            }
        }
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("key", key);
        view.put("names", names);
        view.put("customer_unit_price", priceMixed ? null : price);
        view.put("price_mixed", priceMixed);
        view.put("order_enabled", orderEnabled);
        view.put("wash_label_print", washLabelPrint);
        view.put("exclusive_group", exclusiveGroup);
        view.put("auto_fee_enabled", autoFeeEnabled);
        view.put("auto_fee_unit_price", autoFeeUnitPrice);
        view.put("auto_fee_count_mode", autoFeeCountMode);
        view.put("auto_material_per_piece", autoMaterialPerPiece);
        view.put("auto_material_min_height", autoMaterialMinHeight);
        view.put("calc_rule", calcRule);
        view.put("fee_rule", feeRule);
        return view;
    }

    /** 内置「绑带」族的通用算料规则（V280）：窗高 ≥ 2.4 米，每开加 0.2 米。 */
    private static Map<String, Object> bandingCalcRule() {
        Map<String, Object> condition = new LinkedHashMap<>();
        condition.put("field", "height");
        condition.put("op", ">=");
        condition.put("value", new BigDecimal("2.400"));
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("condition", condition);
        params.put("basis", OrderAddonRuleSchema.BASIS_OPEN_COUNT);
        params.put("meters_per_unit", new BigDecimal("0.200"));
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("type", OrderAddonRuleSchema.CALC_EXTRA_MATERIAL);
        rule.put("params", params);
        return rule;
    }

    private static Map<String, Object> bandingFeeRule() {
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("mode", OrderAddonRuleSchema.FEE_MANUAL_ROW);
        rule.put("enabled", true);
        rule.put("count_basis", OrderAddonRuleSchema.BASIS_OPEN_COUNT);
        rule.put("unit", UNIT_SET);
        rule.put("price", new BigDecimal("10.00"));
        return rule;
    }

    private Boolean optionalBoolean(Object raw, String field, List<ApiResponse.ErrorDetail> details) {
        if (raw instanceof Boolean value) {
            return value;
        }
        details.add(BusinessException.detail(field,
                "「" + field + "」必须是布尔值（true / false）"));
        return null;
    }

    private BigDecimal optionalDecimal(Object raw, String field, int maxScale,
                                       String message, List<ApiResponse.ErrorDetail> details) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof String text && text.isBlank()) {
            return null;
        }
        try {
            BigDecimal value = new BigDecimal(String.valueOf(raw).trim());
            if (value.signum() < 0 || value.stripTrailingZeros().scale() > maxScale) {
                details.add(BusinessException.detail(field, message));
                return null;
            }
            return value;
        } catch (NumberFormatException e) {
            details.add(BusinessException.detail(field, message));
            return null;
        }
    }

    private BigDecimal optionalMoney(Object raw, String field, String message,
                                     List<ApiResponse.ErrorDetail> details) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof String text && text.isBlank()) {
            return null;
        }
        try {
            BigDecimal value = new BigDecimal(String.valueOf(raw).trim());
            if (value.signum() < 0) {
                details.add(BusinessException.detail(field, message));
                return null;
            }
            try {
                return MoneyScale.requireTwoDecimalsOrNull(value, "自动加工费单价");
            } catch (BusinessException e) {
                details.add(BusinessException.detail(field, message));
                return null;
            }
        } catch (NumberFormatException e) {
            details.add(BusinessException.detail(field, message));
            return null;
        }
    }

    private BigDecimal optionalPrice(Object raw, List<ApiResponse.ErrorDetail> details) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof String text && text.isBlank()) {
            return null;
        }
        try {
            BigDecimal price = new BigDecimal(String.valueOf(raw).trim());
            if (price.signum() < 0) {
                details.add(BusinessException.detail("customer_unit_price",
                        "对客单价必须是 ≥ 0 且最多两位小数的数字（元/套）；空 = 未定价（≠ 0 元）"));
                return null;
            }
            try {
                // 金额精度唯一准入点（issue #6221）：超两位直接拒绝，不静默四舍五入。
                return MoneyScale.requireTwoDecimalsOrNull(price, "对客单价");
            } catch (BusinessException e) {
                details.add(BusinessException.detail("customer_unit_price", e.getMessage()));
                return null;
            }
        } catch (NumberFormatException e) {
            details.add(BusinessException.detail("customer_unit_price",
                    "对客单价必须是数字（元/套）；空 = 未定价（≠ 0 元）"));
            return null;
        }
    }
}
