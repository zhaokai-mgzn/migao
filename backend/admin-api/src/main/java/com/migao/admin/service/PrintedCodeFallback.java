package com.migao.admin.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 测试域对「已印出去的、生产中才存在的合法短码」的兜底转发（issue #9888）。
 *
 * <p>背景：生产（cytda.com）早期印出的水洗唛 / 加工单纸 / 入库标签主机是测试域
 * {@code app.migaozn.com}，而测试库里没有生产短码。纸已缝在布上不可重印 ⇒ 测试域收到
 * 「本库没有、形态合法」的短码时 302 到生产对应前缀；形态不合法 / 未配置兜底源 /
 * 已撤销（token 置 NULL）时维持既有 404 / 410（不转发）。</p>
 *
 * <p><b>不是开放重定向面</b>：目标 host 来自部署配置（固定）、路径前缀由调用方写死、
 * 短码必须先过 {@link WorkerShortLinkService#normalize(String)}（与既有入口同一份形态判定，
 * 不另写第二套）。生产不配置该值 ⇒ 行为与改前逐字一致。</p>
 */
@Component
public class PrintedCodeFallback {

    private final String origin;

    public PrintedCodeFallback(
            @Value("${migao.worker.printed-code-fallback-origin:}") String origin) {
        this.origin = trimTrailingSlashes(origin);
    }

    /**
     * 短码在本库不存在时，是否应 302 到兜底源。
     *
     * @param pathPrefix 公开前缀（{@code s} / {@code o} / {@code i}）
     * @param rawCode 请求里的短码（手输形态会按既有规则归一）
     * @return 绝对 302 目标；未配置兜底源或短码形态不合法 ⇒ {@code null}（调用方维持 404）
     */
    public String fallbackLocation(String pathPrefix, String rawCode) {
        if (!StringUtils.hasText(origin)) {
            return null;
        }
        String code = WorkerShortLinkService.normalize(rawCode);
        if (code.isEmpty()) {
            return null;
        }
        return origin + "/" + pathPrefix + "/" + code;
    }

    private static String trimTrailingSlashes(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        String trimmed = value.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }
}
