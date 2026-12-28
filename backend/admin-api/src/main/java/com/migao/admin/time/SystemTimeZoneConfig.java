package com.migao.admin.time;

import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

import java.util.TimeZone;

/**
 * 系统级业务时区配置（issue #10777）。
 *
 * <p>部署级配置，启动时读取 {@code migao.timezone}（由 {@code MIGAO_TIMEZONE} 注入，缺省
 * Asia/Shanghai），同时收敛三处口径：{@link BusinessClock}、Spring Jackson 的
 * {@code spring.jackson.time-zone}（application.yml 同源引用）、JVM 默认时区。
 * 非 per-tenant 时区：多租户时区已被明确否决（#3802），本配置只表达「这套部署所在地区的业务时区」。</p>
 *
 * <p>非法 IANA ID 由 {@link java.time.ZoneId#of(String)} 在启动期抛异常（fail-fast），
 * 避免带着无法解释的时区静默运行。</p>
 */
@Configuration
public class SystemTimeZoneConfig {

    public SystemTimeZoneConfig(Environment environment) {
        BusinessClock.configureZone(environment.getProperty("migao.timezone"));
        TimeZone.setDefault(TimeZone.getTimeZone(BusinessClock.businessZone()));
    }
}
