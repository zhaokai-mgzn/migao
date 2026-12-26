package com.migao.admin.service;

// case_ids: PG-032, PG-033, PG-053, PG-100

import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import com.migao.admin.mapper.ProductionOperationPositionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import com.migao.admin.mapper.ProductionRouteSignalMapper;
import com.migao.admin.mapper.ProductionRouteTemplateMapper;
import com.migao.admin.mapper.ProductionRoutingVersionMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * **特殊选项写面**（issue #4570）：新建一条「特殊选项 → 插某道工序」的规则（对客单价，元/套）。
 *
 * <h2>为什么这条写面必须有护栏</h2>
 * 用户裁定「你只要能**新增工序项**就行了，并可以**设置为特殊选项或者工序**，也**支持设置单价**」——
 * 新增能力一开，坏数据就能从**界面**进来（此前规则表只有读面 + 改单价）：
 * <ul>
 *   <li>目标工序**不在工序库里** ⇒ 规则命中后 {@code insertAfterLogical} 找不到锚点/工序，
 *       这道工序永远插不进来 = **黑洞**（商家以为配了、加工单上没有）；</li>
 *   <li>同名重复 ⇒ 撞 DB 唯一索引 {@code uk_production_route_rules_tenant_trigger_operation}，
 *       报一句 SQL 错（不可行动）；</li>
 *   <li>单价三位小数 ⇒ 静默四舍五入 = **改了钱且无人知道**（列是 {@code NUMERIC(12,2)}）。</li>
 * </ul>
 *
 * <h2>红证（不会红的断言 = 空断言）</h2>
 * ① 把「目标工序存在」校验删掉 ⇒ {@link #unknownOperationIsRejectedAndNothingIsWritten} 红
 * （不再抛 422，且 insert 会被调用）；② 把重复预检删掉 ⇒ {@link #duplicateOptionIsConflict} 红；
 * ③ 把 {@code setScale(2, UNNECESSARY)} 换成 {@code round} ⇒ {@link #threeDecimalPriceIsRejected} 红；
 * ④ 把「未知工序」存在性校验删掉 ⇒ {@link #unknownOperationIsRejectedAndNothingIsWritten} 红；
 * ⑤ 把写面的解析从兼容解析改回严格部位解析（issue #10251 / #6428 的旧口径）⇒
 * {@link #positionLimitedRuleWithClothOnlyOperationIsAccepted} 与
 * {@link #joinHeightProcessingItemConditionIsAccepted} 红（用户报障：加工项「接高」→ 插「接高」保存 422）；
 * 把 {@code ProductionOperationQueryService#compatibleVariantNameOf} 的回退摘掉 ⇒
 * 同两条 + {@link #compatibleResolutionPrefersPositionVariantThenFallsBackToRepresentative} 红
 * （**这些用例走真实实现，不是 mock 桩**）。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("特殊选项写面（issue #4570）：新建 + 护栏")
class ProductionRoutingCommandServiceOptionCreateTest {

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
    private ProductionRoutingVersionMapper productionRoutingVersionMapper;
    @Mock
    private ProductionOperationMapper productionOperationMapper;
    @Mock
    private ProductionRouteSignalMapper productionRouteSignalMapper;
    @Mock
    private ProcessingItemMapper processingItemMapper;
    @Mock
    private ProductionRouteConditionService productionRouteConditionService;

    private ProductionRoutingCommandService service;
    /**
     * 读面用**真实对象**（只 mock Mapper）：{@code compatibleVariantNameOf} 是「逻辑工序 + 部位 → 执行名」
     * 的**唯一实现**（issue #10251 的写面判据与实例化侧共用）——mock 掉它 = 判据退化成空断言。
     */
    private ProductionOperationQueryService queryService;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(TENANT);
        queryService = new ProductionOperationQueryService(
                productionOperationMapper, productionRouteTemplateMapper, productionRouteRuleMapper,
                productionOperationPositionMapper, productionCraftMapper, productionRouteSignalMapper);
        service = new ProductionRoutingCommandService(
                productionRouteTemplateMapper, productionRoutingVersionMapper, productionOperationMapper,
                queryService, productionRouteRuleMapper, processingItemMapper);
        // 工序库：4 道（**变体名**口径 —— 库里存的是「三边/精裁」这类裸逻辑名与「精裁-布」变体名）。
        // `花边-布` 是 #6420 的实证形态：**有布帘库行、没有纱帘库行**（`花边-纱`）。
        // issue #10251 起写面/实例化走兼容解析：缺部位变体时回退到同一逻辑工序的代表库行。
        lenient().when(productionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-1", "三边"), op("op-2", "精裁-布"), op("op-3", "外帘打卷"),
                op("op-4", "花边-布")));
        // 规则表：默认空（无重复）
        lenient().when(productionRouteRuleMapper.selectList(any())).thenReturn(new ArrayList<>());
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    private static ProductionOperation op(String id, String name) {
        return ProductionOperation.builder().id(id).tenantId(TENANT).name(name)
                .groupName("车位").unit("米").unitPrice(new BigDecimal("0.40"))
                .isMustFinish(false).isStartMarker(false).sortOrder(1)
                .status("active").deleted(0).build();
    }

    private static ProductionRouteRule existingRule(String id, String trigger, String operation) {
        return ProductionRouteRule.builder().id(id).tenantId(TENANT).triggerKind("option")
                .triggerValue(trigger).action("insert").operation(operation).priority(260)
                .status("active").createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now())
                .deleted(0).build();
    }

    private static Map<String, Object> body(Object... kv) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            map.put(String.valueOf(kv[i]), kv[i + 1]);
        }
        return map;
    }

    private ProductionRouteRule inserted() {
        ArgumentCaptor<ProductionRouteRule> captor = ArgumentCaptor.forClass(ProductionRouteRule.class);
        verify(productionRouteRuleMapper).insert(captor.capture());
        return captor.getValue();
    }

    @Test
    @DisplayName("PG-032 改特殊选项对客价后同事务同步 P2a 条件/选项真值源（#10206）")
    void updateCustomerPriceSyncsConditionTruthSource() {
        org.springframework.test.util.ReflectionTestUtils.setField(
                service, "productionRouteConditionService", productionRouteConditionService);
        ProductionRouteRule rule = ProductionRouteRule.builder()
                .id("r-price").tenantId(TENANT).triggerKind("option").triggerValue("加流苏")
                .action("insert").operation("三边").status("active").deleted(0).build();
        lenient().when(productionRouteRuleMapper.selectById("r-price")).thenReturn(rule);
        service.updateRuleCustomerUnitPrice("r-price", body("customer_unit_price", "8.00"), TENANT);
        verify(productionRouteConditionService).sync(TENANT);
    }

    @Test
    @DisplayName("PG-032 删条件规则后同事务同步 P2a 条件/选项真值源（#10206）")
    void deleteRuleSyncsConditionTruthSource() {
        org.springframework.test.util.ReflectionTestUtils.setField(
                service, "productionRouteConditionService", productionRouteConditionService);
        ProductionRouteRule rule = ProductionRouteRule.builder()
                .id("r-del").tenantId(TENANT).triggerKind("option").triggerValue("加流苏")
                .action("insert").operation("三边").status("active").deleted(0).build();
        lenient().when(productionRouteRuleMapper.selectById("r-del")).thenReturn(rule);
        lenient().when(productionRouteRuleMapper.markDeletedByIdAndTenant("r-del", TENANT)).thenReturn(1);
        service.deleteRouteRule("r-del", TENANT);
        verify(productionRouteConditionService).sync(TENANT);
    }

    // ── 正常路径 ──────────────────────────────────────────────────────────

    @Test
    @DisplayName("PG-032 新建特殊选项后同事务同步 P2a 条件/选项真值源（#10206）")
    void createOptionRuleSyncsConditionTruthSource() {
        org.springframework.test.util.ReflectionTestUtils.setField(
                service, "productionRouteConditionService", productionRouteConditionService);
        service.createOptionRule(body("trigger_value", "加流苏", "operation", "三边"), TENANT);
        verify(productionRouteConditionService).sync(TENANT);
    }

    // ── 正常路径 ──────────────────────────────────────────────────────────

    @Test
    @DisplayName("PG-032 新建特殊选项：trigger_kind=option / action=insert / 目标工序逻辑名 / 元每套原样落库；旧锚点/优先级被忽略")
    void createsOptionRuleWithCustomerPrice() {
        Map<String, Object> result = service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "三边",
                        "after_operation", "三边", "priority", "99", "customer_unit_price", "5.00"),
                TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getTriggerKind()).isEqualTo("option");
        assertThat(row.getAction()).isEqualTo("insert");
        assertThat(row.getTriggerValue()).isEqualTo("加流苏");
        assertThat(row.getOperation()).isEqualTo("三边");
        assertThat(row.getAfterOperation())
                .as("issue #9851：规则无锚点，旧客户端传来的 after_operation 不落库").isNull();
        assertThat(row.getPriority())
                .as("issue #9851：规则无优先级，旧客户端传来的 priority 不落库").isNull();
        assertThat(row.getCustomerUnitPrice()).isEqualByComparingTo("5.00");
        assertThat(row.getStatus()).isEqualTo("active");
        assertThat(row.getDeleted()).isEqualTo(0);
        assertThat(row.getTenantId()).isEqualTo(TENANT);
        assertThat(result).containsEntry("trigger_value", "加流苏")
                .containsEntry("operation", "三边")
                .containsEntry("customer_unit_price", new BigDecimal("5.00"))
                .doesNotContainKeys("after_operation", "priority");
    }

    @Test
    @DisplayName("PG-032 目标工序传**变体名** ⇒ 落库与回显都是**逻辑名**（精裁-布 → 精裁，issue #4643）；旧锚点不落库")
    void acceptsVariantOperationName() {
        Map<String, Object> result = service.createOptionRule(
                // 限定布帘（issue #6428）：库里有「精裁-布」、没有「精裁-纱」⇒ 不限部位会被 422
                body("trigger_value", "接高", "operation", "精裁-布", "after_operation", "精裁-布",
                        "position", "布帘"), TENANT);

        ProductionRouteRule row = inserted();
        // 改前实测：operation 落的是变体名「精裁-布」⇒ GET /route-rules 回传变体名、
        // 规则表与删除确认文案上屏两套工序名（红证）。issue #9851 起锚点不再落库/回显。
        assertThat(row.getOperation()).isEqualTo("精裁");
        assertThat(row.getAfterOperation()).isNull();
        assertThat(result).containsEntry("operation", "精裁")
                .doesNotContainKeys("after_operation", "priority");
    }

    @Test
    @DisplayName("PG-032 归一**幂等**：未登记的自定义工序名（外帘打卷）落库等于自身 —— 不误改商家自建工序")
    void customOperationNameIsStoredVerbatim() {
        service.createOptionRule(body("trigger_value", "接高", "operation", "外帘打卷"), TENANT);

        assertThat(inserted().getOperation()).isEqualTo("外帘打卷");
    }

    @Test
    @DisplayName("PG-032 重复预检按**归一后**比对：存量变体名行（精裁-布）+ 新建逻辑名（精裁）⇒ 409，不落第二条重复规则")
    void duplicateAgainstLegacyVariantRowIsConflict() {
        List<ProductionRouteRule> rows = new ArrayList<>();
        rows.add(existingRule("rr-1", "接高", "精裁-布"));
        lenient().when(productionRouteRuleMapper.selectList(any())).thenReturn(rows);

        assertThatThrownBy(() -> service.createOptionRule(
                // 限定布帘（issue #6428）：不限部位会先被「部位可解析性」判据 422，走不到重复预检
                body("trigger_value", "接高", "operation", "精裁", "position", "布帘"), TENANT))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已存在");
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-032 单价留空 = **未定价**（≠ 0 元）：落 null，不落 0")
    void blankPriceMeansUnpriced() {
        service.createOptionRule(body("trigger_value", "加流苏", "operation", "三边"), TENANT);

        assertThat(inserted().getCustomerUnitPrice()).isNull();
    }

    @Test
    @DisplayName("PG-032 旧客户端显式 priority 被忽略（issue #9851：规则无优先级，不落库也不回显）")
    void legacyPriorityIsIgnored() {
        Map<String, Object> result = service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "三边", "priority", "999"), TENANT);

        assertThat(inserted().getPriority()).isNull();
        assertThat(result).doesNotContainKey("priority");
    }

    // ── 护栏 ──────────────────────────────────────────────────────────────

    @Test
    @DisplayName("PG-032 目标工序不在工序库 ⇒ 422 逐条理由，且**一个字节都不写**")
    void unknownOperationIsRejectedAndNothingIsWritten() {
        assertThatThrownBy(() -> service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "不存在的工序"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").containsExactly("operation");
                    // 通用化后一句话摘要改为「条件工序规则校验未通过」，**逐条理由**仍在 details 里
                    // （判据是「逐条可读」，不是「摘要里含某个词」—— 旧断言写死了摘要措辞）
                    assertThat(e.getDetails().get(0).getMessage()).contains("工序库里没有");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-032 旧锚点工序不在工序库 ⇒ 忽略它照常建规则（issue #9851：无锚点校验、无锚点语义）")
    void unknownAnchorIsIgnored() {
        Map<String, Object> result = service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "三边", "after_operation", "没有这道"), TENANT);

        assertThat(inserted().getOperation()).isEqualTo("三边");
        assertThat(inserted().getAfterOperation()).isNull();
        assertThat(result).doesNotContainKey("after_operation");
    }

    @Test
    @DisplayName("PG-032 同一条「特殊选项 → 插某工序」已存在 ⇒ 409（对齐 DB 唯一索引）")
    void duplicateOptionIsConflict() {
        List<ProductionRouteRule> rows = new ArrayList<>();
        rows.add(existingRule("rr-1", "加流苏", "三边"));
        lenient().when(productionRouteRuleMapper.selectList(any())).thenReturn(rows);

        assertThatThrownBy(() -> service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(409);
                    assertThat(e.getMessage()).contains("已存在");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-032 名称缺失 / 空白 ⇒ 422")
    void blankNameIsRejected() {
        assertThatThrownBy(() -> service.createOptionRule(
                body("trigger_value", "   ", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> assertThat(((BusinessException) thrown).getHttpStatus()).isEqualTo(422));
    }

    @Test
    @DisplayName("PG-032 单价三位小数 ⇒ 422（**不静默四舍五入**：列是 NUMERIC(12,2)）")
    void threeDecimalPriceIsRejected() {
        assertThatThrownBy(() -> service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "三边", "customer_unit_price", "6.005"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> assertThat(((BusinessException) thrown).getDetails())
                        .extracting("field").containsExactly("customer_unit_price"));
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-032 单价为负 ⇒ 422")
    void negativePriceIsRejected() {
        assertThatThrownBy(() -> service.createOptionRule(
                body("trigger_value", "加流苏", "operation", "三边", "customer_unit_price", "-1"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> assertThat(((BusinessException) thrown).getHttpStatus()).isEqualTo(422));
    }

    // ══════════════════ PG-053（issue #4616）：创建端点**通用化** —— craft / processing_item ══════════════════
    //
    // 用户裁定：「现在的问题是**没有入口往条件工序规则中添加新的工艺和加工项**」。
    // 改前 `createOptionRule` 把 `triggerKind("option")` **写死** ⇒ craft / processing_item 规则
    // 无法通过界面添加（库里现有 craft 10 条 + processing_item 3 条全是迁移种下的）⇒
    // 商家新增一个工艺/加工项后**无法**让它在订单里插/删工序 ⇒ 该订单**静默少工序**。
    //
    // 红证（注入式，实测）：① 把 `triggerKind` 写回常量 "option" ⇒
    // `craftRuleIsCreatedWithCraftTriggerKind` 红（断言 `trigger_kind='craft'`）；
    // ② 去掉「触发值必须在对应词表里」分支 ⇒ `craftTriggerValueOutsideVocabularyIsRejected` +
    // `processingItemTriggerValueOutsideCatalogIsRejected` 两条红（不再 422，且 insert 会被调用）；
    // ③ 去掉「对客单价只属于 option」分支 ⇒ `craftRuleWithCustomerPriceIsRejected` 红；
    // ④ 把「缺 trigger_kind ⇒ option」改成必填 ⇒ `missingTriggerKindStillDefaultsToOption` 红
    // （**反向护栏**：老调用方/老 bundle 行为一字不变）。

    /** 活跃工艺词表桩（craft 触发值的取值域）。 */
    private void stubCrafts(String... names) {
        List<com.migao.admin.entity.ProductionCraft> rows = new ArrayList<>();
        for (String name : names) {
            rows.add(com.migao.admin.entity.ProductionCraft.builder()
                    .id("pc-" + name).tenantId(TENANT).name(name).isDefault(false)
                    .status("active").deleted(0).build());
        }
        lenient().when(productionCraftMapper.selectList(any())).thenReturn(rows);
    }

    /** 加工项目录桩（processing_item 触发值的取值域；触发键 = 加工项名，**精确相等**）。 */
    private void stubProcessingItems(String... names) {
        List<com.migao.admin.entity.ProcessingItem> rows = new ArrayList<>();
        for (String name : names) {
            rows.add(com.migao.admin.entity.ProcessingItem.builder()
                    .id("pi-" + name).tenantId(TENANT).name(name).status("active").deleted(0).build());
        }
        lenient().when(processingItemMapper.selectList(any())).thenReturn(rows);
    }

    // ══════════════════ PG-053 / #4962：**部位维**（第 4 档 trigger_kind='position'）══════════════════
    //
    // 用户裁定（2026-09-21 逐字）：「如果有一些工序只能布帘有或者纱帘有，可以在适用条件上设置」
    // ⇒ 「什么时候」加第 4 维「部位」。
    // 病根（本单修复前）：部位限定被 #4937 / O2 整块退场 + 闭词表不含 `position`
    // ⇒ 界面上选得动、提交必 `23514 check_violation`（500）；写一个不在词表里的部位
    // 则会落一条**永不生效**的规则（黑洞）。
    //
    // 红证（注入式）：
    //   ① 把 `TRIGGER_KINDS` 里的 `"position"` 去掉 ⇒ `positionRuleIsCreatedWithPositionTriggerKind` 红；
    //   ② 去掉 `POSITION_LIMIT_VOCABULARY` 那一段校验 ⇒ `positionTriggerValueOutsideVocabularyIsRejected` 红
    //      （不再抛 422，且 insert 会被调用）；
    //   ③ 去掉「镜像进 `position` 列」那两行 ⇒ `positionRuleMirrorsTriggerValueIntoPositionColumn` 红
    //      （实例化侧的唯一判据是 `position` 列 ⇒ 规则永不生效）。

    @Test
    @DisplayName("PG-053 / #4962 建部位维规则：trigger_kind='position' + 值取自部位闭词表 + 镜像进 position 列")
    void positionRuleIsCreatedWithPositionTriggerKind() {
        Map<String, Object> result = service.createRouteRule(
                body("trigger_kind", "position", "trigger_value", "布帘", "operation", "三边",
                        "after_operation", "精裁"),
                TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getTriggerKind()).isEqualTo("position");
        assertThat(row.getTriggerValue()).isEqualTo("布帘");
        assertThat(row.getAfterOperation()).as("issue #9851：规则无锚点").isNull();
        assertThat(row.getPosition()).as("部位维触发必须**镜像**进 position 列（实例化侧的唯一判据）")
                .isEqualTo("布帘");
        assertThat(row.getCustomerUnitPrice()).as("部位维行不按套计价 ⇒ 对客单价必须为空").isNull();
        assertThat(result).containsEntry("trigger_kind", "position")
                .containsEntry("trigger_value", "布帘")
                .containsEntry("position", "布帘");
    }

    @Test
    @DisplayName("#10397 部位 `布料` 在全局部位词表里（路线模板仍要用），但条件规则写面拒绝它")
    void fabricPositionIsRetiredForRuleConditionsOnly() {
        assertThat(ProductionOperationQueryService.POSITION_LIMIT_VOCABULARY)
                .containsExactly("布帘", "纱帘", "帘头", "布料");
        assertThat(ProductionOperationQueryService.RULE_POSITION_VOCABULARY)
                .containsExactly("布帘", "纱帘", "帘头");
        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "position", "trigger_value", "布料", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").contains("position");
                    assertThat(e.getDetails().get(0).getMessage()).contains("布料").contains("退场");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 / #4962 部位值不在闭词表 ⇒ 422 逐条理由（点名全表），且**一个字节都不写**")
    void positionTriggerValueOutsideVocabularyIsRejected() {
        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "position", "trigger_value", "罗马帘", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").contains("trigger_value");
                    assertThat(e.getDetails().get(0).getMessage())
                            .as("可行动理由必须点名条件规则可用的部位全表（不含已退场的 布料）")
                            .contains("布帘").contains("纱帘").contains("帘头")
                            .doesNotContain("布料");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 / #4962 body 的 `position` 键同样过闭词表（craft 档也能限部位）")
    void explicitPositionKeyIsValidatedAgainstTheVocabulary() {
        stubCrafts("韩褶");
        Map<String, Object> ok = service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "韩褶", "position", "纱帘",
                        "operation", "三边"),
                TENANT);
        assertThat(ok).containsEntry("position", "纱帘");
        assertThat(inserted().getPosition()).isEqualTo("纱帘");

        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "韩褶", "position", "通用",
                        "operation", "三边"),
                TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> assertThat(((BusinessException) thrown).getDetails())
                        .extracting("field").contains("position"));
    }

    @Test
    @DisplayName("PG-053 / #4962 部位维规则的 `position` 与 `trigger_value` 不一致 ⇒ 422（不静默取其一）")
    void positionAndTriggerValueMismatchIsRejected() {
        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "position", "trigger_value", "布帘", "position", "纱帘",
                        "operation", "三边"),
                TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> assertThat(((BusinessException) thrown).getDetails())
                        .extracting("field").contains("position"));
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 / #4962 省略 / 空 `position` = **不限部位**（落 NULL，不落默认部位）")
    void blankPositionMeansUnlimited() {
        stubCrafts("韩褶");
        Map<String, Object> result = service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "韩褶", "operation", "三边"), TENANT);
        assertThat(inserted().getPosition()).as("省略 = 不限部位 ⇒ NULL").isNull();
        assertThat(result).containsEntry("position", null);
        assertThat(result).containsKey("position");
    }

    @Test
    @DisplayName("PG-053 建 craft 规则：trigger_kind='craft' 落库、触发值取自活跃工艺词表、无对客单价")
    void craftRuleIsCreatedWithCraftTriggerKind() {
        stubCrafts("罗马帘", "韩褶", "打孔");

        Map<String, Object> result = service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "罗马帘", "operation", "三边",
                        "after_operation", "精裁", "priority", "300"),
                TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getTriggerKind()).isEqualTo("craft");
        assertThat(row.getTriggerValue()).isEqualTo("罗马帘");
        assertThat(row.getAction()).isEqualTo("insert");
        assertThat(row.getOperation()).isEqualTo("三边");
        assertThat(row.getAfterOperation())
                .as("issue #9851：规则无锚点 ⇒ 旧 after_operation 不落库").isNull();
        assertThat(row.getPriority()).as("issue #9851：规则无优先级 ⇒ 旧 priority 不落库").isNull();
        assertThat(row.getCustomerUnitPrice()).as("craft 行不按套计价 ⇒ 对客单价必须为空").isNull();
        assertThat(result).containsEntry("trigger_kind", "craft")
                .containsEntry("trigger_value", "罗马帘")
                .containsEntry("action", "insert")
                .doesNotContainKeys("after_operation", "priority");
    }

    @Test
    @DisplayName("PG-053 建 processing_item 规则：trigger_kind='processing_item' 落库、触发值取自加工项目录")
    void processingItemRuleIsCreatedWithProcessingItemTriggerKind() {
        stubProcessingItems("花边", "扣环", "拼接");

        service.createRouteRule(
                body("trigger_kind", "processing_item", "trigger_value", "拼接", "operation", "三边"), TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getTriggerKind()).isEqualTo("processing_item");
        assertThat(row.getTriggerValue()).isEqualTo("拼接");
        assertThat(row.getCustomerUnitPrice()).isNull();
    }

    @Test
    @DisplayName("PG-053 缺 trigger_kind ⇒ **仍按 option 建**（反向护栏：老调用方/老 bundle 一字不变）")
    void missingTriggerKindStillDefaultsToOption() {
        service.createRouteRule(body("trigger_value", "加流苏", "operation", "三边"), TENANT);

        assertThat(inserted().getTriggerKind()).isEqualTo("option");
    }

    @Test
    @DisplayName("PG-053 触发值不在工艺词表 ⇒ 422 逐条理由，且**一个字节都不写**")
    void craftTriggerValueOutsideVocabularyIsRejected() {
        stubCrafts("韩褶", "打孔");

        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "罗马帘", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").containsExactly("trigger_value");
                    assertThat(e.getDetails().get(0).getMessage()).contains("已有的活跃工艺");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 触发值不在加工项目录 ⇒ 422 逐条理由（触发键精确相等，目录里没有就永不命中）")
    void processingItemTriggerValueOutsideCatalogIsRejected() {
        stubProcessingItems("花边", "扣环");

        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "processing_item", "trigger_value", "拼接", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").containsExactly("trigger_value");
                    assertThat(e.getDetails().get(0).getMessage()).contains("加工项目录");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 craft / 加工项带 customer_unit_price ⇒ 422（两套账不互读，不许放宽）")
    void craftRuleWithCustomerPriceIsRejected() {
        stubCrafts("罗马帘");

        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "罗马帘", "operation", "三边",
                        "customer_unit_price", "5.00"),
                TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").containsExactly("customer_unit_price");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 trigger_kind='shaped'（结构预留、无种子行）⇒ 422，不落一行没人消费的规则")
    void shapedTriggerKindIsRejected() {
        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "shaped", "trigger_value", "定型", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").containsExactly("trigger_kind");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-053 action='remove' ⇒ 落 remove 行（不再写死 insert）；旧锚点被忽略、不拒")
    void removeActionIsAcceptedAndAnchorIsIgnored() {
        stubCrafts("打孔");

        Map<String, Object> result = service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "打孔", "action", "remove",
                        "operation", "三边", "after_operation", "外帘打卷"),
                TENANT);
        assertThat(inserted().getAction()).isEqualTo("remove");
        assertThat(inserted().getAfterOperation())
                .as("issue #9851：remove 本就没有锚点，旧客户端多传的 after_operation 只能被忽略").isNull();
        assertThat(result).doesNotContainKeys("after_operation", "priority");
    }

    @Test
    @DisplayName("PG-053 多条违规**一次报全**（触发值 + 对客单价 + 目标工序三条同时给）")
    void allViolationsAreReportedAtOnce() {
        stubCrafts("韩褶");

        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "罗马帘", "operation", "不存在的工序",
                        "customer_unit_price", "5.00"),
                TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> assertThat(((BusinessException) thrown).getDetails())
                        .extracting("field")
                        .containsExactly("trigger_value", "customer_unit_price", "operation"));
    }

    @Test
    @DisplayName("PG-053 同一条 craft 规则重复 ⇒ 409（唯一键按 kind + 触发值 + 动作 + 目标工序）")
    void duplicateCraftRuleIsConflict() {
        stubCrafts("罗马帘");
        List<ProductionRouteRule> rows = new ArrayList<>();
        rows.add(ProductionRouteRule.builder().id("rr-craft-1").tenantId(TENANT).triggerKind("craft")
                .triggerValue("罗马帘").action("insert").operation("三边").priority(300)
                .status("active").createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now())
                .deleted(0).build());
        lenient().when(productionRouteRuleMapper.selectList(any())).thenReturn(rows);

        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "罗马帘", "operation", "三边"), TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(409);
                    assertThat(e.getMessage()).contains("已存在");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    // ══════════ PG-100 / #10251：新模型（一道工序一个身份）下的可解析性判据 ══════════
    //
    // 沿革：#6428（#8507）曾在写面按「逻辑名 × 部位 → 旧变体名」严格判可解析性 —— 因为当时
    // 实例化按部位取旧变体名，缺变体的部位会整单 fail-closed（#6420）。
    // P1b（#10181）后工序单价页已切到工序定义真值源（一道逻辑工序一行、无部位变体），
    // 旧 `production_operations` 只是执行侧兼容镜像：像「接高」只有 `接高-布` 一个历史镜像行，
    // 定义表里却有「接高」。
    // ⇒ 新口径（issue #10251）：写面与实例化侧改用**兼容名解析** `compatibleVariantNameOf` ——
    // 先按部位取旧变体，取不到时只要该逻辑工序在库里有任一库行就取确定性代表（布帘优先）。
    // 旧严格解析 `variantNameOf` 保留给依赖「部位敏感」语义的存量判据。

    @Test
    @DisplayName("PG-100 / #10251 规则限定「纱帘」、工序只有布帘库行 ⇒ 照常落库（兼容名解析回退到 花边-布）")
    void positionLimitedRuleWithClothOnlyOperationIsAccepted() {
        Map<String, Object> result = service.createOptionRule(
                body("trigger_value", "加花边", "operation", "花边", "position", "纱帘"), TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getOperation()).isEqualTo("花边");
        assertThat(row.getPosition()).isEqualTo("纱帘");
        assertThat(result).containsEntry("operation", "花边").containsEntry("position", "纱帘");
        Map<String, Map<String, Object>> catalog = queryService.operationsByName(TENANT);
        assertThat(queryService.compatibleVariantNameOf("花边", "纱帘", catalog))
                .as("执行侧快照名 = 该逻辑工序在库里唯一的库行（兼容镜像）")
                .isEqualTo("花边-布");
    }

    @Test
    @DisplayName("PG-100 / #10251 **不限部位**的规则把「花边」用到纱帘 ⇒ 照常落库（不再按旧变体缺失拦保存）")
    void unlimitedRuleOnClothOnlyOperationIsAccepted() {
        Map<String, Object> result = service.createOptionRule(
                body("trigger_value", "加花边", "operation", "花边"), TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getOperation()).isEqualTo("花边");
        assertThat(row.getPosition()).as("不限部位 = null（不静默改写部位限定）").isNull();
        assertThat(result).containsEntry("position", null);
        Map<String, Map<String, Object>> catalog = queryService.operationsByName(TENANT);
        for (String position : List.of("布帘", "纱帘", "帘头", "布料")) {
            assertThat(queryService.compatibleVariantNameOf("花边", position, catalog))
                    .as("兼容名解析在「%s」上都能取到代表库行（执行侧不再整单 fail-closed）", position)
                    .isEqualTo("花边-布");
        }
    }

    @Test
    @DisplayName("PG-100 / #10251 用户报障：加工项「接高」→ 插「接高」（工序只有 接高-布 库行）⇒ 保存成功")
    void joinHeightProcessingItemConditionIsAccepted() {
        lenient().when(productionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-1", "三边"), op("op-2", "精裁-布"), op("op-3", "外帘打卷"),
                op("op-4", "花边-布"), op("op-5", "接高-布")));
        stubProcessingItems("接高");

        Map<String, Object> result = service.createRouteRule(
                body("trigger_kind", "processing_item", "trigger_value", "接高",
                        "action", "insert", "operation", "接高"), TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getTriggerKind()).isEqualTo("processing_item");
        assertThat(row.getTriggerValue()).isEqualTo("接高");
        assertThat(row.getAction()).isEqualTo("insert");
        assertThat(row.getOperation()).isEqualTo("接高");
        assertThat(row.getPosition()).isNull();
        assertThat(result).containsEntry("trigger_value", "接高").containsEntry("operation", "接高");
    }

    @Test
    @DisplayName("PG-100 / #10251 负控：限定到**有该变体**的部位（布帘）⇒ 照常落库（兼容解析不改变既有结果）")
    void positionLimitedRuleWithVariantIsAccepted() {
        Map<String, Object> result = service.createOptionRule(
                body("trigger_value", "加花边", "operation", "花边", "position", "布帘"), TENANT);

        ProductionRouteRule row = inserted();
        assertThat(row.getOperation()).isEqualTo("花边");
        assertThat(row.getPosition()).isEqualTo("布帘");
        assertThat(result).containsEntry("operation", "花边").containsEntry("position", "布帘");
    }

    @Test
    @DisplayName("PG-100 / #10251 帘头格走**显式帘头条目**（花边 × 帘头 → 花边-布）⇒ 限定帘头同样落库")
    void headPositionResolvesThroughTheExplicitHeadEntry() {
        service.createOptionRule(
                body("trigger_value", "加花边", "operation", "花边", "position", "帘头"), TENANT);

        assertThat(inserted().getPosition()).isEqualTo("帘头");
    }

    @Test
    @DisplayName("PG-100 / #10251 边界：部位无关的裸名行（外帘打卷）在任何部位都解析得到 ⇒ 不限部位照常落库")
    void bareOperationResolvesOnEveryPosition() {
        service.createOptionRule(body("trigger_value", "加流苏", "operation", "外帘打卷"), TENANT);

        assertThat(inserted().getOperation()).isEqualTo("外帘打卷");
        assertThat(inserted().getPosition()).isNull();
    }

    @Test
    @DisplayName("PG-100 / #10251 边界：action='remove' **不做变体解析**（只按逻辑名从序列删）⇒ 不判部位")
    void removeRuleIsNotJudgedByPositionResolution() {
        stubCrafts("打孔");
        service.createRouteRule(
                body("trigger_kind", "craft", "trigger_value", "打孔", "action", "remove",
                        "operation", "花边", "position", "纱帘"),
                TENANT);

        assertThat(inserted().getAction()).isEqualTo("remove");
        assertThat(inserted().getOperation()).isEqualTo("花边");
    }

    @Test
    @DisplayName("PG-100 / #10251 非 sales_form 的不限部位规则（花边只有布帘库行）⇒ 照常落库")
    void nonSalesFormRuleIsAcceptedWithCompatResolution() {
        service.createOptionRule(body("trigger_value", "加花边", "operation", "花边"), TENANT);

        assertThat(inserted().getOperation()).isEqualTo("花边");
        assertThat(inserted().getPosition()).isNull();
    }

    @Test
    @DisplayName("#10397 sales_form 触发已退场 ⇒ 写面 422 且不落库")
    void salesFormRuleIsRejectedAsRetired() {
        assertThatThrownBy(() -> service.createRouteRule(
                body("trigger_kind", "sales_form", "trigger_value", "full_roll", "operation", "花边"),
                TENANT))
                .isInstanceOf(BusinessException.class)
                .satisfies(thrown -> {
                    BusinessException e = (BusinessException) thrown;
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                    assertThat(e.getDetails()).extracting("field").contains("trigger_kind");
                    assertThat(e.getDetails().get(0).getMessage())
                            .contains("售卖方式").contains("退场");
                });
        verify(productionRouteRuleMapper, never()).insert(any(ProductionRouteRule.class));
    }

    @Test
    @DisplayName("PG-100 / #10251 判别力自证：严格解析仍部位敏感；兼容解析先取部位变体、缺时才回退代表")
    void compatibleResolutionPrefersPositionVariantThenFallsBackToRepresentative() {
        Map<String, Map<String, Object>> catalog = queryService.operationsByName(TENANT);
        // 严格解析（旧语义）：有布帘库行 ⇒ 解析得到；纱帘没有 花边-纱 ⇒ 必须为 null
        assertThat(queryService.variantNameOf("花边", "布帘", catalog)).isEqualTo("花边-布");
        assertThat(queryService.variantNameOf("花边", "帘头", catalog)).isEqualTo("花边-布");
        assertThat(queryService.variantNameOf("花边", "纱帘", catalog)).isNull();
        // 兼容解析（写面 + 实例化侧）：缺部位变体时回退到同一逻辑工序的代表库行
        assertThat(queryService.compatibleVariantNameOf("花边", "纱帘", catalog)).isEqualTo("花边-布");
        // 有部位变体时优先取部位变体（不让兼容回退覆盖既有结果）—— 用登记过的 精裁-布 / 精裁-纱 判
        Map<String, Map<String, Object>> both = new LinkedHashMap<>(catalog);
        both.put("精裁-纱", Map.of());
        assertThat(queryService.compatibleVariantNameOf("精裁", "纱帘", both)).isEqualTo("精裁-纱");
        assertThat(queryService.compatibleVariantNameOf("精裁", "布帘", both)).isEqualTo("精裁-布");
        // 部位无关的裸名行在任何部位都解析得到
        assertThat(queryService.compatibleVariantNameOf("外帘打卷", "布帘", catalog)).isEqualTo("外帘打卷");
        assertThat(queryService.compatibleVariantNameOf("外帘打卷", "纱帘", catalog)).isEqualTo("外帘打卷");
        assertThat(queryService.compatibleVariantNameOf("外帘打卷", "帘头", catalog)).isEqualTo("外帘打卷");
        // 库里完全没有该逻辑工序的任何库行 ⇒ 不发明名字
        assertThat(queryService.compatibleVariantNameOf("不存在的工序", "纱帘", catalog)).isNull();
    }

}
