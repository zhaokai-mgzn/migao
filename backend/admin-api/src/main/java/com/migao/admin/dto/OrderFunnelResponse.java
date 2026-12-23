package com.migao.admin.dto;

import lombok.Builder;
import lombok.Data;

/**
 * 下单漏斗读数（issue #9692，父单 #9682）。
 *
 * <p>只覆盖**已有数据**的段：进线会话 → AI 建单 → AI 支付/确认；意图/槽位/选品段需要事件埋点，
 * 不在本 DTO 里假装有。</p>
 *
 * <p>比率的分母为 0 ⇒ {@code null}（不是 0）：一期没有会话时报「AI 下单率 0%」会让商家去改
 * 根本没坏的东西（与 {@code KfStatsService} 同口径）。</p>
 */
@Data
@Builder
public class OrderFunnelResponse {

    /** 时间窗（天）：1 / 7 / 30。 */
    private Integer days;
    /** 进线会话数（KF 会话，窗口内）。 */
    private long sessions;
    /** AI 建单数（orders.source='ai'）。 */
    private long aiOrders;
    /** AI 建单里已确认收款/已支付的数量（paid_at 非空）。 */
    private long aiPaidOrders;
    /** 人工介入过的去重会话数（与 KfStatsService 同口径）。 */
    private long humanSessions;
    /** 未归因订单数（source IS NULL，存量单 / 表单路径）。 */
    private long unattributedOrders;
    /** AI 建单率 = aiOrders / sessions；分母 0 ⇒ null。 */
    private Double aiOrderRate;
    /** AI 订单支付率 = aiPaidOrders / aiOrders；分母 0 ⇒ null。 */
    private Double aiPaidRate;
    /** 开闸门槛（issue #9700）：企业可配；服务端单一真值，前端据此换算进度。 */
    private OrderFunnelThresholds thresholds;
}
