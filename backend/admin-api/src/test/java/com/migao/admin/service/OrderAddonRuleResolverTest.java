// case_ids: OR-087, PG-020
package com.migao.admin.service;

import com.migao.admin.entity.ProcessingItem;
import com.migao.admin.entity.ProductionOption;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionOptionMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class OrderAddonRuleResolverTest {

    @Mock private ProcessingItemMapper processingItemMapper;
    @Mock private ProductionOptionMapper optionMapper;

    @Test
    void resolvesJoinBandRuleFromProcessingItemAndLegacyFallback() {
        OrderAddonRuleResolver resolver = new OrderAddonRuleResolver(processingItemMapper, optionMapper);
        ProcessingItem item = ProcessingItem.builder()
                .id("pi-1").tenantId(1L).name("接高布带").status("active").deleted(0)
                .calcRule(Map.of("type", "join_band", "params", Map.of("strip_height", "0.2")))
                .build();
        when(processingItemMapper.selectList(any())).thenReturn(List.of(item));

        List<Map<String, Object>> rules = resolver.resolveCalcRules(1L, Map.of(
                "processing_items", List.of("接高布带")));
        assertThat(rules).hasSize(1);
        assertThat(rules.get(0)).containsEntry("key", "接高布带").containsEntry("type", "join_band");

        // 旧客户端只传 join_band_requested 布尔 ⇒ 补默认规则
        List<Map<String, Object>> legacy = resolver.resolveCalcRules(1L, Map.of(
                "join_band_requested", true));
        assertThat(legacy).hasSize(1);
        assertThat(legacy.get(0)).containsEntry("type", "join_band");
    }

    @Test
    void resolvesSpecialOptionRuleByGroupAndLegacyMaterialFields() {
        OrderAddonRuleResolver resolver = new OrderAddonRuleResolver(processingItemMapper, optionMapper);
        ProductionOption cloth = ProductionOption.builder()
                .id("sp-1").tenantId(1L).name("布绑带").unit("套").status("active").deleted(0)
                .autoMaterialPerPiece(new BigDecimal("0.2"))
                .autoMaterialMinHeight(new BigDecimal("2.4"))
                .build();
        ProductionOption sheer = ProductionOption.builder()
                .id("sp-2").tenantId(1L).name("纱绑带").unit("套").status("active").deleted(0)
                .autoMaterialPerPiece(new BigDecimal("0.2"))
                .autoMaterialMinHeight(new BigDecimal("2.4"))
                .build();
        when(optionMapper.selectList(any())).thenReturn(List.of(cloth, sheer));

        List<Map<String, Object>> rules = resolver.resolveCalcRules(1L, Map.of(
                "special_options", List.of("布绑带")));
        assertThat(rules).hasSize(1);
        assertThat(rules.get(0)).containsEntry("key", "绑带").containsEntry("type", "extra_material");
        assertThat(rules.get(0).get("option_keys")).isEqualTo(List.of("布绑带"));
    }

    @Test
    void ignoresUnknownAndDisabledItems() {
        OrderAddonRuleResolver resolver = new OrderAddonRuleResolver(processingItemMapper, optionMapper);
        ProductionOption disabled = ProductionOption.builder()
                .id("sp-1").tenantId(1L).name("加花边").status("disabled").deleted(0)
                .build();
        when(optionMapper.selectList(any())).thenReturn(List.of(disabled));
        assertThat(resolver.resolveCalcRules(1L, Map.of("special_options", List.of("加花边")))).isEmpty();
    }
}
