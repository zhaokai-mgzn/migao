// case_ids: OR-087, PG-020
package com.migao.admin.service;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.ProductionOption;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class ProductionOptionRuleSupportTest {

    @Test
    void readRuleInputValidatesBothRules() {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        ProductionOptionRuleSupport.RuleInput input = ProductionOptionRuleSupport.readRuleInput(Map.of(
                "calc_rule", Map.of("type", "extra_material", "params", Map.of(
                        "condition", Map.of("field", "height", "op", ">=", "value", "2.4"),
                        "basis", "open_count", "meters_per_unit", "0.2")),
                "fee_rule", Map.of("mode", "manual_row", "enabled", true,
                        "count_basis", "open_count", "unit", "套", "price", "10")), details);
        assertThat(details).isEmpty();
        assertThat(input.hasCalcRule()).isTrue();
        assertThat(input.hasFeeRule()).isTrue();
        assertThat(input.feeRule()).containsEntry("price", new BigDecimal("10"));
    }

    @Test
    void groupRulesPickFirstAvailableAndDeriveLegacy() {
        ProductionOption first = ProductionOption.builder()
                .name("布绑带").unit("套")
                .autoMaterialPerPiece(new BigDecimal("0.2"))
                .autoMaterialMinHeight(new BigDecimal("2.4"))
                .autoFeeEnabled(true).autoFeeUnitPrice(new BigDecimal("10"))
                .autoFeeCountMode("per_open").build();
        ProductionOption second = ProductionOption.builder()
                .name("纱绑带").unit("套")
                .calcRule(Map.of("type", "extra_material", "params", Map.of())).build();
        List<ProductionOption> rows = List.of(first, second);
        assertThat(ProductionOptionRuleSupport.groupCalcRule(rows)).containsEntry("type", "extra_material");
        assertThat(ProductionOptionRuleSupport.groupFeeRule(rows)).isNotNull();
    }

    @Test
    void bandingRulesUseOpenCountAndTenYuan() {
        Map<String, Object> calc = ProductionOptionRuleSupport.bandingCalcRule();
        assertThat(calc).containsEntry("type", OrderAddonRuleSchema.CALC_EXTRA_MATERIAL);
        assertThat(ProductionOptionRuleSupport.bandingFeeRule())
                .containsEntry("price", new BigDecimal("10.00"))
                .containsEntry("count_basis", "open_count");
    }
}
