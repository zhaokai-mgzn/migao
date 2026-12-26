package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.dto.OrderPaymentMethodOption;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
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
 * 订单收款（issue #10357 / #10465）：确认收款时确定最终收款方式（复用财务的支付方式词表）。
 *
 * <p>状态流转 / 扣库存 / 资金流水仍只在 {@link OrderLifecycleService#confirmPayment(String)}
 * 一个实现点；本类在调用它之前把**最终收款方式**落到订单上：
 * 本次传了非空方式 ⇒ 用本次值（并覆盖订单）；本次未传 / 空 ⇒ 继承订单现值。
 * 随后 {@link OrderFeeSupport} 在生成本次收入流水时读取订单上的最终值 ⇒
 * 只影响本次确认生成的那一笔，不批量改历史流水。</p>
 *
 * <p>同一事务：校验失败 / 确认失败都会回滚订单收款方式的预写，不落半成品。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderPaymentService {

    private final OrderMapper orderMapper;
    private final OrderLifecycleService orderLifecycleService;

    @Transactional(rollbackFor = Exception.class)
    public void confirmPayment(String id, String paymentMethod, String paymentMethodRemark) {
        // 先校验 / 归一本次传值：非法收款方式不该让订单进入已收款态。
        OrderPaymentMethod.Value requested =
                OrderPaymentMethod.normalize(paymentMethod, paymentMethodRemark);
        Order order = orderMapper.selectById(id);
        OrderPaymentMethod.Value effective = requested.method() != null
                ? requested
                : storedValueOf(order);
        if (order != null && requested.method() != null) {
            orderMapper.update(null, new LambdaUpdateWrapper<Order>()
                    .eq(Order::getId, id)
                    .set(Order::getPaymentMethod, effective.method())
                    .set(Order::getPaymentMethodRemark, effective.remark()));
        }
        orderLifecycleService.confirmPayment(id);
        log.info("确认收款完成: id={}, paymentMethod={}", id, effective.method());
    }

    /** 订单已存的收款方式（老数据里的非法/超长备注按未指定读，不让确认收款被历史脏值卡住）。 */
    private static OrderPaymentMethod.Value storedValueOf(Order order) {
        if (order == null || !OrderPaymentMethod.isAllowed(order.getPaymentMethod())) {
            return new OrderPaymentMethod.Value(null, null);
        }
        try {
            return OrderPaymentMethod.normalize(order.getPaymentMethod(), order.getPaymentMethodRemark());
        } catch (BusinessException e) {
            return new OrderPaymentMethod.Value(null, null);
        }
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
