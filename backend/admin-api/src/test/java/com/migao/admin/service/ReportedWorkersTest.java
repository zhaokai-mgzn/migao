// case_ids: PG-018, PG-058
package com.migao.admin.service;

import com.migao.admin.entity.ProductionWorkLog;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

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
    @DisplayName("空输入 ⇒ 空表（不是不可变 Map.of 族：空键索引返 null 不抛 NPE）")
    void emptyInputReturnsEmptyMapTolerantOfNullKey() {
        Map<String, List<String>> workers = ReportedWorkers.byOperation(List.of());

        assertThat(workers).isEmpty();
        assertThat(workers.get(null)).as("空键索引不得抛 NPE（守卫 issue #6219 / #6226）").isNull();
    }
}
