package com.migao.admin.event;

/**
 * 「发货单已落成」事件（issue #9889）—— 事务**提交之后**才被
 * {@link com.migao.admin.listener.ShipmentNoticeSmsListener} 消费，用于给订单客户发告知短信。
 *
 * <p>为什么带快照而不是只带 orderId：短信内容必须是**这次发货**的事实（物流单号 / 承运商 / 订单摘要），
 * 提交后重新查库既多一次读，又可能读到「又一次改单」后的值 —— 通知应当描述它通知的那件事。</p>
 *
 * <p>⚠️ 载荷含客户手机号（PII）：只在进程内传递，**不许**写日志、不许进 Redis / 消息队列。</p>
 */
public record ShipmentShippedEvent(
        Long tenantId,
        String orderId,
        String orderNo,
        String shipmentNo,
        String customerPhone,
        String logisticsCompany,
        String trackingNo,
        String summary) {
}
