// case_ids: BM-090
package com.migao.admin.service;

import com.migao.admin.entity.Order;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("#10465 工人扫码交付状态（服务端按业务日计算）")
class ProductionScanDeliveryTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 12, 24);

    private static Order order(String status, LocalDate delivery) {
        return Order.builder().id("o1").status(status).requiredDeliveryDate(delivery).build();
    }

    @Test
    @DisplayName("剩余天数：>3 正常 / 1-3 临近 / 0 今天 / 负数超期；日期缺失 = unset")
    void computesStatesFromBusinessDate() {
        assertThat(ProductionScanService.deliveryState(order("pending", TODAY.plusDays(4)), TODAY))
                .isEqualTo("normal");
        assertThat(ProductionScanService.deliveryState(order("pending", TODAY.plusDays(3)), TODAY))
                .isEqualTo("near");
        assertThat(ProductionScanService.deliveryState(order("producing", TODAY), TODAY))
                .isEqualTo("today");
        assertThat(ProductionScanService.deliveryState(order("pending", TODAY.minusDays(2)), TODAY))
                .isEqualTo("overdue");
        assertThat(ProductionScanService.deliveryState(order("pending", null), TODAY))
                .isEqualTo("unset");
    }

    @Test
    @DisplayName("已发货 / 已完成 / 已取消 / 已作废 ⇒ closed（页面不提示交期）")
    void closedStatusesSuppressPrompt() {
        assertThat(ProductionScanService.deliveryState(order("shipped", TODAY.minusDays(5)), TODAY))
                .isEqualTo("closed");
        assertThat(ProductionScanService.deliveryState(order("completed", TODAY.minusDays(5)), TODAY))
                .isEqualTo("closed");
        assertThat(ProductionScanService.deliveryState(order("cancelled", TODAY.minusDays(5)), TODAY))
                .isEqualTo("closed");
        Order voided = order("pending", TODAY.minusDays(5));
        voided.setVoidedAt(java.time.OffsetDateTime.now());
        assertThat(ProductionScanService.deliveryState(voided, TODAY)).isEqualTo("closed");
    }

    @Test
    @DisplayName("扫码响应字段：delivery_date / delivery_days_left（负数）/ delivery_state 键恒在")
    void deliveryInfoCarriesAllKeys() {
        Map<String, Object> overdue = ProductionScanService.deliveryInfo(
                order("pending", TODAY.minusDays(2)), TODAY);
        assertThat(overdue).containsEntry("delivery_date", "2026-12-22")
                .containsEntry("delivery_days_left", -2L)
                .containsEntry("delivery_state", "overdue");
        Map<String, Object> unset = ProductionScanService.deliveryInfo(order("pending", null), TODAY);
        assertThat(unset).containsEntry("delivery_date", null)
                .containsEntry("delivery_days_left", null)
                .containsEntry("delivery_state", "unset");
    }
}
