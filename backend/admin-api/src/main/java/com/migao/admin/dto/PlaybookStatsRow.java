package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 口径学习面聚合查询的一行（issue #9521）—— MyBatis 直接映射，**不做业务判断**。
 * 口径（分子/分母/空值）只在 {@code PlaybookService#stats} 里算一次。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PlaybookStatsRow {
    private Long created;
    private Long activated;
    private Long active;
    private Long retired;
    private Long draft;
    private Long hits;
    private Long conflicts;
    private OffsetDateTime oldestDraftAt;
}
