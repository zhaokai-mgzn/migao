package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 会话详情响应 DTO
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentSessionDetailResponse {

    private String id;

    private String customerId;

    private String customerName;

    private String employeeId;

    private String employeeName;

    private String aiSessionId;

    private String status;

    private Integer priority;

    private String reason;

    private Integer queuePosition;

    private Integer messageCount;

    private OffsetDateTime startedAt;

    private OffsetDateTime createdAt;

    private OffsetDateTime endedAt;

    /** 消息列表 */
    private List<AgentMessageResponse> messages;

    /** 转人工时点 AI 会话上下文摘要（管理端可见；顾客端接口不含，GB/T 47746-2026） */
    private String aiContextSummary;

    /** 转人工前 AI 对话快照（管理端可见；顾客端接口不含） */
    private List<AgentAiContextMessage> aiContext;

    private String customerPhone;

    private String customerAvatarUrl;

    // ── 微信客服 48h 窗口（issue #9375）─────────────────────────────────────────
    // 非微信客服会话这几个字段恒为 null（**不得**给普通人工会话伪造渠道或窗口）。

    /** 渠道标识：微信客服来源时为 {@code wechat_kf}，否则 null。 */
    private String channel;

    /** 该会话最新一条微信客服发送状态：pending / sending / accepted / failed / unknown。 */
    private String sendStatus;

    /** 最新一条出站的企微错码（issue #9422）：只在 `sendStatus = failed` 时有值。 */
    private Integer sendFailType;

    /**
     * 企微客服会话状态（issue #9457）：0 未处理 / 1 由智能助手接待 / 2 待接入池 / 3 由人工接待 / 4 已结束。
     *
     * <p>🔴 界面必须据此**事前**判断能不能发消息：企微只在 0/1 允许 {@code kf/send_msg}，
     * 2/3 一律 95018。把它显示成"发送失败"是把平台限制伪装成产品 bug。</p>
     */
    private Integer kfState;

    /** 48h 窗口内已用条数（窗口过期或无记录 ⇒ 0）。 */
    private Integer budgetUsed;

    /** 48h 窗口上限（恒 5，与 kf_send_budget 的 CHECK 同源）。 */
    private Integer budgetLimit;

    /** 48h 窗口截止时间（= window_start + 48h）；无预算行 ⇒ null。 */
    private OffsetDateTime budgetWindowExpiresAt;

    // ── 顾客标识（issue #9567）───────────────────────────────────────────────────
    // 与列表同一口径：只有微信客服来源才有值。

    /** 微信客服外部联系人 id（界面只展示尾号）。 */
    private String externalUserid;

    /** 微信客服账号 id（open_kfid）。 */
    private String openKfid;
}
