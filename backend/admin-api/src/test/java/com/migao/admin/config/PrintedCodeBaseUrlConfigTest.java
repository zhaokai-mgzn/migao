// case_ids: PP-011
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
 * 印刷品二维码的基域**由站点域名派生**（issue #9884）。
 *
 * <h2>为什么单独钉这一条</h2>
 *
 * {@code migao.worker.short-link-base-url} 是纸上的码唯一的主机来源（部位码 {@code /s/}、
 * 加工单纸 {@code /o/}、入库标签 {@code /i/}）。它此前**只在** {@code @Value} 上有内联缺省
 * （{@code https://app.migaozn.com} = 测试域），而 {@code application.yml} 里没有这个键 ⇒
 * 生产（cytda.com）印出来的每一张纸都指向测试服务器，且**没有任何判据会变红**
 * （2026-12-15 现场：工人扫码 ⇒ 测试库没这个短码 ⇒ 404 空体 ⇒ 微信 iOS 弹「下载：(null)」）。
 *
 * <h2>本判据测的是**真语义**，不是字符串</h2>
 *
 * 用 {@link StandardEnvironment} + {@link YamlPropertySourceLoader} 读**仓库里的那份**
 * {@code application.yml}，再把 {@code MIGAO_PUBLIC_DOMAIN} 作为环境变量源（第一个源，与容器
 * {@code env_file} + {@code environment} 的优先级同向），最后让 Spring 自己解析占位符：
 *
 * <ul>
 *   <li>{@code MIGAO_PUBLIC_DOMAIN=cytda.com} ⇒ {@code https://app.cytda.com}；</li>
 *   <li>不带该变量 ⇒ 逐字回到改前的 {@code https://app.migaozn.com}（测试环境行为不变）。</li>
 * </ul>
 *
 * 第二格是关键：**缺省值必须逐字不变**，否则本单就从「生产印错域」变成「测试环境也换域」。
 */
@DisplayName("印刷品基域由站点域名派生（issue #9884）")
class PrintedCodeBaseUrlConfigTest {

    private static final String KEY = "migao.worker.short-link-base-url";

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
    @DisplayName("生产：MIGAO_PUBLIC_DOMAIN=cytda.com ⇒ https://app.cytda.com（印在纸上的码不再送回测试域）")
    void prodDomainDrivesShortLinkBase() throws IOException {
        StandardEnvironment env = environment("cytda.com");
        assertThat(env.getProperty(KEY))
                .as("印刷品基域必须跟着站点域名走（现取 = %s）", env.getProperty("migao.public-domain"))
                .isEqualTo("https://app.cytda.com");
    }

    @Test
    @DisplayName("缺省：不带 MIGAO_PUBLIC_DOMAIN ⇒ 逐字等于改前的 https://app.migaozn.com")
    void defaultStaysTestDomain() throws IOException {
        StandardEnvironment env = environment(null);
        assertThat(env.getProperty(KEY)).isEqualTo("https://app.migaozn.com");
    }
}
