package com.migao.admin.security;

import com.migao.admin.exception.BusinessException;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.concurrent.TimeUnit;

/**
 * 导出限流（安全基线 P2-1，issue #9637）。
 *
 * <p><b>为什么要有它</b>：导出是**数据离开系统**的那一步（一次 Excel = 全量商品与价格）。
 * 有权限码、有审计（`action=export`），但此前**没有任何频次约束** ——
 * 一个被盗的账号可以在几分钟内把整店数据拉走，而系统不拦任何一次。</p>
 *
 * <p><b>为什么是「每租户 + 每类导出」而不是「每用户」</b>：同一企业的多个账号共享同一批数据，
 * 按用户限流只需多开几个账号即可绕过；按租户限流关门更紧。代价是同企业内正常并发导出会互相挤占，
 * 故阈值取 10 次/小时（远高于真实人工导出的频次，只拦机器批量拉取）。</p>
 *
 * <p><b>🔴 与登录守卫的降级方向相反（有意）</b>：{@code LoginFailureGuard} 在 Redis 不可用时
 * **fail-closed**（拒绝登录），因为那里放行 = 关掉防爆破。这里选择 **fail-open**（放行 + 读数 + WARN）：
 * Redis 抖动不该让商家导不出数据（当场损失），而「绕过限流」的后果可以由审计事后追 ——
 * 两个方向的依据都写在这里，改方向时请同时改判据。</p>
 *
 * <p>计数范式与 {@code LoginFailureGuard} 同构：{@code increment} + 首次置 TTL
 * （每一步都是原子操作，多实例并发下不会永久不过期）。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ExportRateLimiter {

    /** 每租户每类导出的窗口内上限。 */
    public static final int MAX_EXPORTS = 10;

    /** 计数窗口。 */
    public static final Duration WINDOW = Duration.ofHours(1);

    /** Redis 键前缀（`export:rate:<kind>:<tenantId>`）。 */
    public static final String KEY_PREFIX = "export:rate:";

    /** 降级读数（Redis 不可用而放行时的告警面）。 */
    public static final String UNAVAILABLE_METRIC = "migao.export.guard_unavailable";

    /** 超限错误码（前端/客户端据此区分「太频繁」与其它 4xx）。 */
    public static final String RATE_LIMITED_CODE = "EXPORT_RATE_LIMITED";

    private final StringRedisTemplate redisTemplate;
    private final MeterRegistry meterRegistry;

    /**
     * 记一次导出；超限抛 429。
     *
     * @param tenantId 租户（来自 {@code TenantContext}，**不接受**客户端传入）
     * @param kind     导出类别（如 {@code products}）—— 不同类别的额度互不挤占
     */
    public void acquire(Long tenantId, String kind) {
        if (tenantId == null) {
            return;
        }
        String key = KEY_PREFIX + kind + ":" + tenantId;
        try {
            Long count = redisTemplate.opsForValue().increment(key);
            if (count != null && count == 1L) {
                redisTemplate.expire(key, WINDOW.toSeconds(), TimeUnit.SECONDS);
            }
            if (count != null && count > MAX_EXPORTS) {
                throw new BusinessException(RATE_LIMITED_CODE,
                        "导出太频繁了（每 " + WINDOW.toHours() + " 小时最多 " + MAX_EXPORTS + " 次）",
                        429,
                        "请稍后再试；需要批量取数建议走报表，或联系企业管理员确认是否为本人操作");
            }
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            // fail-open（与登录守卫相反，理由见类注释）：放行 + 读数 + WARN
            meterRegistry.counter(UNAVAILABLE_METRIC, "kind", kind).increment();
            log.warn("导出限流不可执行（已放行本次导出）: kind={}, tenantId={}", kind, tenantId, e);
        }
    }
}
