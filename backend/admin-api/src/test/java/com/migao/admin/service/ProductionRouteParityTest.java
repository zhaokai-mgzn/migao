// case_ids: PG-018, PG-035, PG-091
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOperationPosition;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.entity.ProductionRouteTemplate;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import com.migao.admin.mapper.ProductionOperationPositionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import com.migao.admin.mapper.ProductionRouteSignalMapper;
import com.migao.admin.mapper.ProductionRouteTemplateMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

/**
 * **实例化逐字一致**（P2b 的承重判据，issue #4459 验收判据 1）—— **去部位化后的新基线**。
 *
 * <h2>🔴 本类在 issue #4937 换过基线（照实登记）</h2>
 * <p><b>旧基线随用户 2026-09-21 裁定退休</b>：母单 #4936 用户原话「这个必须要改，我们移除了
 * 部位的设计，<b>不计成本的改</b>」⇒ issue #4937 把「部位」从取价、取路、筛选、配置里全部移除。
 * 三条旧判据因此退休并换基线：</p>
 * <table border="1">
 *   <caption>退休 → 换基线</caption>
 *   <tr><th>旧</th><th>新</th></tr>
 *   <tr>
 *     <td>{@code allNineCombinationsRebuildTheLegacyRoutesVerbatim} + {@code
 *         instantiationSequenceIsUnchangedForTheCanonicalRuleConfig}：与**旧 9 条展开路线**
 *         （{@code routing.py::ROUTINGS}）逐字相等</td>
 *     <td>{@link #allNineCombinationsMatchTheDepositionedSnapshot()}：与<b>去部位化后重新冻结</b>
 *         的 9 条组合序列（{@link RoutingModelFixture#DEPOSITIONED_ROUTINGS}）逐字相等</td>
 *   </tr>
 *   <tr>
 *     <td>{@code skippingApplicabilityFilterWouldLeakClothOnlyOperationsIntoSheerRoute}：
 *         「别去掉 applicable 过滤」的注入式守卫</td>
 *     <td>{@link #sheerAndClothOrdersHaveTheSameOperationSet()}：纱帘单与布帘单的
 *         <b>工序集完全一致</b>（只因变体名不同）—— 这正是去掉过滤后的新语义</td>
 *   </tr>
 * </table>
 *
 * <h2>为什么「逐字冻结」仍然是必须的</h2>
 * 拿生产代码的输出与生产代码自己比是自证（永远绿）。本类喂的是**规范种子**
 * （价目矩阵 + 23 条规则 + 主线 + 工序库行，全部与 V71/V72/V79 迁移同源；原 26 条 = 工艺变体 10 +
 * 特殊选项 16，其中 `craft='四爪钩'` 的 3 条随 issue #4365 退场 ⇒ 工艺变体 7），
 * 断言的是**冻结序列** ⇒ 任一环节漂移（规则 priority 错序 / 锚点归一漏了 / 变体名解析错 /
 * 规则里又冒出 `position` 筛选）都变红。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("P2b 实例化逐字一致（去部位化新基线）：9 个 (帘种,工艺) 组合 = 冻结快照")
class ProductionRouteParityTest {

    private static final Long TENANT = 1L;

    @Mock
    private ProcessingOrderMapper processingOrderMapper;
    @Mock
    private OrderMapper orderMapper;
    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private ProcessingItemMapper processingItemMapper;
    @Mock
    private OrderService orderService;
    @Mock
    private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock
    private ProductionWorkLogMapper workLogMapper;
    @Mock
    private ClientRequestIdService clientRequestIdService;
    @Mock
    private ProductionOperationQtyClient productionOperationQtyClient;
    @Mock
    private ProductionOperationMapper productionOperationMapper;
    @Mock
    private ProductionRouteTemplateMapper productionRouteTemplateMapper;
    @Mock
    private ProductionRouteRuleMapper productionRouteRuleMapper;
    @Mock
    private ProductionOperationPositionMapper productionOperationPositionMapper;
    @Mock
    private ProductionCraftMapper productionCraftMapper;
    @Mock
    private ProductionRouteSignalMapper productionRouteSignalMapper;

    private ProcessingOrderService service;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(TENANT);
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);

        // ── 规范种子（与 V71/V72/V79 迁移逐行同值；#7523 追加布料路线 + 出库 + 售卖方式规则）──
        when(productionRouteTemplateMapper.selectList(any())).thenReturn(List.of(
                RoutingModelFixture.defaultTemplateAllPositions(TENANT), fabricTemplate()));
        List<ProductionRouteRule> rules = new ArrayList<>(
                RoutingModelFixture.rulesWithFactors(TENANT));
        rules.add(salesFormRule("rr-sf-270", "insert", "出库", "裁剪", 270));
        rules.add(salesFormRule("rr-sf-280", "remove", "裁剪", null, 280));
        when(productionRouteRuleMapper.selectList(any())).thenReturn(rules);
        when(productionOperationPositionMapper.selectList(any())).thenReturn(
                RoutingModelFixture.canonicalPositions84(TENANT));
        when(productionCraftMapper.selectList(any())).thenReturn(List.of(
                RoutingModelFixture.defaultCraft(TENANT, "韩褶")));
        List<ProductionOperation> operations = new ArrayList<>(
                RoutingModelFixture.operationEntities(TENANT));
        operations.add(ProductionOperation.builder()
                .id("op-outbound").tenantId(TENANT).name("出库").groupName("后道")
                .position(null).scope("position").unit("卷")
                .unitPrice(java.math.BigDecimal.ZERO)
                .isMustFinish(false).isStartMarker(false).sortOrder(42)
                .status("active").source("占位待确认").deleted(0).build());
        when(productionOperationMapper.selectList(any())).thenReturn(operations);

        ProductionOperationQueryService queryService = new ProductionOperationQueryService(
                productionOperationMapper, productionRouteTemplateMapper, productionRouteRuleMapper,
                productionOperationPositionMapper, productionCraftMapper, productionRouteSignalMapper);
        service = new ProcessingOrderService(
                processingOrderMapper, orderMapper, orderItemMapper, processingItemMapper,
                orderService, new ObjectMapper(),
                new ProductionService(processingOrderMapper, positionOperationMapper, workLogMapper,
                        orderMapper, orderItemMapper, clientRequestIdService),
                queryService, productionOperationQtyClient);

        lenient().when(productionOperationQtyClient.resolve(any())).thenAnswer(inv -> {
            List<Map<String, Object>> request = inv.getArgument(0);
            List<ProductionOperationQtyClient.PositionQty> resolved = new ArrayList<>();
            for (Map<String, Object> position : request) {
                Map<String, BigDecimal> qty = new LinkedHashMap<>();
                Map<String, String> source = new LinkedHashMap<>();
                Map<String, Object> calc = (Map<String, Object>) position.get("calc_info");
                for (Object raw : (List<?>) position.get("operations")) {
                    String name = String.valueOf(raw);
                    if ("出库".equals(name) && calc != null && calc.get("roll_count") != null) {
                        // 整卷出库（issue #7523）：应做数量 = 订单行卷数
                        qty.put(name, new BigDecimal(String.valueOf(calc.get("roll_count"))));
                        source.put(name, "roll_count");
                    } else {
                        qty.put(name, BigDecimal.ONE);
                        source.put(name, "fallback");
                    }
                }
                resolved.add(new ProductionOperationQtyClient.PositionQty(
                        (String) position.get("position_name"), qty, source));
            }
            return resolved;
        });
        Order order = Order.builder().id("order-001").tenantId(TENANT)
                .orderNo("ORD-20260919-0001").status("confirmed")
                .customerName("张三").customerPhone("13800138000").build();
        when(orderMapper.selectById("order-001")).thenReturn(order);
        when(processingOrderMapper.selectActiveByOrderId("order-001", TENANT)).thenReturn(null);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    /**
     * 🔴 **新基线**（issue #4937）：9 个 `(帘种, 工艺)` 组合的实例序列 = **去部位化后的冻结快照**。
     *
     * <p>⚠️ **旧基线退休**：本测试原为
     * {@code allNineCombinationsRebuildTheLegacyRoutesVerbatim}，断言的是「与**旧 9 条展开路线**
     * （{@code routing.py::ROUTINGS}）逐字相等」。用户 2026-09-21 裁定（母单 #4936）
     * 「我们移除了部位的设计，不计成本的改」⇒ 该判据的**前提**（旧结构是正确性的标尺）
     * 不再成立 ⇒ 换成去部位化后的新模型冻结快照。</p>
     */
    @Test
    @DisplayName("新基线（#4937）：9/9 逐字一致 = 去部位化后的冻结快照")
    void allNineCombinationsMatchTheDepositionedSnapshot() {
        assertThat(RoutingModelFixture.DEPOSITIONED_ROUTINGS.length)
                .as("新基线有 9 个 (帘种, 工艺) 组合").isEqualTo(9);

        List<String> failures = new ArrayList<>();
        for (String[] expected : RoutingModelFixture.DEPOSITIONED_ROUTINGS) {
            String position = expected[0];
            String craft = expected[1];
            List<String> frozen = List.of(expected[2].split(","));

            List<String> actual = instantiate(position, craft);
            // issue #9851：路线是无序工序集合 ⇒ 按集合/成员比对（顺序不承重）；重复仍必须为 0
            if (!actual.containsAll(frozen) || !frozen.containsAll(actual)
                    || actual.size() != frozen.size()) {
                failures.add(position + "×" + craft + "\n  期望(集合): " + frozen + "\n  实际: " + actual);
            }
            if (new java.util.HashSet<>(actual).size() != actual.size()) {
                failures.add(position + "×" + craft + "\n  工序集合出现重复: " + actual);
            }
        }
        assertThat(failures)
                .as("实例化必须与新基线**集合一致**（任一漂移 = 少工序/多工序/重复工序；顺序无业务语义）")
                .isEmpty();
    }

    /** 用显式 (帘种, 工艺) 的订单跑一次派生，返回实例的工序名序列。 */
    private List<String> instantiate(String position, String craft) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("colorName", "米白");
        info.put("sellingMethod", "散剪");
        info.put("processingItems", List.of(Map.of("id", "p-1", "name", "工序甲",
                "unitPrice", 3.0, "quantity", 2, "unit", "米")));
        OrderItem item = OrderItem.builder()
                .id("item-1").tenantId(TENANT).orderId("order-001")
                .productName("遮光成品X").quantity(BigDecimal.valueOf(2))
                .width(new BigDecimal("2.5")).height(new BigDecimal("2.8"))
                .curtainType(position).craft(craft)
                .processingInfo(info)
                .build();
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item));

        List<Map<String, Object>> payload = service.derivePositionPayload("order-001", TENANT);
        List<String> names = new ArrayList<>();
        for (Map<String, Object> p : payload) {
            for (Object raw : (List<?>) p.get("operations")) {
                names.add(String.valueOf(((Map<?, ?>) raw).get("operation")));
            }
        }
        return names;
    }

    /**
     * 🔴 **本单的核心判据**（issue #4962，取代 {@code sheerAndClothOrdersHaveTheSameOperationSet}）。
     *
     * <p><b>旧判据</b>（#4937 基线）：「纱帘单与布帘单的工序集**完全一致**」—— 它成立的**唯一理由**是
     * 「规则级 `position` 也被退场了」。用户 2026-09-21 追问后的裁定
     * 「**如果有一些工序只能布帘有或者纱帘有，可以在适用条件上设置**」把该维**加回**
     * ⇒ 旧判据的前提消失，**改判**（不是删除、不是放宽）。</p>
     *
     * <p><b>新判据</b>：分叉面**只有**带 `position` 的规则 —— 23 条种子行里恰好一条
     * （`韩褶 → insert 上车布`，`position='布帘'`）：
     * <ul>
     *   <li>布帘×韩褶 ⇒ <b>有</b> `上车布-布`（限定的部位 = 当前部位）；</li>
     *   <li>纱帘×韩褶 ⇒ <b>没有</b> `上车布-纱`（限定的部位 ≠ 当前部位）；</li>
     *   <li>反向护栏：`打孔 → insert 打孔`（`position` 为空 = **不限部位**）⇒ 两个帘种**都**有
     *       —— 判据不得把「空值」也一起筛掉（那会静默少工序）。
     *       ⚠️ 这一格原用 `四爪钩 → insert 上车布`（同样 `position` 为空）；该规则随 **issue #4365**
     *       （用户裁定 2026-09-27「移除四爪钩这个场景」，存量库由
     *       `V135__retire_craft_sig_hook.sql` 软删）退场 ⇒ 换成**仍然存在**的同类规则，
     *       **判据强度不变**（仍是「空 position 的规则对所有帘种生效」）。</li>
     * </ul>
     * <b>守卫强度只升不降</b>：旧判据只覆盖 `韩褶/打孔/穿杆` 三个工艺的「相等」（原第四个 `四爪钩`
     * 那格随 #4365 退场 —— 它本来也不是工艺），
     * 新判据额外覆盖「**必须不等**的那一格」（部位限定真的在筛）与「空值不筛」的反向护栏。</p>
     */
    @Test
    @DisplayName("新判据（#4962）：带 position 的规则只在**逐字匹配**的部位生效；空 position = 不限")
    void positionLimitedRuleFiresOnlyOnItsOwnPosition() {
        // ① 限定的部位 = 布帘 ⇒ 布帘×韩褶 必须有「上车布」
        assertThat(instantiate("布帘", "韩褶"))
                .as("布帘×韩褶 少了部位限定规则插入的 `上车布-布` ⇒ 规则对**该生效的部位**没生效")
                .contains("上车布-布");
        // ② 部位限定 ≠ 纱帘 ⇒ 纱帘×韩褶 **不得**有「上车布」
        //    （改前实测就是这一形态：筛选不存在 ⇒ 规则对所有部位都生效）
        assertThat(instantiate("纱帘", "韩褶"))
                .as("纱帘×韩褶 带上了 `上车布-纱` ⇒ 部位限定没生效（筛选不存在 ⇒ 规则对所有部位都生效）")
                .doesNotContain("上车布-纱");
        // ③ 反向护栏：`position` 为空 = 不限部位 ⇒ 那条不限部位的规则（打孔 → insert 打孔）两处都生效。
        //    ⚠️ 这一格原用 `四爪钩 → insert 上车布`（同为「position 为空」的规则）；该规则随 issue #4365
        //    退场（四爪钩是加工项/配件、不是工艺；存量库由 V135__retire_craft_sig_hook.sql 软删）
        //    ⇒ 换成**仍然存在**的同类规则，**判据强度不变**：实现若把「空 position」也一起筛掉，
        //    两个帘种都会静默少一道 `打孔`。
        for (String curtainType : List.of("布帘", "纱帘")) {
            assertThat(instantiate(curtainType, "打孔"))
                    .as(curtainType + "×打孔 少了 `打孔`（那条规则的 position 为空 = 不限部位）"
                            + " ⇒ 判据把空值也一起筛掉了")
                    .anyMatch(name -> name.startsWith("打孔"));
        }
        // ④ 分叉面**只有**部位限定那一条：其余工艺在两个帘种上逻辑序列逐字相同（#4937 不回退）
        for (String craft : List.of("打孔", "穿杆")) {
            List<String> clothLogical = instantiate("布帘", craft).stream()
                    .map(RoutingModelFixture::logicalName).toList();
            List<String> sheerLogical = instantiate("纱帘", craft).stream()
                    .map(RoutingModelFixture::logicalName).toList();
            assertThat(sheerLogical)
                    .as("工艺 `" + craft + "` 在不同帘种上分叉 ⇒ 部位在**别处**也参与了取路：\n"
                            + "  布帘 = " + clothLogical + "\n  纱帘 = " + sheerLogical)
                    .isEqualTo(clothLogical);
        }
    }

    /**
     * **注入法自证**（本判据的红证）：把那条规则的 `position` 抹成 `null`（= 不限部位）
     * ⇒ 纱帘×韩褶 **立刻**多出 `上车布-纱`（证明上面那条断言真的在测「部位限定」，不是恒真）。
     */
    @Test
    @DisplayName("注入法自证（#4962）：抹掉 position ⇒ 纱帘×韩褶 多出 上车布（判据有判别力）")
    void droppingThePositionLimitLeaksClothOnlyOperationsIntoSheerRoute() {
        List<ProductionRouteRule> dropped = new ArrayList<>();
        for (ProductionRouteRule rule : RoutingModelFixture.rulesWithFactors(TENANT)) {
            dropped.add(ProductionRouteRule.builder()
                    .id(rule.getId()).tenantId(rule.getTenantId())
                    .triggerKind(rule.getTriggerKind()).triggerValue(rule.getTriggerValue())
                    .position(null)   // 注入：部位限定全体退场（= #4937 之后的形态）
                    .action(rule.getAction())
                    .operation(rule.getOperation()).afterOperation(rule.getAfterOperation())
                    .priority(rule.getPriority()).factor(rule.getFactor())
                    .status(rule.getStatus()).deleted(rule.getDeleted())
                    .build());
        }
        when(productionRouteRuleMapper.selectList(any())).thenReturn(dropped);

        List<String> leaked = instantiate("纱帘", "韩褶");
        assertThat(leaked)
                .as("抹掉 `position` 后纱帘×韩褶 仍没有 `上车布-纱` ⇒ 注入没生效，"
                        + "`positionLimitedRuleFiresOnlyOnItsOwnPosition` 可能是空断言")
                .contains("上车布-纱");
        List<String> baseline = List.of(RoutingModelFixture.DEPOSITIONED_ROUTINGS[4][2].split(","));
        assertThat(new java.util.HashSet<>(leaked))
                .as("注入后与冻结基线集合相同 ⇒ 冻结基线本身没把「多一道」判出来")
                .isNotEqualTo(new java.util.HashSet<>(baseline));
    }

    /**
     * **issue #9851 判据**：规则之间**没有优先级/锚点** ⇒
     * ① 把规则查询顺序整个反转、② 把历史 priority 与 after_operation 全部改成互相矛盾的值，
     * 实例化产出的工序**集合**必须与冻结基线一致（规则顺序无关；历史列被忽略）。
     */
    @Test
    @DisplayName("issue #9851：规则顺序反转 + 历史 priority/after_operation 乱填 ⇒ 工序集合不变")
    void ruleOrderAndLegacyPriorityDoNotChangeTheOperationSet() {
        List<ProductionRouteRule> rules = new ArrayList<>();
        int priority = 1;
        for (ProductionRouteRule rule : RoutingModelFixture.rulesWithFactors(TENANT)) {
            rules.add(ProductionRouteRule.builder()
                    .id(rule.getId()).tenantId(rule.getTenantId())
                    .triggerKind(rule.getTriggerKind()).triggerValue(rule.getTriggerValue())
                    .position(rule.getPosition()).action(rule.getAction())
                    .operation(rule.getOperation())
                    // 注入：历史锚点全改成不存在的工序、优先级倒序（越靠前的值越大）
                    .afterOperation("不存在的锚点")
                    .priority(priority++)
                    .factor(rule.getFactor()).status(rule.getStatus()).deleted(rule.getDeleted())
                    .build());
        }
        java.util.Collections.reverse(rules);
        when(productionRouteRuleMapper.selectList(any())).thenReturn(rules);

        for (String[] expected : RoutingModelFixture.DEPOSITIONED_ROUTINGS) {
            List<String> actual = instantiate(expected[0], expected[1]);
            List<String> frozen = List.of(expected[2].split(","));
            assertThat(new java.util.HashSet<>(actual))
                    .as(expected[0] + "×" + expected[1] + "：规则顺序/旧 priority/旧锚点不得改变工序集合")
                    .isEqualTo(new java.util.HashSet<>(frozen));
            assertThat(actual).doesNotHaveDuplicates();
        }
    }

    /**
     * **issue #9851 判据**：同一工序同时被 `insert` 与 `remove` 规则命中 ⇒ **insert 胜**，
     * 且与规则顺序 / 历史 priority 无关（集合先移除、再加入 insert）。
     */
    @Test
    @DisplayName("issue #9851：同一工序同时 insert + remove ⇒ insert 胜（两种规则顺序都成立）")
    void insertWinsOverRemoveRegardlessOfRuleOrder() {
        for (boolean removeFirst : new boolean[]{true, false}) {
            List<ProductionRouteRule> rules =
                    new ArrayList<>(RoutingModelFixture.rulesWithFactors(TENANT));
            ProductionRouteRule insert = ProductionRouteRule.builder()
                    .id("rr-conflict-insert").tenantId(TENANT)
                    .triggerKind("craft").triggerValue("韩褶").position(null)
                    .action("insert").operation("定型")
                    .priority(removeFirst ? 999 : 1).status("active").deleted(0).build();
            ProductionRouteRule remove = ProductionRouteRule.builder()
                    .id("rr-conflict-remove").tenantId(TENANT)
                    .triggerKind("craft").triggerValue("韩褶").position(null)
                    .action("remove").operation("定型")
                    .priority(removeFirst ? 1 : 999).status("active").deleted(0).build();
            if (removeFirst) {
                rules.add(remove);
                rules.add(insert);
            } else {
                rules.add(insert);
                rules.add(remove);
            }
            when(productionRouteRuleMapper.selectList(any())).thenReturn(rules);

            List<String> actual = instantiate("布帘", "韩褶");
            assertThat(actual.stream().filter("定型-布"::equals).count())
                    .as("removeFirst=%s：同工序同时被 insert/remove 命中 ⇒ insert 胜，且只出现一次",
                            removeFirst)
                    .isEqualTo(1);
            assertThat(actual).doesNotHaveDuplicates();
        }
    }

    /**
     * **回归锁（issue #4650 阶段 1）**：同一套规则配置下，实例化产出的工序序列**逐项不变**。
     *
     * <p>这里喂的是**更全**的规范种子（26 条 craft/option + 系数档 + 3 条加工项触发规则），
     * 而 {@link #allNineCombinationsMatchTheDepositionedSnapshot()} 喂的是 {@code rulesWithFactors}。</p>
     */
    @Test
    @DisplayName("回归锁（#4650 阶段 1）：更全的规则配置下，序列仍等于冻结快照")
    void instantiationSequenceIsUnchangedForTheCanonicalRuleConfig() {
        when(productionRouteRuleMapper.selectList(any())).thenReturn(
                RoutingModelFixture.rulesWithProcessingItems(TENANT));

        List<String> failures = new ArrayList<>();
        for (String[] expected : RoutingModelFixture.DEPOSITIONED_ROUTINGS) {
            List<String> frozen = List.of(expected[2].split(","));
            List<String> actual = instantiate(expected[0], expected[1]);
            if (!actual.containsAll(frozen) || !frozen.containsAll(actual)
                    || actual.size() != frozen.size()) {
                failures.add(expected[0] + "×" + expected[1] + "\n  期望(集合): " + frozen
                        + "\n  实际: " + actual);
            }
        }
        assertThat(failures)
                .as("规则载体的扩增**不得**改动实例化工序集合（少/多/重复都红；顺序无业务语义）")
                .isEmpty();
    }

    /**
     * 🔴 **本单的核心判据之二**（issue #4962，取代 {@code rulePositionNoLongerFiltersAnything}）。
     *
     * <p><b>旧判据</b>（#4937 基线）：给每条规则注入 `position='帘头'` ⇒ 序列**一字不变**
     * （「筛选已退场」）。用户 2026-09-21 追问后的裁定把该维**加回** ⇒ 旧判据的前提消失，**改判**。</p>
     *
     * <p><b>新判据</b>：注入 `position='帘头'` ⇒ 布帘×韩褶 的序列**当场变**（`上车布` 被筛掉）
     * —— 这正是「规则级 `position` 重新承重」的可执行定义；且与**该部位自己**的序列一致
     * （帘头×韩褶 也带 `position='帘头'` 的规则）。</p>
     */
    @Test
    @DisplayName("新判据（#4962）：规则的 position 重新承重（注入 '帘头' ⇒ 布帘序列当场变）")
    void rulePositionFiltersAgain() {
        List<ProductionRouteRule> withPosition = new ArrayList<>();
        for (ProductionRouteRule rule : RoutingModelFixture.rulesWithFactors(TENANT)) {
            withPosition.add(ProductionRouteRule.builder()
                    .id(rule.getId()).tenantId(rule.getTenantId())
                    .triggerKind(rule.getTriggerKind()).triggerValue(rule.getTriggerValue())
                    // 注入：把**所有**规则的 position 改成 `帘头`（含原本 null 的与原本 布帘 的那条）
                    .position("帘头").action(rule.getAction())
                    .operation(rule.getOperation()).afterOperation(rule.getAfterOperation())
                    .priority(rule.getPriority()).factor(rule.getFactor())
                    .status(rule.getStatus()).deleted(rule.getDeleted())
                    .build());
        }
        when(productionRouteRuleMapper.selectList(any())).thenReturn(withPosition);

        List<String> cloth = instantiate("布帘", "韩褶");
        List<String> frozen = List.of(RoutingModelFixture.DEPOSITIONED_ROUTINGS[0][2].split(","));
        assertThat(new java.util.HashSet<>(cloth))
                .as("全部改成 `position='帘头'` 后布帘工序集合没变 ⇒ 规则的 `position` **没有**在筛选"
                        + "（#4962 未落地）\n  实测 = " + cloth)
                .isNotEqualTo(new java.util.HashSet<>(frozen));
        assertThat(cloth)
                .as("布帘序列仍带 `上车布-布` ⇒ 部位限定没生效")
                .doesNotContain("上车布-布");
        assertThat(cloth.stream().map(RoutingModelFixture::logicalName).toList())
                .as("注入后布帘×韩褶 的序列应等于「无 上车布」的 10 道（部位不匹配 ⇒ 规则被筛掉）")
                .doesNotContain("上车布");
    }

    // ══════════════════ 整卷布料单：出库独立工序（issue #7523，用户裁定 2026-10-23）══════════════════

    /** 布料路线模板（V186 终态）：主线 `裁剪 → 打包`；整卷的 `出库` 由 sales_form 规则插入。 */
    private static ProductionRouteTemplate fabricTemplate() {
        return ProductionRouteTemplate.builder()
                .id("rt-fabric").tenantId(TENANT).name("布料工序路线").isDefault(false)
                .positions(List.of("布料")).mainline(List.of("裁剪", "打包"))
                .status("active").deleted(0).build();
    }

    /** 售卖方式规则（V186 的两条终态）：`full_roll` ⇒ insert 出库 after 裁剪 → remove 裁剪。 */
    private static ProductionRouteRule salesFormRule(String id, String action, String operation,
                                                     String after, int priority) {
        return ProductionRouteRule.builder()
                .id(id).tenantId(TENANT).triggerKind("sales_form").triggerValue("full_roll")
                .position(null).action(action).operation(operation).afterOperation(after)
                .priority(priority).status("active").deleted(0).build();
    }

    /** 卖布行订单（无加工项）+ 售卖方式 → 派生 payload。 */
    private List<Map<String, Object>> instantiateFabric(String sellingMethod, int rollCount) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("saleForm", "布料");
        info.put("sellingMethod", sellingMethod);
        info.put("rollCount", rollCount);
        OrderItem item = OrderItem.builder()
                .id("item-fabric").tenantId(TENANT).orderId("order-001")
                .productName("遮光布料").quantity(BigDecimal.valueOf(rollCount * 70L))
                .sellingMethod(sellingMethod).rollCount(rollCount)
                .processingInfo(info)
                .build();
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item));
        return service.derivePositionPayload("order-001", TENANT);
    }

    @Test
    @DisplayName("#7523 整卷布料单 = 出库 + 打包（不裁剪），应做数量 = 卷数（issue #9851 无顺序语义）")
    @SuppressWarnings("unchecked")
    void fabricFullRollIsOutboundThenPacking() {
        List<Map<String, Object>> positions = instantiateFabric("full_roll", 2);
        org.mockito.ArgumentCaptor<List<Map<String, Object>>> captor =
                org.mockito.ArgumentCaptor.forClass(List.class);
        org.mockito.Mockito.verify(productionOperationQtyClient).resolve(captor.capture());
        assertThat((Map<String, Object>) captor.getValue().get(0).get("calc_info"))
                .as("算料输入必须带订单行卷数（键 = routing.py::ROLL_KEYS）")
                .containsEntry("roll_count", 2);
        assertThat(positions).hasSize(1);
        List<Map<String, Object>> operations =
                (List<Map<String, Object>>) positions.get(0).get("operations");
        assertThat(operations).extracting(op -> op.get("logical_name"))
                .as("整卷 = 出库 + 打包（集合，无顺序语义）；出现 `裁剪` 就是本单要治的旧形态")
                .containsExactlyInAnyOrder("出库", "打包");
        Map<String, Object> outbound = operations.stream()
                .filter(op -> "出库".equals(op.get("logical_name")))
                .findFirst().orElseThrow();
        assertThat(outbound)
                .containsEntry("logical_name", "出库")
                .containsEntry("unit", "卷");
        assertThat((BigDecimal) outbound.get("qty"))
                .as("应做数量 = 订单行卷数（2 卷）").isEqualByComparingTo("2");
        assertThat(outbound.get("qty_source")).isEqualTo("roll_count");
    }

    @Test
    @DisplayName("#7523 散剪布料单 = 裁剪 + 打包（没有出库）—— 对照判据")
    @SuppressWarnings("unchecked")
    void fabricBulkCutKeepsCutting() {
        List<Map<String, Object>> positions = instantiateFabric("bulk_cut", 0);
        List<Map<String, Object>> operations =
                (List<Map<String, Object>>) positions.get(0).get("operations");
        assertThat(operations).extracting(op -> op.get("logical_name"))
                .as("散剪单不得出现 `出库`（那是整卷专属工序）；集合含 裁剪 + 打包")
                .containsExactlyInAnyOrder("裁剪", "打包");
    }

    // ══════════════════ 条件生效性（issue #10013：写面收的条件，消费面必须真消费）══════════════════

    /**
     * 🔴 **issue #10013 判据 1**：路线规则的 `option` 触发按**布/纱派生族**匹配。
     *
     * <p>下单面按帘种把语义名派生为落库键（`绑带 ⇒ 布绑带`），而配置面只让商家选语义名 ⇒
     * 逐字比对会让商家配的 `绑带` 条件**永不命中**（工序静默不插，与「忘了配」不可区分）。
     * 红证（改前实测，同一个探针）：规则 `option=绑带` + 订单 `specialOptions=["布绑带"]` ⇒
     * 工序集仍是 `[精裁, 三边]`，`绑带-布` 一个都没有。</p>
     */
    @Test
    @DisplayName("issue #10013：规则写语义名「绑带」⇒ 命中订单落库键「布绑带」（路线条件不得漏插工序）")
    void semanticOptionRuleHitsDerivedOrderOption() {
        // 先摘掉种子里的 `布绑带 → insert 绑带`：留着它，订单 `布绑带` 会被**种子规则**插出 `绑带`
        // ⇒ 本用例变成空断言（测不到「语义名规则命中派生键」这一格）。
        when(productionRouteRuleMapper.selectList(any())).thenReturn(
                withoutSeedRule("布绑带", optionRule("rr-10013-bangdai", "绑带", "绑带", null)));
        assertThat(instantiateWithOptions("布帘", "韩褶", List.of("布绑带")))
                .as("商家在路线条件里选的「绑带」是**语义名**，订单侧落的是按帘种派生的「布绑带」"
                        + "⇒ 逐字比对会让这条条件永不命中（工序静默不插）")
                .contains("绑带");
    }

    /** 🔴 **issue #10013 判据 2**：`余料带回` 族同款（语义名规则命中 `余料带回-布`）。 */
    @Test
    @DisplayName("issue #10013：规则写「余料带回」⇒ 命中订单落库键「余料带回-布」")
    void semanticLeftoverRuleHitsDerivedOrderOption() {
        when(productionRouteRuleMapper.selectList(any())).thenReturn(withExtraRules(optionRule(
                "rr-10013-yuliao", "余料带回", "绑带", null)));
        assertThat(instantiateWithOptions("布帘", "韩褶", List.of("余料带回-布")))
                .as("`余料带回` 与 `绑带` 走**同一份**族口径（`OptionFamilyNames#ruleMatchesAny`）")
                .contains("绑带");
    }

    /**
     * 反向护栏：**派生键规则只命中同名**（`布绑带` 规则不得命中纱帘单的 `纱绑带`）。
     *
     * <p>红证（注入式）：把 `ruleMatchesAny` 改成「两侧都折叠成语义名再比」⇒ 本断言当场红
     * （纱帘单会多出 `绑带-纱`，那是布帘的工序）。</p>
     */
    @Test
    @DisplayName("issue #10013 反向：`布绑带` 规则不得命中纱帘单的 `纱绑带`（不跨材料）")
    void derivedKeyRuleDoesNotCrossMaterial() {
        // 先摘掉种子里的 `纱绑带 → insert 绑带`（否则那条规则会**正当地**插出 `绑带`，
        // 断言就测不到「布绑带规则跨材料命中」这个形态 —— 那是空断言）。
        List<ProductionRouteRule> rules = new ArrayList<>(
                RoutingModelFixture.rulesWithFactors(TENANT));
        rules.removeIf(rule -> "纱绑带".equals(rule.getTriggerValue()));
        rules.add(optionRule("rr-10013-cloth", "布绑带", "绑带", null));
        when(productionRouteRuleMapper.selectList(any())).thenReturn(rules);
        assertThat(instantiateWithOptions("纱帘", "韩褶", List.of("纱绑带")))
                .as("派生键规则只认同名（跨材料折叠 ⇒ 纱帘单会被插上布帘的工序）")
                .doesNotContain("绑带");
    }

    /**
     * 🔴 **issue #10013 判据 3**：`position='布料'` 的规则**必须对布料单生效**。
     *
     * <p>病根：产品形态分派对布料单只放行 `sales_form` 规则，而写面把 `布料` 列为合法部位、
     * `/route-rule-options` 也把它交给前端（`POST /route-rules` 可成功落库）⇒
     * **写面收、消费面永不消费**（商家以为配了，实际一条单都不走它）。</p>
     *
     * <p>判据 = 同一张散剪布料单跑两遍：规则绑定 `布料` ⇒ 有 `出库`；规则**不限部位** ⇒ 没有
     * （负控，保证不是「布料单一律吃所有规则」，否则窗帘工艺规则会漏进布料单）。</p>
     */
    @Test
    @DisplayName("issue #10013：绑定「布料」的条件对布料单生效；不限部位的窗帘条件仍不生效（负控）")
    @SuppressWarnings("unchecked")
    void fabricBoundRuleFiresOnFabricOrderOnlyWhenItNamesFabric() {
        // ① 绑定到 布料 ⇒ 生效（触发值用**未种子化**的「免熨」：种子规则不参与，判据只测本规则）
        when(productionRouteRuleMapper.selectList(any())).thenReturn(withExtraRules(
                optionRule("rr-10013-fabric", "免熨", "出库", "布料")));
        List<Map<String, Object>> positions = instantiateFabric("bulk_cut", 0, List.of("免熨"));
        assertThat(logicalNamesOf(positions))
                .as("规则 `position='布料'` 是商家**显式**给布料单配的条件 ⇒ 必须生效"
                        + "（写面收、消费面不消费 = 永不生效的黑洞）")
                .contains("出库");

        // ② 同一条规则改成不限部位 ⇒ 布料单不得吃（窗帘规则不得漏进布料单）
        when(productionRouteRuleMapper.selectList(any())).thenReturn(withExtraRules(
                optionRule("rr-10013-curtain", "免熨", "出库", null)));
        List<Map<String, Object>> plain = instantiateFabric("bulk_cut", 0, List.of("免熨"));
        assertThat(logicalNamesOf(plain))
                .as("不限部位的选项规则属于窗帘形态 ⇒ 布料单不得因它多出一道工序")
                .doesNotContain("出库");
    }

    /** 规则构造（issue #10013 的四个用例共用，不各写一份）。 */
    private static ProductionRouteRule optionRule(String id, String triggerValue, String operation,
                                                  String position) {
        return ProductionRouteRule.builder().id(id).tenantId(TENANT)
                .triggerKind("option").triggerValue(triggerValue).position(position)
                .action("insert").operation(operation)
                .status("active").deleted(0).build();
    }

    @Test
    @DisplayName("issue #10342：主线工序只配「部位=纱帘 → 做」⇒ 仅纱帘做")
    void positionOnlyConditionFiltersMainlineOperation() {
        ProductionRouteRule rule = ProductionRouteRule.builder()
                .id("rr-10342-pos-iron").tenantId(TENANT)
                .triggerKind("position").triggerValue("纱帘").position("纱帘")
                .action("insert").operation("熨烫")
                .status("active").deleted(0).build();
        when(productionRouteRuleMapper.selectList(any())).thenReturn(withExtraRules(rule));

        assertThat(logicalOf(instantiate("纱帘", "韩褶")))
                .as("部位=纱帘 → 做 必须让纱帘单做这道主线工序").contains("熨烫");
        assertThat(logicalOf(instantiate("布帘", "韩褶")))
                .as("部位条件即必要条件：布帘单不得做").doesNotContain("熨烫");
        assertThat(logicalOf(instantiate("帘头", "平幔")))
                .as("部位条件即必要条件：帘头单不得做").doesNotContain("熨烫");
    }

    @Test
    @DisplayName("issue #10342：非主线工序只配「部位=纱帘 → 做」⇒ 仅纱帘插入")
    void positionOnlyConditionInsertsNonMainlineOperationOnlyOnItsPosition() {
        ProductionRouteRule rule = ProductionRouteRule.builder()
                .id("rr-10342-pos-qc").tenantId(TENANT)
                .triggerKind("position").triggerValue("纱帘").position("纱帘")
                .action("insert").operation("质检")
                .status("active").deleted(0).build();
        when(productionRouteRuleMapper.selectList(any())).thenReturn(withExtraRules(rule));

        assertThat(logicalOf(instantiate("纱帘", "韩褶"))).contains("质检");
        assertThat(logicalOf(instantiate("布帘", "韩褶"))).doesNotContain("质检");
        assertThat(logicalOf(instantiate("帘头", "平幔"))).doesNotContain("质检");
    }

    @Test
    @DisplayName("issue #10342：触发条件（工艺/特殊选项）彼此 OR，部位条件 AND 过滤")
    void triggerConditionsOrWhilePositionConditionsAnd() {
        ProductionRouteRule craftRule = ProductionRouteRule.builder()
                .id("rr-10342-craft-iron").tenantId(TENANT)
                .triggerKind("craft").triggerValue("韩褶").position(null)
                .action("insert").operation("熨烫")
                .status("active").deleted(0).build();
        ProductionRouteRule optionTrigger = optionRule("rr-10342-option-iron", "加花边", "熨烫", null);
        ProductionRouteRule positionRule = ProductionRouteRule.builder()
                .id("rr-10342-pos-iron2").tenantId(TENANT)
                .triggerKind("position").triggerValue("纱帘").position("纱帘")
                .action("insert").operation("熨烫")
                .status("active").deleted(0).build();
        when(productionRouteRuleMapper.selectList(any()))
                .thenReturn(withExtraRules(craftRule, optionTrigger, positionRule));

        assertThat(logicalOf(instantiateWithOptions("纱帘", "韩褶", List.of())))
                .as("工艺触发 + 部位过滤").contains("熨烫");
        assertThat(logicalOf(instantiateWithOptions("纱帘", "打孔", List.of("加花边"))))
                .as("特殊选项触发 + 部位过滤").contains("熨烫");
        assertThat(logicalOf(instantiateWithOptions("纱帘", "打孔", List.of())))
                .as("所有触发条件都不命中 ⇒ 不做").doesNotContain("熨烫");
        assertThat(logicalOf(instantiateWithOptions("布帘", "韩褶", List.of("加花边"))))
                .as("部位条件不满足 ⇒ 即使触发条件命中也不做").doesNotContain("熨烫");
    }

    @Test
    @DisplayName("issue #10342：帘头制作 的 工艺=平幔 与 特殊选项=余料做帘头 是 OR（特殊选项视为特殊工艺）")
    void curtainHeadCraftAndOptionTriggersAreOr() {
        assertThat(logicalOf(instantiate("帘头", "平幔"))).contains("帘头制作");
        assertThat(logicalOf(instantiateWithOptions("布帘", "韩褶", List.of("余料做帘头"))))
                .contains("帘头制作");
        assertThat(logicalOf(instantiateWithOptions("布帘", "韩褶", List.of())))
                .doesNotContain("帘头制作");
    }

    private static List<String> logicalOf(List<String> operationNames) {
        return operationNames.stream().map(RoutingModelFixture::logicalName).toList();
    }

    /** 规范种子 − 指定触发值的种子规则 + 本用例追加的规则（防「种子规则替被测规则说话」的空断言）。 */
    private static List<ProductionRouteRule> withoutSeedRule(String seedTriggerValue,
                                                            ProductionRouteRule... extras) {
        List<ProductionRouteRule> rules = withExtraRules(extras);
        rules.removeIf(rule -> seedTriggerValue.equals(rule.getTriggerValue()));
        return rules;
    }

    /** 规范种子 + 本用例追加的规则（订单侧规则读面一次取回，追加即全部生效）。 */
    private static List<ProductionRouteRule> withExtraRules(ProductionRouteRule... extras) {
        List<ProductionRouteRule> rules = new ArrayList<>(
                RoutingModelFixture.rulesWithFactors(TENANT));
        rules.add(salesFormRule("rr-sf-270", "insert", "出库", "裁剪", 270));
        rules.add(salesFormRule("rr-sf-280", "remove", "裁剪", null, 280));
        rules.addAll(List.of(extras));
        return rules;
    }

    /** 同 {@link #instantiate}，但订单行带**已落库的特殊选项**（按帘种派生的键）。 */
    private List<String> instantiateWithOptions(String position, String craft,
                                                List<String> specialOptions) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("colorName", "米白");
        info.put("sellingMethod", "散剪");
        info.put("specialOptions", specialOptions);
        info.put("processingItems", List.of(Map.of("id", "p-1", "name", "工序甲",
                "unitPrice", 3.0, "quantity", 2, "unit", "米")));
        OrderItem item = OrderItem.builder()
                .id("item-1").tenantId(TENANT).orderId("order-001")
                .productName("遮光成品X").quantity(BigDecimal.valueOf(2))
                .width(new BigDecimal("2.5")).height(new BigDecimal("2.8"))
                .curtainType(position).craft(craft)
                .processingInfo(info)
                .build();
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item));
        return logicalNamesOf(service.derivePositionPayload("order-001", TENANT));
    }

    /** 卖布行 + 特殊选项（issue #10013 的负控要它：布料单带选项时两条路径也必须同口径）。 */
    private List<Map<String, Object>> instantiateFabric(String sellingMethod, int rollCount,
                                                        List<String> specialOptions) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("saleForm", "布料");
        info.put("sellingMethod", sellingMethod);
        info.put("rollCount", rollCount);
        if (specialOptions != null) {
            info.put("specialOptions", specialOptions);
        }
        OrderItem item = OrderItem.builder()
                .id("item-fabric").tenantId(TENANT).orderId("order-001")
                .productName("遮光布料").quantity(BigDecimal.valueOf(Math.max(rollCount, 1) * 70L))
                .sellingMethod(sellingMethod).rollCount(rollCount)
                .processingInfo(info)
                .build();
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item));
        return service.derivePositionPayload("order-001", TENANT);
    }

    /** 实例化产出的**逻辑工序名**（`operation` 是工人端变体名，判据按逻辑名比）。 */
    @SuppressWarnings("unchecked")
    private static List<String> logicalNamesOf(List<Map<String, Object>> positions) {
        List<String> names = new ArrayList<>();
        for (Map<String, Object> position : positions) {
            for (Map<String, Object> op : (List<Map<String, Object>>) position.get("operations")) {
                names.add(RoutingModelFixture.logicalName(String.valueOf(op.get("operation"))));
            }
        }
        return names;
    }
}
