package com.migao.admin.service;

import com.migao.admin.dto.ReconciliationConfirmResult;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 应收对账后批量确认收款（#10465）。
 *
 * <p>没有外层事务：逐单调 {@link OrderPaymentService#confirmPayment}（各自的 @Transactional），
 * 一单失败（库存不足 / 并发状态变更）不影响其它单，失败原因逐条返回给前端；页面只提供
 * 「待付款」单的勾选入口，服务端仍按租户 + 状态复核（不信任客户端）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ReconciliationConfirmService {

    private final OrderMapper orderMapper;
    private final OrderPaymentService orderPaymentService;

    public ReconciliationConfirmResult confirm(List<String> orderIds, Long tenantId) {
        List<ReconciliationConfirmResult.Failure> failures = new ArrayList<>();
        int success = 0;
        Set<String> uniqueIds = new LinkedHashSet<>();
        for (String id : orderIds == null ? List.<String>of() : orderIds) {
            if (StringUtils.hasText(id)) {
                uniqueIds.add(id.trim());
            }
        }
        for (String id : uniqueIds) {
            Order order = orderMapper.selectById(id);
            if (order == null || !tenantId.equals(order.getTenantId())) {
                failures.add(failure(id, null, "订单不存在"));
                continue;
            }
            if (order.getVoidedAt() != null) {
                failures.add(failure(id, order.getOrderNo(), "订单已作废，不能确认收款"));
                continue;
            }
            if (!OrderStatusTransitions.PENDING.equals(order.getStatus())) {
                failures.add(failure(id, order.getOrderNo(),
                        "订单当前状态为「" + OrderStatusTransitions.label(order.getStatus()) + "」，只有待付款订单可以确认收款"));
                continue;
            }
            try {
                // 传 null ⇒ 沿用订单上已选的收款方式（对账时看到的那个值），并只写本次收入流水。
                orderPaymentService.confirmPayment(id, null, null);
                success++;
            } catch (BusinessException e) {
                failures.add(failure(id, order.getOrderNo(), e.getMessage()));
            } catch (Exception e) {
                log.warn("批量确认收款失败: orderId={}, error={}", id, e.getMessage());
                failures.add(failure(id, order.getOrderNo(), "确认收款失败，请稍后重试"));
            }
        }
        return ReconciliationConfirmResult.builder()
                .successCount(success)
                .failedCount(failures.size())
                .failures(failures)
                .build();
    }

    private static ReconciliationConfirmResult.Failure failure(String orderId, String orderNo, String reason) {
        return new ReconciliationConfirmResult.Failure(orderId, orderNo, reason);
    }
}
