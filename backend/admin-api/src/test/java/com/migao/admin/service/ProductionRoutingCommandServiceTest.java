package com.migao.admin.service;

// case_ids: PG-032, PG-033

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOperationPriceVersion;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.entity.ProductionRouteTemplate;
import com.migao.admin.entity.ProductionRouting;
import com.migao.admin.entity.ProductionRoutingVersion;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import com.migao.admin.mapper.ProductionOperationPositionMapper;
import com.migao.admin.mapper.ProductionOperationPriceVersionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import com.migao.admin.mapper.ProductionRouteSignalMapper;
import com.migao.admin.mapper.ProductionRouteTemplateMapper;
import com.migao.admin.mapper.ProductionRoutingVersionMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.apache.ibatis.builder.MapperBuilderAssistant;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 工艺路线 / 信号映射**写面**护栏（issue #4308 交付物 2/3，P1）
 *
 * <h2>为什么每条护栏都要有红证</h2>
 * 路线是**计件工资**（Σ 报工数量 × 工序单价）与**完工判定**（**全部活跃工序实例完成**，issue #4961）的唯一输入，
 * 工序的 {@code unit} 还决定应做数量读哪个算料键 ⇒ 一条坏路线**直接算错工人工资**。
 * **四条**护栏（空序列 / 引用不存在的工序 / 重复工序 / seq 归一化 1..N；🔴「至少一道必完工序」
 * 已于 issue #4961 退场 —— 见下方「护栏 4 退场」两条用例）
 * 与「每次变更落版本账」缺任何一条，坏数据都能静默落库。
 *
 * <h2>错误形状（冻结契约）</h2>
 * 护栏失败 = HTTP **422** + {@code error.details:[{field,message}]} **逐条**理由
 * （复用既有信封字段，不新造；{@code message} 只做一句话摘要）—— 前端「逐条展示」有据可依。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("工艺路线/信号写面护栏（issue #4308）")
class ProductionRoutingCommandServiceTest {

    private static final Long TENANT = 1L;

    @Mock
    private ProductionRouteTemplateMapper productionRouteTemplateMapper;
    @Mock
    private ProductionRouteRuleMapper productionRouteRuleMapper;
    @Mock
    private ProductionOperationPositionMapper productionOperationPositionMapper;
    @Mock
    private ProductionCraftMapper productionCraftMapper;
    @Mock
    private ProcessingItemMapper processingItemMapper;
    @Mock
    private ProductionRoutingVersionMapper productionRoutingVersionMapper;
    @Mock
    private ProductionOperationMapper productionOperationMapper;
    /** 信号映射表（issue #4452 起**只**给读面 `ProductionOperationQueryService` 用；写面已退役）。 */
    @Mock
    private ProductionRouteSignalMapper productionRouteSignalMapper;
    @Mock
    private ProductionOperationPriceVersionMapper priceVersionMapper;

    private ProductionRoutingCommandService service;

    @BeforeAll
    static void primeMybatisPlusLambdaCache() {
        // `LambdaUpdateWrapper.set(...)` 会**立即**求值列名（不像 LambdaQueryWrapper 的 eq 那样延迟到渲染 SQL）
        // ⇒ Standalone / Mockito 单测没有 MapperScan 建立的 TableInfo 缓存时会抛
        // 「can not find lambda cache for this entity」。软删写形态（issue #4608）走 LambdaUpdateWrapper，
        // 故在此初始化缓存（同 ProductionRoutingReadControllerTest / ProductionOperationQueryServiceTest 的既有做法）。
        MybatisConfiguration configuration = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(configuration, "");
        TableInfoHelper.initTableInfo(assistant, ProductionRouteTemplate.class);
        TableInfoHelper.initTableInfo(assistant, ProductionRouteRule.class);
    }

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(TENANT);
        // 读面用**真实对象**（只 mock Mapper）：写面响应形态 = 路线展示形态（同一份 routingView），
        // 用 mock 会让「返回更新后的路线」退化成断言桩。
        service = new ProductionRoutingCommandService(
                productionRouteTemplateMapper, productionRoutingVersionMapper, productionOperationMapper,
                new ProductionOperationQueryService(productionOperationMapper, productionRouteTemplateMapper,
                        productionRouteRuleMapper, productionOperationPositionMapper,
                        productionCraftMapper, productionRouteSignalMapper),
                productionRouteRuleMapper, processingItemMapper);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ── 夹具 ──────────────────────────────────────────────────────────────

    private static ProductionOperation op(String name, boolean mustFinish) {
        return ProductionOperation.builder().id("op-" + name).tenantId(TENANT).name(name)
                .groupName("车位").unit("米").unitPrice(new BigDecimal("0.4"))
                .isMustFinish(mustFinish).isStartMarker(false).sortOrder(1)
                .status("active").deleted(0).build();
    }

    /** 工序库：精裁-布(必完) / 布三边 / 韩褶-布 / 外帘装袋(必完) / 外帘发货。 */
    private void stubLibrary() {
        when(productionOperationMapper.selectList(any())).thenReturn(List.of(
                op("精裁-布", true), op("布三边", false), op("韩褶-布", false),
                op("外帘装袋", true), op("外帘发货", false)));
    }

    private static ProductionRouteTemplate routing(String id, String name, boolean isDefault,
                                                   List<String> mainline) {
        return ProductionRouteTemplate.builder().id(id).tenantId(TENANT).name(name)
                .isDefault(isDefault).positions(List.of("布帘", "纱帘", "帘头"))
                .mainline(mainline).status("active").deleted(0).build();
    }

