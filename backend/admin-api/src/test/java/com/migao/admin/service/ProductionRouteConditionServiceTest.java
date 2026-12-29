// case_ids: PG-020, PG-039
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.ProductionCraft;
import com.migao.admin.entity.ProductionOperationCondition;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.entity.ProductionOption;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationConditionMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import com.migao.admin.mapper.ProductionOptionMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * P2a 条件 / 特殊选项映射（V252，#10206）：触发维从旧名称串收敛到 ID；旧规则仍是写面镜像，
 * 同一个 sync 必须把 insert/remove 映射为条件、把 option 映射为特殊选项（NULL 价不折 0）。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("生产配置域 P2a：条件 / 特殊选项 ID 映射（#10206）")
class ProductionRouteConditionServiceTest {

    private static final Long TENANT = 1L;

    @Mock private ProductionOperationConditionMapper conditionMapper;
    @Mock private ProductionOptionMapper specialOptionMapper;
    @Mock private ProductionRouteRuleMapper routeRuleMapper;
    @Mock private ProductionOperationDefinitionMapper definitionMapper;
    @Mock private ProductionCraftMapper craftMapper;
    @Mock private ProcessingItemMapper processingItemMapper;

    @InjectMocks private ProductionRouteConditionService service;

    @BeforeAll
    static void initTableInfo() {
        MybatisConfiguration conf = new MybatisConfiguration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(conf, ""), ProductionOption.class);
    }

    @Test
    @DisplayName("sync：craft/option/processing_item/sales_form/position 映射到 ID；factor 不进条件")
    void syncMapsAllTriggerDimensionsToIdsAndIgnoresFactor() {
        when(routeRuleMapper.selectList(any())).thenReturn(List.of(
                rule("r-craft", "craft", "韩褶", "布帘", "insert", "韩褶", null, "active", 0),
                rule("r-option", "option", "绑带", null, "insert", "上车布", "6.00", "active", 0),
                rule("r-pos", "position", "纱帘", "纱帘", "insert", "裁纱", null, "active", 0),
                rule("r-sales", "sales_form", "full_roll", null, "insert", "打卷", null, "active", 0),
                rule("r-item", "processing_item", "拼接", null, "insert", "配料", null, "active", 0),
                rule("r-factor", "option", "绑带", null, "factor", "韩褶", "2.00", "active", 0)));
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("def-hz", "韩褶"), definition("def-scb", "上车布"),
                definition("def-cs", "裁纱"), definition("def-dj", "打卷"),
                definition("def-pl", "配料")));
        when(craftMapper.selectList(any())).thenReturn(List.of(
                ProductionCraft.builder().id("craft-hz").tenantId(TENANT).name("韩褶").build()));
        when(processingItemMapper.selectIdNameIncludingDeletedByTenant(TENANT)).thenReturn(List.of(
                Map.<String, Object>of("id", "item-pj", "name", "拼接")));
        when(conditionMapper.selectList(any())).thenReturn(List.of());
        when(specialOptionMapper.selectList(any())).thenReturn(List.of());

        service.sync(TENANT);

        ArgumentCaptor<ProductionOperationCondition> conditions =
                ArgumentCaptor.forClass(ProductionOperationCondition.class);
        verify(conditionMapper, org.mockito.Mockito.times(5)).insert(conditions.capture());
        Map<String, ProductionOperationCondition> byOperation = conditions.getAllValues().stream()
                .collect(java.util.stream.Collectors.toMap(ProductionOperationCondition::getOperationId, c -> c));
        assertThat(byOperation).containsOnlyKeys("def-hz", "def-scb", "def-cs", "def-dj", "def-pl");
        assertThat(byOperation.get("def-hz").getTriggerKind()).isEqualTo("craft");
        assertThat(byOperation.get("def-hz").getCraftId()).isEqualTo("craft-hz");
        assertThat(byOperation.get("def-hz").getPosition()).isEqualTo("布帘");
        assertThat(byOperation.get("def-scb").getTriggerKind()).isEqualTo("special_option");
        assertThat(byOperation.get("def-scb").getSpecialOptionId())
                .isEqualTo(ProductionRouteConditionService.specialOptionId(TENANT, "绑带"));
        assertThat(byOperation.get("def-cs").getTriggerKind()).isNull();
        assertThat(byOperation.get("def-cs").getPosition()).isEqualTo("纱帘");
        assertThat(byOperation.get("def-dj").getTriggerKind()).isEqualTo("sales_form");
        assertThat(byOperation.get("def-dj").getSalesForm()).isEqualTo("full_roll");
        assertThat(byOperation.get("def-pl").getTriggerKind()).isEqualTo("processing_item");
        assertThat(byOperation.get("def-pl").getProcessingItemId()).isEqualTo("item-pj");

        ArgumentCaptor<ProductionOption> option =
                ArgumentCaptor.forClass(ProductionOption.class);
        verify(specialOptionMapper).insert(option.capture());
        assertThat(option.getValue().getName()).isEqualTo("绑带");
        assertThat(option.getValue().getCustomerUnitPrice()).isEqualByComparingTo("6.00");
        assertThat(option.getValue().getUnit()).isEqualTo("套");
    }

    @Test
    @DisplayName("sync：同名选项规则取最近更新的非空价；全 NULL 保留为未定价")
    void syncPicksLatestNonNullOptionPriceAndKeepsNull() {
        OffsetDateTime old = OffsetDateTime.now().minusDays(2);
        OffsetDateTime recent = OffsetDateTime.now().minusHours(1);
        when(routeRuleMapper.selectList(any())).thenReturn(List.of(
                optionRule("r1", "绑带", "5.00", old, "韩褶"),
                optionRule("r2", "绑带", "7.50", recent, "上车布"),
                optionRule("r3", "绑带", null, recent.plusMinutes(1), "裁纱"),
                optionRule("r4", "接高", null, recent, "打卷"),
                optionRule("r5", "绑带", "99.00", recent.plusMinutes(2), "配料")
                        .toBuilder().status("disabled").build()));
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("def-hz", "韩褶"), definition("def-scb", "上车布"),
                definition("def-cs", "裁纱"), definition("def-dj", "打卷"),
                definition("def-pl", "配料")));
        when(craftMapper.selectList(any())).thenReturn(List.of());
        when(processingItemMapper.selectIdNameIncludingDeletedByTenant(TENANT)).thenReturn(List.of());
        when(conditionMapper.selectList(any())).thenReturn(List.of());
        when(specialOptionMapper.selectList(any())).thenReturn(List.of());

        service.sync(TENANT);

        ArgumentCaptor<ProductionOption> options =
                ArgumentCaptor.forClass(ProductionOption.class);
        verify(specialOptionMapper, org.mockito.Mockito.times(2)).insert(options.capture());
        ProductionOption bound = options.getAllValues().stream()
                .filter(o -> o.getName().equals("绑带")).findFirst().orElseThrow();
        ProductionOption raised = options.getAllValues().stream()
                .filter(o -> o.getName().equals("接高")).findFirst().orElseThrow();
        assertThat(bound.getCustomerUnitPrice()).isEqualByComparingTo("7.50");
        assertThat(raised.getCustomerUnitPrice()).isNull();
    }

    @Test
    @DisplayName("sync：手工新增（source=manual）的选项不被规则同步接管 / 误删")
    void syncKeepsManualOptionSource() {
        when(routeRuleMapper.selectList(any())).thenReturn(List.of(
                optionRule("r1", "免熨", "6.00", OffsetDateTime.now(), "韩褶")));
        when(definitionMapper.selectList(any())).thenReturn(List.of(definition("def-hz", "韩褶")));
        when(craftMapper.selectList(any())).thenReturn(List.of());
        when(processingItemMapper.selectIdNameIncludingDeletedByTenant(TENANT)).thenReturn(List.of());
        when(conditionMapper.selectList(any())).thenReturn(List.of());
        ProductionOption manual = ProductionOption.builder()
                .id(ProductionRouteConditionService.specialOptionId(TENANT, "免熨"))
                .tenantId(TENANT).name("免熨").unit("套").status("active")
                .source(ProductionOptionCatalogService.SOURCE_MANUAL)
                .orderEnabled(true).washLabelPrint(false).deleted(0).build();
        when(specialOptionMapper.selectList(any())).thenReturn(List.of(manual));

        service.sync(TENANT);

        verify(specialOptionMapper, never()).insert(any(ProductionOption.class));
        @SuppressWarnings("rawtypes")
        ArgumentCaptor<LambdaUpdateWrapper> update =
                ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(specialOptionMapper).update(isNull(), update.capture());
        assertThat(update.getValue().getParamNameValuePairs().values())
                .contains(ProductionOptionCatalogService.SOURCE_MANUAL);
    }

    @Test
    @DisplayName("legacyRules：把条件 ID 投影回既有解析器契约（名称 / 对客价 / 动作）")
    void legacyRulesProjectConditionsBackToLegacyShape() {
        when(conditionMapper.selectList(any())).thenReturn(List.of(
                condition("c-craft", "def-hz", "craft", "craft-hz", null, null, null, "布帘", "insert", "active", 0),
                condition("c-option", "def-scb", "special_option", null, null, "sp-1", null, null, "insert", "active", 0),
                condition("c-pos", "def-cs", null, null, null, null, null, "纱帘", "remove", "active", 0),
                condition("c-off", "def-hz", "craft", "craft-hz", null, null, null, "布帘", "insert", "disabled", 0)));
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("def-hz", "韩褶"), definition("def-scb", "上车布"),
                definition("def-cs", "裁纱")));
        when(craftMapper.selectList(any())).thenReturn(List.of(
                ProductionCraft.builder().id("craft-hz").tenantId(TENANT).name("韩褶").build()));
        when(processingItemMapper.selectIdNameIncludingDeletedByTenant(TENANT)).thenReturn(List.of());
        when(specialOptionMapper.selectList(any())).thenReturn(List.of(
                ProductionOption.builder().id("sp-1").tenantId(TENANT).name("绑带")
                        .customerUnitPrice(new BigDecimal("6.00")).status("active").deleted(0).build()));

        List<ProductionRouteRule> rules = service.legacyRules(TENANT);

        assertThat(rules).extracting(ProductionRouteRule::getId)
                .containsExactly("c-craft", "c-option", "c-pos");
        ProductionRouteRule craft = rules.get(0);
        assertThat(craft.getTriggerKind()).isEqualTo("craft");
        assertThat(craft.getTriggerValue()).isEqualTo("韩褶");
        assertThat(craft.getOperation()).isEqualTo("韩褶");
        assertThat(craft.getPosition()).isEqualTo("布帘");
        ProductionRouteRule option = rules.get(1);
        assertThat(option.getTriggerKind()).isEqualTo("option");
        assertThat(option.getTriggerValue()).isEqualTo("绑带");
        assertThat(option.getOperation()).isEqualTo("上车布");
        assertThat(option.getCustomerUnitPrice()).isEqualByComparingTo("6.00");
        ProductionRouteRule position = rules.get(2);
        assertThat(position.getTriggerKind()).isEqualTo("position");
        assertThat(position.getTriggerValue()).isEqualTo("纱帘");
        assertThat(position.getAction()).isEqualTo("remove");
    }

    @Test
    @DisplayName("optionPrices：只返回 active 且已定价；NULL 不折 0")
    void optionPricesSkipUnpriced() {
        when(specialOptionMapper.selectList(any())).thenReturn(List.of(
                ProductionOption.builder().id("sp-1").tenantId(TENANT).name("绑带")
                        .customerUnitPrice(new BigDecimal("6.00")).status("active").deleted(0).build(),
                ProductionOption.builder().id("sp-2").tenantId(TENANT).name("接高")
                        .customerUnitPrice(null).status("active").deleted(0).build()));
        Map<String, BigDecimal> prices = service.optionPrices(TENANT);
        assertThat(prices).containsOnlyKeys("绑带");
        assertThat(prices.get("绑带")).isEqualByComparingTo("6.00");
    }


    @Test
    @DisplayName("#10871 optionUnits：active 行透出单位；空 / 非法值按套")
    void optionUnitsDefaultsToSetAndPassesThroughValidUnits() {
        when(specialOptionMapper.selectList(any())).thenReturn(List.of(
                ProductionOption.builder().id("sp-1").tenantId(TENANT).name("加花边")
                        .unit("米").customerUnitPrice(new BigDecimal("4.00"))
                        .status("active").deleted(0).build(),
                ProductionOption.builder().id("sp-2").tenantId(TENANT).name("加铅块")
                        .unit("开").customerUnitPrice(new BigDecimal("6.00"))
                        .status("active").deleted(0).build(),
                ProductionOption.builder().id("sp-3").tenantId(TENANT).name("接高")
                        .unit(null).customerUnitPrice(null)
                        .status("active").deleted(0).build(),
                ProductionOption.builder().id("sp-4").tenantId(TENANT).name("坏单位")
                        .unit("个").customerUnitPrice(new BigDecimal("1.00"))
                        .status("active").deleted(0).build()));

        Map<String, String> units = service.optionUnits(TENANT);

        assertThat(units).containsEntry("加花边", "米")
                .containsEntry("加铅块", "开")
                .containsEntry("接高", "套")
                .containsEntry("坏单位", "套");
    }

    @Test
    @DisplayName("sync：未解析的规则显式抛错，不静默丢配置")
    void syncFailsWhenRuleCannotResolve() {
        when(routeRuleMapper.selectList(any())).thenReturn(List.of(
                rule("r-bad", "craft", "不存在工艺", null, "insert", "不存在的工序", null, "active", 0)));
        when(definitionMapper.selectList(any())).thenReturn(List.of());
        when(craftMapper.selectList(any())).thenReturn(List.of());
        when(processingItemMapper.selectIdNameIncludingDeletedByTenant(TENANT)).thenReturn(List.of());
        when(conditionMapper.selectList(any())).thenReturn(List.of());
        when(specialOptionMapper.selectList(any())).thenReturn(List.of());

        assertThatThrownBy(() -> service.sync(TENANT))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("条件同步未解析");
        verify(conditionMapper, never()).insert(any(ProductionOperationCondition.class));
    }

    private static ProductionRouteRule rule(String id, String kind, String value, String position,
                                            String action, String operation, String price, String status,
                                            int deleted) {
        return ProductionRouteRule.builder()
                .id(id).tenantId(TENANT).triggerKind(kind).triggerValue(value).position(position)
                .action(action).operation(operation)
                .customerUnitPrice(price == null ? null : new BigDecimal(price))
                .status(status).createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now())
                .deleted(deleted).build();
    }

    private static ProductionRouteRule optionRule(String id, String value, String price,
                                                  OffsetDateTime updatedAt, String operation) {
        return ProductionRouteRule.builder()
                .id(id).tenantId(TENANT).triggerKind("option").triggerValue(value).action("insert")
                .operation(operation)
                .customerUnitPrice(price == null ? null : new BigDecimal(price))
                .status("active").createdAt(updatedAt.minusDays(1)).updatedAt(updatedAt).deleted(0).build();
    }

    private static ProductionOperationDefinition definition(String id, String name) {
        return ProductionOperationDefinition.builder()
                .id(id).tenantId(TENANT).name(name).status("active").deleted(0).build();
    }

    private static ProductionOperationCondition condition(String id, String operationId, String triggerKind,
                                                          String craftId, String processingItemId,
                                                          String specialOptionId, String salesForm,
                                                          String position, String action, String status,
                                                          int deleted) {
        return ProductionOperationCondition.builder()
                .id(id).tenantId(TENANT).operationId(operationId).triggerKind(triggerKind)
                .craftId(craftId).processingItemId(processingItemId).specialOptionId(specialOptionId)
                .salesForm(salesForm).position(position).action(action).status(status)
                .createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now()).deleted(deleted).build();
    }
}
