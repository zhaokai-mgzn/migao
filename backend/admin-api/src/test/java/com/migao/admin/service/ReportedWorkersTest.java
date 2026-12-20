// case_ids: PG-018, PG-058, BM-086
package com.migao.admin.service;

import com.migao.admin.entity.ProductionWorkLog;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 报工人聚合（issue #4309，issue #10070 下沉到 {@link ReportedWorkers}）的判据。
 *
 * <p>口径 = 与商家端工序明细 / {@code set_overview.operations[].workers} 同一份：
 * 只取 {@code normal}、按首次报工时间序去重、空名「未署名」、无报工空数组。</p>
 */
class ReportedWorkersTest {

    private static ProductionWorkLog log(String operationId, String workerName, String workType) {
        return ProductionWorkLog.builder().operationId(operationId).workerName(workerName)
                .workType(workType).build();
    }

    @Test
    @DisplayName("只取 normal 报工：按首次报工时间序去重；返工 / 报废不计；空名统一「未署名」")
    void groupsNormalReportsByOperationInFirstReportOrder() {
        Map<String, List<String>> workers = ReportedWorkers.byOperation(List.of(
                log("op-1", "张三", "normal"),
                log("op-1", "张三", "normal"),
                log("op-1", "李四", "normal"),
                log("op-1", "王五", "rework"),
                log("op-1", "赵六", "scrap"),
                log("op-2", "  ", "normal")));

        assertThat(workers.get("op-1")).as("去重 + 首次报工序 + 只取 normal")
                .containsExactly("张三", "李四");
        assertThat(workers.get("op-2")).as("空名统一「未署名」").containsExactly("未署名");
    }

    @Test
    @DisplayName("报工时间（issue #10247）：工序 → 最近一次 normal 报工的 createdAt；返工 / 报废不计；无报工不落键")
    void latestNormalReportTimeByOperation() {
        Map<String, OffsetDateTime> times = ReportedWorkers.latestReportTimeByOperation(List.of(
                ProductionWorkLog.builder().operationId("op-1").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T08:00:00+08:00")).build(),
                ProductionWorkLog.builder().operationId("op-1").workType("normal")
                        .createdAt(OffsetDateTime.parse("2026-09-23T09:00:00+08:00")).build(),
                ProductionWorkLog.builder().operationId("op-1").workType("rework")
                        .createdAt(OffsetDateTime.parse("2026-09-23T10:00:00+08:00")).build(),
                ProductionWorkLog.builder().operationId("op-2").workType("scrap")
                        .createdAt(OffsetDateTime.parse("2026-09-23T10:00:00+08:00")).build(),
                ProductionWorkLog.builder().operationId("op-3").workType("normal").build()));

        assertThat(times.get("op-1")).as("取最近一次 normal，返工那笔不算")
                .isEqualTo(OffsetDateTime.parse("2026-09-23T09:00:00+08:00"));
        assertThat(times).as("只有返工 / 报废 / 无时间 ⇒ 不落键（无报工时间）")
                .doesNotContainKeys("op-2", "op-3");
    }

    @Test
    @DisplayName("空输入 ⇒ 空表（不是不可变 Map.of 族：空键索引返 null 不抛 NPE）")
    void emptyInputReturnsEmptyMapTolerantOfNullKey() {
        Map<String, List<String>> workers = ReportedWorkers.byOperation(List.of());

        assertThat(workers).isEmpty();
        assertThat(workers.get(null)).as("空键索引不得抛 NPE（守卫 issue #6219 / #6226）").isNull();
    }
}
