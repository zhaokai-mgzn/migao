package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;

import java.util.Optional;

/**
 * 语音转写客户端（issue #9558）：调 ai-agent 内部端点 {@code POST /api/internal/asr/transcribe}。
 *
 * <p><b>失败语义 = 可降级</b>：超时 / 非 2xx / 不可解析 / 空文本 ⇒ {@link Optional#empty()}，
 * 由调用方退回到「[语音] + 请用文字」——语音不可用**绝不能**把微信客服的同步轮打死
 * （那是「消息优先」的既有口径：任何一跳失败都只记日志、游标照常前进）。</p>
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfAsrClient {

    private static final String PATH = "/api/internal/asr/transcribe";
    /** 连接 300ms：ASR 服务不可达时不要拖住同步轮。 */
    private static final int CONNECT_TIMEOUT_MS = 300;
    /** 读超时 6s：微信语音 ≤60s，识别通常秒级；超过 6s 就当不可用（顾客侧宁可先回「请用文字」）。 */
    private static final int READ_TIMEOUT_MS = 6000;

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final RestTemplate restTemplate;

    @Value("${ai-agent.base-url:http://localhost:8000}")
    private String baseUrl;
    @Value("${ai-agent.service-token:}")
    private String serviceToken;

    public KfAsrClient() {
        this.restTemplate = build(CONNECT_TIMEOUT_MS, READ_TIMEOUT_MS);
    }

    KfAsrClient(RestTemplate restTemplate) {
        this.restTemplate = restTemplate;
    }

    private static RestTemplate build(int connectMs, int readMs) {
        SimpleClientHttpRequestFactory f = new SimpleClientHttpRequestFactory();
        f.setConnectTimeout(connectMs);
        f.setReadTimeout(readMs);
        return new RestTemplate(f);
    }

    /** @return 转写文本；任何不可用情形 ⇒ {@link Optional#empty()}（调用方降级） */
    public Optional<String> transcribe(byte[] audio, String filename, String contentType) {
        if (audio == null || audio.length == 0) {
            return Optional.empty();
        }
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.MULTIPART_FORM_DATA);
            if (StringUtils.hasText(serviceToken)) {
                headers.set("X-Service-Token", serviceToken);
            }
            MultiValueMap<String, Object> form = new LinkedMultiValueMap<>();
            form.add("audio", new ByteArrayResource(audio) {
                @Override
                public String getFilename() {
                    return filename == null || filename.isBlank() ? "voice.amr" : filename;
                }
            });
            HttpHeaders partHeaders = new HttpHeaders();
            partHeaders.setContentType(MediaType.parseMediaType(
                    contentType == null || contentType.isBlank() ? "audio/amr" : contentType));
            form.add("audioContentType", partHeaders.getContentType() == null
                    ? "audio/amr" : partHeaders.getContentType().toString());

            String url = baseUrl.trim().replaceAll("/+$", "") + PATH;
            ResponseEntity<String> resp = restTemplate.exchange(
                    url, HttpMethod.POST, new HttpEntity<>(form, headers), String.class);
            JsonNode root = objectMapper.readTree(resp.getBody());
            if (root == null || !root.path("success").asBoolean(false)) {
                log.warn("[kf-asr] 转写不可用（降级为请用文字）: {}", root == null ? "空响应" : root.path("error").asText(""));
                return Optional.empty();
            }
            String text = root.path("text").asText("");
            return text.isBlank() ? Optional.empty() : Optional.of(text.strip());
        } catch (Exception e) {
            log.warn("[kf-asr] 调用转写失败（降级为请用文字）: {}", e.getMessage());
            return Optional.empty();
        }
    }
}
