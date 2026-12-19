package com.migao.admin.service;

import com.migao.admin.config.OssConfig;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.util.Base64;
import java.util.Locale;

/**
 * 收款码图片内联（issue #10169）：把 OSS 上的收款码取成 data URL，供报价单纸面 / 截图直接用。
 *
 * <p>为什么必须服务端取：纸面「复制截图」把 DOM 序列化进 SVG foreignObject，跨域 <img>
 * 不会在 SVG-as-image 里加载；前端 fetch 转 dataURL 又被 OSS 的 CORS 挡住（该桶未开
 * Access-Control-Allow-Origin，2026-12-19 实测）。服务端取字节不受浏览器 CORS 约束，
 * 再用 data URL 回给前端 —— 截图与打印都不再依赖 OSS 的 CORS 配置。</p>
 *
 * <p>只允许取本仓 OSS（配置的 url-prefix / endpoint 域，或阿里云 OSS 域），其它地址一律
 * 返回 null（调用方保留原 imageUrl，不拦渲染也不发 SSRF 请求）。失败 / 非图片 / 过大 ⇒
 * null（收款码只是附件，不能因为取图失败让设置读面 500）。</p>
 */
@Slf4j
@Service
public class PaymentQrcodeImageService {

    /** 单张上限（与上传上限同档，防异常大图把响应撑爆）；超限按「未内联」处理。 */
    static final int MAX_IMAGE_BYTES = 5 * 1024 * 1024;

    private final OssConfig ossConfig;
    private final RestTemplate downloader;

    @Autowired
    public PaymentQrcodeImageService(OssConfig ossConfig) {
        this(ossConfig, new RestTemplate(downloadFactory()));
    }

    /** 供测试注入 mock RestTemplate。 */
    PaymentQrcodeImageService(OssConfig ossConfig, RestTemplate downloader) {
        this.ossConfig = ossConfig;
        this.downloader = downloader;
    }

    private static SimpleClientHttpRequestFactory downloadFactory() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(3_000);
        factory.setReadTimeout(10_000);
        return factory;
    }

    /**
     * 图片地址 ⇒ data URL；不可内联（非本仓 OSS / 取不到 / 非图片 / 过大）⇒ {@code null}。
     */
    public String dataUrl(String imageUrl) {
        if (!StringUtils.hasText(imageUrl)) {
            return null;
        }
        URI uri;
        try {
            uri = URI.create(imageUrl.trim());
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (!isTrustedOssUri(uri)) {
            return null;
        }
        try {
            ResponseEntity<byte[]> response = downloader.getForEntity(uri, byte[].class);
            byte[] bytes = response.getBody();
            if (bytes == null || bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
                log.warn("收款码图片未内联（空 / 过大）: url={}, bytes={}", imageUrl,
                        bytes == null ? 0 : bytes.length);
                return null;
            }
            String contentType = response.getHeaders().getContentType() == null
                    ? "" : response.getHeaders().getContentType().toString();
            if (!contentType.toLowerCase(Locale.ROOT).startsWith("image/")) {
                log.warn("收款码地址返回的不是图片，未内联: url={}, contentType={}", imageUrl, contentType);
                return null;
            }
            return "data:" + contentType + ";base64," + Base64.getEncoder().encodeToString(bytes);
        } catch (Exception e) {
            log.warn("收款码图片内联失败（保留原 URL）: url={}, error={}", imageUrl, e.getMessage());
            return null;
        }
    }

    /** 可信域：只用 https，且只能是配置的 OSS/CDN 域或阿里云 OSS 域。 */
    private boolean isTrustedOssUri(URI uri) {
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }
        String host = uri.getHost();
        if (!StringUtils.hasText(host)) {
            return false;
        }
        String lower = host.toLowerCase(Locale.ROOT);
        String prefixHost = hostOf(ossConfig.getUrlPrefix());
        if (prefixHost != null && lower.equals(prefixHost)) {
            return true;
        }
        String endpoint = ossConfig.getEndpoint();
        if (StringUtils.hasText(endpoint)) {
            String bare = endpoint.replaceFirst("^https?://", "").replaceAll("/.*$", "")
                    .toLowerCase(Locale.ROOT);
            if (lower.equals(bare) || lower.endsWith("." + bare)) {
                return true;
            }
        }
        return lower.endsWith(".aliyuncs.com");
    }

    private static String hostOf(String urlPrefix) {
        if (!StringUtils.hasText(urlPrefix)) {
            return null;
        }
        try {
            String host = URI.create(urlPrefix).getHost();
            return host == null ? null : host.toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
