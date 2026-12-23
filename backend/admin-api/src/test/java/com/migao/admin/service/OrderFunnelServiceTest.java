package com.migao.admin.service;

// case_ids: OR-001

import com.migao.admin.dto.OrderFunnelResponse;
import com.migao.admin.dto.OrderFunnelThresholds;
import com.migao.admin.dto.OrderSessionStageResponse;
import com.migao.admin.dto.OrderSessionStageRow;
import com.migao.admin.dto.agent.OrderFunnelEnabledRequest;
import com.migao.admin.dto.agent.OrderFunnelGatesRequest;
import com.migao.admin.entity.TenantAiConfig;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.KfStatsMapper;
import com.migao.admin.mapper.OrderFunnelMapper;
import com.migao.admin.mapper.OrderSessionStageMapper;
import com.migao.admin.mapper.TenantAiConfigMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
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
    @Mock
    private TenantAiConfigMapper tenantAiConfigMapper;
    @Mock
    private OrderSessionStageMapper orderSessionStageMapper;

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

    @Test
    @DisplayName("缺配置 ⇒ 默认门槛（100 / 0.2 / 0.4 / 关），行为与 #9698 的写死默认一致")
    void defaultThresholdsWhenNoConfig() {
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(null);

        OrderFunnelThresholds thresholds = service.thresholds(TENANT);

        assertThat(thresholds.getSessions()).isEqualTo(100);
        assertThat(thresholds.getAiOrderRate()).isEqualTo(0.2);
        assertThat(thresholds.getAiPaidRate()).isEqualTo(0.4);
        assertThat(thresholds.isEnabled()).isFalse();
    }

    @Test
    @DisplayName("有配置 ⇒ 读租户值（不是默认）")
    void configuredThresholds() {
        TenantAiConfig config = TenantAiConfig.builder()
                .orderingGateSessions(150)
                .orderingGateAiOrderRate(new BigDecimal("0.3"))
                .orderingGateAiPaidRate(new BigDecimal("0.5"))
                .aiOrderingEnabled(true)
                .build();
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(config);

        OrderFunnelThresholds thresholds = service.thresholds(TENANT);

        assertThat(thresholds.getSessions()).isEqualTo(150);
        assertThat(thresholds.getAiOrderRate()).isEqualTo(0.3);
        assertThat(thresholds.getAiPaidRate()).isEqualTo(0.5);
        assertThat(thresholds.isEnabled()).isTrue();
    }

    @Test
    @DisplayName("保存：无配置 ⇒ insert；有配置 ⇒ updateById，且不传 enabled 时保持原开关")
    void updatesThresholds() {
        OrderFunnelGatesRequest request = new OrderFunnelGatesRequest();
        request.setSessions(200);
        request.setAiOrderRate(new BigDecimal("0.25"));
        request.setAiPaidRate(new BigDecimal("0.45"));

        when(tenantAiConfigMapper.selectOne(any())).thenReturn(null);
        service.updateThresholds(TENANT, request);
        verify(tenantAiConfigMapper).insert(any(TenantAiConfig.class));

        TenantAiConfig existing = TenantAiConfig.builder()
                .tenantId(TENANT)
                .orderingGateSessions(100)
                .orderingGateAiOrderRate(new BigDecimal("0.2"))
                .orderingGateAiPaidRate(new BigDecimal("0.4"))
                .aiOrderingEnabled(true)
                .build();
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(existing);

        service.updateThresholds(TENANT, request);

        assertThat(existing.getOrderingGateSessions()).isEqualTo(200);
        assertThat(existing.getOrderingGateAiOrderRate()).isEqualByComparingTo("0.25");
        assertThat(existing.getOrderingGateAiPaidRate()).isEqualByComparingTo("0.45");
        assertThat(existing.getAiOrderingEnabled()).isTrue();
        verify(tenantAiConfigMapper).updateById(existing);
    }

    @Test
    @DisplayName("保存校验：会话数 < 1 / 比率越界 ⇒ BusinessException（422，不落库）")
    void rejectsInvalidThresholds() {
        OrderFunnelGatesRequest request = new OrderFunnelGatesRequest();
        request.setSessions(0);
        request.setAiOrderRate(new BigDecimal("0.2"));
        request.setAiPaidRate(new BigDecimal("0.4"));

        assertThatThrownBy(() -> service.updateThresholds(TENANT, request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("样本量门槛");

        request.setSessions(100);
        request.setAiOrderRate(new BigDecimal("1.2"));
        assertThatThrownBy(() -> service.updateThresholds(TENANT, request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("AI 建单率门槛");
    }

    @Test
    @DisplayName("开闸：三条全达标才允许（写 enabled=true）")
    void enablesOnlyWhenGatesMet() {
        TenantAiConfig config = TenantAiConfig.builder()
                .tenantId(TENANT)
                .orderingGateSessions(100)
                .orderingGateAiOrderRate(new BigDecimal("0.2"))
                .orderingGateAiPaidRate(new BigDecimal("0.4"))
                .aiOrderingEnabled(false)
                .build();
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(config);
        when(kfStatsMapper.countSessions(eq(TENANT), any())).thenReturn(120L);
        when(kfStatsMapper.countHumanSessions(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countAiOrders(eq(TENANT), any())).thenReturn(30L);
        when(orderFunnelMapper.countAiPaidOrders(eq(TENANT), any())).thenReturn(15L);
        when(orderFunnelMapper.countUnattributedOrders(eq(TENANT), any())).thenReturn(0L);

        OrderFunnelEnabledRequest request = new OrderFunnelEnabledRequest();
        request.setEnabled(true);
        service.updateEnabled(TENANT, request);

        assertThat(config.getAiOrderingEnabled()).isTrue();
        verify(tenantAiConfigMapper).updateById(config);
    }

    @Test
    @DisplayName("开闸：门槛未达标 ⇒ 422（逐条说明，不写 enabled）")
    void rejectsEnableWhenGatesUnmet() {
        TenantAiConfig config = TenantAiConfig.builder()
                .tenantId(TENANT)
                .orderingGateSessions(100)
                .orderingGateAiOrderRate(new BigDecimal("0.2"))
                .orderingGateAiPaidRate(new BigDecimal("0.4"))
                .aiOrderingEnabled(false)
                .build();
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(config);
        when(kfStatsMapper.countSessions(eq(TENANT), any())).thenReturn(50L);
        when(kfStatsMapper.countHumanSessions(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countAiOrders(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countAiPaidOrders(eq(TENANT), any())).thenReturn(0L);
        when(orderFunnelMapper.countUnattributedOrders(eq(TENANT), any())).thenReturn(0L);

        OrderFunnelEnabledRequest request = new OrderFunnelEnabledRequest();
        request.setEnabled(true);

        assertThatThrownBy(() -> service.updateEnabled(TENANT, request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("开闸条件未满足")
                .hasMessageContaining("样本量 50/100");
        assertThat(config.getAiOrderingEnabled()).isFalse();
        verify(tenantAiConfigMapper, never()).updateById(any(TenantAiConfig.class));
    }

    @Test
    @DisplayName("关闸：随时可（不需要门槛达标）")
    void canDisableAnytime() {
        TenantAiConfig config = TenantAiConfig.builder()
                .tenantId(TENANT)
                .aiOrderingEnabled(true)
                .build();
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(config);

        OrderFunnelEnabledRequest request = new OrderFunnelEnabledRequest();
        request.setEnabled(false);
        service.updateEnabled(TENANT, request);

        assertThat(config.getAiOrderingEnabled()).isFalse();
        verify(tenantAiConfigMapper).updateById(config);
    }

    @Test
    @DisplayName("会话阶段取最远到达：paid > created > human > ai_replied > arrived；人工介入正交")
    void derivesSessionStages() {
        OffsetDateTime now = OffsetDateTime.now();
        OrderSessionStageRow paid = row("s-paid");
        paid.setOrderNo("PO-1");
        paid.setPaidAt(now);
        OrderSessionStageRow created = row("s-created");
        created.setOrderNo("PO-2");
        created.setHumanHandoff(true);
        OrderSessionStageRow human = row("s-human");
        human.setHumanHandoff(true);
        OrderSessionStageRow aiReplied = row("s-ai");
        aiReplied.setLastAiAt(now);
        OrderSessionStageRow arrived = row("s-arrived");

        when(orderSessionStageMapper.selectSessionStages(eq(TENANT), any(), eq(50)))
                .thenReturn(List.of(paid, created, human, aiReplied, arrived));

        List<OrderSessionStageResponse> stages = service.sessions(TENANT, 7, null);

        assertThat(stages).extracting(OrderSessionStageResponse::getStage)
                .containsExactly("paid", "created", "human", "ai_replied", "arrived");
        assertThat(stages.get(0).getOrderNo()).isEqualTo("PO-1");
        assertThat(stages.get(0).getPaidAt()).isEqualTo(now);
        // 建单后转人工：stage 取最远的 created，但 humanHandoff 不折叠
        assertThat(stages.get(1).isHumanHandoff()).isTrue();
    }

    @Test
    @DisplayName("会话列表 limit 收敛到 1..200（默认 50），窗口沿用 1/7/30 口径")
    void clampsSessionLimit() {
        when(orderSessionStageMapper.selectSessionStages(eq(TENANT), any(), eq(200)))
                .thenReturn(List.of());
        when(orderSessionStageMapper.selectSessionStages(eq(TENANT), any(), eq(1)))
                .thenReturn(List.of());

        service.sessions(TENANT, 7, 999);
        verify(orderSessionStageMapper).selectSessionStages(eq(TENANT), any(), eq(200));

        service.sessions(TENANT, 7, 0);
        verify(orderSessionStageMapper).selectSessionStages(eq(TENANT), any(), eq(1));
    }

    @Test
    @DisplayName("取消事件 ⇒ stage=cancelled（已支付仍取 paid）")
    void cancelledEventWins() {
        OffsetDateTime now = OffsetDateTime.now();
        OrderSessionStageRow cancelled = row("s-cancel");
        cancelled.setOrderNo("PO-9");
        cancelled.setLatestEventStage("cancelled");
        cancelled.setLatestEventAt(now);
        OrderSessionStageRow paidCancelled = row("s-paid-cancel");
        paidCancelled.setOrderNo("PO-8");
        paidCancelled.setPaidAt(now);
        paidCancelled.setLatestEventStage("cancelled");

        when(orderSessionStageMapper.selectSessionStages(eq(TENANT), any(), eq(50)))
                .thenReturn(List.of(cancelled, paidCancelled));

        List<OrderSessionStageResponse> stages = service.sessions(TENANT, 7, null);
        assertThat(stages).extracting(OrderSessionStageResponse::getStage)
                .containsExactly("cancelled", "paid");
        assertThat(stages.get(0).getLatestEventStage()).isEqualTo("cancelled");
        assertThat(stages.get(0).getLatestEventAt()).isEqualTo(now);
    }

    private static OrderSessionStageRow row(String sessionId) {
        OrderSessionStageRow row = new OrderSessionStageRow();
        row.setSessionId(sessionId);
        return row;
    }
}
