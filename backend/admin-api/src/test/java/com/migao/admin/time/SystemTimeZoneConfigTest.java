// case_ids: DA-001, DA-002
package com.migao.admin.time;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 系统业务时区配置（issue #10777）—— 部署级配置可切换时区，业务日/时钟跟着变。
 *
 * <p>判据（期望值独立硬编码，不从被测代码取）：</p>
 * <ol>
 *   <li>{@code migao.timezone} 缺省 ⇒ Asia/Shanghai，业务日仍按 UTC 16:00 翻页（存量口径不变）；</li>
 *   <li>配置 America/New_York ⇒ 业务日按当地日历翻页（含夏令时偏移），不是把 +8 硬编码挪个名字；</li>
 *   <li>非法 IANA 时区 ⇒ 启动期 fail-fast（{@link java.time.DateTimeException}），不静默回退。</li>
 * </ol>
 */
class SystemTimeZoneConfigTest {

    private TimeZone originalDefault;

    @BeforeEach
    void saveDefaultTimeZone() {
        originalDefault = TimeZone.getDefault();
    }

    @AfterEach
    void restore() {
        BusinessClock.resetZone();
        TimeZone.setDefault(originalDefault);
    }

    private static BusinessClock pinned(Instant instant) {
        return new BusinessClock(Clock.fixed(instant, ZoneOffset.UTC));
    }

    @Test
    @DisplayName("缺省配置 ⇒ Asia/Shanghai（存量行为不变）")
    void defaultsToShanghai() {
        new SystemTimeZoneConfig(new MockEnvironment());

        assertThat(BusinessClock.businessZone()).isEqualTo(BusinessClock.BUSINESS_ZONE);
        // UTC 2026-01-15 15:59 = +08 01-15 23:59；16:01 = +08 01-16 00:01
        assertThat(pinned(Instant.parse("2026-01-15T15:59:00Z")).today())
                .isEqualTo(LocalDate.of(2026, 1, 15));
        assertThat(pinned(Instant.parse("2026-01-15T16:01:00Z")).today())
                .isEqualTo(LocalDate.of(2026, 1, 16));
    }

    @Test
    @DisplayName("配置 America/New_York ⇒ 业务日按当地日历翻页（冬令时 -05:00）")
    void configuredZoneDrivesBusinessDay() {
        MockEnvironment env = new MockEnvironment();
        env.setProperty("migao.timezone", "America/New_York");
        new SystemTimeZoneConfig(env);

        assertThat(BusinessClock.businessZone()).isEqualTo(ZoneId.of("America/New_York"));
        // UTC 2026-01-16 04:30 = New York 2026-01-15 23:30 EST；05:00 = 01-16 00:00 EST
        assertThat(pinned(Instant.parse("2026-01-16T04:30:00Z")).today())
                .isEqualTo(LocalDate.of(2026, 1, 15));
        assertThat(pinned(Instant.parse("2026-01-16T05:00:00Z")).today())
                .isEqualTo(LocalDate.of(2026, 1, 16));
        assertThat(pinned(Instant.parse("2026-01-16T05:00:00Z")).startOfToday())
                .isEqualTo(OffsetDateTime.parse("2026-01-16T00:00:00-05:00"));
    }

    @Test
    @DisplayName("非法时区 ⇒ 启动期抛 DateTimeException（不静默回退）")
    void invalidZoneFailsFast() {
        MockEnvironment env = new MockEnvironment();
        env.setProperty("migao.timezone", "Mars/Olympus_Mons");

        assertThatThrownBy(() -> new SystemTimeZoneConfig(env))
                .isInstanceOf(java.time.DateTimeException.class);
    }
}
