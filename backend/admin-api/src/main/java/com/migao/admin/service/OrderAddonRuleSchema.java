package com.migao.admin.service;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 订单附加项（加工项 / 特殊选项）通用规则校验与旧字段映射（V280）。
 *
 * <p>规则是「类型 + 参数」：类型由算料引擎注册（当前：extra_material / join_band），
 * 商家只选类型和填参数；本类只做形态校验，不复制引擎的计算口径。</p>
 */
public final class OrderAddonRuleSchema {

    public static final String CALC_EXTRA_MATERIAL = "extra_material";
    public static final String CALC_JOIN_BAND = "join_band";
    public static final Set<String> CALC_TYPES = Set.of(CALC_EXTRA_MATERIAL, CALC_JOIN_BAND);

    public static final String FEE_MANUAL_ROW = "manual_row";
    public static final String FEE_COMBO = "combo";
    public static final String FEE_PER_SET = "per_set";
    public static final String FEE_NONE = "none";
    public static final Set<String> FEE_MODES = Set.of(FEE_MANUAL_ROW, FEE_COMBO, FEE_PER_SET, FEE_NONE);

    public static final String BASIS_FIXED_1 = "fixed_1";
    public static final String BASIS_OPEN_COUNT = "open_count";
    public static final String BASIS_EXTRA_METERS = "extra_meters";
    public static final Set<String> FEE_BASES = Set.of(BASIS_FIXED_1, BASIS_OPEN_COUNT, BASIS_EXTRA_METERS);

    private OrderAddonRuleSchema() {
    }

    /** 校验并规范化 calc_rule；null / 空对象 ⇒ null（不影响用料）。 */
    public static Map<String, Object> validateCalcRule(Object raw, String field,
                                                       List<ApiResponse.ErrorDetail> details) {
        if (raw == null) {
            return null;
        }
        if (!(raw instanceof Map<?, ?> map)) {
            details.add(BusinessException.detail(field, "算料规则必须是对象（{type, params}）"));
            return null;
        }
        if (map.isEmpty()) {
            return null;
        }
        Object rawType = map.get("type");
        String type = rawType == null ? "" : String.valueOf(rawType).trim();
        if (!CALC_TYPES.contains(type)) {
            details.add(BusinessException.detail(field,
                    "算料规则类型只支持 " + CALC_TYPES + "，收到「" + type + "」"));
            return null;
        }
        Object rawParams = map.get("params");
        Map<?, ?> params = rawParams instanceof Map<?, ?> p ? p : Map.of();
        Map<String, Object> normalizedParams = new LinkedHashMap<>();
        if (CALC_EXTRA_MATERIAL.equals(type)) {
            Object rawCondition = params.get("condition");
            Map<?, ?> condition = rawCondition instanceof Map<?, ?> c ? c : null;
            if (condition == null) {
                details.add(BusinessException.detail(field + ".params.condition",
                        "按量加料规则必须写触发条件（如 {\"field\":\"height\",\"op\":\">=\",\"value\":2.4}）"));
                return null;
            }
            String condField = condition.get("field") == null ? "" : String.valueOf(condition.get("field")).trim();
            String condOp = condition.get("op") == null ? "" : String.valueOf(condition.get("op")).trim();
            BigDecimal condValue = decimal(condition.get("value"));
            if (!"height".equals(condField) || !">=".equals(condOp) || condValue == null || condValue.signum() < 0) {
                details.add(BusinessException.detail(field + ".params.condition",
                        "触发条件当前只支持：窗高（height）≥ 非负门槛（米）"));
                return null;
            }
            String basis = params.get("basis") == null ? BASIS_OPEN_COUNT : String.valueOf(params.get("basis")).trim();
            if (!BASIS_OPEN_COUNT.equals(basis) && !BASIS_FIXED_1.equals(basis)) {
                details.add(BusinessException.detail(field + ".params.basis",
                        "按量加料的计料单位只支持 open_count（按开）/ fixed_1（按套）"));
                return null;
            }
            BigDecimal meters = decimal(params.get("meters_per_unit"));
            if (meters == null || meters.signum() < 0) {
                details.add(BusinessException.detail(field + ".params.meters_per_unit",
                        "每只额外用料必须是 ≥ 0 的数字（米）"));
                return null;
            }
            normalizedParams.put("condition", Map.of(
                    "field", "height", "op", ">=", "value", condValue));
            normalizedParams.put("basis", basis);
            normalizedParams.put("meters_per_unit", meters);
        } else {
            BigDecimal stripHeight = params.get("strip_height") == null
                    ? new BigDecimal("0.15") : decimal(params.get("strip_height"));
            if (stripHeight == null || stripHeight.signum() <= 0) {
                details.add(BusinessException.detail(field + ".params.strip_height",
                        "接高布带每片高度必须是 > 0 的数字（米）"));
                return null;
            }
            normalizedParams.put("strip_height", stripHeight);
        }
        Map<String, Object> normalized = new LinkedHashMap<>();
        normalized.put("type", type);
        normalized.put("params", normalizedParams);
        return normalized;
    }

