package com.migao.admin.dto.kf;

import lombok.Data;

import java.time.OffsetDateTime;

/**
 * 「AI 接待中」会话行（issue #9414）：工作台左侧列表用。
 *
 * <p>只带列表需要的字段（不把 KF 镜像行整个吐给前端）；顾客显示名不在 KF 侧存，
 * 前端按「顾客」+ external_userid 尾号渲染。</p>
 */
@Data
public class KfAiSessionRow {
    private String sessionId;
    private String openKfid;
    private String externalUserid;
    private Integer state;
    private OffsetDateTime lastMsgAt;
}
