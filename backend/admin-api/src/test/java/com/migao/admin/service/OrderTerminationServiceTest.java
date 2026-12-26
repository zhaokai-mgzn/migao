// case_ids: OR-086
package com.migao.admin.service;

import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 订单终止共用实现（issue #10484）：前置拦截 + 批次/库存/销量/退款收口。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("OrderTerminationService 取消/作废共用终止实现")
class OrderTerminationServiceTest {

    @Mock private OrderStockService orderStockService;
    @Mock private OrderFeeSupport orderFeeSupport;
    @Mock private StockBatchConsumptionService stockBatchConsumptionService;
    @Mock private FinishedGoodsStockMapper finishedGoodsStockMapper;

    private OrderTerminationService service;

    @BeforeEach
    void setUp() {
        service = new OrderTerminationService(orderStockService, orderFeeSupport,
                stockBatchConsumptionService, finishedGoodsStockMapper);
    }

    private Order order(String status) {
        return Order.builder().id("order-1").tenantId(1L).orderNo("ORD-1").status(status)
                .actualAmount(new BigDecimal("100.00")).refundAmount(new BigDecimal("30.00")).build();
    }

    @Test
    @DisplayName("已发货/已完成订单不可直接终止")
    void shippedOrCompletedIsRejected() {
        Order shipped = order(OrderStatusTransitions.SHIPPED);
        assertThatThrownBy(() -> service.assertReversible(shipped, 1L, "作废"))
                .isInstanceOf(BusinessException.class).hasMessageContaining("已发货");

        Order completed = order(OrderStatusTransitions.COMPLETED);
        assertThatThrownBy(() -> service.assertReversible(completed, 1L, "取消"))
                .isInstanceOf(BusinessException.class).hasMessageContaining("已发货");

        verify(finishedGoodsStockMapper, never()).selectInStockByOrder(any(), any());
    }

    @Test
    @DisplayName("shipped_at 非空（即使状态字段还没流转）同样拦截")
    void shippedAtIsRejected() {
        Order order = order(OrderStatusTransitions.CONFIRMED);
        order.setShippedAt(OffsetDateTime.now());

        assertThatThrownBy(() -> service.assertReversible(order, 1L, "作废"))
                .isInstanceOf(BusinessException.class).hasMessageContaining("已发货");
    }

    @Test
    @DisplayName("仍有成品在库行 ⇒ 拦截，要求先完成成品冲销")
    void finishedGoodsInStockIsRejected() {
        Order order = order(OrderStatusTransitions.CONFIRMED);
        when(finishedGoodsStockMapper.selectInStockByOrder(1L, "order-1")).thenReturn(List.of(
                FinishedGoodsStock.builder().id(9L).tenantId(1L).orderId("order-1")
                        .status(FinishedGoodsStock.STATUS_IN_STOCK).build()));

        assertThatThrownBy(() -> service.assertReversible(order, 1L, "取消"))
                .isInstanceOf(BusinessException.class).hasMessageContaining("成品在库");
    }

    @Test
    @DisplayName("settle：按标记释放占用/回退销量，并登记剩余退款（已退部分不重复退）")
    void settleReleasesAndRefundsRemaining() {
        Order order = order(OrderStatusTransitions.CONFIRMED);
        order.setStockReservedAt(OffsetDateTime.now());
        order.setSalesConfirmedAt(OffsetDateTime.now());
        when(orderFeeSupport.effectiveActualAmount(order)).thenReturn(new BigDecimal("100.00"));

        service.settle(order, OrderStatusTransitions.CONFIRMED, "订单取消退款");

        verify(orderStockService).releaseStockReservation("order-1");
        verify(orderStockService).reverseSalesAtTermination("order-1");
        verify(orderFeeSupport).recordRefundFinanceTransaction(eq(order), eq(new BigDecimal("70.00")),
                eq("refund"), eq("订单取消退款"));
    }

    @Test
    @DisplayName("settle：待付款只按标记释放，不补退款流水")
    void settlePendingDoesNotRefund() {
        Order order = order(OrderStatusTransitions.PENDING);
        order.setStockReservedAt(OffsetDateTime.now());

        service.settle(order, OrderStatusTransitions.PENDING, "订单作废退款");

        verify(orderStockService).releaseStockReservation("order-1");
        verify(orderStockService, never()).reverseSalesAtTermination(any());
        verify(orderFeeSupport, never()).effectiveActualAmount(any());
        verify(orderFeeSupport, never()).recordRefundFinanceTransaction(any(), any(), any(), any());
    }

    @Test
    @DisplayName("reverseBatch：每个加工单走同一终止回补（已裁剪行由批次服务登记报废）")
    void reverseBatchCallsEveryProcessingOrder() {
        Order order = order(OrderStatusTransitions.CONFIRMED);
        ProcessingOrder po1 = ProcessingOrder.builder().processingOrderNo("JG-1").build();
        ProcessingOrder po2 = ProcessingOrder.builder().processingOrderNo("JG-2").build();

        service.reverseBatchForTermination(order, List.of(po1, po2), "订单终止，回补批次库存");

        verify(stockBatchConsumptionService).reverseForTermination(1L, "JG-1", "ORD-1", "订单终止，回补批次库存");
        verify(stockBatchConsumptionService).reverseForTermination(1L, "JG-2", "ORD-1", "订单终止，回补批次库存");
    }
}
