package com.migao.admin.time;

import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;

/**
 * 业务时钟（issue #3802 / #10777）：全仓「业务今天 / 业务现在」的**唯一来源**；
 * 业务时区由部署级系统配置 {@code migao.timezone}（缺省 {@code Asia/Shanghai}）决定。
 *
 * <p>缺陷形态（修复前）：生产侧 18 处无参 {@code LocalDate.now()} 取的是 <b>JVM 默认时区</b>，
 * 而简报/看板另写 {@code ZoneId.of("Asia/Shanghai")} —— 同一时刻两套口径在 UTC 16:00
 * （= +08 次日 00:00）这个边界前后**差一天**。更差的拼写是
 * {@code LocalDate.now().atStartOfDay().offset(ZoneOffset.ofHours(8))}：取的是 <b>UTC 日</b>边界、
 * 只是给它贴了 +08 标签（UTC 16:00–24:00 这 8 小时里整整早一天）。</p>
 *
 * <p><b>为什么是单点而不是 per-tenant 时区</b>：2026-09-26 用户裁定「业务『今天』统一为
 * 单一业务时区」。多租户时区**已被明确否决**；2026-12-28（#10777）把这一单点从编译期常量
 * 升级为部署级系统配置（缺省仍为 {@code Asia/Shanghai}），以支持整站切换到其它 IANA 时区。</p>
 *
 * <p><b>注入的 {@link Clock} 只用来钉「时刻」，不参与定「时区」</b>：日历计算一律用
 * {@link #BUSINESS_ZONE}（经 {@code ofInstant}），因此即使有人注入一个时区为 UTC 的时钟，
 * 业务日期依旧是 +08 口径 —— 时区单点化不能靠「注入方记得传对时区」来保证。
 * 测试用 {@code Clock.fixed(instant, ZoneOffset.UTC)} 即可钉住时刻。</p>
 */
@Component
public class BusinessClock {

    /**
     * 业务时区（{@code Asia/Shanghai}）：**全仓唯一硬编码点**（issue #3802）。
     * 守卫见 {@code BusinessClockSourceGuardTest} —— {@code src/main} 下任何其它文件出现
     * {@code ZoneId.of("Asia/Shanghai")} / {@code "Asia/Shanghai"} 字面量 / 无参 now() 即判红。
     */
    public static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");

    /**
     * 当前生效的业务时区。启动时由 {@code SystemTimeZoneConfig} 按 {@code migao.timezone}
     * （环境变量 {@code MIGAO_TIMEZONE}，缺省 {@link #BUSINESS_ZONE}）一次性设置；
     * 默认值保证单测与未装配 Spring 的场景仍为 Asia/Shanghai。
     */
    private static volatile ZoneId configuredZone = BUSINESS_ZONE;

    private final Clock clock;

    /** 配置系统业务时区（仅由 {@code SystemTimeZoneConfig} 在启动时调用；传空恢复默认）。 */
    public static void configureZone(String zoneId) {
        configuredZone = (zoneId == null || zoneId.isBlank())
                ? BUSINESS_ZONE
                : ZoneId.of(zoneId.trim());
    }

    /** 当前生效的业务时区（所有业务日 / 展示换算的唯一来源）。 */
    public static ZoneId businessZone() {
        return configuredZone;
    }

    /** 测试用：恢复默认时区，避免用例间泄漏。 */
    public static void resetZone() {
        configuredZone = BUSINESS_ZONE;
    }

    /** 生产构造：真实业务时钟。 */
    public BusinessClock() {
        this(Clock.system(businessZone()));
    }

    /** 测试构造：注入钉住时刻的 {@link Clock}（只取时刻，时区取当前业务时区）。 */
    public BusinessClock(Clock clock) {
        this.clock = clock;
    }

    /** 业务时区（按系统配置）。 */
    public ZoneId zone() {
        return businessZone();
    }

    /** 业务「今天」。 */
    public LocalDate today() {
        return LocalDate.ofInstant(clock.instant(), businessZone());
    }

    /** 业务「现在」（本地日期时间，不含偏移；用于 TTL / 展示串）。 */
    public LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), businessZone());
    }

    /** 业务「现在」（带偏移，用于与 {@code timestamptz} 比较）。 */
    public OffsetDateTime nowOffset() {
        return OffsetDateTime.ofInstant(clock.instant(), businessZone());
    }

    /** 业务「现在」的墙上时间（用于「营业时段」这类只比时刻的场景）。 */
    public LocalTime time() {
        return now().toLocalTime();
    }

    /** 某业务日的 00:00:00（按业务时区规则求偏移，不是硬编码 +8）。 */
    public OffsetDateTime startOfDay(LocalDate date) {
        return date.atStartOfDay(businessZone()).toOffsetDateTime();
    }

    /** 业务今日 00:00:00+08:00。 */
    public OffsetDateTime startOfToday() {
        return startOfDay(today());
    }
}
