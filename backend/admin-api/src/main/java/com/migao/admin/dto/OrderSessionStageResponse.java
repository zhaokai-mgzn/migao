package com.migao.admin.dto;

import lombok.Builder;
import lombok.Data;

import java.time.OffsetDateTime;

/**
 * 订单会话阶段（issue #9708，父单 #9682）：只读推导，不是可写的状态机。
 *
 * <p>`stage` 取**最远到达**的阶段（同一会话可能既建了单又转人工）：
 * {@code paid} &gt; {@code cancelled} &gt; {@code created} &gt; {@code human} &gt; {@code ai_replied}
 * &gt; {@code arrived}；是否人工介入另给 {@code humanHandoff} 布尔位，避免「建单后转人工」被折叠掉。</p>
 */
@Data
@Builder
public class OrderSessionStageResponse {

    private String sessionId;
    /** paid / cancelled / created / human / ai_replied / arrived */
    private String stage;
    private String orderNo;
    private String orderStatus;
    private OffsetDateTime paidAt;
    private OffsetDateTime lastUserAt;
    private OffsetDateTime lastAiAt;
    private OffsetDateTime createdAt;
    /** 该会话是否出现过人工介入（与 stage 正交）。 */
    private boolean humanHandoff;
    /** 最新一条显式事件（V230，issue #9710）：created / cancelled（无事件 ⇒ null）。 */
    private String latestEventStage;
    private OffsetDateTime latestEventAt;
}
