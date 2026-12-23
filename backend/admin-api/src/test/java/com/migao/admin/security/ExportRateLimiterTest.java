// case_ids: API-001
package com.migao.admin.security;

import com.migao.admin.exception.BusinessException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 导出限流（安全基线 P2-1，issue #9637）。
 *
 * <p>红证形态（删任一实现即红）：</p>
 * <ul>
 *   <li>去掉阈值判断 ⇒ 第二条（第 11 次仍放行）红；</li>
 *   <li>首次不置 TTL ⇒ 第一条里 `expire` 断言红（计数窗口永不过期 = 一次限制终身后不能导出）；</li>
 *   <li>把 fail-open 改成抛异常 ⇒ 第三条红（Redis 抖动导致商家导不出数据）；</li>
 *   <li>tenantId 为空仍写 Redis ⇒ 第四条红。</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("导出限流：每租户每小时 10 次，超限 429")
class ExportRateLimiterTest {

    @Mock
    private StringRedisTemplate redisTemplate;

    @Mock
    private ValueOperations<String, String> valueOperations;

    private SimpleMeterRegistry meterRegistry;
    private ExportRateLimiter limiter;

    @BeforeEach
    void setUp() {
        meterRegistry = new SimpleMeterRegistry();
        limiter = new ExportRateLimiter(redisTemplate, meterRegistry);
        lenient().when(redisTemplate.opsForValue()).thenReturn(valueOperations);
    }

    @Test
    @DisplayName("首次导出：放行，且计数窗口首置 TTL（否则会一次性永久封死）")
    void firstExport_setsWindowTtl() {
        when(valueOperations.increment("export:rate:products:1")).thenReturn(1L);
        when(redisTemplate.expire(eq("export:rate:products:1"), eq(ExportRateLimiter.WINDOW.toSeconds()),
                any())).thenReturn(true);

        limiter.acquire(1L, "products");

        verify(redisTemplate).expire(eq("export:rate:products:1"),
                eq(ExportRateLimiter.WINDOW.toSeconds()), any());
    }

    @Test
    @DisplayName("第 11 次导出 ⇒ 429 + 可行动文案（不是一句「操作失败」）")
    void eleventhExport_isRejectedWithActionableMessage() {
        when(valueOperations.increment(anyString())).thenReturn((long) ExportRateLimiter.MAX_EXPORTS + 1);

        assertThatThrownBy(() -> limiter.acquire(1L, "products"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("导出太频繁")
                .satisfies(e -> {
                    BusinessException be = (BusinessException) e;
                    assertThat(be.getCode()).isEqualTo(ExportRateLimiter.RATE_LIMITED_CODE);
                    assertThat(be.getHttpStatus()).isEqualTo(429);
                    assertThat(be.getSuggestion()).contains("请稍后再试");
                });
    }

    @Test
    @DisplayName("计数未超限 ⇒ 放行")
    void underLimit_passes() {
        when(valueOperations.increment(anyString())).thenReturn(3L);

        assertThatCode(() -> limiter.acquire(1L, "products")).doesNotThrowAnyException();
    }

    @Test
    @DisplayName("🔴 Redis 不可用 ⇒ 放行 + 读数 + 不抛（与登录守卫 fail-closed 相反，理由见类注释）")
    void redisDown_failsOpenButIsCounted() {
        when(redisTemplate.opsForValue()).thenThrow(new IllegalStateException("redis down"));

        assertThatCode(() -> limiter.acquire(1L, "products")).doesNotThrowAnyException();
        assertThat(meterRegistry.counter(ExportRateLimiter.UNAVAILABLE_METRIC, "kind", "products").count())
                .isEqualTo(1.0);
    }

    @Test
    @DisplayName("tenantId 为空（未落到租户）⇒ 不碰 Redis、不计数、不抛")
    void nullTenant_skipsRedis() {
        assertThatCode(() -> limiter.acquire(null, "products")).doesNotThrowAnyException();

        verify(valueOperations, never()).increment(anyString());
    }

    @Test
    @DisplayName("不同类别/租户的额度互不挤占（键含 kind 与 tenantId）")
    void keysAreScopedByKindAndTenant() {
        AtomicLong unused = new AtomicLong();
        when(valueOperations.increment(anyString())).thenAnswer(inv -> {
            assertThat(inv.getArgument(0, String.class)).isIn(
                    "export:rate:products:1", "export:rate:products:2", "export:rate:reports:1");
            unused.incrementAndGet();
            return 1L;
        });

        limiter.acquire(1L, "products");
        limiter.acquire(2L, "products");
        limiter.acquire(1L, "reports");

        // 三次调用各自命中不同键（额度互不挤占）；count==1 时每个键都会首置 TTL，
        // 故此处不断言 expire 次数（那是首置语义，已由第一条用例钉住）
        assertThat(unused.get()).isEqualTo(3);
    }
}
