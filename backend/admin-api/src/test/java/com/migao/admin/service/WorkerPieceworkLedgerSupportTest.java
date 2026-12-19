// case_ids: PG-018
package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 计件明细展示层（issue #10162）：期间档边界、按单位数量、逐笔订单信息与租户回查。
 *
 * <p>金额与约定价口径由 {@code ProductionServiceTest} 覆盖；本类只锁从
 * {@link ProductionService} 拆出的纯投影逻辑，确保低风险重构后行为不变。</p>
 */
class WorkerPieceworkLedgerSupportTest {

    private static final Long TENANT = 7L;

    @Test
    @DisplayName("期间档：今天 / 本月 / 上月 + 跨年上月，边界由服务端半开区间给出")
    void resolvesRangeWindows() {
        LocalDate today = LocalDate.of(2026, 1, 5);

        WorkerPieceworkLedgerSupport.Window todayWindow = WorkerPieceworkLedgerSupport.window(
                null, "today", today, YearMonth::parse);
        assertThat(todayWindow.month()).isEqualTo(YearMonth.of(2026, 1));
        assertThat(todayWindow.from()).isEqualTo(LocalDate.of(2026, 1, 5));
        assertThat(todayWindow.toExclusive()).isEqualTo(LocalDate.of(2026, 1, 6));
        assertThat(todayWindow.startDate()).isEqualTo("2026-01-05");
        assertThat(todayWindow.endDate()).isEqualTo("2026-01-05");
        assertThat(todayWindow.range()).isEqualTo("today");

        WorkerPieceworkLedgerSupport.Window monthWindow = WorkerPieceworkLedgerSupport.window(
                "", "this_month", today, YearMonth::parse);
        assertThat(monthWindow.from()).isEqualTo(LocalDate.of(2026, 1, 1));
        assertThat(monthWindow.toExclusive()).isEqualTo(LocalDate.of(2026, 2, 1));
        assertThat(monthWindow.range()).isEqualTo("this_month");

        WorkerPieceworkLedgerSupport.Window lastMonth = WorkerPieceworkLedgerSupport.window(
                null, "last_month", today, YearMonth::parse);
        assertThat(lastMonth.month()).isEqualTo(YearMonth.of(2025, 12));
        assertThat(lastMonth.from()).isEqualTo(LocalDate.of(2025, 12, 1));
        assertThat(lastMonth.toExclusive()).isEqualTo(LocalDate.of(2026, 1, 1));
        assertThat(lastMonth.endDate()).isEqualTo("2025-12-31");
        assertThat(lastMonth.range()).isEqualTo("last_month");
    }

    @Test
    @DisplayName("显式 month 优先于 range；未来月份与非法 range 明确拒绝")
    void explicitMonthWinsAndInvalidInputIsRejected() {
        LocalDate today = LocalDate.of(2026, 12, 19);

        WorkerPieceworkLedgerSupport.Window explicit = WorkerPieceworkLedgerSupport.window(
                "2026-10", "last_week", today, YearMonth::parse);
        assertThat(explicit.month()).isEqualTo(YearMonth.of(2026, 10));
        assertThat(explicit.from()).isEqualTo(LocalDate.of(2026, 10, 1));
        assertThat(explicit.toExclusive()).isEqualTo(LocalDate.of(2026, 11, 1));
        assertThat(explicit.range()).isEqualTo("month");

        assertThatThrownBy(() -> WorkerPieceworkLedgerSupport.window(
                null, "last_week", today, YearMonth::parse))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("range");

        assertThatThrownBy(() -> WorkerPieceworkLedgerSupport.window(
                "2027-01", null, today, YearMonth::parse))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不得晚于当前月份");
    }

    @Test
    @DisplayName("按单位分组只累计已定价行，单位去空白并保持首次出现顺序")
    void qtyByUnitSumsOnlyPricedRows() {
        List<WorkerPieceworkLedgerSupport.Entry> entries = List.of(
                entry("unpriced", "po-1", LocalDate.of(2026, 12, 19), true, null, "50", "缝纫-布", "米"),
                entry("a", "po-1", LocalDate.of(2026, 12, 18), false, "10.00", "2.5", "裁剪-布", "米"),
                entry("b", "po-1", LocalDate.of(2026, 12, 18), false, "6.00", "2", "缝纫-布", " 套 "),
                entry("c", "po-1", LocalDate.of(2026, 12, 18), false, "3.00", "1", "打包", null));

        List<Map<String, Object>> rows = WorkerPieceworkLedgerSupport.qtyByUnit(entries);

        assertThat(rows).hasSize(3);
        assertThat(rows.get(0)).containsEntry("unit", "米");
        assertThat((BigDecimal) rows.get(0).get("qty")).isEqualByComparingTo("2.5");
        assertThat(rows.get(1)).containsEntry("unit", "套");
        assertThat((BigDecimal) rows.get(1).get("qty")).isEqualByComparingTo("2");
        assertThat(rows.get(2)).containsEntry("unit", null);
        assertThat((BigDecimal) rows.get(2).get("qty")).isEqualByComparingTo("1");
    }

