package com.migao.admin.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.util.StringUtils;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * 审计用的对端 IP / User-Agent 取值（安全基线 P1-1）。
 *
 * <p>取值顺序与 {@code RegistrationController} / {@code ClientErrorController} 的既有实现一致：
 * {@code X-Real-IP}（nginx 覆盖为真实对端）→ {@code X-Forwarded-For} 首位 → {@code remoteAddr}。</p>
 *
 * <p><b>边界（照实登记）</b>：{@code X-Real-IP} / {@code X-Forwarded-For} 由客户端可伪造，
 * 只有在「必经 nginx 且 nginx 覆盖该头」的部署形态下可信；审计里的 IP 是**线索**，不是不可抵赖的证据。
 * 本类不做信任链判定（那需要配置化可信代理清单，属平台安全后续单）。</p>
 *
 * <p><b>为什么从线程上下文取而不是加方法参数</b>：审计是旁路关注点，给它开一条穿过
 * Controller → Service 的参数通道只会污染登录签名；{@link RequestContextHolder} 是 Spring 的标准
 * 出口，非 Web 线程（单测 / 定时任务）取不到就是 {@code null}，审计仍落库（只是没有 IP/UA）。</p>
 */
public final class ClientIpResolver {

    /** {@code audit_logs.ip_address} 的列宽。 */
    static final int IP_MAX = 64;

    /** {@code audit_logs.user_agent} 的列宽。 */
    static final int UA_MAX = 512;

    private ClientIpResolver() {
    }

    /** 当前请求（非 Web 线程 / 单测无绑定 ⇒ {@code null}）。 */
    public static HttpServletRequest currentRequest() {
        RequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        if (attributes instanceof ServletRequestAttributes servletAttributes) {
            return servletAttributes.getRequest();
        }
        return null;
    }

    /** 当前请求的对端 IP（已按列宽截断）。 */
    public static String resolve() {
        return resolve(currentRequest());
    }

    /** 指定请求的对端 IP（已按列宽截断）。 */
    public static String resolve(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        String realIp = request.getHeader("X-Real-IP");
        if (StringUtils.hasText(realIp)) {
            return truncate(realIp.trim(), IP_MAX);
        }
        String forwarded = request.getHeader("X-Forwarded-For");
        if (StringUtils.hasText(forwarded)) {
            String first = forwarded.split(",")[0].trim();
            if (!first.isEmpty()) {
                return truncate(first, IP_MAX);
            }
        }
        return truncate(request.getRemoteAddr(), IP_MAX);
    }

    /** 当前请求的 User-Agent（已按列宽截断）。 */
    public static String userAgent() {
        return userAgent(currentRequest());
    }

    /** 指定请求的 User-Agent（已按列宽截断）。 */
    public static String userAgent(HttpServletRequest request) {
        return request == null ? null : truncate(request.getHeader("User-Agent"), UA_MAX);
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return null;
        }
        return value.length() <= max ? value : value.substring(0, max);
    }
}
