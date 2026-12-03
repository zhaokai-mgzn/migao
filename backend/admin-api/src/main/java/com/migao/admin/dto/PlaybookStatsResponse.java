package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * B 端口径学习面基线读数（issue #9521，总账 #9515 P0-3）。
 *
 * <p><b>空值语义是有意的</b>：{@code adoptionRate} / {@code oldestDraftDays} 在分母为 0 或没有样本时
 * 返回 {@code null}（前端显示 `—`）。用 0 冒充会造出「采纳率 0%」「没有积压」这类不存在的经营结论
 * —— 与 {@link KfStatsResponse} 同一口径（`docs/testing/smoke-data-quality.md` 的「空数据 = 不可判定」）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PlaybookStatsResponse {

    /** 实际生效的窗口（天）：合法区间 [1, 365]；非法入参归一为 30。 */
    private int days;

    /** 窗口内创建的卡数（学到多少）。 */
    private long created;

    /** 上述卡中已审核通过的条数（activated_at 非空）。 */
    private long activated;

    /** 采纳率 = activated / created；created = 0 ⇒ null（不可判定，不是 0%）。 */
    private Double adoptionRate;

    /** 当前生效中的口径条数。 */
    private long active;

    /** 当前已退役的条数（留痕，便于回溯）。 */
    private long retired;

    /** 当前待审核（积压）条数。 */
    private long draft;

    /** 生效口径的累计命中次数（SUM(hits)，只统计 active）。 */
    private long hits;

    /** 同触发条件下存在不同说法的条数（conflict_key 非空，待人工裁定）。 */
    private long conflicts;

    /** 最久一条待审卡已积压的天数；没有待审 ⇒ null。 */
    private Integer oldestDraftDays;
}
