// case_ids: PG-020, PG-039, OR-087
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.ProductionOperationCondition;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOption;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProductionOperationConditionMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import com.migao.admin.mapper.ProductionOptionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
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
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 特殊选项目录配置面（V258，issue #10393）：分组、开关、对客价写回规则、内置目录补齐。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("特殊选项配置服务（#10393）")
class ProductionOptionCatalogServiceTest {

    private static final Long TENANT = 1L;

    @Mock private ProductionOptionMapper optionMapper;
    @Mock private ProductionRouteRuleMapper routeRuleMapper;
    @Mock private ProductionOperationConditionMapper conditionMapper;
    @Mock private ProductionOperationMapper operationMapper;

    @InjectMocks private ProductionOptionCatalogService service;

    @BeforeAll
    static void initTableInfo() {
        MybatisConfiguration conf = new MybatisConfiguration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(conf, ""), ProductionOption.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(conf, ""), ProductionRouteRule.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(conf, ""), ProductionOperationCondition.class);
    }

    @Test
    @DisplayName("list：布/纱派生族按语义名合并，flags 取整组并集，组内多价显式标记")
    void listGroupsFamilyAndAggregatesFlags() {
        when(optionMapper.selectList(any())).thenReturn(List.of(
                option("sp-1", "余料带回-布", "4.00", true, true),
                option("sp-2", "余料带回-纱", "4.00", true, true),
                option("sp-3", "加花边", null, true, false)));

        List<Map<String, Object>> groups = service.list(TENANT);

        assertThat(groups).extracting(g -> g.get("key")).containsExactly("余料带回", "加花边");
        Map<String, Object> takeAway = groups.get(0);
        assertThat(takeAway.get("names")).isEqualTo(List.of("余料带回-布", "余料带回-纱"));
        assertThat(takeAway.get("customer_unit_price")).isEqualTo(new BigDecimal("4.00"));
        assertThat(takeAway.get("price_mixed")).isEqualTo(false);
        assertThat(takeAway.get("order_enabled")).isEqualTo(true);
        assertThat(takeAway.get("wash_label_print")).isEqualTo(true);

        Map<String, Object> lace = groups.get(1);
        assertThat(lace.get("names")).isEqualTo(List.of("加花边"));
        assertThat(lace.get("customer_unit_price")).isNull();
        assertThat(lace.get("price_mixed")).isEqualTo(false);
        assertThat(lace.get("wash_label_print")).isEqualTo(false);
    }

    @Test
    @DisplayName("list：组内多价 => customer_unit_price null + price_mixed=true")
    void listMarksMixedPrice() {
        when(optionMapper.selectList(any())).thenReturn(List.of(
                option("sp-1", "余料带回-布", "4.00", true, true),
                option("sp-2", "余料带回-纱", "6.00", true, true)));

        Map<String, Object> group = service.list(TENANT).get(0);

        assertThat(group.get("customer_unit_price")).isNull();
        assertThat(group.get("price_mixed")).isEqualTo(true);
    }

    @Test
    @DisplayName("update：开关整组写回，不改路线规则；返回更新后的组")
    void updateTogglesWholeFamily() {
        ProductionOption cloth = option("sp-1", "余料带回-布", "4.00", true, true);
        ProductionOption sheer = option("sp-2", "余料带回-纱", "4.00", true, true);
        when(optionMapper.selectList(any())).thenReturn(List.of(cloth, sheer));

        Map<String, Object> result = service.update(TENANT, "余料带回",
                Map.of("order_enabled", false, "wash_label_print", false));

        verify(optionMapper, times(2)).update(isNull(), any());
        verify(routeRuleMapper, never()).update(any(), any());
        assertThat(result.get("key")).isEqualTo("余料带回");
        assertThat(result.get("order_enabled")).isEqualTo(false);
        assertThat(result.get("wash_label_print")).isEqualTo(false);
        assertThat(cloth.getOrderEnabled()).isEqualTo(false);
        assertThat(sheer.getWashLabelPrint()).isEqualTo(false);
    }

    @Test
    @DisplayName("update：绑带自动加工费/加料字段整组写回并返回（issue #10507）")
    void updateTiebackAutoFeeFields() {
        ProductionOption row = option("sp-x", "新式绑带", "10.00", true, true);
        when(optionMapper.selectList(any())).thenReturn(List.of(row));

        Map<String, Object> result = service.update(TENANT, "新式绑带", Map.of(
                "auto_fee_enabled", true,
                "auto_fee_unit_price", "12.00",
                "auto_fee_count_mode", "per_open",
                "auto_material_per_piece", "0.250",
                "auto_material_min_height", "2.500"));

        assertThat(row.getAutoFeeEnabled()).isTrue();
        assertThat(row.getAutoFeeUnitPrice()).isEqualByComparingTo("12.00");
        assertThat(row.getAutoFeeCountMode()).isEqualTo("per_open");
        assertThat(row.getAutoMaterialPerPiece()).isEqualByComparingTo("0.250");
        assertThat(row.getAutoMaterialMinHeight()).isEqualByComparingTo("2.500");
        assertThat(result.get("auto_fee_enabled")).isEqualTo(true);
        assertThat(result.get("auto_fee_unit_price")).isEqualTo(new BigDecimal("12.00"));
        assertThat(result.get("auto_material_per_piece")).isEqualTo(new BigDecimal("0.250"));
    }

    @Test
    @DisplayName("update：对客价同时写回全部路线规则（避免下一次 sync 覆盖目录价）")
    void updatePricePropagatesToRouteRules() {
        when(optionMapper.selectList(any())).thenReturn(List.of(
                option("sp-1", "加花边", null, true, false)));

        Map<String, Object> result = service.update(TENANT, "加花边",
                Map.of("customer_unit_price", "7.5"));

        verify(optionMapper).update(isNull(), any());
        verify(routeRuleMapper).update(isNull(), any());
        assertThat(result.get("customer_unit_price")).isEqualTo(new BigDecimal("7.5"));
        assertThat(result.get("price_mixed")).isEqualTo(false);
    }

    @Test
    @DisplayName("update：未知字段 / 非法值 => 422 逐条；不存在 => 404")
    void updateValidatesBodyAndExistence() {
        assertThatThrownBy(() -> service.update(TENANT, "加花边", Map.of("unknown", 1)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.update(TENANT, "加花边",
                Map.of("customer_unit_price", "-1")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.update(TENANT, "加花边",
                Map.of("customer_unit_price", "1.005")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.update(TENANT, "加花边",
                Map.of("order_enabled", "yes")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");

        when(optionMapper.selectList(any())).thenReturn(List.of());
        assertThatThrownBy(() -> service.update(TENANT, "不存在", Map.of("order_enabled", false)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不存在");
    }

    @Test
    @DisplayName("ensureBuiltinCatalog：补齐 19 个 join key，默认绑带族开启自动费，新式/老式不种")
    void ensureBuiltinCatalogSeedsDefaults() {
        when(optionMapper.selectList(any())).thenReturn(List.of());

        int inserted = service.ensureBuiltinCatalog(TENANT);

        assertThat(inserted).isEqualTo(19);
        ArgumentCaptor<ProductionOption> captor = ArgumentCaptor.forClass(ProductionOption.class);
        verify(optionMapper, times(19)).insert(captor.capture());
        List<ProductionOption> rows = captor.getAllValues();
        assertThat(rows).extracting(ProductionOption::getName)
                .hasSize(19)
                .containsAll(ProductionOptionCatalogService.BUILTIN_OPTION_NAMES)
                .doesNotContain("新式绑带", "老式绑带");
        assertThat(rows.stream().filter(o -> "布绑带".equals(o.getName()) || "纱绑带".equals(o.getName())))
                .allMatch(o -> Boolean.TRUE.equals(o.getOrderEnabled())
                        && Boolean.TRUE.equals(o.getAutoFeeEnabled())
                        && "绑带".equals(o.getExclusiveGroup()));
        assertThat(rows.stream().filter(o -> "余料做绑带".equals(o.getName())))
                .allMatch(o -> Boolean.FALSE.equals(o.getOrderEnabled()));
        assertThat(rows.stream().filter(o -> Boolean.TRUE.equals(o.getWashLabelPrint())))
                .extracting(ProductionOption::getName)
                .containsExactly("余料带回-布", "余料带回-纱", "布绑带", "纱绑带");
    }

    @Test
    @DisplayName("ensureBuiltinCatalog：按绑带-布/纱工序补齐布帘/纱帘规则（#10532）")
    void ensureBuiltinCatalogSeedsBothTiebackPositions() {
        when(optionMapper.selectList(any())).thenReturn(List.of());
        when(operationMapper.selectList(any())).thenReturn(List.of(
                ProductionOperation.builder().id("op-b").tenantId(TENANT).name("绑带-布").status("active").deleted(0).build(),
                ProductionOperation.builder().id("op-s").tenantId(TENANT).name("绑带-纱").status("active").deleted(0).build()));
        when(routeRuleMapper.selectList(any())).thenReturn(List.of());

        service.ensureBuiltinCatalog(TENANT);

        ArgumentCaptor<ProductionRouteRule> captor = ArgumentCaptor.forClass(ProductionRouteRule.class);
        verify(routeRuleMapper, times(4)).insert(captor.capture());
        assertThat(captor.getAllValues())
                .extracting(r -> r.getTriggerValue() + "|" + r.getPosition())
                .containsExactlyInAnyOrder("布绑带|布帘", "布绑带|纱帘", "纱绑带|布帘", "纱绑带|纱帘");
    }

    @Test
    @DisplayName("ensureBuiltinCatalog：已有行不覆盖商家配置")
    void ensureBuiltinCatalogKeepsExistingConfig() {
        ProductionOption existing = option("sp-x", "加花边", "1.00", false, true);
        when(optionMapper.selectList(any())).thenReturn(List.of(existing));

        int inserted = service.ensureBuiltinCatalog(TENANT);

        assertThat(inserted).isEqualTo(18);
        verify(optionMapper, times(18)).insert(any(ProductionOption.class));
        assertThat(existing.getOrderEnabled()).isEqualTo(false);
        assertThat(existing.getCustomerUnitPrice()).isEqualByComparingTo("1.00");
    }

    @Test
    @DisplayName("create：trim 名称，默认下单可选 / 不打印，空价 = 未定价，source = manual")
    void createCustomOption() {
        when(optionMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> result = service.create(TENANT, Map.of("name", "  免熨  "));

        ArgumentCaptor<ProductionOption> captor = ArgumentCaptor.forClass(ProductionOption.class);
        verify(optionMapper).insert(captor.capture());
        ProductionOption row = captor.getValue();
        assertThat(row.getId()).isEqualTo(ProductionRouteConditionService.specialOptionId(TENANT, "免熨"));
        assertThat(row.getName()).isEqualTo("免熨");
        assertThat(row.getUnit()).isEqualTo("套");
        assertThat(row.getCustomerUnitPrice()).isNull();
        assertThat(row.getOrderEnabled()).isTrue();
        assertThat(row.getWashLabelPrint()).isFalse();
        assertThat(row.getStatus()).isEqualTo("active");
        assertThat(row.getDeleted()).isZero();
        assertThat(row.getSource()).isEqualTo("manual");
        assertThat(result.get("key")).isEqualTo("免熨");
        assertThat(result.get("names")).isEqualTo(List.of("免熨"));
    }

    @Test
    @DisplayName("create：对客价与两个开关按 body 写入")
    void createWithPriceAndFlags() {
        when(optionMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> result = service.create(TENANT, Map.of(
                "name", "免熨", "customer_unit_price", "6.5",
                "order_enabled", false, "wash_label_print", true));

        ArgumentCaptor<ProductionOption> captor = ArgumentCaptor.forClass(ProductionOption.class);
        verify(optionMapper).insert(captor.capture());
        ProductionOption row = captor.getValue();
        assertThat(row.getCustomerUnitPrice()).isEqualByComparingTo("6.5");
        assertThat(row.getOrderEnabled()).isFalse();
        assertThat(row.getWashLabelPrint()).isTrue();
        assertThat(result.get("customer_unit_price")).isEqualTo(new BigDecimal("6.5"));
        assertThat(result.get("order_enabled")).isEqualTo(false);
        assertThat(result.get("wash_label_print")).isEqualTo(true);
    }

    @Test
    @DisplayName("create：布/纱族语义名展开为派生键两行（布 + 纱），改一次整组生效")
    void createFamilyExpandsDerivedRows() {
        when(optionMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> result = service.create(TENANT, Map.of(
                "name", "余料带回", "customer_unit_price", "4"));

        ArgumentCaptor<ProductionOption> captor = ArgumentCaptor.forClass(ProductionOption.class);
        verify(optionMapper, times(2)).insert(captor.capture());
        assertThat(captor.getAllValues()).extracting(ProductionOption::getName)
                .containsExactly("余料带回-布", "余料带回-纱");
        assertThat(captor.getAllValues())
                .allMatch(o -> new BigDecimal("4").compareTo(o.getCustomerUnitPrice()) == 0);
        assertThat(result.get("key")).isEqualTo("余料带回");
        assertThat(result.get("names")).isEqualTo(List.of("余料带回-布", "余料带回-纱"));
    }

    @Test
    @DisplayName("create：同名已存在 => 409；派生键 / 空名 / 非法字段 / 非法价 => 422")
    void createValidatesNameAndBody() {
        when(optionMapper.selectList(any())).thenReturn(List.of(
                option("sp-1", "加花边", null, true, false)));

        assertThatThrownBy(() -> service.create(TENANT, Map.of("name", "加花边")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已存在");
        assertThatThrownBy(() -> service.create(TENANT, Map.of("name", "余料带回-布")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.create(TENANT, Map.of("name", " ")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.create(TENANT, Map.of("name", "新选项", "unknown", 1)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.create(TENANT, Map.of(
                "name", "新选项", "customer_unit_price", "1.005")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
    }

    @Test
    @DisplayName("create：同名软删行复活（不新增行，旧价与旧开关不回填）")
    void createRevivesSoftDeletedRow() {
        ProductionOption deleted = option("sp-old", "旧选项", "1.00", false, true);
        deleted.setDeleted(1);
        when(optionMapper.selectList(any())).thenReturn(List.of());
        when(optionMapper.selectDeletedByName(TENANT, "旧选项")).thenReturn(deleted);
        when(optionMapper.reviveDeleted(eq("sp-old"), eq(TENANT), any())).thenReturn(1);

        Map<String, Object> result = service.create(TENANT, Map.of(
                "name", "旧选项", "customer_unit_price", "2.5"));

        verify(optionMapper, never()).insert(any(ProductionOption.class));
        verify(optionMapper).reviveDeleted(eq("sp-old"), eq(TENANT), any());
        verify(optionMapper).update(isNull(), any());
        assertThat(result.get("key")).isEqualTo("旧选项");
        assertThat(result.get("names")).isEqualTo(List.of("旧选项"));
        assertThat(result.get("customer_unit_price")).isEqualTo(new BigDecimal("2.5"));
        assertThat(result.get("order_enabled")).isEqualTo(true);
        assertThat(result.get("wash_label_print")).isEqualTo(false);
    }

    @Test
    @DisplayName("delete：整组软删，并软删触发的路线规则与条件（历史订单不受影响）")
    void deleteSoftDeletesGroupAndReferences() {
        ProductionOption cloth = option("sp-1", "余料带回-布", "4.00", true, true);
        ProductionOption sheer = option("sp-2", "余料带回-纱", "4.00", true, true);
        when(optionMapper.selectList(any())).thenReturn(List.of(cloth, sheer));

        Map<String, Object> result = service.delete(TENANT, "余料带回");

        verify(optionMapper, times(2)).update(isNull(), any());
        verify(routeRuleMapper).update(isNull(), any());
        verify(conditionMapper).update(isNull(), any());
        assertThat(result.get("key")).isEqualTo("余料带回");
        assertThat(result.get("deleted")).isEqualTo(true);
    }

    @Test
    @DisplayName("delete：不存在 / 跨租户不可见 => 404")
    void deleteUnknownOptionIs404() {
        when(optionMapper.selectList(any())).thenReturn(List.of());

        assertThatThrownBy(() -> service.delete(TENANT, "不存在"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不存在");
    }

    @Test
    @DisplayName("update：通用 calc_rule / fee_rule 写入并同步旧字段（V280）")
    void updateGenericRules() {
        ProductionOption row = option("sp-x", "新式绑带", "10.00", true, true);
        when(optionMapper.selectList(any())).thenReturn(List.of(row));

        Map<String, Object> calcRule = Map.of(
                "type", "extra_material",
                "params", Map.of(
                        "condition", Map.of("field", "height", "op", ">=", "value", "2.4"),
                        "basis", "open_count",
                        "meters_per_unit", "0.2"));
        Map<String, Object> feeRule = Map.of(
                "mode", "manual_row", "enabled", true, "count_basis", "open_count",
                "unit", "套", "price", "12.00");

        Map<String, Object> result = service.update(TENANT, "新式绑带",
                Map.of("calc_rule", calcRule, "fee_rule", feeRule));

        assertThat(row.getCalcRule()).isNotNull();
        assertThat(row.getFeeRule()).isNotNull();
        assertThat(row.getAutoMaterialPerPiece()).isEqualByComparingTo("0.2");
        assertThat(row.getAutoMaterialMinHeight()).isEqualByComparingTo("2.4");
        assertThat(row.getAutoFeeEnabled()).isTrue();
        assertThat(row.getAutoFeeUnitPrice()).isEqualByComparingTo("12.00");
        assertThat(row.getAutoFeeCountMode()).isEqualTo("per_open");
        assertThat(result.get("calc_rule")).isNotNull();
        assertThat(result.get("fee_rule")).isNotNull();
    }

    @Test
    @DisplayName("update：未知算料规则类型 => 422")
    void updateRejectsUnknownCalcRuleType() {
        assertThatThrownBy(() -> service.update(TENANT, "新式绑带",
                Map.of("calc_rule", Map.of("type", "no_such_rule", "params", Map.of()))))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
    }


    @Test
    @DisplayName("#10871 update：单位整组写回并返回（套 / 开 / 米）")
    void updatePriceUnitWritesWholeGroup() {
        ProductionOption cloth = option("sp-1", "余料带回-布", "4.00", true, true);
        ProductionOption sheer = option("sp-2", "余料带回-纱", "4.00", true, true);
        when(optionMapper.selectList(any())).thenReturn(List.of(cloth, sheer));

        Map<String, Object> result = service.update(TENANT, "余料带回",
                Map.of("customer_unit_price", "4.00", "unit", "米"));

        assertThat(cloth.getUnit()).isEqualTo("米");
        assertThat(sheer.getUnit()).isEqualTo("米");
        assertThat(result.get("unit")).isEqualTo("米");
        assertThat(result.get("unit_mixed")).isEqualTo(false);
        assertThat(result.get("customer_unit_price")).isEqualTo(new BigDecimal("4.00"));
    }

    @Test
    @DisplayName("#10871 update / create：非法计价单位 => 422，不落库")
    void rejectsUnsupportedPriceUnit() {
        assertThatThrownBy(() -> service.update(TENANT, "加花边",
                Map.of("customer_unit_price", "4.00", "unit", "个")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        assertThatThrownBy(() -> service.create(TENANT,
                Map.of("name", "新选项", "customer_unit_price", "4.00", "unit", "个")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验未通过");
        verify(optionMapper, never()).insert(any(ProductionOption.class));
    }

    @Test
    @DisplayName("#10871 create：带单位创建（开）并返回；缺省仍是套")
    void createWithPriceUnit() {
        when(optionMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> result = service.create(TENANT, Map.of(
                "name", "按开项", "customer_unit_price", "6.00", "unit", "开"));

        ArgumentCaptor<ProductionOption> captor = ArgumentCaptor.forClass(ProductionOption.class);
        verify(optionMapper).insert(captor.capture());
        assertThat(captor.getValue().getUnit()).isEqualTo("开");
        assertThat(result.get("unit")).isEqualTo("开");
    }

    private ProductionOption option(String id, String name, String price, boolean orderEnabled,
                                    boolean washLabelPrint) {
        return ProductionOption.builder()
                .id(id).tenantId(TENANT).name(name).unit("套")
                .customerUnitPrice(price == null ? null : new BigDecimal(price))
                .status("active").sortOrder(0).source("route_rules")
                .orderEnabled(orderEnabled).washLabelPrint(washLabelPrint)
                .deleted(0).build();
    }
}
