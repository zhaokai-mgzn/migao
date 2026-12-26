// case_ids: PG-018, PG-091
// ⚠️ 用例关联（如实登记）：PG-018 = 生产域后端契约族（加工单/生产读面/完工→发货贯通），
// 与本文件的被测面同族（同 `ProductionStuckPointServiceTest` 的声明口径）。
// **未固化项**：本能力（生产概览待办聚合）**没有专属行为用例** ——
// `.github/cases/**` 本轮由并行包独占（写面冲突隔离），补 `PG-059` + 跑 `render_cases.py`
// 需另开一包；已登记在 PR body 的「未固化项」一節。
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.AbstractWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 生产待办聚合（issue #5641，PG-059）。
 *
 * <p><b>本测试是行为断言，不是桩断言</b>：{@link ProductionStuckPointService} 与
 * {@link OrderQueryService} 都用**真实对象**（只 mock Mapper）——
 * 「卡在哪」的判据与阈值必须真的走那个服务，发货判据必须真的走发货守卫；
 * 把它们 mock 掉等于把被测口径换成桩（本仓 §17.3 登记的「局部绿 ≠ 整体绿」）。</p>
 *
 * <p><b>红证（改前实测，逐条输出见 PR body）</b>：</p>
 * <ol>
 *   <li><b>端点不存在</b>：改前 {@code DashboardController#getPendingTasks} 只产出
 *       {@code order} / {@code after_sales} 两类，**没有任何生产类型** ⇒ 删掉本服务后
 *       {@link #stuckTodosReuseTheStuckPointReport} 等全部必红；</li>
 *   <li><b>自写第二份卡点判据</b>（本单最要防的一种）：把 {@code stuckTodo} 的
 *       {@code stalled_hours} / 阈值改成自己算（如写死 4h 常量）⇒
 *       {@link #thresholdComesFromTheStuckServiceNotASecondConstant} 必红
 *       （阈值 2.0 的服务下同一份数据「3 小时」仍被判不卡）；</li>
 *   <li><b>把「做了一半」当告警</b>：注入「{@code in_progress} 也算卡点」⇒
 *       {@link #halfDoneIsProgressNotAnAlarm} 必红（催料催到正在干的活上）；</li>
 *   <li><b>第一屏与第二屏两处计数</b>：把 {@code stats.todo_total} 改成再查一次库
 *       （而不是取同一份 list 的长度）⇒ {@link #countsComeFromTheSameSingleSource} 必红；</li>
 *   <li><b>空态渲染假数据</b>：给空态塞占位条目/占位数 ⇒ {@link #emptyStateIsHonest} 必红。</li>
 * </ol>
 *
 * <p><b>issue #7079 的红证</b>：把 {@code to_ship} / {@code to_schedule} 两处过滤退回
 * {@code orderQueryService.hasProcessingItems(order)} ⇒ {@link #fabricSaleOrderEntersToShip} 与
 * {@link #fabricSaleOrderEntersToSchedule} 必红（卖布单两类待办都进不去）；
 * 反之把判据改成「无加工项一律进」⇒ 既有的
 * {@link #noToScheduleWithoutProcessingItems} 必红（反向护栏）。</p>
 *
 * <p><b>issue #7079 的第二条红证</b>：把 {@code to_ship} / {@code to_schedule} 的
 * {@code evidence.has_processing_items} 改回硬编码 {@code true} ⇒
 * {@link #fabricSaleOrderEvidenceDoesNotClaimProcessingItems} 必红（卖布单没有加工项，
 * 恒 true 是**读面对它说假话**）；而 {@link #toShipWhenProcessingCompleted} /
 * {@link #toScheduleWhenConfirmedOrderHasNoInstances} 的反向断言保持绿
 * （含加工项的单该键仍是 {@code true}）。</p>
 *
 * <p><b>issue #7079 的第三条红证</b>（文案按作业单类型分）：把标题 / {@code reason} 退回硬编码
 * 「加工单」措辞，或把 {@code processing_completed} 改回无条件落键 ⇒
 * {@link #fabricSaleOrderTodoDoesNotMentionProcessingOrder} 必红
 * （商家屏上会出现「加工单」——卖布单**不该有**加工单，那是本单要治的病）；
 * 两条反向护栏（含加工项的标题 / reason **逐字等于原文案**）保持绿。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProductionTodoService 生产待办聚合（issue #5641）")
class ProductionTodoServiceTest {

    private static final Long TENANT = 1L;
    private static final String ORDER_ID = "order-1";
    private static final String ORDER_NO = "SO20260926001";
    private static final String PO_ID = "po-1";
    private static final String SET_ID = "set-1";
    private static final String SET_NO = "CSO260926-001-001";
    private static final String ITEM_ID = "oi-1";

    /** 挂钟固定：判据是「等了多久 > 阈值」，测试必须能确定复现（不依赖真实时间）。 */
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-09-26T18:00:00+08:00");

    /** S3 兜底阈值（卡点服务的设计默认值）。 */
    private static final double THRESHOLD = 4.0;

    @Mock
    private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock
    private ProcessingOrderSetMapper orderSetMapper;
    @Mock
    private ProcessingOrderMapper processingOrderMapper;
    @Mock
    private ProductionWorkLogMapper workLogMapper;
    @Mock
    private OrderMapper orderMapper;
    @Mock
    private OrderItemMapper orderItemMapper;

    /** 真实对象（只 mock Mapper）——两处判据必须走它，不许在待办服务里重写一份。 */
    @InjectMocks
    private OrderQueryService orderQueryService;

    private ProductionStuckPointService stuckPointService;
    private ProductionTodoService service;

    /**
     * Lambda wrapper 的列名是**惰性解析**的（`getSqlSegment()` / `getParamNameValuePairs()` 都要
     * {@code TableInfo} 缓存）—— 不预热就报「can not find lambda cache for this entity」
     * （形态同 {@code ProductionControllerTest#primeMybatisPlusLambdaCache}）。
     * 预热只是让**断言**能读 wrapper，不改被测代码的任何行为。
     */
    @org.junit.jupiter.api.BeforeAll
    static void primeMybatisPlusLambdaCache() {
        com.baomidou.mybatisplus.core.MybatisConfiguration configuration =
                new com.baomidou.mybatisplus.core.MybatisConfiguration();
        org.apache.ibatis.builder.MapperBuilderAssistant assistant =
                new org.apache.ibatis.builder.MapperBuilderAssistant(configuration, "");
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, Order.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, OrderItem.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, ProcessingOrder.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, ProcessingOrderSet.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                assistant, ProcessingPositionOperation.class);
    }

    @org.junit.jupiter.api.BeforeEach
    void setUp() {
        service = newService(THRESHOLD);
    }

    // ============================================================ ① 卡在哪：与既有判据同源

    @Test
    @DisplayName("🔴「卡在哪」直接消费既有判据：同刻同数据下，待办与 /stuck-points 结论逐值一致")
    void stuckTodosReuseTheStuckPointReport() {
        setUpStuckScenario(6.0, THRESHOLD);

        Map<String, Object> report = stuckPointService.report(null, TENANT, NOW);
        Map<String, Object> overview = service.overview(TENANT, NOW);

        // 前置自断言：判据服务本身确实产出了 1 条卡点（否则下面的「一致」是空断言）
        assertThat(nonNullList(report.get("stuck"))).hasSize(1);
        Map<String, Object> row = firstRow(report.get("stuck"));
        Map<String, Object> todo = todosOf(overview).get(0);

        assertThat(row.get("stalled_hours")).isEqualTo(6.0);
        assertThat(todo.get("type")).isEqualTo(ProductionTodoService.TYPE_STUCK);
        assertThat(todo.get("criterion")).isEqualTo(ProductionTodoService.CRITERION_STUCK);
        // 等待时长逐值等于判据服务算出的那个数（本类不重算）
        assertThat(evidenceOf(todo).get("stalled_hours")).isEqualTo(row.get("stalled_hours"));
        // issue #9851：证据改为工序实例创建时刻（没有 predecessor / 前道字段）
        assertThat(evidenceOf(todo).get("operation_created_at")).isEqualTo(row.get("operation_created_at"));
        assertThat(evidenceOf(todo)).doesNotContainKey("predecessor_done_at");
        assertThat(row).doesNotContainKey("predecessor");
        // 阈值与来源**透传**（不另设阈值、不吞掉来源）
        assertThat(statsOf(overview).get("stuck_threshold_hours")).isEqualTo(report.get("threshold_hours"));
        assertThat(statsOf(overview).get("threshold_source")).isEqualTo(report.get("threshold_source"));
        assertThat(evidenceOf(todo).get("threshold_source")).isEqualTo(report.get("threshold_source"));
        // 三态进度原样透传
        assertThat(statsOf(overview).get("operations")).isEqualTo(report.get("states"));
        // issue #9851：标题/证据从「卡在哪 / 上道」改为「待开工 / 工序实例创建时刻」
        assertThat(todo.get("type_label")).isEqualTo("待开工");
        assertThat(String.valueOf(todo.get("title")))
                .contains("已等待 6.0 小时还没开工")
                .contains(ORDER_NO)
                .doesNotContain("上道");
        assertThat(String.valueOf(todo.get("reason")))
                .contains("工序实例创建后已等待 6.0 小时")
                .contains("来源：系统兜底默认值")
                .doesNotContain("上一道")
                .doesNotContain("来源：default");
        // 可点即办：落到该订单（挂到对象上，不是死链）
        assertThat(todo.get("link")).isEqualTo("/pages/production/order-detail/index?orderId=" + ORDER_ID);
    }

    @Test
    @DisplayName("阈值来源标签：机器值只留在 evidence，面向商家的 reason 用人话")
    void thresholdSourceLabelsAreHumanReadable() {
        assertThat(ProductionTodoService.thresholdSourceLabel("default")).isEqualTo("系统兜底默认值");
        assertThat(ProductionTodoService.thresholdSourceLabel("history")).isEqualTo("历史中位数");
    }

    @Test
    @DisplayName("🔴 阈值来自卡点服务（唯一一份）：同一份「等了 3 小时」在阈值 4 下不卡、阈值 2 下卡")
    void thresholdComesFromTheStuckServiceNotASecondConstant() {
        setUpStuckScenario(3.0, THRESHOLD);
        assertThat(todosOf(service.overview(TENANT, NOW))).isEmpty();

        // 同一份数据、只把「判据服务的阈值」调低 ⇒ 立刻成为待办（证明阈值不是本类写死的常量）
        ProductionTodoService lowerThreshold = newService(2.0);
        Map<String, Object> overview = lowerThreshold.overview(TENANT, NOW);
        assertThat(todosOf(overview)).hasSize(1);
        assertThat(statsOf(overview).get("stuck_threshold_hours")).isEqualTo(2.0);
    }

    @Test
    @DisplayName("🔴「做了一半」只作进度、不作告警：in_progress 不进待办，三态计数照给")
    void halfDoneIsProgressNotAnAlarm() {
        // 这道已创建 6 小时且报了 6/11 米 —— 有人扫过，不是「没人领」
        when(orderSetMapper.selectList(any())).thenReturn(List.of(set()));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-prev", 1, "精裁-布", "11", "11", NOW.minusHours(6)),
                op("op-half", 2, "三边", "11", "6", null)));
        when(processingOrderMapper.selectList(any())).thenReturn(List.of(processingOrder()));

        Map<String, Object> overview = service.overview(TENANT, NOW);

        assertThat(todosOf(overview)).isEmpty();
        assertThat(statesOf(overview))
                .containsEntry(ProductionStuckPointService.STATE_IN_PROGRESS, 1)
                .containsEntry(ProductionStuckPointService.STATE_COMPLETED, 1);
    }

    @Test
    @DisplayName("卡点行挂不到订单时**不报**（说不清的就不说）：不给点不进去的假入口")
    void stuckRowWithoutResolvableOrderIsSkipped() {
        setUpStuckScenario(6.0, THRESHOLD);
        // 加工单 → 订单 关联不上（如加工单已软删）
        when(processingOrderMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> overview = service.overview(TENANT, NOW);

        assertThat(todosOf(overview)).isEmpty();
        // 但进度照给（判据本身成立，只是挂不到对象）
        assertThat(statesOf(overview)).containsEntry(ProductionStuckPointService.STATE_NOT_STARTED, 1);
    }

    // ============================================================ ② 待排产

    @Test
    @DisplayName("待排产：订单已确认 + 含加工项 + 活跃工序实例数为 0 ⇒ 一条待办（判据可追溯）")
    void toScheduleWhenConfirmedOrderHasNoInstances() {
        setUpOrderScenario(order("confirmed"), /* completedProcessingOrders */ 0L, /* instances */ 0);

        Map<String, Object> overview = service.overview(TENANT, NOW);
        Map<String, Object> todo = todosOf(overview).get(0);

        assertThat(todosOf(overview)).hasSize(1);
        assertThat(todo.get("type")).isEqualTo(ProductionTodoService.TYPE_TO_SCHEDULE);
        assertThat(todo.get("criterion")).isEqualTo(ProductionTodoService.CRITERION_TO_SCHEDULE);
        assertThat(evidenceOf(todo))
                .containsEntry("operation_instance_count", 0)
                .containsEntry("has_processing_items", true);
        // 反向护栏（issue #7079）：含加工项 ⇒ reason **逐字等于原文案**
        assertThat(todo.get("reason"))
                .isEqualTo("订单已确认且含加工项，但该单还没有任何工序实例，需要排产");
        assertThat(todo.get("link")).isEqualTo("/pages/production/order-detail/index?orderId=" + ORDER_ID);
    }

    @Test
    @DisplayName("已有工序实例 ⇒ 不是待排产（不重复催已排产的单）")
    void noToScheduleWhenInstancesExist() {
        setUpOrderScenario(order("confirmed"), 0L, /* instances */ 3);
        assertThat(todosOf(service.overview(TENANT, NOW))).isEmpty();
    }

    @Test
    @DisplayName("无加工项 ⇒ 不是待排产（instantiate 会 fail-closed ⇒ 那是假待办）")
    void noToScheduleWithoutProcessingItems() {
        when(orderMapper.selectList(any())).thenReturn(List.of(order("confirmed")));
        when(orderItemMapper.selectList(any())).thenReturn(List.of(OrderItem.builder()
                .id("oi-plain").orderId(ORDER_ID).tenantId(TENANT).deleted(0)
                .processingInfo(Map.of()).build()));

        Map<String, Object> overview = service.overview(TENANT, NOW);

        assertThat(todosOf(overview)).isEmpty();
        assertThat(statsOf(overview).get("todo_total")).isEqualTo(0);
    }

    // ============================================================ ③ 待发货

    @Test
    @DisplayName("待发货：含加工项 + 加工单已完成 + 订单未发货 ⇒ 一条待办（判据 = 发货守卫）")
    void toShipWhenProcessingCompleted() {
        setUpOrderScenario(order("producing"), /* completedProcessingOrders */ 1L, /* instances */ 4);

        Map<String, Object> overview = service.overview(TENANT, NOW);
        Map<String, Object> todo = todosOf(overview).get(0);

        assertThat(todosOf(overview)).hasSize(1);
        assertThat(todo.get("type")).isEqualTo(ProductionTodoService.TYPE_TO_SHIP);
        assertThat(todo.get("criterion")).isEqualTo(ProductionTodoService.CRITERION_TO_SHIP);
        assertThat(evidenceOf(todo)).as("反向护栏：含加工项的单该键仍为 true（判据不是「一律 false」）")
                .containsEntry("has_processing_items", true)
                .containsEntry("needs_work", true);
        // 🔴 显式断言（补回，不许静默放宽）：含加工项 ⇒ `processing_completed` 必须落 `true`。
        //    它**不是**上面那条按型断言的重复：没有它，「把 `if (hasProcessing)` 整段删掉」
        //    这种回退会让**所有**订单都丢这个键（含加工项的也丢）而反向护栏全绿 = 空判据。
        assertThat(evidenceOf(todo)).containsEntry("processing_completed", true);
        // 反向护栏（issue #7079）：含加工项 ⇒ 标题与 reason **逐字等于原文案**（本单的硬护栏）
        assertThat(todo.get("title")).isEqualTo("订单 " + ORDER_NO + " 加工单已完成，可以发货了");
        assertThat(todo.get("reason")).isEqualTo(
                "含加工项且加工单已完成，订单仍未发货（判据 = 发货守卫：含加工项须先完成加工单）");
        assertThat(todo.get("link")).isEqualTo("/pages/production/order-detail/index?orderId=" + ORDER_ID);
    }

    @Test
    @DisplayName("加工单未完成 ⇒ 不是待发货（含加工项订单发不了货，卡点在加工单而不在这里）")
    void noToShipWhenProcessingUnfinished() {
        setUpOrderScenario(order("producing"), /* completedProcessingOrders */ 0L, /* instances */ 4);
        assertThat(todosOf(service.overview(TENANT, NOW))).isEmpty();
    }

    @Test
    @DisplayName("🔴 issue #7079：卖布单（无加工项，但有裁剪/打包报工）作业单已完成 ⇒ 进「待发货」")
    void fabricSaleOrderEntersToShip() {
        setUpFabricOrderScenario(order("producing"), /* instances */ 4);
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(1L);

        Map<String, Object> overview = service.overview(TENANT, NOW);
        Map<String, Object> todo = todosOf(overview).get(0);

        assertThat(todosOf(overview)).hasSize(1);
        assertThat(todo.get("type")).isEqualTo(ProductionTodoService.TYPE_TO_SHIP);
        assertThat(todo.get("criterion")).isEqualTo(ProductionTodoService.CRITERION_TO_SHIP);
        // ⚠️ 原断言是 `containsEntry("processing_completed", true)` —— 对卖布单**不成立**：
        //    卖布单没有加工单（它的那张是**出库作业单**）⇒ 该键按型**缺席**（issue #7079 的按型分岔）。
        assertThat(evidenceOf(todo)).doesNotContainKey("processing_completed");
        assertThat(todo.get("link")).isEqualTo("/pages/production/order-detail/index?orderId=" + ORDER_ID);
    }

    @Test
    @DisplayName("🔴 issue #7079：卖布单的待办文案**不得出现「加工单」**，且 evidence 无 processing_completed 键")
    void fabricSaleOrderTodoDoesNotMentionProcessingOrder() {
        // 待发货
        setUpFabricOrderScenario(order("producing"), /* instances */ 4);
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(1L);
        Map<String, Object> shipTodo = todosOf(service.overview(TENANT, NOW)).get(0);

        assertThat(String.valueOf(shipTodo.get("title")))
                .as("🔴 卖布单没有加工单（用户逐字：单布料售卖不应该生成加工单）⇒ 标题不许说「加工单」")
                .doesNotContain("加工单")
                .contains("出库作业单已完成");
        assertThat(String.valueOf(shipTodo.get("reason")))
                .as("reason 说清是什么单 + 为什么能发（事实一条不少：卖布单 / 出库作业单 / 裁剪已报工）")
                .doesNotContain("加工单")
                .contains("卖布单")
                .contains("出库作业单")
                .contains("裁剪已报工");
        assertThat(evidenceOf(shipTodo))
                .as("卖布单根本没有加工单 ⇒ 该键**缺席**（「没有加工单」比「加工单未完成」更诚实）")
                .doesNotContainKey("processing_completed")
                .containsEntry("has_processing_items", false)
                .containsEntry("needs_work", true);

        // 待排产（同一张卖布单）
        setUpFabricOrderScenario(order("confirmed"), /* instances */ 0);
        Map<String, Object> scheduleTodo = todosOf(service.overview(TENANT, NOW)).get(0);

        assertThat(String.valueOf(scheduleTodo.get("reason")))
                .as("🔴 待排产的 reason 同样不许把卖布单说成含加工项")
                .doesNotContain("加工单")
                .contains("卖布单")
                .contains("出库作业单");
        assertThat(evidenceOf(scheduleTodo))
                .containsEntry("has_processing_items", false)
                .containsEntry("needs_work", true);
    }

    @Test
    @DisplayName("🔴 issue #7079：卖布单（无加工项）已确认且未排产 ⇒ 进「待排产」（不因「无加工项」被丢）")
    void fabricSaleOrderEntersToSchedule() {
        setUpFabricOrderScenario(order("confirmed"), /* instances */ 0);

        Map<String, Object> overview = service.overview(TENANT, NOW);
        Map<String, Object> todo = todosOf(overview).get(0);

        assertThat(todosOf(overview)).hasSize(1);
        assertThat(todo.get("type")).isEqualTo(ProductionTodoService.TYPE_TO_SCHEDULE);
        assertThat(todo.get("criterion")).isEqualTo(ProductionTodoService.CRITERION_TO_SCHEDULE);
        assertThat(evidenceOf(todo)).containsEntry("operation_instance_count", 0);
    }

    @Test
    @DisplayName("🔴 issue #7079：卖布单进两类待办时 evidence.has_processing_items **必须说事实**（false）")
    void fabricSaleOrderEvidenceDoesNotClaimProcessingItems() {
        // 待发货：作业单已完成 ⇒ 卖布单在「待发货」
        setUpFabricOrderScenario(order("producing"), /* instances */ 4);
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(1L);
        Map<String, Object> shipEvidence = evidenceOf(todosOf(service.overview(TENANT, NOW)).get(0));
        assertThat(shipEvidence)
                .as("🔴 只有卖布行 ⇒ 没有加工项：该键恒 true 就是对读面说假话（红证 = 把这个值改回硬编码 true）")
                .containsEntry("has_processing_items", false);
        assertThat(shipEvidence).as("它仍算「有需要报工的作业」（卖布行那一半由本键承载，不顶替上面那个键）")
                .containsEntry("needs_work", true);
        assertThat(shipEvidence).as("卖布单没有加工单 ⇒ 该键必须**缺席**（红证 = 无条件 put）")
                .doesNotContainKey("processing_completed");

        // 待排产：已确认 + 活跃工序实例数为 0 ⇒ 同一张卖布单在「待排产」，该键同样是事实值
        setUpFabricOrderScenario(order("confirmed"), /* instances */ 0);
        Map<String, Object> scheduleEvidence = evidenceOf(todosOf(service.overview(TENANT, NOW)).get(0));
        assertThat(scheduleEvidence).containsEntry("has_processing_items", false);
        assertThat(scheduleEvidence).containsEntry("needs_work", true);
    }

    // ============================================================ ④ 空态 / 计数同源 / 判据凭据

    @Test
    @DisplayName("🔴 空态如实：没有任何待办 ⇒ todo_total=0、列表为空、三态全 0（不渲染占位数）")
    void emptyStateIsHonest() {
        Map<String, Object> overview = service.overview(TENANT, NOW);

        assertThat(overview.get("todo_total")).isEqualTo(0);
        assertThat(todosOf(overview)).isEmpty();
        assertThat(statsOf(overview).get("todo_total")).isEqualTo(0);
        assertThat(statesOf(overview))
                .containsEntry(ProductionStuckPointService.STATE_NOT_STARTED, 0)
                .containsEntry(ProductionStuckPointService.STATE_IN_PROGRESS, 0)
                .containsEntry(ProductionStuckPointService.STATE_COMPLETED, 0);
        assertThat(byTypeOf(overview)).allSatisfy((type, count) -> assertThat(count).isZero());
    }

    @Test
    @DisplayName("🔴 第一屏条数与第二屏计数同源：N == stats.todo_total == Σ by_type == 渲染条数")
    void countsComeFromTheSameSingleSource() {
        setUpStuckScenario(6.0, THRESHOLD);
        // 再加一张「待发货」的单（与卡点同刻同数据）
        when(orderMapper.selectList(any())).thenAnswer(invocation -> {
            Set<Object> values = paramsOf(invocation.getArgument(0));
            if (values.contains("producing")) {
                return List.of(order("producing"));
            }
            if (values.contains("confirmed")) {
                return List.of();
            }
            return List.of(order("producing"));
        });
        when(orderItemMapper.selectList(any())).thenReturn(List.of(processingItem()));
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT)).thenReturn(1L);

        Map<String, Object> overview = service.overview(TENANT, NOW);

        int firstScreen = todosOf(overview).size();
        int secondScreen = (int) statsOf(overview).get("todo_total");
        int sumByType = byTypeOf(overview).values().stream().mapToInt(Integer::intValue).sum();
        assertThat(overview.get("todo_total")).isEqualTo(firstScreen);
        // 同刻同数据下：卡在哪 1 条（等 6h > 阈值 4h）+ 待发货 1 条（加工单已完成）= 2 条
        assertThat(firstScreen).isEqualTo(2).isEqualTo(secondScreen).isEqualTo(sumByType);
        // 没有重复条目（同一订单不会在两类里各出现一次）
        assertThat(todosOf(overview).stream().map(todo -> todo.get("id")).distinct().count())
                .isEqualTo(firstScreen);
    }

    @Test
    @DisplayName("🔴 每条待办都带确定性判据 id + 判据数据（无一条来自 LLM 的凭据）")
    void everyTodoCarriesADeterministicCriterion() {
        setUpOrderScenario(order("producing"), 1L, 4);

        for (Map<String, Object> todo : todosOf(service.overview(TENANT, NOW))) {
            assertThat(ProductionTodoService.CRITERIA).contains(String.valueOf(todo.get("criterion")));
            assertThat(String.valueOf(todo.get("title"))).isNotBlank();
            assertThat(String.valueOf(todo.get("reason"))).isNotBlank();
            assertThat(evidenceOf(todo)).isNotEmpty();
            assertThat(String.valueOf(todo.get("link"))).startsWith("/pages/production/order-detail/index?orderId=");
        }
    }

    // ============================================================ ⑤ 跨租户

    @Test
    @DisplayName("跨租户 fail-closed：**每一条**查询都带 tenant_id 条件，且候选单查询真的下发本租户值")
    void everyQueryIsTenantScoped() {
        setUpStuckScenario(6.0, THRESHOLD);
        setUpOrderScenario(order("producing"), 1L, 4);

        service.overview(TENANT, NOW);

        List<Object> wrappers = new ArrayList<>();
        wrappers.addAll(captured(orderSetMapper));
        wrappers.addAll(captured(positionOperationMapper));
        wrappers.addAll(captured(processingOrderMapper));
        wrappers.addAll(captured(orderMapper));
        wrappers.addAll(captured(orderItemMapper));

        assertThat(wrappers).isNotEmpty();
        assertThat(wrappers).allSatisfy(wrapper ->
                assertThat(sqlOf(wrapper)).as("查询条件：%s", sqlOf(wrapper)).contains("tenant_id"));

        // 值级判据（形态同 CraftCalcConfigMapperTest / ProductionControllerTest 的既有先例）：
        // 候选订单查询必须把**本租户值**下发给 wrapper（少了下发 ⇒ 要么串租户、要么全表扫）
        @SuppressWarnings("unchecked")
        org.mockito.ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<Order>> captor =
                org.mockito.ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
        org.mockito.Mockito.verify(orderMapper, org.mockito.Mockito.atLeastOnce())
                .selectList(captor.capture());
        assertThat(captor.getAllValues()).anySatisfy(wrapper ->
                assertThat(paramsOf(wrapper)).as("查询参数：%s", paramsOf(wrapper)).contains(TENANT));
    }

    // ============================================================ 夹具

    /**
     * 发货守卫的实现点（issue #8681，P2-1e）：待办服务改为**直接依赖** {@code OrderLifecycleService}
     * （门面转发已删除）。这里用**真实对象**、只装配本路径会碰的三个协作者 —— 其余留 null，
     * 一旦被触碰就 NPE 当场暴露（不静默走空实现）。
     */
    private com.migao.admin.service.OrderLifecycleService newLifecycleService() {
        return new com.migao.admin.service.OrderLifecycleService(orderMapper, orderItemMapper, null,
                processingOrderMapper, null, null, null, null, null, null, null, null);
    }

    private ProductionTodoService newService(double thresholdHours) {
        stuckPointService = new ProductionStuckPointService(
                new ProductionService(processingOrderMapper, positionOperationMapper, workLogMapper,
                        orderMapper, orderItemMapper, null),
                positionOperationMapper, orderSetMapper, thresholdHours);
        return new ProductionTodoService(stuckPointService, orderQueryService, orderMapper,
                processingOrderMapper, positionOperationMapper, newLifecycleService());
    }

    /** 卡点场景（issue #9851）：这道没开工且**实例创建**在 {@code stalledHours} 小时前。 */
    private void setUpStuckScenario(double stalledHours, double thresholdHours) {
        service = newService(thresholdHours);
        ProcessingPositionOperation previous = op("op-prev", 1, "精裁-布", "11", "11",
                NOW.minusHours(6));
        previous.setCreatedAt(NOW.minusHours(6));
        ProcessingPositionOperation waiting = op("op-next", 2, "三边", "11", "0", null);
        waiting.setCreatedAt(NOW.minusMinutes((long) (stalledHours * 60)));
        when(orderSetMapper.selectList(any())).thenReturn(List.of(set()));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(previous, waiting));
        when(processingOrderMapper.selectList(any())).thenReturn(List.of(processingOrder()));
        when(orderMapper.selectList(any())).thenReturn(List.of(order("shipped")));
    }

    /** 订单场景：一张候选单（含加工项）+ 指定数量的活跃工序实例。 */
    private void setUpOrderScenario(Order order, long completedProcessingOrders, int instances) {
        service = newService(THRESHOLD);
        when(orderMapper.selectList(any())).thenReturn(List.of(order));
        when(orderItemMapper.selectList(any())).thenReturn(List.of(processingItem()));
        when(processingOrderMapper.countCompletedByOrderId(ORDER_ID, TENANT))
                .thenReturn(completedProcessingOrders);
        when(processingOrderMapper.selectList(any())).thenReturn(List.of(processingOrder()));
        List<ProcessingPositionOperation> ops = new ArrayList<>();
        for (int i = 0; i < instances; i++) {
            ops.add(op("op-" + i, i + 1, "三边", "11", "0", null));
        }
        when(positionOperationMapper.selectList(any())).thenReturn(ops);
        assertThat(orderQueryService.hasProcessingItems(order)).isTrue();
    }

    private static Order order(String status) {
        return Order.builder().id(ORDER_ID).tenantId(TENANT).orderNo(ORDER_NO)
                .status(status).deleted(0).build();
    }

    private static OrderItem processingItem() {
        return OrderItem.builder().id(ITEM_ID).orderId(ORDER_ID).tenantId(TENANT).deleted(0)
                .processingInfo(Map.of("processingItems", List.of(Map.of("name", "打孔"))))
                .build();
    }

    /** 卖布行（issue #7079）：按米卖布 ⇒ 行上**没有加工项**，只有 {@code saleForm=布料}。 */
    private static OrderItem fabricItem() {
        return OrderItem.builder().id("oi-fabric").orderId(ORDER_ID).tenantId(TENANT).deleted(0)
                .processingInfo(Map.of("saleForm", "布料"))
                .build();
    }

    /** 卖布单场景：一张候选单（**只有卖布行、无加工项**）+ 标称数量的活跃工序实例。 */
    private void setUpFabricOrderScenario(Order order, int instances) {
        service = newService(THRESHOLD);
        when(orderMapper.selectList(any())).thenReturn(List.of(order));
        when(orderItemMapper.selectList(any())).thenReturn(List.of(fabricItem()));
        when(processingOrderMapper.selectList(any())).thenReturn(List.of(processingOrder()));
        List<ProcessingPositionOperation> ops = new ArrayList<>();
        for (int i = 0; i < instances; i++) {
            ops.add(op("op-" + i, i + 1, "打包", "11", "0", null));
        }
        when(positionOperationMapper.selectList(any())).thenReturn(ops);
        // 前置自断言：卖布单确实**没有加工项**（否则「卖布单进得来」证明不了判据换过）
        assertThat(orderQueryService.hasProcessingItems(order)).isFalse();
    }

    private static ProcessingOrder processingOrder() {
        return ProcessingOrder.builder().id(PO_ID).tenantId(TENANT).orderId(ORDER_ID)
                .status("completed").deleted(0).build();
    }

    private static ProcessingOrderSet set() {
        return ProcessingOrderSet.builder().id(SET_ID).tenantId(TENANT).processingOrderId(PO_ID)
                .setNo(SET_NO).setIndex(1).deleted(0).build();
    }

    private static ProcessingPositionOperation op(String id, Integer seq, String operationName,
                                                 String qty, String doneQty, OffsetDateTime doneAt) {
        return ProcessingPositionOperation.builder()
                .id(id).tenantId(TENANT).processingOrderId(PO_ID).setId(SET_ID).setNo(SET_NO)
                .orderItemId(ITEM_ID).positionKind("布帘").positionName("布艺遮光帘A")
                .seq(seq).operationName(operationName).unit("米")
                .qty(new BigDecimal(qty))
                .doneQty(doneQty == null ? null : new BigDecimal(doneQty))
                .doneAt(doneAt).deleted(0).build();
    }

    // ============================================================ 断言工具

    private static List<Map<String, Object>> todosOf(Map<String, Object> overview) {
        return nonNullList(overview.get("todos"));
    }

    private static Map<String, Object> statsOf(Map<String, Object> overview) {
        return mapOf(overview.get("stats"));
    }

    private static Map<String, Object> statesOf(Map<String, Object> overview) {
        return mapOf(statsOf(overview).get("operations"));
    }

    private static Map<String, Integer> byTypeOf(Map<String, Object> overview) {
        Map<String, Integer> counts = new java.util.LinkedHashMap<>();
        mapOf(statsOf(overview).get("by_type")).forEach((key, value) ->
                counts.put(key, ((Number) value).intValue()));
        return counts;
    }

    private static Map<String, Object> evidenceOf(Map<String, Object> todo) {
        return mapOf(todo.get("evidence"));
    }

    private static Map<String, Object> firstRow(Object rows) {
        return nonNullList(rows).get(0);
    }

    private static Map<String, Object> firstRowMap(Object row) {
        return mapOf(row);
    }

    private static Map<String, Object> mapOf(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new java.util.LinkedHashMap<>();
            map.forEach((key, item) -> copy.put(String.valueOf(key), item));
            return copy;
        }
        return Map.of();
    }

    private static List<Map<String, Object>> nonNullList(Object value) {
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Object item : list) {
            rows.add(mapOf(item));
        }
        return rows;
    }

    /** MyBatis-Plus wrapper 的查询参数值集（`getParamNameValuePairs` 在 `AbstractWrapper` 上，按实现类读）。 */
    private static Set<Object> paramsOf(Object wrapper) {
        if (wrapper instanceof AbstractWrapper<?, ?, ?> abstractWrapper) {
            return new LinkedHashSet<>(abstractWrapper.getParamNameValuePairs().values());
        }
        return Set.of();
    }

    /** wrapper 的 SQL 条件片段（形态判据：`tenant_id` 条件必须在里面）。 */
    private static String sqlOf(Object wrapper) {
        return wrapper instanceof AbstractWrapper<?, ?, ?> abstractWrapper
                ? String.valueOf(abstractWrapper.getSqlSegment()) : "";
    }

    /**
     * 已捕获的 wrapper 清单。
     *
     * <p>用 Mockito 的 {@code mockingDetails} 取全部调用参数（不逐个测试写捕获器 ⇒ 新增查询自动进面，
     * 不会因为「忘了加捕获」而让跨租户判据变成空断言）。</p>
     */
    private static List<Object> captured(Object mock) {
        List<Object> wrappers = new ArrayList<>();
        for (var invocation : org.mockito.Mockito.mockingDetails(mock).getInvocations()) {
            for (Object argument : invocation.getArguments()) {
                if (argument instanceof AbstractWrapper<?, ?, ?> wrapper) {
                    wrappers.add(wrapper);
                }
            }
        }
        wrappers.removeIf(Objects::isNull);
        return wrappers;
    }
}
