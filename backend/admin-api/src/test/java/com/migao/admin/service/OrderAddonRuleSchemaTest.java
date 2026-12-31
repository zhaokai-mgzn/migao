// case_ids: OR-087, PG-020
package com.migao.admin.service;

import com.migao.admin.dto.ApiResponse;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class OrderAddonRuleSchemaTest {

    @Test
    void validateCalcRule_normalizesExtraMaterial() {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        Map<String, Object> rule = OrderAddonRuleSchema.validateCalcRule(Map.of(
                "type", "extra_material",
                "params", Map.of(
                        "condition", Map.of("field", "height", "op", ">=", "value", "2.4"),
                        "basis", "open_count",
                        "meters_per_unit", "0.2")), "calc_rule", details);

        assertThat(details).isEmpty();
        assertThat(rule).isNotNull();
        assertThat(rule.get("type")).isEqualTo("extra_material");
        @SuppressWarnings("unchecked")
        Map<String, Object> params = (Map<String, Object>) rule.get("params");
        assertThat(params.get("meters_per_unit")).isEqualTo(new BigDecimal("0.2"));
        @SuppressWarnings("unchecked")
        Map<String, Object> condition = (Map<String, Object>) params.get("condition");
        assertThat(condition.get("value")).isEqualTo(new BigDecimal("2.4"));
    }

    @Test
    void validateCalcRule_acceptsPerSetBasis() {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        Map<String, Object> rule = OrderAddonRuleSchema.validateCalcRule(Map.of(
                "type", "extra_material",
                "params", Map.of(
                        "condition", Map.of("field", "height", "op", ">=", "value", "2.4"),
                        "basis", "fixed_1",
                        "meters_per_unit", "0.2")), "calc_rule", details);
        assertThat(details).isEmpty();
        @SuppressWarnings("unchecked")
        Map<String, Object> params = (Map<String, Object>) rule.get("params");
        assertThat(params.get("basis")).isEqualTo("fixed_1");

        List<ApiResponse.ErrorDetail> bad = new ArrayList<>();
        assertThat(OrderAddonRuleSchema.validateCalcRule(Map.of(
                "type", "extra_material",
                "params", Map.of(
                        "condition", Map.of("field", "height", "op", ">=", "value", "2.4"),
                        "basis", "per_meter",
                        "meters_per_unit", "0.2")), "calc_rule", bad)).isNull();
        assertThat(bad).isNotEmpty();
    }

    @Test
    void validateCalcRule_joinBandDefaultsStripHeight() {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        Map<String, Object> rule = OrderAddonRuleSchema.validateCalcRule(
                Map.of("type", "join_band", "params", Map.of()), "calc_rule", details);
        assertThat(details).isEmpty();
        @SuppressWarnings("unchecked")
        Map<String, Object> params = (Map<String, Object>) rule.get("params");
        assertThat(params.get("strip_height")).isEqualTo(new BigDecimal("0.15"));
    }

    @Test
    void validateCalcRule_rejectsUnknownTypeAndBadParams() {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        assertThat(OrderAddonRuleSchema.validateCalcRule(
                Map.of("type", "no_such", "params", Map.of()), "calc_rule", details)).isNull();
        assertThat(details).isNotEmpty();

        List<ApiResponse.ErrorDetail> details2 = new ArrayList<>();
        assertThat(OrderAddonRuleSchema.validateCalcRule(
                Map.of("type", "extra_material",
                        "params", Map.of("condition", Map.of("field", "width", "op", ">=", "value", 1))),
                "calc_rule", details2)).isNull();
        assertThat(details2).isNotEmpty();
    }

    @Test
    void validateFeeRule_normalizesManualRowAndRejectsBadMode() {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        Map<String, Object> rule = OrderAddonRuleSchema.validateFeeRule(Map.of(
                "mode", "manual_row", "enabled", true, "count_basis", "open_count",
                "unit", "套", "price", "10"), "fee_rule", details);
        assertThat(details).isEmpty();
        assertThat(rule).containsEntry("mode", "manual_row")
                .containsEntry("count_basis", "open_count")
                .containsEntry("unit", "套")
                .containsEntry("price", new BigDecimal("10"));

        List<ApiResponse.ErrorDetail> bad = new ArrayList<>();
        assertThat(OrderAddonRuleSchema.validateFeeRule(
                Map.of("mode", "bad", "count_basis", "fixed_1"), "fee_rule", bad)).isNull();
        assertThat(bad).isNotEmpty();
    }

    @Test
    void derivesRulesFromLegacyFields() {
        Map<String, Object> calc = OrderAddonRuleSchema.deriveCalcRule(
                null, new BigDecimal("0.2"), new BigDecimal("2.4"));
        assertThat(calc).isNotNull();
        assertThat(calc.get("type")).isEqualTo("extra_material");

        Map<String, Object> fee = OrderAddonRuleSchema.deriveFeeRule(
                null, true, new BigDecimal("10"), "per_open", "套");
        assertThat(fee).isNotNull();
        assertThat(fee.get("count_basis")).isEqualTo("open_count");
        assertThat(OrderAddonRuleSchema.legacyAutoFeeFields(fee).get("auto_fee_enabled")).isEqualTo(true);
    }
}