    private static Map<String, Object> body(Object... kv) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            map.put(String.valueOf(kv[i]), kv[i + 1]);
        }
        return map;
    }

    private static List<String> detailFields(BusinessException e) {
        return e.getDetails() == null ? List.of()
                : e.getDetails().stream().map(ApiResponse.ErrorDetail::getField).toList();
    }

    /** 逐条护栏理由的**文案**（issue #4647 / D3：这几条会被界面原样渲染，故必须逐字判）。 */
    private static List<String> detailMessages(BusinessException e) {
        return e.getDetails() == null ? List.of()
                : e.getDetails().stream().map(ApiResponse.ErrorDetail::getMessage).toList();
    }

    // ══════════ 特殊选项对客单价（元/套，issue #4567）══════════

    @Test
    @DisplayName("特殊选项定价：合法写 ⇒ 只写对客价那一列（不碰 factor）")
    void optionCustomerPriceIsWrittenOnItsOwnColumn() {
        when(productionRouteRuleMapper.selectById("rr-opt-1")).thenReturn(optionRule("rr-opt-1"));

        Map<String, Object> result =
                service.updateRuleCustomerUnitPrice("rr-opt-1", body("customer_unit_price", "6.00"), TENANT);

        assertThat(result.get("id")).isEqualTo("rr-opt-1");
        assertThat(result.get("trigger_kind")).isEqualTo("option");
        // 值按 NUMERIC(12,2) 规范化后回显
        assertThat((BigDecimal) result.get("customer_unit_price")).isEqualByComparingTo("6.00");
        // 注入：改成实体 updateById 整行回写 ⇒ 会顺带写 factor / trigger_value 等列，断言红
        verify(productionRouteRuleMapper).updateCustomerUnitPrice("rr-opt-1", TENANT, new BigDecimal("6.00"));
        verify(productionRouteRuleMapper, never()).updateById(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("特殊选项定价：null / 空串 ⇒ 显式改回**未定价**（写 null，不是 0）")
    void blankCustomerPriceClearsToUnpriced() {
        when(productionRouteRuleMapper.selectById("rr-opt-1")).thenReturn(optionRule("rr-opt-1"));

        service.updateRuleCustomerUnitPrice("rr-opt-1", body("customer_unit_price", null), TENANT);
        service.updateRuleCustomerUnitPrice("rr-opt-1", body("customer_unit_price", "  "), TENANT);

        // 注入：把空串当 0 元写 ⇒ 断言红（未定价 ≠ 0 元）
        verify(productionRouteRuleMapper, org.mockito.Mockito.times(2))
                .updateCustomerUnitPrice("rr-opt-1", TENANT, null);
    }

    @Test
    @DisplayName("特殊选项定价：非 option 行（工艺变体）⇒ 422，**一个字节都不写**")
    void craftRuleCannotBePriced() {
        when(productionRouteRuleMapper.selectById("rr-craft-1"))
                .thenReturn(optionRule("rr-craft-1").toBuilder().triggerKind("craft").build());

        assertThatThrownBy(() ->
                service.updateRuleCustomerUnitPrice("rr-craft-1", body("customer_unit_price", "6.00"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    BusinessException be = (BusinessException) e;
                    assertThat(be.getHttpStatus()).as("工艺变体按套收费 ⇒ 422").isEqualTo(422);
                    assertThat(detailFields(be)).contains("trigger_kind");
                });
        verify(productionRouteRuleMapper, never()).updateCustomerUnitPrice(any(), any(), any());
    }

    @Test
    @DisplayName("特殊选项定价：负数 / 非数值 / 三位小数 ⇒ 422，且**不静默四舍五入**")
    void invalidCustomerPriceIsRejected() {
        when(productionRouteRuleMapper.selectById("rr-opt-1")).thenReturn(optionRule("rr-opt-1"));

        for (Object bad : List.of("-1", "abc", "6.005")) {
            assertThatThrownBy(() ->
                    service.updateRuleCustomerUnitPrice("rr-opt-1", body("customer_unit_price", bad), TENANT))
                    .as("非法单价 %s 必须 422", bad)
                    .isInstanceOf(BusinessException.class)
                    .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(422));
        }
        verify(productionRouteRuleMapper, never()).updateCustomerUnitPrice(any(), any(), any());
    }

    @Test
    @DisplayName("特殊选项定价：行不存在 / 非本租户 / 已软删 ⇒ 404")
    void unknownRuleIsNotFound() {
        when(productionRouteRuleMapper.selectById("nope")).thenReturn(null);
        when(productionRouteRuleMapper.selectById("rr-other"))
                .thenReturn(optionRule("rr-other").toBuilder().tenantId(999L).build());
        when(productionRouteRuleMapper.selectById("rr-deleted"))
                .thenReturn(optionRule("rr-deleted").toBuilder().deleted(1).build());

        for (String id : List.of("nope", "rr-other", "rr-deleted")) {
            assertThatThrownBy(() ->
                    service.updateRuleCustomerUnitPrice(id, body("customer_unit_price", "6.00"), TENANT))
                    .as("%s 必须 404", id)
                    .isInstanceOf(BusinessException.class)
                    .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(404));
        }
        verify(productionRouteRuleMapper, never()).updateCustomerUnitPrice(any(), any(), any());
    }

    private static ProductionRouteRule optionRule(String id) {
        return ProductionRouteRule.builder().id(id).tenantId(TENANT)
                .triggerKind("option").triggerValue("拼2次").position(null)
                .action("insert").operation("拼缝").afterOperation(null).priority(210)
                .status("active").deleted(0).build();
    }

    // ══════════ 判据：路线写面护栏（PG-032；P2b / issue #4459 改模板表）══════════

    @Test
    @DisplayName("护栏 1：空主线拒（422 + mainline 逐条理由）")
    void emptyMainlineIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        stubLibrary();

        assertThatThrownBy(() -> service.updateRouting("rt-1", body("mainline", List.of()), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    BusinessException be = (BusinessException) e;
                    assertThat(be.getHttpStatus()).as("护栏失败统一 422").isEqualTo(422);
                    assertThat(detailFields(be)).contains("mainline");
                });
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
        verify(productionRoutingVersionMapper, never()).insert(any(ProductionRoutingVersion.class));
    }

    @Test
    @DisplayName("护栏 2：引用工序库中不存在的工序拒（指名是哪一道）")
    void unknownOperationIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        stubLibrary();

        assertThatThrownBy(() -> service.updateRouting("rt-1",
                body("mainline", List.of("布三边", "库里没有的工序", "外帘装袋")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(detailFields((BusinessException) e)).contains("mainline[1]"));
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("护栏 3：重复工序拒（同工序两次 ⇒ 工人按两遍单价拿钱）")
    void duplicateOperationIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        stubLibrary();

        assertThatThrownBy(() -> service.updateRouting("rt-1",
                body("mainline", List.of("布三边", "外帘装袋", "布三边")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(detailFields((BusinessException) e)).contains("mainline[2]"));
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("护栏 3b（issue #4520）：**混合写法**的同一道工序也拒 —— `精裁` 与 `精裁-布` 是一道工序")
    void duplicateOperationAcrossNotationsIsRejected() {
        // ⚠️ 这条是 issue #4520 的直接产物：判重键曾是**原始字符串**，于是
        // `["精裁", …, "精裁-布"]` 被放行 ⇒ 实例化出两道 `精裁` ⇒ **工人按两遍单价拿钱**。
        // 归一口径复用 P2b 的 normalizeOperationName（变体名 → 逻辑名），不另存映射表。
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("精裁-布")));
        stubLibrary();

        assertThatThrownBy(() -> service.updateRouting("rt-1",
                body("mainline", List.of("精裁", "外帘装袋", "精裁-布")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(detailFields((BusinessException) e)).contains("mainline[2]"));
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("#4647 / D3(a)：判重文案**不得回显变体名** —— 本页护栏理由区直接渲染它（改前产出「精裁-布」）")
    void duplicateOperationMessageDoesNotEchoVariantNames() {
        // 病根（issue #4647 复验实测）：文案曾拼 `name + "-布"` / `name + "-纱"` ⇒ 产出
        // 「精裁-布」/「精裁-纱」。而 FE 的 `routings/page.tsx` **确实渲染**这条 message
        // （`setReasons(routingGuardReasons(e))` → `reasons.map(...)`，`describeRoutingGuard` 只加前缀、
        // **不删内容**）⇒ 变体名**界面上屏**。
        // 判据 = ① 整条 message 不含 `-布` / `-纱` / `-帘` 形态；② 改说**根因**（两条指向同一道逻辑工序）。
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("精裁-布")));
        stubLibrary();

        assertThatThrownBy(() -> service.updateRouting("rt-1",
                body("mainline", List.of("精裁", "外帘装袋", "精裁-布")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    BusinessException be = (BusinessException) e;
                    assertThat(detailMessages(be)).as("护栏理由逐条给出（既有形状不变）").isNotEmpty();
                    for (String message : detailMessages(be)) {
                        assertThat(message)
                                .as("文案**不得**含变体名形态（`-布` / `-纱` / `-帘`）—— 它会被界面原样渲染")
                                .doesNotContain("-布").doesNotContain("-纱").doesNotContain("-帘");
                    }
                    assertThat(detailMessages(be).get(0))
                            .as("改说根因：两条指向**同一道逻辑工序**（读时归一后同名）+ 给出处置")
                            .contains("同一道逻辑工序").contains("精裁");
                });
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("护栏 3c（issue #4520）：**不得误伤** —— 不同逻辑工序的变体名并存要放行")
    void differentLogicalOperationsAreNotFalsePositives() {
        // `精裁-布`（→精裁）与 `韩褶-布`（→韩褶）是**不同**工序 ⇒ 必须放行。
        // 没有这条，一个「把所有变体名都当成同一个」的过度归一实现会静默通过。
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("精裁-布")));
        stubLibrary();

        assertThatCode(() -> service.updateRouting("rt-1",
                body("mainline", List.of("精裁-布", "韩褶-布", "外帘装袋")), TENANT))
                .doesNotThrowAnyException();
    }

    @Test
    @DisplayName("#4961 护栏 4 **退场**：主线里一道必完工序都没有 ⇒ 照常保存成功（完工口径 = 全部工序全绿）")
    void mainlineWithoutMustFinishOperationSavesFine() {
        // 用户裁定 2026-09-21「完工 = 全部工序全绿」⇒ 加工单完工判据不再依赖 `is_must_finish`
        // ⇒「主线至少 1 道必完工序」这条保存护栏失去前提（五条护栏 → 四条）。
        // 夹具 `stubLibrary()` 的三道工序（布三边 / 韩褶-布 / 外帘发货）**全部** `isMustFinish=false`
        // —— 改前这条主线被 422 拒（错误 details 里带 `must_finish`），改后必须落库成功。
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        stubLibrary();

        Map<String, Object> result = service.updateRouting("rt-1",
                body("mainline", List.of("布三边", "韩褶-布", "外帘发货")), TENANT);

        // 真的落库了（不是"没抛异常"而已）：逐位回读 = 归一后的逻辑名
        assertThat(result.get("mainline")).asString()
                .isEqualTo(List.of("三边", "韩褶", "外帘发货").toString());
        verify(productionRouteTemplateMapper).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("#4961 护栏 4 退场后**不得**回退成「零校验」：主线里的不存在工序照样 422")
    void mainlineWithoutMustFinishStillValidatesExistence() {
        // 反向护栏：删掉 must_finish 那条**不等于**把整条 validateMainline 拿掉 ——
        // 存在性/重复/空主线三条必须一字不动（否则「保存成功」会掩盖真的错路线）。
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        stubLibrary();

        assertThatThrownBy(() -> service.updateRouting("rt-1",
                body("mainline", List.of("布三边", "库里没有的工序")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(detailFields((BusinessException) e)).contains("mainline[1]"));
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("护栏 5：合法主线 ⇒ 逐位回读 + **落版本账**（序列真的变了才写）")
    void validMainlineIsVersioned() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        stubLibrary();

        Map<String, Object> result = service.updateRouting("rt-1",
                body("mainline", List.of("三边", "韩褶", "外帘装袋")), TENANT);

        assertThat(result.get("mainline")).asString().isEqualTo(List.of("三边", "韩褶", "外帘装袋").toString());
        ArgumentCaptor<ProductionRoutingVersion> version = ArgumentCaptor.forClass(ProductionRoutingVersion.class);
        verify(productionRoutingVersionMapper).insert(version.capture());
        assertThat(version.getValue().getRoutingId())
                .as("版本账挂的是**新结构**路线行 id（production_route_templates.id）").isEqualTo("rt-1");
        assertThat(version.getValue().getOperationCount()).as("版本账记工序道数").isEqualTo(3);
        assertThat(version.getValue().getOperations())
                .as("版本账存的是**变更后**的有序序列").isEqualTo(List.of("三边", "韩褶", "外帘装袋"));
        // ⚠️ 旧模型两列（部位/工艺）**必须为 null**：新模型没有这一维（工艺已降为规则触发键），
        //    而 V60 的两列是 NOT NULL ⇒ 传了非 null 反而会掩盖「写面还在按旧形状写」。
        // ⚠️ 但**本 mock 单测看不见 DB 约束拒绝**（admin-api 无 testcontainers/H2）——
        //    「表形状必须允许这两列为 null 且 FK 指向新表」由 L0 静态判据守：
        //    tests/unit_ci_workflows/test_routing_version_ledger_shape.py（issue #4581）。
        assertThat(version.getValue().getCurtainType())
                .as("旧模型遗留列：新行不写（列只为历史行保留）").isNull();
        assertThat(version.getValue().getCraft())
                .as("旧模型遗留列：新行不写（列只为历史行保留）").isNull();
    }

    @Test
    @DisplayName("同主线重复提交 = 幂等空操作（不追加无意义的版本行，沿用单价版本账口径）")
    void sameMainlineIsIdempotentNoop() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("三边", "外帘装袋")));
        stubLibrary();

        service.updateRouting("rt-1", body("mainline", List.of("三边", "外帘装袋")), TENANT);

        verify(productionRouteTemplateMapper).updateById(any(ProductionRouteTemplate.class));
        verify(productionRoutingVersionMapper, never()).insert(any(ProductionRoutingVersion.class));
    }

    @Test
    @DisplayName("issue #9851：只换主线顺序不算变更 ⇒ 保留库内原顺序、不写版本账")
    void reorderOnlyMainlineChangeIsIgnoredAndNotVersioned() {
        ProductionRouteTemplate stored =
                routing("rt-1", "路线甲", false, List.of("三边", "外帘装袋"));
        when(productionRouteTemplateMapper.selectById("rt-1")).thenReturn(stored);
        stubLibrary();

        Map<String, Object> result = service.updateRouting("rt-1",
                body("mainline", List.of("外帘装袋", "三边")), TENANT);

        assertThat(stored.getMainline())
                .as("路线是无序工序集合 ⇒ 只换顺序保留库内既有顺序（不改语义）")
                .isEqualTo(List.of("三边", "外帘装袋"));
        assertThat(result.get("mainline")).asString()
                .isEqualTo(List.of("三边", "外帘装袋").toString());
        verify(productionRouteTemplateMapper).updateById(any(ProductionRouteTemplate.class));
        verify(productionRoutingVersionMapper, never()).insert(any(ProductionRoutingVersion.class));
    }

    @Test
    @DisplayName("issue #9851：存量主线是变体名时，提交同一逻辑集合（只换顺序）仍不算变更、不写版本账")
    void reorderOnlyLegacyVariantMainlineIsIgnoredAndNotVersioned() {
        ProductionRouteTemplate stored =
                routing("rt-1", "路线甲", false, List.of("布三边", "外帘装袋"));
        when(productionRouteTemplateMapper.selectById("rt-1")).thenReturn(stored);
        stubLibrary();

        service.updateRouting("rt-1", body("mainline", List.of("外帘装袋", "三边")), TENANT);

        assertThat(stored.getMainline())
                .as("集合比较先归一：三边 == 布三边 ⇒ 保留存量原值，不误写成逻辑名")
                .isEqualTo(List.of("布三边", "外帘装袋"));
        verify(productionRoutingVersionMapper, never()).insert(any(ProductionRoutingVersion.class));
    }

    // ══════════ 写入即归一（issue #4609，P0 静默丢工序的写面半边）══════════
    //
    // 病根链：前端「添加工序」下拉的 `value` 曾是**变体名**（`精裁-布`）⇒ 原样推进草稿 ⇒
    // 后端 `validateMainline` 只校验不归一（变体名在库里查得到 ⇒ 放行）⇒ **原样落库**；
    // 而实例化 `buildRoute` 的适用性矩阵按**逻辑名**建键 ⇒ `get("精裁-布")` = null ⇒
    // 该道工序被**静默丢掉**（商家加了工序、加工单里没有、无任何报错）。
    // ⇒ 写面落库前必须归一为**逻辑名**（任何客户端 / 老 bundle / 脚本都污染不了主线）。

    @Test
    @DisplayName("#4609 改主线即归一：PUT 传**变体名** ⇒ 落库 / 返回 / 版本账都是逻辑名（红证：改前原样落库）")
    void updateNormalizesVariantNamesToLogical() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("三边")));
        stubLibrary();

        Map<String, Object> result = service.updateRouting("rt-1",
                body("mainline", List.of("精裁-布", "韩褶-布", "外帘装袋")), TENANT);

        ArgumentCaptor<ProductionRouteTemplate> updated =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).updateById(updated.capture());
        assertThat(updated.getValue().getMainline())
                .as("落库必须是逻辑名（`精裁-布` → `精裁`）—— 否则实例化按逻辑名查不到 ⇒ 静默丢工序")
                .isEqualTo(List.of("精裁", "韩褶", "外帘装袋"));
        assertThat(result.get("mainline")).asString()
                .as("返回形态与落库同一份（读的是落库后那一行）")
                .isEqualTo(List.of("精裁", "韩褶", "外帘装袋").toString());
        ArgumentCaptor<ProductionRoutingVersion> version =
                ArgumentCaptor.forClass(ProductionRoutingVersion.class);
        verify(productionRoutingVersionMapper).insert(version.capture());
        assertThat(version.getValue().getOperations()).as("版本账记的也是归一后的序列")
                .isEqualTo(List.of("精裁", "韩褶", "外帘装袋"));
    }

    @Test
    @DisplayName("#4609 新建也归一：POST 传**变体名** ⇒ 落库即逻辑名（新路线同样污染不了）")
    void createNormalizesVariantNamesToLogical() {
        stubLibrary();
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of());

        service.createRouting(body("name", "路线新", "mainline", List.of("精裁-布", "外帘装袋")), TENANT);

        ArgumentCaptor<ProductionRouteTemplate> inserted =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getMainline()).isEqualTo(List.of("精裁", "外帘装袋"));
    }

    @Test
    @DisplayName("#4609 归一后的**逻辑名**必须存得进去（否则前端改对了也白改：`精裁` 在库里没有同名行）")
    void logicalNamesAreAcceptedOnWrite() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("三边")));
        stubLibrary();

        // ⚠️ 存在性判据必须按**归一后的逻辑名**查（库里是变体名 `精裁-布`，没有裸 `精裁` 行）
        Map<String, Object> result = service.updateRouting("rt-1",
                body("mainline", List.of("精裁", "韩褶", "外帘装袋")), TENANT);

        assertThat(result.get("mainline")).asString()
                .isEqualTo(List.of("精裁", "韩褶", "外帘装袋").toString());
    }

    @Test
    @DisplayName("改名**只改 name**：不给 mainline 就不动序列（改一个名字不该顺带重写计件工资的输入）")
    void renameOnlyChangesName() {
        ProductionRouteTemplate stored = routing("rt-1", "旧名", false, List.of("布三边", "外帘装袋"));
        when(productionRouteTemplateMapper.selectById("rt-1")).thenReturn(stored);
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "旧名", false, List.of("布三边", "外帘装袋"))));

        Map<String, Object> result = service.updateRouting("rt-1", body("name", "新名"), TENANT);

        assertThat(result.get("name")).isEqualTo("新名");
        // ⚠️ 判据钉在**落库实体**上（issue #4632）：读面起改为**读时归一**（`布三边` ⇒ `三边`），
        // 拿响应体当「库里存的序列」会误判 —— 而本条要证明的恰恰是「库里那一列一字未动」。
        assertThat(stored.getMainline()).as("库里的序列必须一字不动")
                .isEqualTo(List.of("布三边", "外帘装袋"));
        assertThat(result.get("mainline")).as("响应 = 读面归一后的形态（读写面共用同一份 templateView）")
                .asString().isEqualTo(List.of("三边", "外帘装袋").toString());
        verify(productionRoutingVersionMapper, never()).insert(any(ProductionRoutingVersion.class));
    }

    @Test
    @DisplayName("同租户活跃路线不得重名 ⇒ 409（否则撞 DB 唯一索引变 500）")
    void renameToExistingNameIsConflict() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", false, List.of("布三边")),
                routing("rt-2", "路线乙", false, List.of("外帘装袋"))));

        assertThatThrownBy(() -> service.updateRouting("rt-1", body("name", "路线乙"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(409));
    }

    @Test
    @DisplayName("is_default 恰一条：置 true 时把既有默认**同事务降级**（否则撞部分唯一索引变 500）")
    void settingDefaultDemotesTheCurrentDefault() {
        when(productionRouteTemplateMapper.selectById("rt-2"))
                .thenReturn(routing("rt-2", "路线乙", false, List.of("外帘装袋")));
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", true, List.of("布三边")),
                routing("rt-2", "路线乙", false, List.of("外帘装袋"))));

        Map<String, Object> result = service.updateRouting("rt-2", body("is_default", true), TENANT);

        assertThat(result.get("is_default")).isEqualTo(true);
        ArgumentCaptor<ProductionRouteTemplate> updated =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper, org.mockito.Mockito.atLeast(2)).updateById(updated.capture());
        assertThat(updated.getAllValues())
                .as("必须有一次是把**既有默认**（rt-1）降级为 false")
                .anySatisfy(t -> {
                    assertThat(t.getId()).isEqualTo("rt-1");
                    assertThat(t.getIsDefault()).isEqualTo(false);
                });
    }

    @Test
    @DisplayName("is_default:false ⇒ 422（取消默认会让该租户零默认 ⇒ 缺信号订单建单全部 fail-closed）")
    void clearingDefaultIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", true, List.of("布三边")));

        assertThatThrownBy(() -> service.updateRouting("rt-1", body("is_default", false), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(422);
                    assertThat(detailFields((BusinessException) e)).contains("is_default");
                });
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("停用默认路线 ⇒ 422（停用它等于把租户变成零默认）")
    void disablingDefaultIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", true, List.of("布三边")));

        assertThatThrownBy(() -> service.updateRouting("rt-1", body("status", "disabled"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(detailFields((BusinessException) e)).contains("status"));
    }

    @Test
    @DisplayName("删默认路线 ⇒ 422（删了就是零默认 ⇒ 建单全 fail-closed）")
    void deletingDefaultIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", true, List.of("布三边")));
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", true, List.of("布三边")),
                routing("rt-2", "路线乙", false, List.of("外帘装袋"))));

        assertThatThrownBy(() -> service.deleteRouting("rt-1", TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(422);
                    assertThat(detailFields((BusinessException) e)).contains("is_default");
                });
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("删最后一条路线 ⇒ 422（删了没有任何路线可用 ⇒ 一张加工单也生成不了）")
    void deletingTheLastRouteIsRejected() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", false, List.of("布三边"))));

        assertThatThrownBy(() -> service.deleteRouting("rt-1", TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(detailFields((BusinessException) e)).contains("id"));
    }

    @Test
    @DisplayName("删非默认路线 = **软删**（deleted=1：谁在何时删掉哪条路线是排查错配的唯一证据）")
    void deletingNonDefaultIsSoftDelete() {
        when(productionRouteTemplateMapper.selectById("rt-2"))
                .thenReturn(routing("rt-2", "路线乙", false, List.of("外帘装袋")));
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", true, List.of("布三边")),
                routing("rt-2", "路线乙", false, List.of("外帘装袋"))));
        // issue #6962 P5-③：软删走带谓词的条件更新（id + tenant_id + deleted=0），影响行数 1 = 真删到
        when(productionRouteTemplateMapper.markDeletedByIdAndTenant("rt-2", TENANT)).thenReturn(1);

        Map<String, Object> result = service.deleteRouting("rt-2", TENANT);

        assertThat(result.get("deleted")).isEqualTo(true);
        // ⚠️ 断言**调用形态**（不是「塞进实体的值」，issue #4608）：MP 全局逻辑删除会把 deleted
        // 从 updateById 的 SET 子句里剔除 ⇒ 只有显式写列（update(null, LambdaUpdateWrapper)）
        // 才真落库。改回 `setDeleted(1); updateById(...)` ⇒ 本用例红（旧写法断言的是实体里的值，
        // 所以「服务端报成功、数据还在」也能绿 —— 那正是本单要消灭的假绿）。
        // issue #6962 P5-③：落库收口到**带谓词的条件更新** `markDeletedByIdAndTenant(id, tenantId)`
        // （谓词 = id + tenant_id + deleted = 0，`SET deleted=1, updated_at=now`；见该 mapper 的 default 实现），
        // 服务层按**影响行数**判是否真删到。⚠️ 这里**不再**断言 wrapper 的 SQL 文本：`markDeletedByIdAndTenant`
        // 是 mock 的 default 方法 ⇒ 真 wrapper 在单测里根本不产生（那种断言会假绿）。
        // 谓词 / 列存在性的真值由 **真库判据**（跨租户必被拒 + 重复删 409）与类级元守承担：
        // backend/admin-api/src/test/java/com/migao/admin/service/ConcurrentQuotaAdoptDeleteCas6962RealDbTest.java
        verify(productionRouteTemplateMapper).markDeletedByIdAndTenant("rt-2", TENANT);
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
        verify(productionRouteTemplateMapper, never()).deleteById(any(String.class));
    }

    @Test
    @DisplayName("跨租户 / 不存在的路线 ⇒ 404（不泄漏别的租户的路线存在性）")
    void unknownRoutingIsNotFound() {
        when(productionRouteTemplateMapper.selectById("rt-x")).thenReturn(null);
        assertThatThrownBy(() -> service.updateRouting("rt-x", body("mainline", List.of("布三边")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(404));
    }

    // ══════════════════ 判据：新建路线（PG-032）══════════════════

    @Test
    @DisplayName("新建路线：mainline 缺省 = 初版空主线；响应与 GET /routings 单项同构；落首行版本账")
    void createRoutingAllowsEmptyInitialMainline() {
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> result = service.createRouting(
                body("name", "罗马帘专用路线"), TENANT);

        assertThat(result.get("name")).isEqualTo("罗马帘专用路线");
        assertThat((List<?>) result.get("mainline")).isEmpty();
        assertThat(result.get("positions")).as("缺省 = 适用三部位").asString().isEqualTo(List.of("布帘", "纱帘", "帘头").toString());
        assertThat(result.get("is_default")).as("缺省 = 不是默认（不抢既有默认）").isEqualTo(false);
        ArgumentCaptor<ProductionRouteTemplate> inserted =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getStatus()).isEqualTo("active");
        assertThat(inserted.getValue().getDeleted()).isEqualTo(0);
        // 落首行版本账：**钉住 payload**（不是只 verify「调了 insert」——那正是本单「空跑绿」的形态）。
        // ⚠️ 本 mock 单测看不见 DB 约束拒绝（admin-api 无 testcontainers/H2）⇒ 表形状由 L0 静态判据守：
        //    tests/unit_ci_workflows/test_routing_version_ledger_shape.py（issue #4581）。
        ArgumentCaptor<ProductionRoutingVersion> firstVersion =
                ArgumentCaptor.forClass(ProductionRoutingVersion.class);
        verify(productionRoutingVersionMapper).insert(firstVersion.capture());
        assertThat(firstVersion.getValue().getRoutingId())
                .as("版本账挂的是新建的路线模板 id（= production_route_templates.id，不是旧表 id）")
                .isEqualTo(inserted.getValue().getId());
        assertThat(firstVersion.getValue().getOperations())
                .as("初版空主线 ⇒ 版本账存空序列").isEqualTo(List.of());
        assertThat(firstVersion.getValue().getOperationCount()).as("空主线 ⇒ 0 道").isEqualTo(0);
        assertThat(firstVersion.getValue().getCurtainType())
                .as("旧模型遗留列：新行不写").isNull();
        assertThat(firstVersion.getValue().getCraft())
                .as("旧模型遗留列：新行不写").isNull();
    }

    @Test
    @DisplayName("新建路线：同租户活跃路线重名（含停用行）⇒ 409（否则撞 DB 唯一索引变 500）")
    void createRoutingRejectsDuplicateName() {
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", false, List.of("布三边"))));

        assertThatThrownBy(() -> service.createRouting(body("name", "路线甲"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(409));
        verify(productionRouteTemplateMapper, never()).insert(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("新建默认路线：把既有默认同事务降级（恰一条默认的不变式）")
    void createDefaultRoutingDemotesExistingDefault() {
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", true, List.of("布三边"))));

        Map<String, Object> result = service.createRouting(
                body("name", "路线乙", "is_default", true), TENANT);

        assertThat(result.get("is_default")).isEqualTo(true);
        ArgumentCaptor<ProductionRouteTemplate> updated =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).updateById(updated.capture());
        assertThat(updated.getValue().getId()).isEqualTo("rt-1");
        assertThat(updated.getValue().getIsDefault()).isEqualTo(false);
    }

    // ══════════ 判据：路线「适用帘种」（positions）值域护栏（PG-032 / PG-053；issue #6115）══════════
    //
    // 病根（实测，租户 20 / 云 dev）：`POST /routings {positions:["火星帘"]}` ⇒ **200 且原样落库**。
    // 而选路 = `ProductionOperationQueryService#routeTemplateFor` 按部位**逐字**匹配，实例化侧只可能传
    // 闭词表里的 4 个部位 ⇒ 这条路线**永不可能被选中**（商家以为配好了，实际一条单都不走它），
    // 且没有任何读面/提示会说它是死配置。同维度另一写面（规则部位维）已有同款护栏。
    //
    // 判据 = **同一份** `POSITION_LIMIT_VOCABULARY`（规则部位维用的就是它，见 `createRouteRule`）。

    @Test
    @DisplayName("#6115 POST /routings：positions 含词表外值 ⇒ 422 且**写库前**拦截（零 insert / 零降级）")
    void createRoutingRejectsPositionOutsideVocabularyBeforeWriting() {
        // ⚠️ 带 `is_default=true`：`demoteCurrentDefault` 是本方法的**唯一**写库动作 ⇒
        // 它没被调用才证明「校验在写库之前」（否则会先降级既有默认、再抛 422 = 半成品）。
        assertThatThrownBy(() -> service.createRouting(
                body("name", "火星路线", "positions", List.of("火星帘"), "is_default", true), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    BusinessException rejected = (BusinessException) e;
                    assertThat(rejected.getHttpStatus()).isEqualTo(422);
                    assertThat(detailFields(rejected)).containsOnly("positions");
                    assertThat(detailMessages(rejected).get(0))
                            .as("理由必须给出**可行动出口**（列出合法值域）—— 只说「非法」商家无从下手")
                            .contains("火星帘")
                            .contains(String.join(" / ",
                                    ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY));
                });
        verify(productionRouteTemplateMapper, never()).insert(any(ProductionRouteTemplate.class));
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("#6115 PUT /routings/{id}：positions 含词表外值 ⇒ 422 且库内不变（零 updateById）")
    void updateRoutingRejectsPositionOutsideVocabularyBeforeWriting() {
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));

        assertThatThrownBy(() -> service.updateRouting("rt-1",
                body("positions", List.of("布帘", "火星帘")), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    BusinessException rejected = (BusinessException) e;
                    assertThat(rejected.getHttpStatus()).isEqualTo(422);
                    assertThat(detailFields(rejected)).containsOnly("positions");
                });
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    @Test
    @DisplayName("#6115 合法值（闭词表全表 / 子集组合）⇒ 照旧落库（两侧夹住：不得误伤）")
    void vocabularyPositionsAreAcceptedAndStored() {
        List<String> all = ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY;
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of());
        service.createRouting(body("name", "全帘种路线", "positions", all), TENANT);
        ArgumentCaptor<ProductionRouteTemplate> inserted =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getPositions())
                .as("合法值照旧落库（值域**现取**，不写死 4 个）").isEqualTo(all);

        List<String> subset = List.of(all.get(0), all.get(all.size() - 1));
        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        service.updateRouting("rt-1", body("positions", subset), TENANT);
        ArgumentCaptor<ProductionRouteTemplate> stored =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).updateById(stored.capture());
        assertThat(stored.getValue().getPositions()).isEqualTo(subset);
    }

    @Test
    @DisplayName("#6115 空 positions 的既有语义**钉在判据里**：POST 显式空数组 = 缺省（回落默认）；PUT 空数组照旧 422")
    void emptyPositionsKeepsItsExistingSemantics() {
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of());
        service.createRouting(body("name", "空数组路线", "positions", List.of()), TENANT);
        ArgumentCaptor<ProductionRouteTemplate> inserted =
                ArgumentCaptor.forClass(ProductionRouteTemplate.class);
        verify(productionRouteTemplateMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getPositions())
                .as("POST 空数组 = **缺省**语义（不是拒绝、也不是清空）—— 本次改动不得误伤")
                .isEqualTo(ProductionOperationQueryService.BASELINE_POSITIONS);

        when(productionRouteTemplateMapper.selectById("rt-1"))
                .thenReturn(routing("rt-1", "路线甲", false, List.of("布三边")));
        assertThatThrownBy(() -> service.updateRouting("rt-1", body("positions", List.of()), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> {
                    BusinessException rejected = (BusinessException) e;
                    assertThat(rejected.getHttpStatus()).isEqualTo(422);
                    assertThat(rejected.getMessage()).contains("positions 不能为空");
                });
        verify(productionRouteTemplateMapper, never()).updateById(any(ProductionRouteTemplate.class));
    }

    /**
     * <b>元守卫（类级，issue #6115）</b>：路线 {@code positions} 的值域与规则**部位维**的值域必须来自
     * <b>同一份字面量来源</b>（{@code ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY}
     * = {@code BASELINE_POSITIONS} ∪ {@code ProcessingOrderService.FABRIC_POSITION}）。
     *
     * <p><b>红证</b>：在 {@code ProductionRoutingCommandService} 里就地复刻一份部位列表
     * （= 来源词表改了它也不跟 ⇒ 两处值域漂移）⇒ 判据 ①/② 当场红。</p>
     *
     * <p><b>边界（如实登记）</b>：判的是**路线写面这一个文件**的代码形态 + 词表的**定义处唯一**；
     * 它不保证「别的地方不会另开一份写面」（那由实例判据 + 该文件被复用同一份词表来承担）。</p>
     */
    @Test
    @DisplayName("#6115 元守卫（类级）：路线 positions 与规则部位维取自**同一份**字面量来源（第二份词表 ⇒ 红）")
    void positionsVocabularyComesFromTheSingleLiteralSource() throws Exception {
        Path serviceFile = mainSourceRoot().resolve(
                "com/migao/admin/service/ProductionRoutingCommandService.java");
        assertThat(Files.exists(serviceFile))
                .as("被测对象必须存在：%s", serviceFile.toAbsolutePath()).isTrue();
        String code = stripComments(Files.readString(serviceFile));

        // ① 本文件**不得**出现任何部位字面量：出现即「第二份词表」——来源词表改了它也不会跟（漂移）。
        for (String position : ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY) {
            assertThat(code)
                    .as("路线写面不得就地复刻部位「%s」—— 第二份词表 = 与规则部位维漂移（issue #6115）", position)
                    .doesNotContain("\"" + position + "\"");
        }
        // ② 路线侧的校验**真的接线**在同一份词表上（§28.2：判据本体绿 ≠ 接线在）——
        //    只数「文件里出现过几次」会被规则侧那几处喂饱；必须锚在**路线 positions 校验方法**上。
        String anchorText = "validatePositions(List<String> positions)";
        int anchor = code.indexOf(anchorText);
        assertThat(anchor)
                .as("路线写面必须有 positions 值域校验方法（接线锚 %s）—— 摘掉它 ⇒ 本判据红", anchorText)
                .isGreaterThanOrEqualTo(0);
        int memberEnd = code.indexOf("\n    private ", anchor + 1);
        String methodBody = code.substring(anchor, memberEnd < 0 ? code.length() : memberEnd);
        assertThat(methodBody)
                .as("路线 positions 校验必须取自 ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY"
                        + "（第二份词表 / 摘掉引用 ⇒ 红）")
                .contains("ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY");
        // ③ 该词表在全 main 源树里**只有一处定义**（单一字面量来源）。
        List<String> definers = new ArrayList<>();
        try (Stream<Path> files = Files.walk(mainSourceRoot())) {
            for (Path file : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                if (stripComments(Files.readString(file))
                        .matches("(?s).*\\bPOSITION_LIMIT_VOCABULARY\\s*=.*")) {
                    definers.add(mainSourceRoot().relativize(file).toString());
                }
            }
        }
        assertThat(definers)
                .as("词表必须只有一处定义（单一字面量来源）")
                .containsExactly("com/migao/admin/service/ProductionOperationQueryService.java");
    }

    /** main 源码根（同 GlobalExceptionHandlerCoverageTest：兼容 surefire 的两种工作目录）。 */
    private static Path mainSourceRoot() {
        for (String candidate : List.of("src/main/java", "backend/admin-api/src/main/java")) {
            Path path = Path.of(candidate);
            if (Files.isDirectory(path)) {
                return path;
            }
        }
        throw new IllegalStateException("找不到 admin-api 主源码根（试过 src/main/java 与 backend/admin-api/src/main/java）");
    }

    /**
     * 剥注释（**引号感知**：字符串里的 {@code //} / {@code /*} 不是注释起点）——
     * 元守卫读的是**代码**，注释里提及部位名不算「第二份词表」。
     */
    private static String stripComments(String text) {
        StringBuilder out = new StringBuilder(text.length());
        boolean inLine = false;
        boolean inBlock = false;
        boolean inString = false;
        boolean inChar = false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            char next = i + 1 < text.length() ? text.charAt(i + 1) : '\0';
            if (inLine) {
                if (c == '\n') {
                    inLine = false;
                    out.append(c);
                }
                continue;
            }
            if (inBlock) {
                if (c == '*' && next == '/') {
                    inBlock = false;
                    i++;
                } else if (c == '\n') {
                    out.append(c);
                }
                continue;
            }
            if (inString || inChar) {
                out.append(c);
                if (c == '\\' && i + 1 < text.length()) {
                    out.append(text.charAt(++i));
                    continue;
                }
                if (inString && c == '"') {
                    inString = false;
                } else if (inChar && c == '\'') {
                    inChar = false;
                }
                continue;
            }
            if (c == '/' && next == '/') {
                inLine = true;
                i++;
                continue;
            }
            if (c == '/' && next == '*') {
                inBlock = true;
                i++;
                continue;
            }
            if (c == '"') {
                inString = true;
            } else if (c == '\'') {
                inChar = true;
            }
            out.append(c);
        }
        return out.toString();
    }

    // ══════════ 判据：信号映射写面**已退役**（PG-033；issue #4452）══════════

    /**
     * 三个写面方法（{@code createSignal} / {@code updateSignal} / {@code deleteSignal}）
     * **必须已从服务类删除**：让商家继续往「存量单兜底表」里加行，只会让已经不该被读的判据继续增长。
     *
     * <p><b>红证</b>：把任一方法加回 {@code ProductionRoutingCommandService} ⇒ 本用例红
     * （方法存在 ⇒ 写面还有入口，只是控制器暂时没暴露）。</p>
     */
    @Test
    @DisplayName("#4452 信号映射写面已退役：服务类不得再有 createSignal / updateSignal / deleteSignal")
    void signalWriteSurfaceIsRetired() {
        assertThat(java.util.Arrays.stream(ProductionRoutingCommandService.class.getDeclaredMethods())
                .map(java.lang.reflect.Method::getName))
                .as("信号映射写面已退役（issue #4452）—— 表降级为存量单兜底，读面暂留、写面退场")
                .doesNotContain("createSignal", "updateSignal", "deleteSignal");
    }

    // ══════════ 判据：软删条件工序规则（PG-032；issue #4587 ④）══════════

    private static ProductionRouteRule rule(String id, int deleted) {
        return ProductionRouteRule.builder()
                .id(id).tenantId(TENANT).triggerKind("option").triggerValue("拼2次")
                .action("insert").operation("拼2次").afterOperation("三边").priority(210)
                .status("active").deleted(deleted).build();
    }

    /**
     * 软删（{@code deleted=1}，**不物理删**）：规则只影响「插/删一道工序」，删错了重加即可 ⇒
     * **无硬护栏**；但仍留痕 —— 「谁在什么时候删掉了哪条规则」是排查工序顺序错的唯一线索。
     *
     * <p><b>断言的是调用形态，不是实体里的值</b>（issue #4608）：MP 全局逻辑删除会把
     * {@code deleted} 从 {@code updateById} 的 SET 子句里剔除 ⇒ 「实体里塞了 1」与「DB 写了 1」
     * 是两件事。改回 {@code setDeleted(1); updateById(...)}（或改成 {@code deleteById}）⇒ 本用例红。</p>
     */
    @Test
    @DisplayName("软删规则 ⇒ 200 {id,deleted:true} 且**显式写列** deleted=1 + updated_at（不走 updateById）")
    void deleteRouteRuleSoftDeletes() {
        when(productionRouteRuleMapper.selectById("rr-1")).thenReturn(rule("rr-1", 0));
        // 同 deleteRouting：条件更新（id + tenant_id + deleted=0），影响行数 1 = 真删到
        when(productionRouteRuleMapper.markDeletedByIdAndTenant("rr-1", TENANT)).thenReturn(1);

        Map<String, Object> result = service.deleteRouteRule("rr-1", TENANT);

        // 同 deleteRouting：收口到带谓词的条件更新，按影响行数判定（wrapper 文本断言见上一条说明）
        verify(productionRouteRuleMapper).markDeletedByIdAndTenant("rr-1", TENANT);
        verify(productionRouteRuleMapper, never()).updateById(any(ProductionRouteRule.class));
        verify(productionRouteRuleMapper, never()).update(isNull(), any());
        verify(productionRouteRuleMapper, never()).deleteById(any(String.class));
        assertThat(result.get("id")).isEqualTo("rr-1");
        assertThat(result.get("deleted")).isEqualTo(true);
    }

    /**
     * 不存在 / 跨租户 / 已软删 ⇒ <b>404</b>（与 {@code PUT /route-rules/{id}/customer-unit-price}
     * 同口径：已软删的行不该再被写面寻址）。
     *
     * <p><b>红证</b>：去掉 {@code deleted != 0} 分支（幂等当成功）⇒ 「已软删 ⇒ 404」断言红。</p>
     */
    @Test
    @DisplayName("删规则：不存在 / 跨租户 / 已软删 ⇒ 404（且不写库）")
    void deleteRouteRuleRejectsMissingForeignAndDeleted() {
        when(productionRouteRuleMapper.selectById("nope")).thenReturn(null);
        assertThatThrownBy(() -> service.deleteRouteRule("nope", TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(404));

        ProductionRouteRule foreign = rule("rr-1", 0);
        foreign.setTenantId(99L);
        when(productionRouteRuleMapper.selectById("rr-1")).thenReturn(foreign);
        assertThatThrownBy(() -> service.deleteRouteRule("rr-1", TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(404));

        when(productionRouteRuleMapper.selectById("rr-1")).thenReturn(rule("rr-1", 1));
        assertThatThrownBy(() -> service.deleteRouteRule("rr-1", TENANT))
                .as("已软删 ⇒ 404（不是幂等 200）—— 写面不再寻址已退场的行")
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(404));

        verify(productionRouteRuleMapper, never()).updateById(any(ProductionRouteRule.class));
        verify(productionRouteRuleMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("删路线 / 删规则：影响行数 0（并发已被别人删 / 谓词不匹配）⇒ 409，不是静默成功")
    void deleteConflictWhenNoRowAffected() {
        when(productionRouteTemplateMapper.selectById("rt-2"))
                .thenReturn(routing("rt-2", "路线乙", false, List.of("外帘装袋")));
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                routing("rt-1", "路线甲", true, List.of("布三边")),
                routing("rt-2", "路线乙", false, List.of("外帘装袋"))));
        // 并发对手已先删 ⇒ 本次条件更新命中 0 行
        when(productionRouteTemplateMapper.markDeletedByIdAndTenant("rt-2", TENANT)).thenReturn(0);
        when(productionRouteTemplateMapper.selectById("rt-2"))
                .thenReturn(routing("rt-2", "路线乙", false, List.of("外帘装袋")));

        assertThatThrownBy(() -> service.deleteRouting("rt-2", TENANT))
                .as("0 行 = 没删到任何东西 ⇒ 必须 409（修前无条件 update 恒回 200 = 0 行当成功）")
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(409));

        when(productionRouteRuleMapper.selectById("rr-1")).thenReturn(rule("rr-1", 0));
        when(productionRouteRuleMapper.markDeletedByIdAndTenant("rr-1", TENANT)).thenReturn(0);
        assertThatThrownBy(() -> service.deleteRouteRule("rr-1", TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(409));
    }
}