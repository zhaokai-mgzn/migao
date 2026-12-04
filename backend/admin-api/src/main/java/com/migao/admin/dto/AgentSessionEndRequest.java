package com.migao.admin.dto;

import lombok.Data;

/**
 * 结束会话请求（issue #9567）。
 *
 * <p>原因可选：不传时保持旧行为（系统消息「会话已结束」）。传了就把原因写进系统消息，
 * 让「为什么结束」在会话记录里可追溯；结构化统计等口径定了再迁列，避免过早建表。</p>
 */
@Data
public class AgentSessionEndRequest {

    /** 结束原因（人话，如 已解决 / 顾客放弃 / 转售后 / 误转）。 */
    private String reason;
}