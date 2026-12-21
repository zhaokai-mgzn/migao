package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/**
 * 工人计件明细（issue #10162）的期间解析与逐笔投影。
 *
 * <p>从 {@link ProductionService} 拆出，守住 LOC 棘轮（该文件只许下降）；金额仍由
 * {@code ProductionService#aggregate} 一遍算出，这里只做展示投影，绝不另写计价公式。</p>
 */
final class WorkerPieceworkLedgerSupport {

    static final String RANGE_TODAY = "today";
    static final String RANGE_THIS_MONTH = "this_month";
    static final String RANGE_LAST_MONTH = "last_month";
    static final String RANGE_MONTH = "month";

    private WorkerPieceworkLedgerSupport() {
    }

    record Window(YearMonth month, YearMonth current, LocalDate from, LocalDate toExclusive, String range) {
        String startDate() {
            return from.toString();
        }

        String endDate() {
            return toExclusive.minusDays(1).toString();
        }
    }

    record Entry(ProductionWorkLog log, ProcessingPositionOperation op,
                 String operation, boolean unpriced, BigDecimal amount, BigDecimal qty) {
    }

    /** 期间档 → 半开区间；显式 month 优先，日期边界全部由服务端按业务时区计算。 */
    static Window window(String period, String range, LocalDate today,
                         Function<String, YearMonth> periodParser) {
        YearMonth current = YearMonth.from(today);
        YearMonth month;
        LocalDate from;
        LocalDate toExclusive;
        String resolvedRange;
        if (StringUtils.hasText(period)) {
            month = periodParser.apply(period);
            if (month.isAfter(current)) {
                throw BusinessException.validationError("period 不得晚于当前月份（" + current + "）");
            }
            from = month.atDay(1);
            toExclusive = month.plusMonths(1).atDay(1);
            resolvedRange = RANGE_MONTH;
        } else {
            String requested = StringUtils.hasText(range) ? range.trim() : RANGE_THIS_MONTH;
            switch (requested) {
                case RANGE_TODAY -> {
                    month = current;
                    from = today;
                    toExclusive = today.plusDays(1);
                    resolvedRange = RANGE_TODAY;
                }
                case RANGE_LAST_MONTH -> {
                    month = current.minusMonths(1);
                    from = month.atDay(1);
                    toExclusive = current.atDay(1);
                    resolvedRange = RANGE_LAST_MONTH;
                }
                case RANGE_THIS_MONTH -> {
                    month = current;
                    from = current.atDay(1);
                    toExclusive = current.plusMonths(1).atDay(1);
                    resolvedRange = RANGE_THIS_MONTH;
                }
                default -> throw BusinessException.validationError(
                        "range 只能是 today / this_month / last_month");
            }
        }
        return new Window(month, current, from, toExclusive, resolvedRange);
    }

    static void putWindow(Map<String, Object> result, Window window) {
        result.put("period", window.month().toString());
        result.put("range", window.range());
        result.put("start_date", window.startDate());
        result.put("end_date", window.endDate());
    }

    static void putNavigation(Map<String, Object> result, Window window) {
        result.put("prev_period", window.month().minusMonths(1).toString());
        result.put("next_period", window.month().isBefore(window.current())
                ? window.month().plusMonths(1).toString() : null);
        result.put("can_prev", true);
        result.put("can_next", window.month().isBefore(window.current()));
    }

