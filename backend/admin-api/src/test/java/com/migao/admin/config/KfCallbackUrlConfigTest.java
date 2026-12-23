// case_ids: KF-012
package com.migao.admin.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 微信客服的**回调地址**必须跟站点域名走（issue #9894）。
 *
 * <h2>病根（审计发现，与 #9884 同族）</h2>
 *
 * {@code wechat.kf.callback-url} 的缺省写死 {@code https://api.migaozn.com/api/kf/callback}（**测试域**），
 * 而 {@code deploy/swas/deploy.sh} 的 1.5b 自愈还会在缺键时**主动写入**同一个测试域值。
 * 生产（cytda.com）一旦缺这个键 ⇒ 接入页会把这串**显示给客户照抄**进企微后台
 * ⇒ **顾客消息被投递到测试服务器**（跨环境数据泄漏，且测试库里没有该商户的凭据 ⇒ 消息直接丢）。
 *
 * <h2>本判据测什么</h2>
 *
 * 用 {@link StandardEnvironment} + {@link YamlPropertySourceLoader} 读**仓库里的那份**
 * {@code application.yml}，让 Spring 自己解析嵌套占位符：
 * {@code MIGAO_PUBLIC_DOMAIN=cytda.com} ⇒ {@code https://api.cytda.com/api/kf/callback}；
 * 不带该变量 ⇒ 逐字回到改前的 {@code https://api.migaozn.com/api/kf/callback}（测试环境行为不变）。
 */
@DisplayName("微信客服回调地址由站点域名派生（issue #9894）")
class KfCallbackUrlConfigTest {

    private static final String KEY = "wechat.kf.callback-url";

    private static StandardEnvironment environment(String domain) throws IOException {
        StandardEnvironment env = new StandardEnvironment();
        Map<String, Object> siteScope = domain == null ? Map.of() : Map.of("MIGAO_PUBLIC_DOMAIN", domain);
        env.getPropertySources().addFirst(new MapPropertySource("site-env", siteScope));
        List<PropertySource<?>> yaml =
                new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml"));
        assertThat(yaml).as("application.yml 必须能在 classpath 上读到").isNotEmpty();
        env.getPropertySources().addLast(yaml.get(0));
        return env;
    }

    @Test
    @DisplayName("生产：MIGAO_PUBLIC_DOMAIN=cytda.com ⇒ https://api.cytda.com/api/kf/callback")
    void prodDomainDrivesCallbackUrl() throws IOException {
        StandardEnvironment env = environment("cytda.com");
        assertThat(env.getProperty(KEY))
                .as("回调地址必须跟着站点域名走（现取 public-domain=%s）", env.getProperty("migao.public-domain"))
                .isEqualTo("https://api.cytda.com/api/kf/callback");
    }

    @Test
    @DisplayName("缺省：不带 MIGAO_PUBLIC_DOMAIN ⇒ 逐字等于改前的 https://api.migaozn.com/api/kf/callback")
    void defaultStaysTestDomain() throws IOException {
        StandardEnvironment env = environment(null);
        assertThat(env.getProperty(KEY)).isEqualTo("https://api.migaozn.com/api/kf/callback");
    }
}
