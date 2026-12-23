// case_ids: PG-091
package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

/**
 * 整卷面料单发货留痕 hook（issue #10408）。
 *
 * <p>整卷不进入生产，但发货时要为整卷行补一张原料出库单；这里只测 hook 的**行过滤**，
 * 出库单本体的「不重复扣库存」由 {@code OutboundOrderServiceTest} 钉住。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("整卷面料单发货：只对 full_roll 行生成原料出库单")
class FullRollShipmentHookTest {

    @Mock
    private OutboundOrderService outboundOrderService;

    private OrderShipmentService service() {
        OrderShipmentService s = new OrderShipmentService(
                null, null, null, null, null, null, null, null, new ObjectMapper(), null, null);
        ReflectionTestUtils.setField(s, "outboundOrderService", outboundOrderService);
        return s;
    }

    private static Order order() {
        return Order.builder().id("o-roll").tenantId(7L).orderNo("ORD-ROLL").build();
    }

    private static OrderItem item(String id, String method) {
        return OrderItem.builder().id(id).tenantId(7L).orderId("o-roll")
                .productName("遮光布料").quantity(new BigDecimal("10.0"))
                .sellingMethod(method)
                .processingInfo(Map.of("saleForm", "布料", "sellingMethod", method))
                .deleted(0).build();
    }

    @Test
    @DisplayName("混合订单只把 full_roll 行交给原料出库单，bulk_cut 行走裁剪加工单")
    void filtersOnlyFullRollRows() {
        Order order = order();
        OrderItem roll = item("oi-roll", "full_roll");
        OrderItem cut = item("oi-cut", "bulk_cut");

        ReflectionTestUtils.invokeMethod(service(), "recordFullRollOutbound", order,
                List.of(roll, cut), "仓管A");

        verify(outboundOrderService).recordFullRollShipment(order, List.of(roll), "仓管A");
    }

    @Test
    @DisplayName("散剪订单不生成原料出库单（走裁剪加工单）")
    void bulkCutDoesNotCreateRawOutbound() {
        ReflectionTestUtils.invokeMethod(service(), "recordFullRollOutbound", order(),
                List.of(item("oi-cut", "bulk_cut")), "仓管A");

        verifyNoInteractions(outboundOrderService);
    }
}
