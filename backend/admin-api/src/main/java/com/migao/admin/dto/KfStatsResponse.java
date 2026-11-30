package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * 微信客服运营指标（issue #9376）—— 口径（分子/分母/空值语义）写死在
 * {@code docs/design/wechat-kf-ai-customer-service.md} 的「指标口径与分母」一节，代码只做四则运算。
 *
 * <p><b>三个可空字段是有意的</b>：分母为 0 或没有样本时返回 {@code null}（前端显示 `—`）。
 * 用 0 冒充会造出「AI 解决率 0%」这种不存在的经营结论 —— 商家据此做决策就是被读数骗了。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class KfStatsResponse {

    /** 实际生效的时间窗（天）：1 / 7 / 30；非法入参已归一为默认 7。 */
    private int days;

    /** 窗口内新建的 {@code kf_session_remote} 行数（epoch 分段各算一次会话）。 */
    private long sessions;

    /** 上述会话中存在 {@code agent_sessions} 行的**去重**会话数（= 人工介入过的会话数）。 */
    private long humanSessions;

    /** AI 解决率 = 1 - humanSessions/sessions；**无会话时 null**。 */
    private Double aiResolvedRate;

    /** 平均首响秒数（首条 accepted 出站 - 会话建立，只统计 ≥0 的样本）；无样本时 null。 */
    private Long avgFirstResponseSeconds;

    /** 平均轮次 = 窗口内 {@code kf_outbox} 行数 / 会话数；无会话时 null。 */
    private Double avgTurns;

    /** 窗口内 {@code kf_outbox.status='failed'} 的行数。 */
    private long sendFailures;

    /** 转人工原因 Top5（按人工会话**行**计数，原因缺失落「未记录」）。 */
    private List<HandoffReason> handoffReasons;

    /** 一个原因的计数（MyBatis 直接映射：无参构造 + setter）。 */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class HandoffReason {
        private String reason;
        private long count;
    }
}