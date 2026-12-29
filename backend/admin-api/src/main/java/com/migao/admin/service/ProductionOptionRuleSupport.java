package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.entity.ProductionOption;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 特殊选项通用算料/收费规则的写面与读面支撑（V280，issue #10839）。
 *
 * <p>从 {@link ProductionOptionCatalogService} 拆出：规则校验、旧字段镜像、组内规则归并，
 * 避免目录服务继续膨胀（LOC ratchet）。</p>
 */
final class ProductionOptionRuleSupport {

    /** JSON 列在 Wrapper 写面上要显式点名同一 handler（同 ProductService 的既有做法）。 */
    static final String JSON_TYPE_HANDLER =
            "typeHandler=com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler";
    private static final String UNIT_SET = "套";

    private ProductionOptionRuleSupport() {
    }

    record RuleInput(boolean hasCalcRule, boolean hasFeeRule,
                     Map<String, Object> calcRule, Map<String, Object> feeRule) {
    }

    static RuleInput readRuleInput(Map<String, Object> body,
                                   List<ApiResponse.ErrorDetail> details) {
        boolean hasCalcRule = body.containsKey("calc_rule");
        boolean hasFeeRule = body.containsKey("fee_rule");
        Map<String, Object> calcRule = null;
        Map<String, Object> feeRule = null;
        if (hasCalcRule) {
            calcRule = OrderAddonRuleSchema.validateCalcRule(body.get("calc_rule"), "calc_rule", details);
        }
        if (hasFeeRule) {
            feeRule = OrderAddonRuleSchema.validateFeeRule(body.get("fee_rule"), "fee_rule", details);
        }
        return new RuleInput(hasCalcRule, hasFeeRule, calcRule, feeRule);
    }

    static void applyCalcRule(LambdaUpdateWrapper<ProductionOption> wrapper, ProductionOption row,
                              Map<String, Object> calcRule) {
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

    static void applyFeeRule(LambdaUpdateWrapper<ProductionOption> wrapper, ProductionOption row,
                             Map<String, Object> feeRule) {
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

    static Map<String, Object> groupCalcRule(List<ProductionOption> rows) {
        Map<String, Object> calcRule = null;
        for (ProductionOption row : rows) {
            if (calcRule == null) {
                calcRule = OrderAddonRuleSchema.deriveCalcRule(
                        row.getCalcRule(), row.getAutoMaterialPerPiece(), row.getAutoMaterialMinHeight());
            }
        }
        return calcRule;
    }

    static Map<String, Object> groupFeeRule(List<ProductionOption> rows) {
        Map<String, Object> feeRule = null;
        for (ProductionOption row : rows) {
            if (feeRule == null) {
                feeRule = OrderAddonRuleSchema.deriveFeeRule(
                        row.getFeeRule(), row.getAutoFeeEnabled(), row.getAutoFeeUnitPrice(),
                        row.getAutoFeeCountMode(), UNIT_SET);
            }
        }
        return feeRule;
    }

    /** 内置「绑带」族的通用算料规则（V280）：窗高 ≥ 2.4 米，每开加 0.2 米。 */
    static Map<String, Object> bandingCalcRule() {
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

    static Map<String, Object> bandingFeeRule() {
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("mode", OrderAddonRuleSchema.FEE_MANUAL_ROW);
        rule.put("enabled", true);
        rule.put("count_basis", OrderAddonRuleSchema.BASIS_OPEN_COUNT);
        rule.put("unit", UNIT_SET);
        rule.put("price", new BigDecimal("10.00"));
        return rule;
    }

    /** 对客价计价单位校验（缺省 / 空 ⇒ 套；只收 套 / 开 / 米，fail-closed）。 */
    static String readPriceUnit(Object raw, List<ApiResponse.ErrorDetail> details) {
        if (raw == null || (raw instanceof String text && text.isBlank())) {
            return UNIT_SET;
        }
        String unit = String.valueOf(raw).trim();
        if (!ProductionOptionCatalogService.PRICE_UNITS.contains(unit)) {
            details.add(com.migao.admin.exception.BusinessException.detail("unit",
                    "计价单位只支持 " + ProductionOptionCatalogService.PRICE_UNITS
                            + "，收到「" + unit + "」"));
            return null;
        }
        return unit;
    }

    record UnitView(String unit, boolean mixed) {
    }

    /** 组内计价单位归并：一致时有值；组内不同 ⇒ mixed=true。 */
    static UnitView groupUnit(List<ProductionOption> rows) {
        String unit = null;
        boolean mixed = false;
        for (ProductionOption row : rows) {
            String rowUnit = row.getUnit() == null || row.getUnit().isBlank()
                    ? UNIT_SET : row.getUnit().trim();
            if (unit == null) {
                unit = rowUnit;
            } else if (!unit.equals(rowUnit)) {
                mixed = true;
            }
        }
        return new UnitView(unit == null ? UNIT_SET : unit, mixed);
    }

    static Boolean optionalBoolean(Object raw, String field, List<ApiResponse.ErrorDetail> details) {
        if (raw instanceof Boolean value) {
            return value;
        }
        details.add(BusinessException.detail(field,
                "「" + field + "」必须是布尔值（true / false）"));
        return null;
    }
}
