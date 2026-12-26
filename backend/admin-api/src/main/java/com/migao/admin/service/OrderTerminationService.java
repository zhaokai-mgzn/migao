package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.util.List;

/**
 * 订单终止共用实现（issue #10484 / 总账 #10459 第 5 期）。
 *
 * <p>取消（未发货业务终止）与作废（管理员纠错）保留各自的权限、状态闸门、
 * 加工单/计件结算标记与留痕差异；但两者终止时必须做同一组副作用：
 * 批次原料终止回补/报废登记、库存占用释放、已确认销量回退、剩余应收退款流水。
 * 本类是该组副作用的唯一实现点，避免两条路再次漂移。</p>
 *
 * <p>另含终止前置拦截：已发货/已完成或仍有成品在库的订单不能直接终止 ——
 * 当前没有完整的出库/成品冲销实现，必须先由业务完成冲销（撤销打包/出库）后再来。</p>
 */
@Service
@RequiredArgsConstructor
class OrderTerminationService {

    private final OrderStockService orderStockService;
    private final OrderFeeSupport orderFeeSupport;
    private final StockBatchConsumptionService stockBatchConsumptionService;
    private final FinishedGoodsStockMapper finishedGoodsStockMapper;

    /**
     * 终止前置闸门：已发货/已完成，或仍有成品在库行 ⇒ 409，且在任何写操作之前调用。
     *
     * <p>{@code finishedGoodsStockMapper} 允许为 null（既有直接 new 的测试切片没有这个 bean）；
     * 生产装配下 Spring 会注入，不会跳过真实在库检查。</p>
     */
    void assertReversible(Order order, Long tenantId, String action) {
        if (order == null) {
            return;
        }
        if (order.getShippedAt() != null
                || OrderStatusTransitions.SHIPPED.equals(order.getStatus())
                || OrderStatusTransitions.COMPLETED.equals(order.getStatus())) {
            throw BusinessException.conflict(
                    "订单已发货/已完成，不能直接" + action + "；请先完成出库/成品冲销后再处理",
                    "已发货订单只能走退货/冲销流程");
        }
        if (finishedGoodsStockMapper != null && StringUtils.hasText(order.getId())
                && !finishedGoodsStockMapper.selectInStockByOrder(tenantId, order.getId()).isEmpty()) {
            throw BusinessException.conflict(
                    "订单已有成品在库，不能直接" + action + "；请先完成成品冲销（撤销打包/出库）后再处理",
                    "请先在成品库存中撤销打包或完成出库");
        }
    }

    /** 批次原料终止回补：已裁剪行由 {@link StockBatchConsumptionService#reverseForTermination} 登记报废。 */
    void reverseBatchForTermination(Order order, List<ProcessingOrder> processingOrders, String note) {
        if (processingOrders == null || processingOrders.isEmpty()) {
            return;
        }
        if (stockBatchConsumptionService == null) {
            throw new IllegalStateException(
                    "StockBatchConsumptionService 未装配 —— 订单终止的批次回补不能静默跳过");
        }
        for (ProcessingOrder po : processingOrders) {
            stockBatchConsumptionService.reverseForTermination(order.getTenantId(),
                    po.getProcessingOrderNo(), order.getOrderNo(), note);
        }
    }

    /**
     * 终止后的库存/财务收口（幂等标记驱动，重复调用不重复释放/退款）。
     *
     * @param previousStatus 终止前状态；待付款不补退款流水（与既有取消/作废口径一致）
     * @param refundRemark   退款流水备注（取消与作废分别留痕）
     */
    void settle(Order order, String previousStatus, String refundRemark) {
        if (order.getStockReservedAt() != null) {
            orderStockService.releaseStockReservation(order.getId());
        }
        if (order.getSalesConfirmedAt() != null) {
            orderStockService.reverseSalesAtTermination(order.getId());
        }
        if (previousStatus != null && !OrderStatusTransitions.PENDING.equals(previousStatus)) {
            BigDecimal actual = orderFeeSupport.effectiveActualAmount(order);
            BigDecimal alreadyRefunded = order.getRefundAmount() != null ? order.getRefundAmount() : BigDecimal.ZERO;
            BigDecimal remainingRefund = actual == null ? BigDecimal.ZERO : actual.subtract(alreadyRefunded);
            if (remainingRefund.compareTo(BigDecimal.ZERO) > 0) {
                orderFeeSupport.recordRefundFinanceTransaction(order, remainingRefund, "refund", refundRemark);
            }
        }
    }
}
