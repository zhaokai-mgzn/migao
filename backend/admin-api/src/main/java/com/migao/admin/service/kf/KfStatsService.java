package com.migao.admin.service.kf;

import com.migao.admin.dto.KfStatsResponse;
import com.migao.admin.mapper.KfStatsMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;

/**
 * 微信客服运营指标（issue #9376）：会话数 / AI 解决率 / 平均首响 / 平均轮次 / 发送失败 / 转人工原因。
 *
 * <p><b>口径（分子/分母/空值语义）是文档的一部分</b>，不写在这里的注释里
 * （见 {@code docs/design/wechat-kf-ai-customer-service.md} 的「指标口径与分母」）——
 * 本类只做四则运算，聚合交给 {@link KfStatsMapper} 的 SQL。</p>
 *
 * <p><b>分母为 0 一律返回 {@code null}</b>，绝不用 0 冒充：一个「AI 解决率 0%」的读数会让商家
 * 去改根本没坏的东西，而真相是那周一条会话都没有。</p>
 */
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfStatsService {

    /** 默认时间窗（天）—— 工作台最常看「这一周」。 */
    public static final int DEFAULT_DAYS = 7;
    /** 允许的时间窗（天）：日 / 周 / 月。 */
    public static final Set<Integer> ALLOWED_DAYS = Set.of(1, 7, 30);
    /** 原因分布只给 Top5（再多就不是「老板一眼看懂」的面了）。 */
    public static final int HANDOFF_REASON_LIMIT = 5;

    private final KfStatsMapper mapper;

    public KfStatsResponse stats(Long tenantId, Integer days) {
        int window = normalizeDays(days);
        OffsetDateTime since = OffsetDateTime.now().minusDays(window);

        long sessions = mapper.countSessions(tenantId, since);
        long humanSessions = mapper.countHumanSessions(tenantId, since);
        Double avgFirstResponse = mapper.avgFirstResponseSeconds(tenantId, since);
        long outboxRows = mapper.countOutbox(tenantId, since);
        long sendFailures = mapper.countSendFailures(tenantId, since);
        List<KfStatsResponse.HandoffReason> reasons =
                mapper.selectHandoffReasons(tenantId, since, HANDOFF_REASON_LIMIT);

        return KfStatsResponse.builder()
                .days(window)
                .sessions(sessions)
                .humanSessions(humanSessions)
                // 无会话 ⇒ null（不是 0%）；有会话 ⇒ 保留 4 位小数，接口上不出现浮点尾巴
                .aiResolvedRate(sessions == 0 ? null
                        : round(1.0 - (double) humanSessions / sessions, 10_000))
                .avgFirstResponseSeconds(avgFirstResponse == null ? null : Math.round(avgFirstResponse))
                .avgTurns(sessions == 0 ? null : round((double) outboxRows / sessions, 10))
                .sendFailures(sendFailures)
                .handoffReasons(reasons == null ? List.of() : reasons)
                .build();
    }

    /**
     * 只接受 1 / 7 / 30；其它值（含 null / 0 / 5）按默认 7 天。
     *
     * <p>工作台是常驻面：URL 被手改成 `?days=5` 不该把整块读数变成 400 —— 那是把「参数不合法」
     * 的代价转嫁成「商家看不到指标」。</p>
     */
    static int normalizeDays(Integer days) {
        return days != null && ALLOWED_DAYS.contains(days) ? days : DEFAULT_DAYS;
    }

    /** 定点到 1/scale（比率 4 位小数 / 轮次 1 位）。 */
    private static double round(double value, int scale) {
        return Math.round(value * scale) / (double) scale;
    }
}