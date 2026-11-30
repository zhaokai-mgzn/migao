// case_ids: KF-038
package com.migao.admin.service.kf;

import com.migao.admin.dto.KfStatsResponse;
import com.migao.admin.mapper.KfStatsMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 微信客服指标的四则运算与空值语义（issue #9376）。
 *
 * <p>口径的唯一真值在 {@code docs/design/wechat-kf-ai-customer-service.md} 的「指标口径与分母」；
 * SQL 形态与租户隔离由 {@code KfStatsAggregationRealDbTest} 在真 PG 上判，本类只判**算得对不对**。</p>
 */
class KfStatsServiceTest {

    private static final Long TENANT = 42L;

    private KfStatsMapper mapper;
    private KfStatsService service;

    @BeforeEach
    void setUp() {
        mapper = mock(KfStatsMapper.class);
        service = new KfStatsService(mapper);
        when(mapper.selectHandoffReasons(any(), any(), anyInt())).thenReturn(List.of());
    }

    @Test
    @DisplayName("四则运算：10 会话 / 3 人工 ⇒ AI 解决率 70%、转人工率 30%；25 条出站 ⇒ 平均轮次 2.5；首响取整")
    void computesRatios() {
        when(mapper.countSessions(eq(TENANT), any())).thenReturn(10L);
        when(mapper.countHumanSessions(eq(TENANT), any())).thenReturn(3L);
        when(mapper.avgFirstResponseSeconds(eq(TENANT), any())).thenReturn(36.4);
        when(mapper.countOutbox(eq(TENANT), any())).thenReturn(25L);
        when(mapper.countSendFailures(eq(TENANT), any())).thenReturn(2L);
        when(mapper.selectHandoffReasons(eq(TENANT), any(), eq(5)))
                .thenReturn(List.of(new KfStatsResponse.HandoffReason("客户要人工", 2L),
                        new KfStatsResponse.HandoffReason("未记录", 1L)));

        KfStatsResponse stats = service.stats(TENANT, 7);

        assertThat(stats.getDays()).isEqualTo(7);
        assertThat(stats.getSessions()).isEqualTo(10L);
        assertThat(stats.getHumanSessions()).isEqualTo(3L);
        // 1 - 3/10 = 0.7（定点到 4 位，避免 0.7000000000000001 这种浮点尾巴出现在接口上）
        assertThat(stats.getAiResolvedRate()).isEqualTo(0.7);
        assertThat(stats.getAvgFirstResponseSeconds()).isEqualTo(36L);
        assertThat(stats.getAvgTurns()).isEqualTo(2.5);
        assertThat(stats.getSendFailures()).isEqualTo(2L);
        assertThat(stats.getHandoffReasons()).extracting(KfStatsResponse.HandoffReason::getReason)
                .containsExactly("客户要人工", "未记录");
    }

    @Test
    @DisplayName("分母为 0 ⇒ AI 解决率 / 平均轮次都是 null（不是 0%）；首响无样本也是 null")
    void nullsWhenDenominatorIsZero() {
        when(mapper.countSessions(eq(TENANT), any())).thenReturn(0L);
        when(mapper.countHumanSessions(eq(TENANT), any())).thenReturn(0L);
        when(mapper.avgFirstResponseSeconds(eq(TENANT), any())).thenReturn(null);
        when(mapper.countOutbox(eq(TENANT), any())).thenReturn(0L);
        when(mapper.countSendFailures(eq(TENANT), any())).thenReturn(0L);

        KfStatsResponse stats = service.stats(TENANT, 7);

        assertThat(stats.getDays()).isEqualTo(7);
        assertThat(stats.getSessions()).isZero();
        assertThat(stats.getAiResolvedRate()).as("无会话 ⇒ null，用 0 冒充会造出「AI 解决率 0%」的假结论")
                .isNull();
        assertThat(stats.getAvgTurns()).as("无会话 ⇒ 平均轮次 null").isNull();
        assertThat(stats.getAvgFirstResponseSeconds()).as("无 accepted 样本 ⇒ null").isNull();
        assertThat(stats.getHandoffReasons()).isEmpty();
    }

    @Test
    @DisplayName("租户隔离：6 条聚合查询的租户参数全部等于登录租户（没有第二次取租户的入口）")
    void everyQueryIsScopedToTheLoginTenant() {
        service.stats(TENANT, 7);

        ArgumentCaptor<Long> tenants = ArgumentCaptor.forClass(Long.class);
        verify(mapper).countSessions(tenants.capture(), any());
        verify(mapper).countHumanSessions(tenants.capture(), any());
        verify(mapper).avgFirstResponseSeconds(tenants.capture(), any());
        verify(mapper).countOutbox(tenants.capture(), any());
        verify(mapper).countSendFailures(tenants.capture(), any());
        verify(mapper).selectHandoffReasons(tenants.capture(), any(), anyInt());

        assertThat(tenants.getAllValues()).as("每条聚合 SQL 都必须带当前租户（漏一条就是把别家读数算进来）")
                .hasSize(6)
                .allMatch(TENANT::equals);
    }

    @Test
    @DisplayName("时间窗白名单：1 / 7 / 30 生效；0 / 5 / null 一律归一为 7 天（不 400 掉整块读数）")
    void onlyAllowedWindows() {
        assertThat(KfStatsService.normalizeDays(1)).isEqualTo(1);
        assertThat(KfStatsService.normalizeDays(7)).isEqualTo(7);
        assertThat(KfStatsService.normalizeDays(30)).isEqualTo(30);
        assertThat(KfStatsService.normalizeDays(0)).isEqualTo(7);
        assertThat(KfStatsService.normalizeDays(5)).isEqualTo(7);
        assertThat(KfStatsService.normalizeDays(null)).isEqualTo(7);
    }

    @Test
    @DisplayName("时间窗真的落到 SQL 的 since 上：days=1 ⇒ since ≈ now-24h（不是忽略参数只回默认 7 天）")
    void windowIsAppliedToTheQuery() {
        service.stats(TENANT, 1);

        ArgumentCaptor<OffsetDateTime> since = ArgumentCaptor.forClass(OffsetDateTime.class);
        verify(mapper).countSessions(eq(TENANT), since.capture());

        long hours = Duration.between(since.getValue(), OffsetDateTime.now()).toHours();
        assertThat(hours).as("since = now - 1 天（容差 1 小时防跨秒抖动）").isBetween(23L, 25L);
    }
}