    /** 校验并规范化 fee_rule；null / 空对象 ⇒ null（走类型默认收费方式）。 */
    public static Map<String, Object> validateFeeRule(Object raw, String field,
                                                     List<ApiResponse.ErrorDetail> details) {
        if (raw == null) {
            return null;
        }
        if (!(raw instanceof Map<?, ?> map)) {
            details.add(BusinessException.detail(field, "收费规则必须是对象（{mode, enabled, count_basis, unit, price}）"));
            return null;
        }
        if (map.isEmpty()) {
            return null;
        }
        String mode = map.get("mode") == null ? "" : String.valueOf(map.get("mode")).trim();
        if (!FEE_MODES.contains(mode)) {
            details.add(BusinessException.detail(field + ".mode",
                    "收费方式只支持 " + FEE_MODES + "，收到「" + mode + "」"));
            return null;
        }
        boolean enabled = !(map.get("enabled") instanceof Boolean b) || b;
        String basis = map.get("count_basis") == null
                ? BASIS_FIXED_1 : String.valueOf(map.get("count_basis")).trim();
        if (!FEE_BASES.contains(basis)) {
            details.add(BusinessException.detail(field + ".count_basis",
                    "计费基数只支持 " + FEE_BASES + "，收到「" + basis + "」"));
            return null;
        }
        String unit = map.get("unit") == null ? "" : String.valueOf(map.get("unit")).trim();
        if (unit.isEmpty()) {
            unit = FEE_MANUAL_ROW.equals(mode) ? "套" : "米";
        }
        BigDecimal price = null;
        if (map.get("price") != null && !String.valueOf(map.get("price")).isBlank()) {
            price = decimal(map.get("price"));
            if (price == null || price.signum() < 0) {
                details.add(BusinessException.detail(field + ".price",
                        "收费单价必须是 ≥ 0 的数字（元）"));
                return null;
            }
        }
        Map<String, Object> normalized = new LinkedHashMap<>();
        normalized.put("mode", mode);
        normalized.put("enabled", enabled);
        normalized.put("count_basis", basis);
        normalized.put("unit", unit);
        if (price != null) {
            normalized.put("price", price);
        }
        return normalized;
    }

    /** 旧特殊选项字段 → 通用算料规则（读面兼容：规则字段为空时按旧字段推导）。 */
    public static Map<String, Object> deriveCalcRule(Object calcRule,
                                                     BigDecimal perPiece, BigDecimal minHeight) {
        if (calcRule instanceof Map<?, ?> map && !map.isEmpty()) {
            return castMap(map);
        }
        if (perPiece == null || minHeight == null) {
            return null;
        }
        Map<String, Object> condition = new LinkedHashMap<>();
        condition.put("field", "height");
        condition.put("op", ">=");
        condition.put("value", minHeight);
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("condition", condition);
        params.put("basis", BASIS_OPEN_COUNT);
        params.put("meters_per_unit", perPiece);
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("type", CALC_EXTRA_MATERIAL);
        rule.put("params", params);
        return rule;
    }

    /** 旧特殊选项字段 → 通用收费规则（读面兼容）。 */
    public static Map<String, Object> deriveFeeRule(Object feeRule, Boolean autoFeeEnabled,
                                                    BigDecimal autoFeeUnitPrice, String autoFeeCountMode,
                                                    String unit) {
        if (feeRule instanceof Map<?, ?> map && !map.isEmpty()) {
            return castMap(map);
        }
        if (!Boolean.TRUE.equals(autoFeeEnabled)) {
            return null;
        }
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("mode", FEE_MANUAL_ROW);
        rule.put("enabled", true);
        rule.put("count_basis", "per_open".equals(autoFeeCountMode) ? BASIS_OPEN_COUNT : BASIS_FIXED_1);
        rule.put("unit", unit == null || unit.isBlank() ? "套" : unit);
        if (autoFeeUnitPrice != null) {
            rule.put("price", autoFeeUnitPrice);
        }
        return rule;
    }

    /** fee_rule → 旧 auto_fee_* 镜像值（写面同步，保证旧读面不失效）。 */
    public static Map<String, Object> legacyAutoFeeFields(Map<String, Object> feeRule) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (feeRule == null) {
            out.put("auto_fee_enabled", false);
            return out;
        }
        boolean enabled = !Boolean.FALSE.equals(feeRule.get("enabled"));
        out.put("auto_fee_enabled", enabled);
        Object price = feeRule.get("price");
        out.put("auto_fee_unit_price", price instanceof BigDecimal b ? b : decimal(price));
        out.put("auto_fee_count_mode",
                BASIS_OPEN_COUNT.equals(feeRule.get("count_basis")) ? "per_open" : "per_set");
        return out;
    }

    public static BigDecimal decimal(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof BigDecimal b) {
            return b;
        }
        try {
            return new BigDecimal(String.valueOf(raw).trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> castMap(Map<?, ?> map) {
        return new LinkedHashMap<>((Map<String, Object>) map);
    }

    /** 供服务测试/调用方：rules 字段为空时同时返回旧字段推导值。 */
    public static List<String> allowedCalcTypes() {
        return new ArrayList<>(CALC_TYPES);
    }
}
