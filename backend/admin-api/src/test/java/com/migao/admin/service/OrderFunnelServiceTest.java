package com.migao.admin.service;

// case_ids: OR-001

import com.migao.admin.dto.OrderFunnelResponse;
import com.migao.admin.mapper.KfStatsMapper;
import com.migao.admin.mapper.OrderFunnelMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * 下单漏斗只读聚合（issue #9692，父单 #9682）。
 *
 * <p>锁三条（都能红）：</p>
 * <ol>
 *   <li>读数按窗口透传（会话侧复用 KfStatsMapper，订单侧按 source='ai' 计数）；</li>
 *   <li>比率 = 分子/分母，4 位小数；**分母 0 ⇒ null**，不许冒充 0%（否则「一期没会话」
 *       会被读成「AI 下单率 0%」）；</li>
 *   <li>时间窗只认 1/7/30，其它值回默认 7（与 KfStatsService 同口径）。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("下单漏斗只读聚合（issue #9692）")
class OrderFunnelServiceTest {

    private static final long TENANT = 7L;

    @Mock
    private OrderFunnelMapper orderFunnelMapper;
    @Mock
    private KfStatsMapper kfStatsMapper;

    @InjectMocks
    private OrderFunnelService service;

    @Test
    @DisplayName("读数与比率：100 会话 / 20 AI 建单 / 5 已支付 / 10 人工 / 70 未归因")
    void buildsCountsAndRates() {
        when(kfStatsMapper.countSessions(eq(TENANT), any())).thenReturn(100L);
        when(kfStatsMapper.countHumanSessions(eq(TENANT), any())).thenReturn(10L);
        when(orderFunnelMapper.countAiOrders(eq(TENANT), any())).thenReturn(20L);
        when(orderFunnelMapper.countAiPaidOrders(eq(TENANT), any())).thenReturn(5L);
        when(orderFunnelMapper.countUnattributedOrders(eq(TENANT), any())).thenReturn(70L);

        OrderFunnelResponse result = service.funnel(TENANT, 7);

        assertThat(result.getDays()).isEqualTo(7);
        assertThat(result.getSessions()).isEqualTo(100);
        assertThat(result.getAiOrders()).isEqualTo(20);
        assertThat(result.getAiPaidOrders()).isEqualTo(5);
        assertThat(result.getHumanSessions()).isEqualTo(10);
        assertThat(result.getUnattributedOrders()).isEqualTo(70);
        assertThat(result.getAiOrderRate()).isEqualTo(0.2);
        assertThat(result.getAiPaidRate()).isEqualTo(0.25);
    }

    @Test
    @DisplayName("分母为 0 ⇒ 比率为 null（不冒充 0%）")
    void zeroDenominatorsGiveNullRates() {
        when(kfStatsMapper.countSessions(eq(TENANT), any())).thenReturn(0L);
        when(kfStatsMapper.countHumanSessions(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countAiOrders(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countAiPaidOrders(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countUnattributedOrders(eq(TENANT), any())).thenReturn(0L);

        OrderFunnelResponse result = service.funnel(TENANT, 1);

        assertThat(result.getAiOrderRate()).isNull();
        assertThat(result.getAiPaidRate()).isNull();
    }

    @Test
    @DisplayName("时间窗只认 1/7/30：5 → 7、null → 7、30 → 30")
    void normalizesWindow() {
        assertThat(OrderFunnelService.normalizeDays(5)).isEqualTo(7);
        assertThat(OrderFunnelService.normalizeDays(null)).isEqualTo(7);
        assertThat(OrderFunnelService.normalizeDays(30)).isEqualTo(30);
    }
}
