package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.dto.OrderPaymentMethodOption;
import com.migao.admin.entity.FinanceTransaction;
import com.migao.admin.entity.Order;
import com.migao.admin.mapper.FinanceTransactionMapper;
import com.migao.admin.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 订单收款（issue #10357）：确认收款时同时记录收款方式（复用财务的支付方式词表）。
 *
 * <p>状态流转 / 扣库存 / 资金流水仍只在 {@link OrderLifecycleService#confirmPayment(String)}
 * 一个实现点；本类只在外层事务里补写订单收款方式两列 + 本次确认收款生成的资金流水的
 * {@code payment_method}（财务页「支付方式」列不再恒为 {@code -}）。同一事务 ⇒ 校验失败 /
 * 写失败都会回滚整个确认收款，不落半成品。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderPaymentService {

    private final OrderMapper orderMapper;
    private final FinanceTransactionMapper financeTransactionMapper;
    private final OrderLifecycleService orderLifecycleService;

    @Transactional(rollbackFor = Exception.class)
    public void confirmPayment(String id, String paymentMethod, String paymentMethodRemark) {
        // 先校验 / 归一：非法收款方式不该让订单进入已收款态。
        OrderPaymentMethod.Value payment =
                OrderPaymentMethod.normalize(paymentMethod, paymentMethodRemark);
        orderLifecycleService.confirmPayment(id);
        if (payment.method() != null) {
            orderMapper.update(null, new LambdaUpdateWrapper<Order>()
                    .eq(Order::getId, id)
                    .set(Order::getPaymentMethod, payment.method())
                    .set(Order::getPaymentMethodRemark, payment.remark()));
            financeTransactionMapper.update(null, new LambdaUpdateWrapper<FinanceTransaction>()
                    .eq(FinanceTransaction::getOrderId, id)
                    .eq(FinanceTransaction::getType, "income")
                    .set(FinanceTransaction::getPaymentMethod, payment.method()));
        }
        log.info("确认收款完成: id={}, paymentMethod={}", id, payment.method());
    }

    /**
     * 历史收款方式候选（issue #10357）：历史用过的（方式 + 银行 / 自定义备注）去重后返回，
     * 供下单 / 改单 / 确认收款的下拉直接选择（例如历史上存过「银行转账 - 郑州银行」⇒ 郑州银行直接可选）。
     */
    public List<OrderPaymentMethodOption> listHistoryOptions(Long tenantId) {
        Map<String, OrderPaymentMethodOption> unique = new LinkedHashMap<>();
        for (Order order : orderMapper.selectPaymentMethodHistory(tenantId)) {
            if (!OrderPaymentMethod.isAllowed(order.getPaymentMethod())) {
                continue;
            }
            OrderPaymentMethod.Value value = OrderPaymentMethod.normalize(
                    order.getPaymentMethod(), order.getPaymentMethodRemark());
            String key = value.method() + "\u0000" + (value.remark() == null ? "" : value.remark());
            unique.putIfAbsent(key, new OrderPaymentMethodOption(value.method(), value.remark()));
        }
        return new ArrayList<>(unique.values());
    }
}