    /** 数量按计件单位分组：只统计已定价行（与 amount_total 同一批）。 */
    static List<Map<String, Object>> qtyByUnit(List<Entry> entries) {
        Map<String, BigDecimal> qtyByUnit = new LinkedHashMap<>();
        for (Entry entry : entries) {
            if (entry.unpriced()) {
                continue;
            }
            String unit = unitOf(entry.op());
            qtyByUnit.merge(unit == null ? "" : unit, entry.qty(), BigDecimal::add);
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        qtyByUnit.forEach((unit, qty) -> {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("unit", unit == null || unit.isEmpty() ? null : unit);
            row.put("qty", qty);
            rows.add(row);
        });
        return rows;
    }

    static String unitOf(ProcessingPositionOperation op) {
        if (op == null || !StringUtils.hasText(op.getUnit())) {
            return null;
        }
        return ProductionOperationQueryService.displayUnit(op.getUnit().trim());
    }

    /**
     * 计件明细行：只列已定价的正常报工（与 amount_total 同一批），按报工时间倒序（最新在前）。
     * 金额与数量直接取聚合同一遍算出的值。
     */
    static List<Map<String, Object>> records(List<Entry> entries, Set<String> processingOrderIds,
                                             Long tenantId, ProcessingOrderMapper poMapper,
                                             OrderMapper orderMapper) {
        Map<String, ProcessingOrder> processingOrders = processingOrdersById(processingOrderIds, tenantId, poMapper);
        Map<String, Order> orders = ordersById(processingOrders.values(), tenantId, orderMapper);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int i = entries.size() - 1; i >= 0; i--) {
            Entry entry = entries.get(i);
            if (entry.unpriced()) {
                continue;
            }
            ProductionWorkLog log = entry.log();
            ProcessingPositionOperation op = entry.op();
            ProcessingOrder po = log.getProcessingOrderId() == null
                    ? null : processingOrders.get(log.getProcessingOrderId());
            Order order = po == null || po.getOrderId() == null ? null : orders.get(po.getOrderId());
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", log.getId());
            row.put("date", log.getWorkDate() == null ? null : log.getWorkDate().toString());
            row.put("created_at", log.getCreatedAt() == null ? null
                    : log.getCreatedAt().format(DateTimeFormatter.ISO_OFFSET_DATE_TIME));
            row.put("order_id", order == null ? null : order.getId());
            row.put("order_no", order == null ? null : order.getOrderNo());
            row.put("customer_name", order == null ? null : order.getCustomerName());
            row.put("processing_order_id", po == null ? null : po.getId());
            row.put("processing_order_no", po == null ? null : po.getProcessingOrderNo());
            row.put("set_no", op == null ? null : op.getSetNo());
            row.put("position_name", op == null ? null : op.getPositionName());
            row.put("position_kind", op == null ? null : op.getPositionKind());
            row.put("order_item_id", op == null ? null : op.getOrderItemId());
            row.put("operation", entry.operation());
            row.put("logical_name", ProductionOperationQueryService.logicalOperationName(entry.operation()));
            row.put("position", ProductionOperationQueryService.displayPosition(entry.operation(),
                    op == null ? null : op.getPositionKind()));
            row.put("qty", entry.qty());
            row.put("unit", unitOf(op));
            row.put("amount", entry.amount());
            row.put("priced", true);
            row.put("work_type", log.getWorkType());
            rows.add(row);
        }
        return rows;
    }

    /** 报工记录涉及的一批加工单（历史可见性：不按 deleted 过滤，只守租户）。 */
    static Map<String, ProcessingOrder> processingOrdersById(Set<String> ids, Long tenantId,
                                                              ProcessingOrderMapper mapper) {
        if (ids == null || ids.isEmpty()) {
            // 返回可变空表：结果会被调用方按外部键索引；不可变空表 + 外部键 = NPE。
            return new LinkedHashMap<>();
        }
        List<ProcessingOrder> rows = mapper.selectList(new QueryWrapper<ProcessingOrder>()
                .eq("tenant_id", tenantId)
                .in("id", ids));
        Map<String, ProcessingOrder> byId = new LinkedHashMap<>();
        if (rows != null) {
            for (ProcessingOrder po : rows) {
                if (po != null && po.getId() != null && tenantId.equals(po.getTenantId())) {
                    byId.put(po.getId(), po);
                }
            }
        }
        return byId;
    }

    /** 加工单关联的订单（order_no / customer_name）—— 只读、租户隔离。 */
    static Map<String, Order> ordersById(Collection<ProcessingOrder> processingOrders, Long tenantId,
                                         OrderMapper mapper) {
        Set<String> ids = new LinkedHashSet<>();
        if (processingOrders != null) {
            for (ProcessingOrder po : processingOrders) {
                if (po != null && po.getOrderId() != null) {
                    ids.add(po.getOrderId());
                }
            }
        }
        if (ids.isEmpty()) {
            return new LinkedHashMap<>();
        }
        List<Order> rows = mapper.selectList(new QueryWrapper<Order>()
                .eq("tenant_id", tenantId)
                .in("id", ids));
        Map<String, Order> byId = new LinkedHashMap<>();
        if (rows != null) {
            for (Order order : rows) {
                if (order != null && order.getId() != null && tenantId.equals(order.getTenantId())) {
                    byId.put(order.getId(), order);
                }
            }
        }
        return byId;
    }
}
