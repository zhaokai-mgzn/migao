package com.migao.admin.service;

import com.migao.admin.entity.OrderSessionEvent;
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
