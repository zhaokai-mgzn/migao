package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.OrderFunnelResponse;
import com.migao.admin.dto.OrderFunnelThresholds;
import com.migao.admin.dto.agent.OrderFunnelGatesRequest;
import com.migao.admin.entity.TenantAiConfig;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.KfStatsMapper;
import com.migao.admin.mapper.OrderFunnelMapper;
import com.migao.admin.mapper.TenantAiConfigMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.Set;

/**
 * 下单漏斗只读聚合 + 开闸门槛配置（issue #9692 / #9700，父单 #9682）。
 *
 * <p>只覆盖**已有数据**的段：进线会话 → AI 建单 → AI 支付/确认 + 人工介入 + 未归因。
 * 意图/槽位/选品段没有事件日志，本服务不假装有。</p>
 *
 * <p>会话侧分母复用 {@link KfStatsMapper}（与 {@code KfStatsService} 同一口径）；
 * 比率分母为 0 ⇒ {@code null}，绝不用 0 冒充（与 {@code KfStatsService} 同纪律）。</p>
 *
 * <p>开闸门槛的**单一真值**在 {@code tenant_ai_configs}（V229）：本服务读出并随漏斗一起下发；
 * 前端不再写死一份，门槛变了进度条必须跟着变。</p>
 */
@Service
@RequiredArgsConstructor
public class OrderFunnelService {

    /** 默认时间窗（天）：工作台最常看「这一周」。 */
    public static final int DEFAULT_DAYS = 7;
    /** 允许的时间窗（天）：日 / 周 / 月。 */
    public static final Set<Integer> ALLOWED_DAYS = Set.of(1, 7, 30);

    /** 开闸默认门槛（与前端默认值、V229 列默认值同源）：100 会话 / 20% 建单率 / 40% 支付率。 */
    public static final int DEFAULT_GATE_SESSIONS = 100;
    public static final BigDecimal DEFAULT_GATE_AI_ORDER_RATE = new BigDecimal("0.2");
    public static final BigDecimal DEFAULT_GATE_AI_PAID_RATE = new BigDecimal("0.4");

    private final OrderFunnelMapper orderFunnelMapper;
    private final KfStatsMapper kfStatsMapper;
    private final TenantAiConfigMapper tenantAiConfigMapper;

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
                .thresholds(thresholds(tenantId))
                .build();
    }

    /** 当前租户的开闸门槛（缺行 / 缺列 ⇒ 默认值；行为与 #9698 的写死默认一致）。 */
    public OrderFunnelThresholds thresholds(Long tenantId) {
        TenantAiConfig config = findConfig(tenantId);
        return OrderFunnelThresholds.builder()
                .sessions(gateSessions(config))
                .aiOrderRate(gateRate(config == null ? null : config.getOrderingGateAiOrderRate(),
                        DEFAULT_GATE_AI_ORDER_RATE))
                .aiPaidRate(gateRate(config == null ? null : config.getOrderingGateAiPaidRate(),
                        DEFAULT_GATE_AI_PAID_RATE))
                .enabled(config != null && Boolean.TRUE.equals(config.getAiOrderingEnabled()))
                .build();
    }

    /**
     * 保存开闸门槛（企业级，`system:manage`）。
     *
     * <p>缺行 ⇒ 新建；已有 ⇒ 只改三个门槛（+ 显式传入的开关）。范围校验在请求 DTO 的
     * Bean Validation 上（`@Valid`），本方法不重复写第二份。</p>
     */
    @Transactional
    public OrderFunnelThresholds updateThresholds(Long tenantId, OrderFunnelGatesRequest request) {
        validateThresholds(request);
        TenantAiConfig config = findConfig(tenantId);
        if (config == null) {
            config = TenantAiConfig.builder().tenantId(tenantId).build();
            applyGates(config, request);
            config.setAiOrderingEnabled(Boolean.TRUE.equals(request.getEnabled()));
            tenantAiConfigMapper.insert(config);
        } else {
            applyGates(config, request);
            // 不传 enabled = 保持原开关（不把企业的开关静默改回 false）
            if (request.getEnabled() != null) {
                config.setAiOrderingEnabled(request.getEnabled());
            }
            tenantAiConfigMapper.updateById(config);
        }
        return thresholds(tenantId);
    }

    /** 只接受 1 / 7 / 30；其它值（含 null / 0 / 5）按默认 7 天（与 KfStatsService 同口径）。 */
    static int normalizeDays(Integer days) {
        return days != null && ALLOWED_DAYS.contains(days) ? days : DEFAULT_DAYS;
    }

    private TenantAiConfig findConfig(Long tenantId) {
        return tenantAiConfigMapper.selectOne(new LambdaQueryWrapper<TenantAiConfig>()
                .eq(TenantAiConfig::getTenantId, tenantId)
                .last("LIMIT 1"));
    }

    /**
     * 手工范围校验（端点无 {@code {id}} ⇒ 不用 {@code @Valid} / `@TenantOwnedResource`；
     * 但非法值仍必须是 **422**，不能落库）。
     */
    private static void validateThresholds(OrderFunnelGatesRequest request) {
        if (request == null || request.getSessions() == null) {
            throw BusinessException.validationError("样本量门槛不能为空");
        }
        if (request.getSessions() < 1 || request.getSessions() > 1_000_000) {
            throw BusinessException.validationError("样本量门槛必须在 1..1000000 之间");
        }
        assertRate(request.getAiOrderRate(), "AI 建单率门槛");
        assertRate(request.getAiPaidRate(), "AI 支付率门槛");
    }

    private static void assertRate(BigDecimal value, String label) {
        if (value == null) {
            throw BusinessException.validationError(label + "不能为空");
        }
        if (value.compareTo(BigDecimal.ZERO) < 0 || value.compareTo(BigDecimal.ONE) > 0) {
            throw BusinessException.validationError(label + "必须在 0..1 之间");
        }
    }

    private static void applyGates(TenantAiConfig config, OrderFunnelGatesRequest request) {
        config.setOrderingGateSessions(request.getSessions());
        config.setOrderingGateAiOrderRate(request.getAiOrderRate());
        config.setOrderingGateAiPaidRate(request.getAiPaidRate());
    }

    private static int gateSessions(TenantAiConfig config) {
        return config != null && config.getOrderingGateSessions() != null
                ? config.getOrderingGateSessions()
                : DEFAULT_GATE_SESSIONS;
    }

    private static double gateRate(BigDecimal value, BigDecimal fallback) {
        return (value == null ? fallback : value).doubleValue();
    }

    /** 定点到 1/scale（比率 4 位小数）。 */
    private static double round(double value, int scale) {
        return Math.round(value * scale) / (double) scale;
    }
}
