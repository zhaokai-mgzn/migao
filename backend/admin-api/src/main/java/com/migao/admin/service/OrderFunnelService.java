package com.migao.admin.service;

import com.migao.admin.dto.OrderFunnelResponse;
import com.migao.admin.mapper.KfStatsMapper;
import com.migao.admin.mapper.OrderFunnelMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.Set;

/**
 * 下单漏斗只读聚合（issue #9692，父单 #9682）。
 *
 * <p>只覆盖**已有数据**的段：进线会话 → AI 建单 → AI 支付/确认 + 人工介入 + 未归因。
 * 意图/槽位/选品段没有事件日志，本服务不假装有。</p>
 *
 * <p>会话侧分母复用 {@link KfStatsMapper}（与 {@code KfStatsService} 同一口径）；
 * 比率分母为 0 ⇒ {@code null}，绝不用 0 冒充（与 {@code KfStatsService} 同纪律）。</p>
 */
@Service
@RequiredArgsConstructor
public class OrderFunnelService {

    /** 默认时间窗（天）：工作台最常看「这一周」。 */
    public static final int DEFAULT_DAYS = 7;
    /** 允许的时间窗（天）：日 / 周 / 月。 */
    public static final Set<Integer> ALLOWED_DAYS = Set.of(1, 7, 30);

    private final OrderFunnelMapper orderFunnelMapper;
    private final KfStatsMapper kfStatsMapper;

    public OrderFunnelResponse funnel(Long tenantId, Integer days) {
        int window = normalizeDays(days);
        OffsetDateTime since = OffsetDateTime.now().minusDays(window);

        long sessions = kfStatsMapper.countSessions(tenantId, since);
        long aiOrders = orderFunnelMapper.countAiOrders(tenantId, since);
        long aiPaidOrders = orderFunnelMapper.countAiPaidOrders(tenantId, since);
        long humanSessions = kfStatsMapper.countHumanSessions(tenantId, since);
        long unattributedOrders = orderFunnelMapper.countUnattributedOrders(tenantId, since);

        return OrderFunnelResponse.builder()
                .days(window)
                .sessions(sessions)
                .aiOrders(aiOrders)
                .aiPaidOrders(aiPaidOrders)
                .humanSessions(humanSessions)
                .unattributedOrders(unattributedOrders)
                // 无会话 ⇒ null（不是 0%）；有会话 ⇒ 保留 4 位小数
                .aiOrderRate(sessions == 0 ? null : round((double) aiOrders / sessions, 10_000))
                .aiPaidRate(aiOrders == 0 ? null : round((double) aiPaidOrders / aiOrders, 10_000))
                .build();
    }

    /** 只接受 1 / 7 / 30；其它值（含 null / 0 / 5）按默认 7 天（与 KfStatsService 同口径）。 */
    static int normalizeDays(Integer days) {
        return days != null && ALLOWED_DAYS.contains(days) ? days : DEFAULT_DAYS;
    }

    /** 定点到 1/scale（比率 4 位小数）。 */
    private static double round(double value, int scale) {
        return Math.round(value * scale) / (double) scale;
    }
}
