package com.migao.admin.service;

import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * 报工人聚合（issue #4309，issue #10070 从 {@link ProductionService} 下沉到本类）。
 *
 * <p>只取 {@code work_type='normal'}（与「已完成数量 / 计件」同源：返工/报废既不推进进度
 * 也不计件，混进来会让相邻两列不同口径）；按**首次报工时间**升序去重 —— 调用方传入的
 * 报工记录已按 {@code created_at} 升序，故按遇到顺序去重即为首次报工序；{@code worker_name}
 * 空/blank 统一「未署名」（与工人端报工明细同文案）。无 normal 报工 ⇒ 空数组（前端渲染「—」）。</p>
 *
 * <p>返回 {@link HashMap}（非 {@code Map.of} 族）：空集也是空 Map，{@code get(null)} 返 null 不抛
 * （守卫 issue #6219 / #6226）。</p>
 */
final class ReportedWorkers {

    static final String UNSIGNED_WORKER = "未署名";

    private ReportedWorkers() {
    }

    /**
     * 工序实例 id → 最近一次正常报工时间（issue #10247）。
     *
     * <p>与 {@link #byOperation} 同一口径：只取 {@code work_type='normal'}（返工/报废不算报工时间），
     * 取 {@code created_at} 最晚的一笔；无正常报工（或时间缺失）⇒ 键缺席（消费方读 null，不编造）。</p>
     */
    static Map<String, OffsetDateTime> latestReportTimeByOperation(List<ProductionWorkLog> logs) {
        Map<String, OffsetDateTime> result = new HashMap<>();
        for (ProductionWorkLog log : logs) {
            if (!"normal".equals(log.getWorkType()) || log.getOperationId() == null
                    || log.getCreatedAt() == null) {
                continue;
            }
            result.merge(log.getOperationId(), log.getCreatedAt(),
                    (current, candidate) -> candidate.isAfter(current) ? candidate : current);
        }
        return result;
    }

    /** 报工时间的读面文本：ISO-8601 带偏移；无报工 ⇒ null（键恒在，不编造）。 */
    static String reportedAtText(OffsetDateTime reportedAt) {
        return reportedAt == null ? null : reportedAt.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    /** 部位内按报工时间升序（issue #10247 / #10271）：未报工（null）排最后；List.sort 稳定 ⇒ 同时间保持原序。 */
    static List<ProcessingPositionOperation> sortByReportTime(
            List<ProcessingPositionOperation> ops, Map<String, OffsetDateTime> reportTimes) {
        List<ProcessingPositionOperation> sorted = new ArrayList<>(ops);
        sorted.sort(Comparator.comparing(
                op -> op.getId() == null ? null : reportTimes.get(op.getId()),
                Comparator.nullsLast(Comparator.naturalOrder())));
        return sorted;
    }

    /** 部位键按各自最早报工时间升序（issue #10271）：无报工的部位按原序排最后。 */
    static List<String> sortKeysByEarliestReportTime(
            Map<String, List<ProcessingPositionOperation>> grouped,
            Map<String, OffsetDateTime> reportTimes) {
        List<String> keys = new ArrayList<>(grouped.keySet());
        keys.sort(Comparator.comparing(key -> earliestReportTime(grouped.get(key), reportTimes),
                Comparator.nullsLast(Comparator.naturalOrder())));
        return keys;
    }

    /** 部位的最早报工时间（issue #10247 / #10271）：无报工 ⇒ null（调用方按 nullsLast 排最后）。 */
    static OffsetDateTime earliestReportTime(
            List<ProcessingPositionOperation> ops, Map<String, OffsetDateTime> reportTimes) {
        OffsetDateTime earliest = null;
        for (ProcessingPositionOperation op : ops) {
            OffsetDateTime reportTime = op.getId() == null ? null : reportTimes.get(op.getId());
            if (reportTime != null && (earliest == null || reportTime.isBefore(earliest))) {
                earliest = reportTime;
            }
        }
        return earliest;
    }

    /** 工序实例 id → 报过工的人（按首次报工时间序去重）。 */
    static Map<String, List<String>> byOperation(List<ProductionWorkLog> logs) {
        Map<String, LinkedHashSet<String>> grouped = new HashMap<>();
        for (ProductionWorkLog log : logs) {
            if (!"normal".equals(log.getWorkType()) || log.getOperationId() == null) {
                continue;
            }
            String name = StringUtils.hasText(log.getWorkerName())
                    ? log.getWorkerName().trim()
                    : UNSIGNED_WORKER;
            grouped.computeIfAbsent(log.getOperationId(), k -> new LinkedHashSet<>()).add(name);
        }
        Map<String, List<String>> result = new HashMap<>();
        grouped.forEach((operationId, names) -> result.put(operationId, List.copyOf(names)));
        return result;
    }
}
