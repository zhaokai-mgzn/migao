// case_ids: PG-018, PG-058, BM-086, WH-014
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 套件只读面（issue #5247 的 admin-api 半边）的**服务层**判据。
 *
 * <p><b>本测试的核心不是「三个端点会不会转发」，而是「聚合只有一份」</b>（这一条是硬要求）：
 * ① {@code ProcessingSetReadService.setOverview} 是套 → 部位 → 工序的**唯一**实现
 * （原在 {@code ProductionScanService}，本单原样搬走 ⇒ 本单不得出现第二份）；
 * ② 判据一（等价）：工人扫码面（{@link ProductionScanService#resolve}）的 {@code set_overview}
 * 与套件读面的 {@code set_overview} 对同一份数据**逐值相等**；
 * ③ 判据二（注入式、会红）：用真实子类单点改聚合（{@code set_no} ⇒ {@code MUTATED-5247}）⇒
 * <b>两侧同时变</b>；若哪一侧偷偷写回了自己的聚合，该断言立刻红（它就不再跟着变）；
 * ④ 判据三（结构性）：{@code ProductionScanService} **不得**再声明聚合相关的方法
 * （{@code setOverview} / {@code overviewOperationView} / {@code positionView} / {@code positionEntry}
 * / {@code listSetOperations} / {@code listOrderOperations} / {@code completedAt}）。
 * 真实源码单点变异（改共享实现 ⇒ 本类与 {@code ProductionScanCompleteServiceTest} 同红）的真输出见 PR。</p>
 *
 * <p><b>装配纪律</b>：{@link ProductionService} / {@link ProcessingSetReadService} 用**真实对象**
 * （只 mock Mapper）—— {@code progressOf} / {@code isDone} 是进度与「做完没」的唯一口径，
 * mock 掉它们等于把被测口径换成桩（「绿了但没跑」）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProcessingSetReadService 套件只读面（issue #5247）")
class ProcessingSetReadServiceTest {

    private static final Long TENANT = 1L;
    private static final Long OTHER_TENANT = 2L;
    private static final String ORDER_ID = "order-1";
    private static final String ORDER_NO = "SO-20260923-0001";
    private static final String PO_ID = "po-1";
    private static final String PO_NO = "CSO260915-02615";
    private static final String SET_ID = "set-14";
    private static final String SET_NO = PO_NO + "-014";
    private static final String ITEM_CLOTH = "oi-cloth";
    private static final String ITEM_GAUZE = "oi-gauze";
    private static final String TOKEN = "read-api-token-5247";

    /** 聚合的键集（冻结；`position` 类字段缺值给 null 而不是省键）。 */
    private static final List<String> OVERVIEW_KEYS =
            List.of("set_no", "set_index", "positions");
    /** ⚠️ `remark`（issue #5685）为**新增键**（部位级备注，未填 ⇒ null）：键恒在。 */
    private static final List<String> POSITION_KEYS =
            List.of("order_item_id", "position_kind", "position_name", "remark", "operations");
    private static final List<String> OPERATION_KEYS = List.of("operation_id", "logical_name", "position",
            "qty", "unit", "unit_price", "status", "done_qty", "workers", "reported_at");
    private static final List<String> DETAIL_KEYS = List.of("set_id", "set_no", "set_index", "craft_line_id",
            "processing_order_id", "processing_order_no", "order_id", "order_no", "completed", "completed_at",
            "set_overview", "progress");
    private static final List<String> LIST_ROW_KEYS = List.of("set_id", "set_no", "set_index", "craft_line_id",
            "processing_order_id", "processing_order_no", "order_id", "order_no", "total_operations",
            "done_operations", "progress_percent", "completed");
    private static final List<String> SCAN_PROGRESS_KEYS = List.of("order_id", "order_no",
            "processing_order_id", "processing_order_no", "total_sets", "completed_sets", "total_operations",
            "done_operations", "progress_percent", "sets");
    private static final List<String> SCAN_PROGRESS_SET_KEYS = List.of("set_id", "set_no", "set_index",
            "completed", "completed_at", "total_operations", "done_operations", "progress_percent");

    @Mock
    private ProcessingOrderSetMapper orderSetMapper;
    @Mock
    private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private ProcessingOrderMapper processingOrderMapper;
    @Mock
    private OrderMapper orderMapper;
    @Mock
    private ProductionWorkLogMapper workLogMapper;
    @Mock
    private ProcessingSetPartTokenMapper setPartTokenMapper;
    @Mock
    private ClientRequestIdService clientRequestIdService;
    @Mock
    private ProductionOperationQueryService operationQueryService;

    private ProductionService productionService;
    private ProcessingSetReadService service;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(TENANT);
        productionService = new ProductionService(processingOrderMapper, positionOperationMapper,
                workLogMapper, orderMapper, orderItemMapper, clientRequestIdService);
        service = new ProcessingSetReadService(orderSetMapper, positionOperationMapper, orderItemMapper,
                processingOrderMapper, orderMapper, productionService);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ══════════════════ 交付物 2：套件详情（套 → 部位 → 工序明细）

    @Test
    @DisplayName("详情键集冻结（12 键）+ 三层形状（set_overview/positions/operations）键集冻结")
    void detailFreezesKeySets() {
        stubDetail();

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);

        assertThat(detail.keySet()).as("详情冻结键集：不得删键").containsExactlyInAnyOrderElementsOf(DETAIL_KEYS);
        assertThat(detail).containsEntry("set_id", SET_ID).containsEntry("set_no", SET_NO)
                .containsEntry("set_index", 14).containsEntry("processing_order_no", PO_NO)
                .containsEntry("order_no", ORDER_NO);

        @SuppressWarnings("unchecked")
        Map<String, Object> overview = (Map<String, Object>) detail.get("set_overview");
        assertThat(overview.keySet()).containsExactlyInAnyOrderElementsOf(OVERVIEW_KEYS);
        assertThat(overview).containsEntry("set_no", SET_NO).containsEntry("set_index", 14);

        List<Map<String, Object>> positions = positionsOf(overview);
        assertThat(positions).as("两个部位：布帘 + 纱帘").hasSize(2);
        for (Map<String, Object> position : positions) {
            assertThat(position.keySet()).as("部位键集冻结（缺值给 null 而不是省键）")
                    .containsExactlyInAnyOrderElementsOf(POSITION_KEYS);
        }
        for (Map<String, Object> position : positions) {
            for (Map<String, Object> operation : operationsOf(position)) {
                assertThat(operation.keySet()).as("工序 9 键冻结（应做数量/单位/单价/状态/已报数量）")
                        .containsExactlyInAnyOrderElementsOf(OPERATION_KEYS);
            }
        }
    }

    @Test
    @DisplayName("🔴 部位级备注（issue #5685）：订单行 processing_info.remark 透传到 positions[]；未填 = null（不造值）")
    void itemRemarkFlowsIntoSetOverview() {
        stubDetail();
        when(orderItemMapper.selectById(ITEM_CLOTH))
                .thenReturn(orderItemWithRemark(ITEM_CLOTH, "  公式--48个折  "));
        when(orderItemMapper.selectById(ITEM_GAUZE)).thenReturn(orderItemWithRemark(ITEM_GAUZE, "   "));

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);
        @SuppressWarnings("unchecked")
        Map<String, Object> overview = (Map<String, Object>) detail.get("set_overview");

        assertThat(positionOf(overview, ITEM_CLOTH))
                .as("填了备注 ⇒ 透传（首尾空白 trim 后逐字）").containsEntry("remark", "公式--48个折");
        Map<String, Object> gauze = positionOf(overview, ITEM_GAUZE);
        assertThat(gauze).as("键恒在（消费方不必写分支）").containsKey("remark");
        assertThat(gauze.get("remark")).as("纯空白 = 未填 ⇒ null（不造空串）").isNull();
    }

    @Test
    @DisplayName("🔴 部位级备注：不越租户 + 非 Map 形态按未填处理（issue #5685）")
    void itemRemarkIsTenantScopedAndTolerant() {
        stubDetail();
        when(orderItemMapper.selectById(ITEM_CLOTH)).thenReturn(OrderItem.builder()
                .id(ITEM_CLOTH).tenantId(OTHER_TENANT).productName("别人的货")
                .processingInfo(Map.of("remark", "别家备注")).build());
        // 字符串形态只在**自定义 @Select 路径**出现（typeHandler 不生效）；本读面走 BaseMapper，
        // 不经过那条路 ⇒ 非 Map 一律按「未填」处理（不解析、不猜）
        when(orderItemMapper.selectById(ITEM_GAUZE)).thenReturn(OrderItem.builder()
                .id(ITEM_GAUZE).tenantId(TENANT).productName("纱")
                .processingInfo("{\"remark\":\"字符串形态\"}").build());

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);
        @SuppressWarnings("unchecked")
        Map<String, Object> overview = (Map<String, Object>) detail.get("set_overview");

        assertThat(positionOf(overview, ITEM_CLOTH).get("remark"))
                .as("别的租户的行 ⇒ 读不到（不越租户）").isNull();
        assertThat(positionOf(overview, ITEM_GAUZE).get("remark"))
                .as("非 Map 形态 ⇒ 未填（本类不走自定义 @Select 路径）").isNull();
    }

    @Test
    @DisplayName("🔴 未定价 ≠ 0 元（V90 / #4696）：unit_price 为 null 时读面原样 null，不折 0")
    void unpricedOperationKeepsNullUnitPrice() {
        stubDetail();

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);
        Map<String, Object> unpriced = operationOf(detail, "op-2");

        assertThat(unpriced).as("键必须在场（不得省键）").containsKey("unit_price");
        assertThat(unpriced.get("unit_price")).as("未定价保持 null，绝不折 0").isNull();
        assertThat(unpriced).containsEntry("status", "pending");
        assertThat(unpriced.get("done_qty")).as("已报数量原样（6.00 米）")
                .isEqualTo(new BigDecimal("6.00"));
        assertThat(unpriced.get("qty")).as("应做数量（11.00 米）").isEqualTo(new BigDecimal("11.00"));
    }

    @Test
    @DisplayName("🔴 报工人（issue #10070）：set_overview.operations[].workers = normal 报工去重（首次序、空名未署名、返工不计）")
    void overviewCarriesWorkersWhoReportedEachOperation() {
        stubDetail();
        when(workLogMapper.selectList(any())).thenReturn(List.of(
                ProductionWorkLog.builder().id("l1").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-1").workerName("张三").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T08:00:00+08:00")).build(),
                ProductionWorkLog.builder().id("l2").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-1").workerName("张三").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T08:30:00+08:00")).build(),
                ProductionWorkLog.builder().id("l3").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-1").workerName("李四").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T09:00:00+08:00")).build(),
                ProductionWorkLog.builder().id("l4").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-1").workerName("王五").workType("rework")
                        .createdAt(OffsetDateTime.parse("2026-09-23T09:10:00+08:00")).build(),
                ProductionWorkLog.builder().id("l5").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-2").workerName("  ").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T09:20:00+08:00")).build()));

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);

        assertThat(operationOf(detail, "op-1").get("workers"))
                .as("去重 + 首次报工序 + 只取 normal（返工不算「谁报的工」）")
                .isEqualTo(List.of("张三", "李四"));
        assertThat(operationOf(detail, "op-2").get("workers"))
                .as("空名统一「未署名」").isEqualTo(List.of("未署名"));
        assertThat(operationOf(detail, "op-3").get("workers"))
                .as("无报工 ⇒ 空数组（键恒在）").isEqualTo(List.of());
        // 报工时间（issue #10247）：最近一次 normal 报工的 created_at（ISO-8601 带偏移）；
        // 返工那一笔（09:10）不算 —— 与报工人同一口径（只取 normal）。
        assertThat(operationOf(detail, "op-1").get("reported_at"))
                .as("最近一次正常报工时间（不是首次、也不含返工）")
                .isEqualTo("2026-09-23T09:00:00+08:00");
        assertThat(operationOf(detail, "op-2").get("reported_at"))
                .as("空名也是正常报工 ⇒ 时间照给").isEqualTo("2026-09-23T09:20:00+08:00");
        assertThat(operationOf(detail, "op-3")).as("无报工 ⇒ reported_at 恒在且为 null")
                .containsEntry("reported_at", null);
    }

    @Test
    @DisplayName("🔴 报工时间排序（issue #10247）：部位内按 reported_at 升序，未报工排最后，同时间保持原序")
    void operationsSortedByReportedAtWithUnreportedLast() {
        stubDetail();
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-a", ITEM_CLOTH, "布帘", 1, "精裁-布", "裁剪", "米", "12.30", "0", "3.50", "pending"),
                op("op-b", ITEM_CLOTH, "布帘", 2, "定型-布", "车位", "米", "11.00", "0", null, "pending"),
                op("op-c", ITEM_CLOTH, "布帘", 3, "复烫-布", "车位", "米", "11.00", "0", null, "pending"),
                op("op-d", ITEM_CLOTH, "布帘", 4, "外帘打卷-布", "后道", "套", "1.00", "0", null, "pending"),
                op("op-e", ITEM_GAUZE, "纱帘", 1, "精裁-纱", "裁剪", "米", "8.00", "0", "2.00", "pending")));
        when(workLogMapper.selectList(any())).thenReturn(List.of(
                ProductionWorkLog.builder().id("l1").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-b").workerName("张三").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T10:00:00+08:00")).build(),
                ProductionWorkLog.builder().id("l2").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-c").workerName("李四").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T09:00:00+08:00")).build(),
                ProductionWorkLog.builder().id("l3").tenantId(TENANT).processingOrderId(PO_ID)
                        .operationId("op-e").workerName("王五").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T08:30:00+08:00")).build()));

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);
        @SuppressWarnings("unchecked")
        Map<String, Object> overview = (Map<String, Object>) detail.get("set_overview");
        assertThat(positionsOf(overview)).extracting(p -> String.valueOf(p.get("order_item_id")))
                .as("纱帘最早报工（08:30）⇒ 排在布帘（最早 09:00）之前")
                .containsExactly(ITEM_GAUZE, ITEM_CLOTH);
        List<Map<String, Object>> operations = operationsOf(positionOf(overview, ITEM_CLOTH));

        assertThat(operations).extracting(o -> String.valueOf(o.get("operation_id")))
                .as("09:00 的 op-c → 10:00 的 op-b → 未报工的按原序（op-a / op-d）排最后")
                .containsExactly("op-c", "op-b", "op-a", "op-d");
    }

    @Test
    @DisplayName("🔴 套完工 = 打包工序报满：其它工序未报满也 completed=true（打包是最后一道，issue #10348）")
    void completedWhenPackingDoneEvenIfOtherOperationsPending() {
        stubDetail();
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-1", ITEM_CLOTH, "布帘", 1, "精裁-布", "裁剪", "米", "12.30", "12.30", "3.50", "done",
                        OffsetDateTime.parse("2026-09-23T08:00:00+08:00")),
                op("op-2", ITEM_CLOTH, "布帘", 2, "打包", "后道", "套", "1.00", "1.00", null, "done",
                        OffsetDateTime.parse("2026-09-23T09:30:00+08:00")),
                op("op-3", ITEM_GAUZE, "纱帘", 1, "外帘装袋-纱", "后道", "套", "1.00", "0", null, "pending")));

        Map<String, Object> detail = service.setDetail(SET_ID, TENANT);

        assertThat(detail).as("打包报满 ⇒ 该套已完工，不再等其它工序").containsEntry("completed", true);
        assertThat(detail.get("completed_at")).isEqualTo(OffsetDateTime.parse("2026-09-23T09:30:00+08:00"));
    }

    @Test
    @DisplayName("🔴 打包工序未报满 ⇒ completed=false（即使其它工序都报满）")
    void packingPendingIsNotCompleted() {
        stubDetail();
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-1", ITEM_CLOTH, "布帘", 1, "精裁-布", "裁剪", "米", "12.30", "12.30", "3.50", "done"),
                op("op-2", ITEM_CLOTH, "布帘", 2, "打包", "后道", "套", "1.00", "0", null, "pending")));

        assertThat(service.setDetail(SET_ID, TENANT)).containsEntry("completed", false);
    }

    @Test
    @DisplayName("🔴 无打包工序（空套 / 存量脏数据）⇒ completed=false，不把无事可做说成完工")
    void noPackingOperationIsNotCompleted() {
        stubDetail(); // ops() 只有精裁/定型/三边，没有打包工序

        assertThat(service.setDetail(SET_ID, TENANT)).containsEntry("completed", false);
    }

    @Test
    @DisplayName("🔴 订单级套完成度按打包工序计数（completed_sets，issue #10348）")
    void setCompletionCountsPackingDoneSets() {
        when(processingOrderMapper.selectActiveByOrderIds(any(), any())).thenReturn(List.of(po()));
        when(orderSetMapper.selectList(any())).thenReturn(List.of(set()));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-1", ITEM_CLOTH, "布帘", 1, "精裁-布", "裁剪", "米", "12.30", "0", "3.50", "pending"),
                op("op-2", ITEM_CLOTH, "布帘", 2, "打包", "后道", "套", "1.00", "1.00", null, "done")));

        Map<String, Map<String, Object>> completion =
                service.setCompletionByOrderIds(List.of(ORDER_ID), TENANT);

        assertThat(completion.get(ORDER_ID)).containsEntry("total_sets", 1).containsEntry("completed_sets", 1);

        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-2", ITEM_CLOTH, "布帘", 2, "打包", "后道", "套", "1.00", "0", null, "pending")));
        assertThat(service.setCompletionByOrderIds(List.of(ORDER_ID), TENANT).get(ORDER_ID))
                .containsEntry("completed_sets", 0);
    }

    @Test
    @DisplayName("待出库列表轻量套摘要（issue #10639）：只取加工单号 + 套数，不逐单查工序")
    void summarySkipsOperationQueries() {
        when(processingOrderMapper.selectActiveByOrderIds(any(), any())).thenReturn(List.of(po()));
        when(orderSetMapper.selectList(any())).thenReturn(List.of(set()));

        Map<String, Map<String, Object>> summary = service.setSummaryByOrderIds(List.of(ORDER_ID), TENANT);

        assertThat(summary.get(ORDER_ID))
                .containsEntry("processing_order_id", PO_ID)
                .containsEntry("processing_order_no", PO_NO)
                .containsEntry("total_sets", 1)
                .doesNotContainKey("completed_sets");
        verify(positionOperationMapper, never()).selectList(any());
    }

    // ══════════════════ 交付物 1：套件列表（分页 + 租户/软删过滤）

    @Test
    @DisplayName("列表行键集冻结（12 键）+ 分页信封 + 进度取自同一份 progressOf")
    void listFreezesRowKeysAndProgress() {
        stubDetail();
        when(orderSetMapper.selectPage(any(), any())).thenReturn(setPage());

        PageResponse<Map<String, Object>> result = service.listSets(null, null, 1, 20, TENANT);

        assertThat(result.getTotal()).isEqualTo(1L);
        assertThat(result.getPage()).isEqualTo(1L);
        assertThat(result.getSize()).isEqualTo(20L);
        Map<String, Object> row = result.getItems().get(0);
        assertThat(row.keySet()).containsExactlyInAnyOrderElementsOf(LIST_ROW_KEYS);
        assertThat(row).containsEntry("set_no", SET_NO).containsEntry("order_no", ORDER_NO)
                .containsEntry("processing_order_no", PO_NO)
                .containsEntry("total_operations", 3).containsEntry("done_operations", 2)
                .containsEntry("progress_percent", 67).containsEntry("completed", false);
    }

    @Test
    @DisplayName("🔴 租户 + 软删是**显式**条件（不依赖多租户拦截器）：套查询与订单查询都带 tenant_id/deleted")
    void queriesCarryTenantAndDeletedExplicitly() {
        stubDetail();
        when(orderSetMapper.selectPage(any(), any())).thenReturn(setPage());
        when(processingOrderMapper.selectList(any())).thenReturn(List.of(po()));
        // 订单号过滤走既有四形态解析（form ② `order_no` 兜底）—— tenant 由它兜住
        when(orderMapper.selectOne(any())).thenReturn(order());

        service.listSets(ORDER_NO, null, 1, 20, TENANT);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<QueryWrapper<ProcessingOrderSet>> setsCaptor =
                ArgumentCaptor.forClass(QueryWrapper.class);
        verify(orderSetMapper).selectPage(any(), setsCaptor.capture());
        QueryWrapper<ProcessingOrderSet> setsWrapper = setsCaptor.getValue();
        // MP 的 wrapper 参数是**惰性**的（要物化 SQL 段才落 paramNameValuePairs）——
        // 字符串列名 ⇒ 物化不需要 TableInfo 缓存，单测里可安全取
        assertThat(setsWrapper.getSqlSegment()).as("套查询条件").contains("tenant_id", "deleted");
        assertThat(setsWrapper.getParamNameValuePairs().values())
                .as("套查询：tenant_id=1 + deleted=0 必须显式在场")
                .contains(TENANT, 0);

        // 加工单按 order_id + tenant + deleted 取（能走到这一步 = resolveOrder 已按租户解析成功）
        @SuppressWarnings("unchecked")
        ArgumentCaptor<QueryWrapper<ProcessingOrder>> poCaptor = ArgumentCaptor.forClass(QueryWrapper.class);
        verify(processingOrderMapper).selectList(poCaptor.capture());
        QueryWrapper<ProcessingOrder> poWrapper = poCaptor.getValue();
        assertThat(poWrapper.getSqlSegment()).contains("order_id", "tenant_id", "deleted");
        assertThat(poWrapper.getParamNameValuePairs().values())
                .as("加工单查询：tenant_id=1 + deleted=0 + order_id 必须显式在场")
                .contains(TENANT, 0, ORDER_ID);
    }

    // ══════════════════ 交付物 3：扫码循环进度

    @Test
    @DisplayName("扫码进度键集冻结（10 键 + 每套 8 键）+ 汇总口径 = 全部活跃工序实例报满率")
    void scanProgressFreezesKeySets() {
        stubDetail();
        when(processingOrderMapper.selectOne(any())).thenReturn(po());
        when(orderSetMapper.selectList(any())).thenReturn(List.of(set()));

        Map<String, Object> progress = service.scanProgress(null, PO_NO, TENANT);

        assertThat(progress.keySet()).containsExactlyInAnyOrderElementsOf(SCAN_PROGRESS_KEYS);
        assertThat(progress).containsEntry("processing_order_no", PO_NO).containsEntry("order_no", ORDER_NO)
                .containsEntry("total_sets", 1).containsEntry("completed_sets", 0)
                .containsEntry("total_operations", 3).containsEntry("done_operations", 2)
                .containsEntry("progress_percent", 67);

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sets = (List<Map<String, Object>>) progress.get("sets");
        assertThat(sets).hasSize(1);
        assertThat(sets.get(0).keySet()).containsExactlyInAnyOrderElementsOf(SCAN_PROGRESS_SET_KEYS);
        assertThat(sets.get(0)).containsEntry("set_no", SET_NO).containsEntry("completed", false)
                .containsEntry("progress_percent", 67);
    }

    @Test
    @DisplayName("按订单号且该订单还没有加工单 ⇒ 零值行（与既有 progress 的「还没生产就是 0」同口径）")
    void scanProgressZeroFilledWithoutProcessingOrder() {
        when(orderMapper.selectOne(any())).thenReturn(order());
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT)).thenReturn(null);

        Map<String, Object> progress = service.scanProgress(ORDER_NO, null, TENANT);

        assertThat(progress.keySet()).containsExactlyInAnyOrderElementsOf(SCAN_PROGRESS_KEYS);
        assertThat(progress).containsEntry("order_no", ORDER_NO).containsEntry("processing_order_id", null)
                .containsEntry("processing_order_no", null).containsEntry("total_sets", 0)
                .containsEntry("done_operations", 0).containsEntry("progress_percent", 0);
        assertThat((List<?>) progress.get("sets")).isEmpty();
    }

    @Test
    @DisplayName("两个标识都不给 ⇒ 422 VALIDATION_ERROR（不猜一个全租户的全量进度）")
    void scanProgressNeedsAnIdentifier() {
        assertThatThrownBy(() -> service.scanProgress(null, "  ", TENANT))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("至少要给一个")
                .extracting(e -> ((BusinessException) e).getCode())
                .isEqualTo("VALIDATION_ERROR");
    }

    // ══════════════════ 租户 / 软删 fail-closed（PG-011 同族）

    @Test
    @DisplayName("🔴 跨租户 / 已软删 / 不存在的套 ⇒ 404（fail-closed，不返回别人的数据）")
    void crossTenantOrDeletedSetIs404() {
        when(orderSetMapper.selectById(SET_ID)).thenReturn(setWith(TENANT, 1));
        assertThatThrownBy(() -> service.setDetail(SET_ID, TENANT))
                .isInstanceOf(BusinessException.class).hasMessageContaining("不存在");

        when(orderSetMapper.selectById(SET_ID)).thenReturn(setWith(OTHER_TENANT, 0));
        assertThatThrownBy(() -> service.setDetail(SET_ID, TENANT))
                .isInstanceOf(BusinessException.class).hasMessageContaining("不存在");

        when(orderSetMapper.selectById(SET_ID)).thenReturn(null);
        assertThatThrownBy(() -> service.setDetail(SET_ID, TENANT))
                .isInstanceOf(BusinessException.class).hasMessageContaining("不存在");
    }

    @Test
    @DisplayName("🔴 点名的加工单号查不到 ⇒ 404（不静默给空页/零值行）")
    void unknownProcessingOrderNoIs404() {
        when(processingOrderMapper.selectOne(any())).thenReturn(null);
        assertThatThrownBy(() -> service.scanProgress(null, "CSO-NOT-EXIST", TENANT))
                .isInstanceOf(BusinessException.class).hasMessageContaining("加工单");

        assertThatThrownBy(() -> service.listSets(null, "CSO-NOT-EXIST", 1, 20, TENANT))
                .isInstanceOf(BusinessException.class).hasMessageContaining("加工单");
    }

    // ══════════════════ 结构性判据：聚合只有一份

    /**
     * 工人扫码面的部位明细键（母单 #5161 / P0-C，与 {@code ProductionScanService.POSITION_DETAIL_KEYS}
     * 逐字同表 —— 两份清单漂移 ⇒ 本测试红）。
     */
    /**
     * 工人扫码面在**已共享的聚合**之上追加的部位明细键（母单 #5161 P0-C 的 9 键 → 母单 #6901 扩为
     * 工人两屏共享的全量键集；**唯一真值** = {@code PositionDetailFields.DETAIL_KEYS}）。
     *
     * <p>🔴 这里**故意写成字面清单**（不引用那个常量）：本判据的作用是「扫码面只多出**既定的**明细键」，
     * 若从常量现取，则「键集被扩」与「剥离清单被同步扩」会一起发生 ⇒ 断言自动跟随、失去判别力。
     * 扩键集必须**同时**改这里 ⇒ 键集漂移当场红（母单 #6901 的收口纪律）。</p>
     *
     * <p>{@code remark} 不在清单里：它是**两侧都有**的既有键（`ProcessingSetReadService` 的
     * `positionEntry` 本来就给），剥掉反而会让两侧不等。</p>
     */
    private static final List<String> SCAN_POSITION_DETAIL_KEYS = List.of(
            // 货号 = **商品货号**（`products.sku_code`，issue #7636）；SKU 码（`sku`）不再下发工人面
            "product_name", "product_code", "color_name", "door_width", "selling_method", "unit",
            "width", "height",
            "curtain_type", "craft", "cutting_mode", "open_count", "is_shaped", "style",
            // 理论褶倍 `fullness` 与 用料公式 / 算料档位（`formula` / `craft_tier`）已按 issue #7636 删除；
            // 实际褶倍 `fullness_actual` 按 issue #7842 删除（用户 2026-10-26 逐字「移除实际褶倍」），
            // 同单补上加工费组合的成员名 `fee_combination_items`
            "fee_combination_items", "pleat_count", "per_panel_pleats", "panels",
            "has_pattern", "pattern_repeat", "special_options",
            "processing_meters", "formula_text",
            "fabric_meters",
            "batch_no", "batch_meters", "component_role",
            // 整卷卷数（issue #7523）：扫码面在共享聚合上追加的标量键
            "roll_count");

    @Test
    @DisplayName("🔴 工人扫码面与套件读面同源：同一份聚合逐值相等 + 扫码面**只**多出既定的明细键")
    void workerScanAndSetReadShareTheSameOverview() {
        stubScan();

        Map<String, Object> scan = scanService(service).resolve(TOKEN, null, TENANT);
        Map<String, Object> read = service.setDetail(SET_ID, TENANT);

        // ① **同一份聚合**（`set_no` / `set_index` / 每个部位的既有四键 + 工序明细）
        //    —— 这条断言是「聚合只有一份」的判据本体，**不得**为新增键而放宽成"子集/逐键抽查"。
        assertThat(stripScanDetailKeys(scan.get("set_overview")))
                .as("两消费者的共享聚合体必须逐值相等（同一份实现）")
                .isEqualTo(read.get("set_overview"));
        // ② 唯一允许的差 = 工人扫码面在**每个部位行**上追加既定的 9 个明细键（母单 #5161 / P0-C）。
        //    断言"差**恰好**是这 9 键"（不是"多了一些键"）：键名/个数一漂 ⇒ 红。
        assertThat(detailKeysAdded((Map<String, Object>) scan.get("set_overview"),
                read.get("set_overview")))
                .as("扫码面相对套件读面多出的键**恰好**是这 9 个（多了/少了都说明有第二份口径）")
                .containsExactlyInAnyOrderElementsOf(SCAN_POSITION_DETAIL_KEYS);
    }

    /** 剥掉工人扫码面追加的明细键 ⇒ 得到应与套件读面**逐值相等**的共享聚合体。 */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> stripScanDetailKeys(Object overviewObject) {
        Map<String, Object> overview = new java.util.LinkedHashMap<>((Map<String, Object>) overviewObject);
        if (overview.get("positions") instanceof List<?> raw) {
            List<Map<String, Object>> positions = new java.util.ArrayList<>();
            for (Object item : raw) {
                Map<String, Object> position = new java.util.LinkedHashMap<>((Map<String, Object>) item);
                for (String key : SCAN_POSITION_DETAIL_KEYS) {
                    position.remove(key);
                }
                positions.add(position);
            }
            overview.put("positions", positions);
        }
        return overview;
    }

    /** 扫码面相对套件读面**多出的键**（逐部位行取并集）。 */
    @SuppressWarnings("unchecked")
    private static java.util.Set<String> detailKeysAdded(Map<String, Object> scanOverview,
                                                         Object readOverviewObject) {
        Map<String, Object> readOverview = (Map<String, Object>) readOverviewObject;
        java.util.Set<String> added = new java.util.LinkedHashSet<>();
        List<Map<String, Object>> scanPositions = (List<Map<String, Object>>) scanOverview.get("positions");
        List<Map<String, Object>> readPositions = (List<Map<String, Object>>) readOverview.get("positions");
        for (int i = 0; i < scanPositions.size(); i++) {
            for (String key : scanPositions.get(i).keySet()) {
                if (!readPositions.get(i).containsKey(key)) {
                    added.add(key);
                }
            }
        }
        return added;
    }

    @Test
    @DisplayName("🔴 注入式（会红）：单点改共享聚合 ⇒ 工人扫码面与套件读面**同时**变")
    void mutatingSharedAggregationChangesBothConsumers() {
        stubScan();
        MutatingReadService mutated = new MutatingReadService();

        Map<String, Object> scan = scanService(mutated).resolve(TOKEN, null, TENANT);
        Map<String, Object> read = mutated.setDetail(SET_ID, TENANT);

        @SuppressWarnings("unchecked")
        Map<String, Object> scanOverview = (Map<String, Object>) scan.get("set_overview");
        @SuppressWarnings("unchecked")
        Map<String, Object> readOverview = (Map<String, Object>) read.get("set_overview");
        assertThat(scanOverview).as("扫码面跟着变").containsEntry("set_no", "MUTATED-5247");
        assertThat(readOverview).as("读面跟着变").containsEntry("set_no", "MUTATED-5247");
        // 比对前剥掉扫码面**追加**的部位明细键（母单 #5161 / P0-C；薄壳的差，见上一条判据）
        // ⇒ 变的是同一处共享聚合 ⇒ 剥壳后两侧仍逐值相等。
        assertThat(stripScanDetailKeys(scanOverview))
                .as("变的是同一处 ⇒ 两侧（共享聚合体）仍逐值相等")
                .isEqualTo(readOverview);
    }

    @Test
    @DisplayName("🔴 结构性：聚合实现**只**在 ProcessingSetReadService（ProductionScanService 不得再声明一份）")
    void aggregationLivesOnlyInTheSharedReadService() {
        List<String> scanMethods = Arrays.stream(ProductionScanService.class.getDeclaredMethods())
                .map(Method::getName).toList();
        assertThat(scanMethods)
                .as("扫码服务里若再长出第二份聚合（含精裁输出清单），本断言必红")
                .doesNotContain("setOverview", "overviewOperationView", "positionView", "positionEntry",
                        "listSetOperations", "listOrderOperations", "completedAt", "productNameOf",
                        "cutPlan", "cutPlanRow");
        assertThat(Arrays.stream(ProcessingSetReadService.class.getDeclaredMethods()).map(Method::getName))
                .as("聚合本体在共享读面里").contains("setOverview")
                .as("精裁输出清单已整体移除（#10812）：共享读面不得再长出 cutPlan")
                .doesNotContain("cutPlan", "cutPlanRow");
    }

    // ══════════════════ 夹具 / 装配 / 工具

    private void stubDetail() {
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set());
        when(processingOrderMapper.selectById(PO_ID)).thenReturn(po());
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order());
        when(positionOperationMapper.selectList(any())).thenReturn(ops());
    }

    /** 工人扫码面的装配（真实对象，只 mock Mapper）：新码 ⇒ 套 × 部位 ⇒ 推断 + set_overview。 */
    private void stubScan() {
        when(setPartTokenMapper.selectOne(any())).thenReturn(ProcessingSetPartToken.builder()
                .id("token-1").tenantId(TENANT).processingOrderId(PO_ID).setId(SET_ID)
                .orderItemId(ITEM_CLOTH).positionKind("布帘").token(TOKEN).deleted(0).build());
        when(operationQueryService.operationsByName(TENANT)).thenReturn(Map.of());
        stubDetail();
    }

    private ProductionScanService scanService(ProcessingSetReadService readService) {
        return new ProductionScanService(setPartTokenMapper, orderSetMapper, processingOrderMapper,
                operationQueryService, productionService,
                new ProductionStuckPointService(productionService, positionOperationMapper, orderSetMapper, 4.0),
                readService, orderMapper);
    }

    /** 单点变异：**只**改共享聚合的一处 ⇒ 所有消费者必须跟着变（注入式判据）。 */
    private final class MutatingReadService extends ProcessingSetReadService {

        private MutatingReadService() {
            super(orderSetMapper, positionOperationMapper, orderItemMapper, processingOrderMapper,
                    orderMapper, productionService);
        }

        @Override
        public Map<String, Object> setOverview(ProcessingOrderSet set,
                                               List<ProcessingPositionOperation> setOperations,
                                               ProcessingOrder po,
                                               Long tenantId) {
            Map<String, Object> overview = super.setOverview(set, setOperations, po, tenantId);
            overview.put("set_no", "MUTATED-5247");
            return overview;
        }
    }

    private Page<ProcessingOrderSet> setPage() {
        Page<ProcessingOrderSet> page = new Page<>(1, 20);
        page.setRecords(List.of(set()));
        page.setTotal(1L);
        return page;
    }

    private ProcessingOrderSet set() {
        return setWith(TENANT, 0);
    }

    private ProcessingOrderSet setWith(Long tenantId, int deleted) {
        return ProcessingOrderSet.builder().id(SET_ID).tenantId(tenantId).processingOrderId(PO_ID)
                .setIndex(14).setNo(SET_NO).craftLineId(ITEM_CLOTH)
                .positionItemIds(List.of(ITEM_CLOTH, ITEM_GAUZE)).deleted(deleted).build();
    }

    private ProcessingOrder po() {
        return ProcessingOrder.builder().id(PO_ID).tenantId(TENANT).orderId(ORDER_ID)
                .processingOrderNo(PO_NO).status("in_processing").deleted(0).build();
    }

    private Order order() {
        return Order.builder().id(ORDER_ID).tenantId(TENANT).orderNo(ORDER_NO).status("producing")
                .deleted(0).build();
    }

    /**
     * 三件工序实例：布帘 2 道（1 完成 1 待做、**未定价**）+ 纱帘 1 道（完成）⇒
     * 进度 2/3 = 67%，`completed=false`。
     */
    private List<ProcessingPositionOperation> ops() {
        return List.of(
                op("op-1", ITEM_CLOTH, "布帘", 1, "精裁-布", "裁剪", "米", "12.30", "12.30", "3.50", "done"),
                op("op-2", ITEM_CLOTH, "布帘", 2, "定型-布", "车位", "米", "11.00", "6.00", null, "pending"),
                op("op-3", ITEM_GAUZE, "纱帘", 1, "三边-纱", "车位", "米", "8.00", "8.00", "2.00", "done"));
    }

    private ProcessingPositionOperation op(String id, String orderItemId, String positionKind, int seq,
                                           String operationName, String groupName, String unit, String qty,
                                           String doneQty, String unitPrice, String status) {
        return op(id, orderItemId, positionKind, seq, operationName, groupName, unit, qty, doneQty,
                unitPrice, status, null);
    }

    private ProcessingPositionOperation op(String id, String orderItemId, String positionKind, int seq,
                                           String operationName, String groupName, String unit, String qty,
                                           String doneQty, String unitPrice, String status,
                                           OffsetDateTime doneAt) {
        return ProcessingPositionOperation.builder().id(id).tenantId(TENANT).processingOrderId(PO_ID)
                .setId(SET_ID).setNo(SET_NO).orderItemId(orderItemId).positionKind(positionKind)
                .positionName("布帘".equals(positionKind) ? "布艺遮光帘A 米白" : "纱帘-白")
                .seq(seq).operationName(operationName).groupName(groupName).unit(unit)
                .qty(new BigDecimal(qty)).qtySource("fabric_meters").unitPrice(unitPrice == null
                        ? null : new BigDecimal(unitPrice))
                .status(status).doneQty(new BigDecimal(doneQty)).doneAt(doneAt).deleted(0).build();
    }

    @SuppressWarnings("unchecked")
    /** 按 `order_item_id` 取某一个部位（缺失 ⇒ 断言失败，避免「测试自己空跑」）。 */
    private static Map<String, Object> positionOf(Map<String, Object> overview, String orderItemId) {
        for (Map<String, Object> position : positionsOf(overview)) {
            if (orderItemId.equals(position.get("order_item_id"))) {
                return position;
            }
        }
        throw new AssertionError("部位不存在：" + orderItemId + "（判据会空跑）");
    }

    /** 订单行夹具（只带 `processing_info.remark` —— 本判据的唯一输入）。 */
    private static OrderItem orderItemWithRemark(String itemId, String remark) {
        return OrderItem.builder().id(itemId).tenantId(TENANT).productName("布艺遮光帘A")
                .processingInfo(Map.of("remark", remark)).build();
    }

    private static List<Map<String, Object>> positionsOf(Map<String, Object> overview) {
        return (List<Map<String, Object>>) overview.get("positions");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> operationsOf(Map<String, Object> position) {
        return (List<Map<String, Object>>) position.get("operations");
    }

    private static Map<String, Object> operationOf(Map<String, Object> detail, String operationId) {
        @SuppressWarnings("unchecked")
        Map<String, Object> overview = (Map<String, Object>) detail.get("set_overview");
        for (Map<String, Object> position : positionsOf(overview)) {
            for (Map<String, Object> operation : operationsOf(position)) {
                if (operationId.equals(operation.get("operation_id"))) {
                    return operation;
                }
            }
        }
        throw new AssertionError("总览里没有工序 " + operationId);
    }
}