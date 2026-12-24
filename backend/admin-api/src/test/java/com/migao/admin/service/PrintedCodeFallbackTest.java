package com.migao.admin.service;
// case_ids: PG-018

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 已印短码兜底转发（issue #9888）的形态判据：
 * 兜底源未配置 / 短码形态不合法 ⇒ 不给目标（调用方维持 404）；配置后按既有归一化规则拼固定路径。
 */
class PrintedCodeFallbackTest {

    @Test
    @DisplayName("未配置兜底源 ⇒ 不转发（生产行为不变）")
    void disabledWhenOriginBlank() {
        assertThat(new PrintedCodeFallback("").fallbackLocation("s", "7K3M9QP2")).isNull();
        assertThat(new PrintedCodeFallback(null).fallbackLocation("s/b", "7K3M9QP2")).isNull();
    }

    @Test
    @DisplayName("配置兜底源 ⇒ 固定前缀 + 归一化短码（尾斜杠不重复）")
    void configuredRedirectsWithNormalizedCode() {
        PrintedCodeFallback fallback = new PrintedCodeFallback(" https://app.cytda.com/ ");
        assertThat(fallback.fallbackLocation("s", "7k3m9qpo"))
                .isEqualTo("https://app.cytda.com/s/7K3M9QP0");
        assertThat(fallback.fallbackLocation("s/b", "7K3M9QP2"))
                .isEqualTo("https://app.cytda.com/s/b/7K3M9QP2");
        assertThat(fallback.fallbackLocation("i", "7K3M9QP2"))
                .isEqualTo("https://app.cytda.com/i/7K3M9QP2");
    }

    @Test
    @DisplayName("短码形态不合法 ⇒ 不转发（不给开放重定向面）")
    void malformedCodeIsNeverRedirected() {
        PrintedCodeFallback fallback = new PrintedCodeFallback("https://app.cytda.com");
        for (String malformed : new String[]{"TOO-SHORT", "7K3M9QP2X", "7K3M9QP-", "ABCDEFGU", "  ", null}) {
            assertThat(fallback.fallbackLocation("s", malformed)).isNull();
        }
    }
}
