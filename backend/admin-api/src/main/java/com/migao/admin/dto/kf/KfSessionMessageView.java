package com.migao.admin.dto.kf;

import java.time.OffsetDateTime;

/** 只读对话行（issue #9414）：`role` = user / assistant / system / tool。 */
public record KfSessionMessageView(String role, String content, OffsetDateTime createdAt) {
}
