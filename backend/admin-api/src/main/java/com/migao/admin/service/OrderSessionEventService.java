package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderSessionEvent;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.OrderSessionEventMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.UUID;

/**
 * 订单会话事件写入（V230，issue #9710，父单 #9682）。
 *
 * <p><b>不阻断主流程</b>：事件是旁路事实，写入失败只记 warn；用 {@code REQUIRES_NEW}
 * 把事件事务与建单事务隔离（事件回滚不拖累已提交的订单，建单回滚也不会留下已提交的事件）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderSessionEventService {

    private final OrderSessionEventMapper orderSessionEventMapper;
    /** 归因读路（V228）：取消事件按订单行的 {@code source_session_id} 归到会话。 */
    private final OrderMapper orderMapper;

    /**
     * 取消事件（V230 第二写点，issue #9712）：在取消事实**已提交之后**调用。
     *
     * <p>归因只认订单行的 {@code orders.source_session_id}（V228）—— 不接收客户端自报的会话 id；
     * 查不到订单 / 无归因（B 端或表单建单）/ 空 id ⇒ 不写（{@link #record} 同样会跳过），
     * **不阻断**取消动作。</p>
     */
    public void recordCancellation(Long tenantId, String orderId, String orderNo) {
        try {
            String sessionId = null;
            if (StringUtils.hasText(orderId)) {
                Order order = orderMapper.selectById(orderId);
                sessionId = order == null ? null : order.getSourceSessionId();
            }
            record(tenantId, sessionId, OrderStatusTransitions.CANCELLED, orderNo);
        } catch (RuntimeException e) {
            // 归因读失败同样不阻断取消（与 record 的 best-effort 同口径）。
            log.warn("[order-session-event] 取消事件归因失败（不影响取消）: order={}, err={}",
                    orderNo, e.getMessage());
        }
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void record(Long tenantId, String sessionId, String stage, String orderNo) {
        if (tenantId == null || !StringUtils.hasText(sessionId) || !StringUtils.hasText(stage)) {
            return;
        }
        try {
            OrderSessionEvent event = new OrderSessionEvent();
            event.setId(UUID.randomUUID().toString().replace("-", ""));
            event.setTenantId(tenantId);
            event.setSessionId(sessionId.trim());
            event.setStage(stage);
            event.setOrderNo(orderNo);
            orderSessionEventMapper.insert(event);
        } catch (RuntimeException e) {
            log.warn("[order-session-event] 记录失败（不影响主流程）: session={}, stage={}, err={}",
                    sessionId, stage, e.getMessage());
        }
    }
}
