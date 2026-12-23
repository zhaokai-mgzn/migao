package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * AI 自主下单开闸门槛（issue #9700，父单 #9682）。
 *
 * <p>单一真值在 `tenant_ai_configs`（V229）；缺省 = 100 / 0.2 / 0.4（与前端默认同源）。
 * 前端进度条按本对象换算 —— 门槛变了，进度条必须跟着变，不许端侧再写死一份。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class OrderFunnelThresholds {

    /** 近 7 天最少进线会话数。 */
    private int sessions;
    /** 最低 AI 建单率（0..1）。 */
    private double aiOrderRate;
    /** 最低 AI 订单支付率（0..1）。 */
    private double aiPaidRate;
    /** AI 自主下单开关（本轮仅展示/落库，未接自动开闸）。 */
    private boolean enabled;
}
