package com.migao.admin.dto;

import lombok.Data;

import java.time.OffsetDateTime;

/**
 * 订单会话阶段推导的**行**（issue #9708，父单 #9682）—— mapper 直出，不对外。
 *
 * <p>所有字段都来自现有表（`kf_session_remote` / `session_messages` / `orders` / `agent_sessions`），
 * 本包不新增表、不写任何数据。</p>
 */
@Data
public class OrderSessionStageRow {

    private String sessionId;
    private OffsetDateTime createdAt;
    private OffsetDateTime lastUserAt;
    private OffsetDateTime lastAiAt;
    private String orderNo;
    private String orderStatus;
    private OffsetDateTime paidAt;
    private Boolean humanHandoff;
    /** 最新一条显式事件（V230，issue #9710）：created / cancelled。 */
    private String latestEventStage;
    private OffsetDateTime latestEventAt;
}
