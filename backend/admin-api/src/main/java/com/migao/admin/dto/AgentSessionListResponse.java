package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 会话列表项响应 DTO
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentSessionListResponse {

    private String id;

    private String customerId;

    /** 客户名称（关联查询） */
    private String customerName;

    private String employeeId;

    /** 客服名称（关联查询） */
    private String employeeName;

    private String aiSessionId;

    private String status;

    private Integer priority;

    private String reason;

    private Integer queuePosition;

    /** 消息数量（聚合查询） */
    private Integer messageCount;

    private OffsetDateTime startedAt;

    private OffsetDateTime createdAt;

    /**
     * 会话结束时刻（issue #9731）：工作台「已结束」段的「结束于 …」与「最近结束优先」排序都读它。
     *
     * <p>{@code waiting} / {@code active} 恒为 null（**不得**拿 createdAt 或 now 冒充结束时刻）；
     * {@code transferred} 当前没有写入路径 ⇒ 也可能为 null（**不编造**，前端按 createdAt 兜底展示）。</p>
     */
    private OffsetDateTime endedAt;

    // ── 微信客服状态（issue #9198 / 母单 #9194 子项 2）──────────────────────────
    // 非微信客服会话这三个字段恒为 null（**不得**给普通人工会话伪造渠道标识）。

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

    /** 48h 窗口截止时间（= window_start + 48h，issue #9375）；无预算行 ⇒ null（**不编造**）。 */
    private OffsetDateTime budgetWindowExpiresAt;

    // ── 顾客标识（issue #9567）───────────────────────────────────────────────────
    // 微信客服不提供昵称/手机号，只有 external_userid ⇒ 工作台至少要能**区分**是哪个顾客。
    // 非微信客服会话这两个字段恒为 null（不伪造来源）。

    /** 微信客服外部联系人 id（列表/详情用来区分顾客；界面只展示尾号）。 */
    private String externalUserid;

    /** 微信客服账号 id（open_kfid，对应商户的哪个客服账号）。 */
    private String openKfid;
}