    @Test
    @DisplayName("逐笔明细带订单/客户/加工单号，排除未定价行并按报工时间倒序")
    void recordsCarryOrderInfoAndSkipUnpriced() {
        ProcessingOrder po = ProcessingOrder.builder()
                .id("po-1").tenantId(TENANT).orderId("order-1")
                .processingOrderNo("JG-20261219-0001").build();
        Order order = Order.builder()
                .id("order-1").tenantId(TENANT).orderNo("SO-20261219-0001")
                .customerName("张姐").build();
        ProcessingOrderMapper poMapper = mock(ProcessingOrderMapper.class);
        OrderMapper orderMapper = mock(OrderMapper.class);
        when(poMapper.selectList(any())).thenReturn(List.of(po));
        when(orderMapper.selectList(any())).thenReturn(List.of(order));

        List<WorkerPieceworkLedgerSupport.Entry> entries = List.of(
                entry("old", "po-1", LocalDate.of(2026, 12, 18), false, "12.30", "2.5", "裁剪-布", "米"),
                entry("unpriced", "po-1", LocalDate.of(2026, 12, 19), true, null, "50", "缝纫-布", "米"),
                entry("new", "po-1", LocalDate.of(2026, 12, 19), false, "20.00", "4", "裁剪-布", "米"));

        List<Map<String, Object>> rows = WorkerPieceworkLedgerSupport.records(
                entries, Set.of("po-1"), TENANT, poMapper, orderMapper);

        assertThat(rows).hasSize(2);
        Map<String, Object> newest = rows.get(0);
        assertThat(newest).containsEntry("id", "new")
                .containsEntry("order_id", "order-1")
                .containsEntry("order_no", "SO-20261219-0001")
                .containsEntry("customer_name", "张姐")
                .containsEntry("processing_order_id", "po-1")
                .containsEntry("processing_order_no", "JG-20261219-0001")
                .containsEntry("operation", "裁剪-布")
                .containsEntry("unit", "米")
                .containsEntry("priced", true)
                .containsEntry("work_type", "normal");
        assertThat((BigDecimal) newest.get("amount")).isEqualByComparingTo("20.00");
        assertThat((BigDecimal) newest.get("qty")).isEqualByComparingTo("4");
        assertThat((String) newest.get("date")).isEqualTo("2026-12-19");
        assertThat(newest.keySet()).contains("logical_name", "position", "set_no", "position_name");
        assertThat((String) rows.get(1).get("id")).isEqualTo("old");
        assertThat((BigDecimal) rows.get(1).get("amount")).isEqualByComparingTo("12.30");
    }

    @Test
    @DisplayName("加工单 / 订单回查只保留本租户行，空输入返回可变空表且不查库")
    void lookupsAreTenantScopedAndEmptyMapsAreMutable() {
        ProcessingOrder goodPo = ProcessingOrder.builder()
                .id("po-1").tenantId(TENANT).orderId("order-1").build();
        ProcessingOrder otherTenantPo = ProcessingOrder.builder()
                .id("po-other").tenantId(999L).orderId("order-other").build();
        Order goodOrder = Order.builder().id("order-1").tenantId(TENANT).build();
        Order otherTenantOrder = Order.builder().id("order-other").tenantId(999L).build();

        ProcessingOrderMapper poMapper = mock(ProcessingOrderMapper.class);
        OrderMapper orderMapper = mock(OrderMapper.class);
        when(poMapper.selectList(any())).thenReturn(List.of(otherTenantPo, goodPo));
        when(orderMapper.selectList(any())).thenReturn(List.of(otherTenantOrder, goodOrder));

        Map<String, ProcessingOrder> processingOrders =
                WorkerPieceworkLedgerSupport.processingOrdersById(Set.of("po-1", "po-other"), TENANT, poMapper);
        assertThat(processingOrders).containsOnlyKeys("po-1");

        Map<String, Order> orders =
                WorkerPieceworkLedgerSupport.ordersById(processingOrders.values(), TENANT, orderMapper);
        assertThat(orders).containsOnlyKeys("order-1");

        ProcessingOrderMapper unusedPoMapper = mock(ProcessingOrderMapper.class);
        OrderMapper unusedOrderMapper = mock(OrderMapper.class);
        Map<String, ProcessingOrder> emptyProcessingOrders =
                WorkerPieceworkLedgerSupport.processingOrdersById(Set.of(), TENANT, unusedPoMapper);
        Map<String, Order> emptyOrders =
                WorkerPieceworkLedgerSupport.ordersById(List.of(), TENANT, unusedOrderMapper);
        emptyProcessingOrders.put("po-new", ProcessingOrder.builder().id("po-new").build());
        emptyOrders.put("order-new", Order.builder().id("order-new").build());
        assertThat(emptyProcessingOrders).containsKey("po-new");
        assertThat(emptyOrders).containsKey("order-new");
        verifyNoInteractions(unusedPoMapper, unusedOrderMapper);
    }

    private static WorkerPieceworkLedgerSupport.Entry entry(String id, String processingOrderId,
                                                            LocalDate date, boolean unpriced,
                                                            String amount, String qty,
                                                            String operation, String unit) {
        ProductionWorkLog log = ProductionWorkLog.builder()
                .id(id)
                .processingOrderId(processingOrderId)
                .workDate(date)
                .createdAt(date.atStartOfDay().atOffset(ZoneOffset.ofHours(8)))
                .workType("normal")
                .operationName(operation)
                .build();
        ProcessingPositionOperation op = ProcessingPositionOperation.builder()
                .unit(unit)
                .setNo("1")
                .positionName("布帘")
                .positionKind("布")
                .orderItemId("item-1")
                .operationName(operation)
                .build();
        return new WorkerPieceworkLedgerSupport.Entry(
                log, op, operation, unpriced,
                amount == null ? null : new BigDecimal(amount),
                new BigDecimal(qty));
    }
}
