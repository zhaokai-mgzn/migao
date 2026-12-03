package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 微信客服语音转写（issue #9558）：入站 voice 消息 → 下载音频 → ASR → 转写文本。
 *
 * <p><b>为什么要有断路器</b>：ASR 模型不可用时会每次语音都等满 6 秒（同步轮被拖慢），
 * 而顾客侧并不因此变好。连续失败 3 次 ⇒ 暂停 10 分钟，期间直接降级为「请用文字」；
 * 时间到自动重试，模型恢复后无需人工干预。</p>
 *
 * <p><b>永不抛</b>：任何异常都返回 {@link Optional#empty()}，调用方用「[语音]」兜底。</p>
 */
@Slf4j
@Service
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfVoiceAsrService {

    private static final int FAILURE_THRESHOLD = 3;
    private static final long COOLDOWN_MS = 10 * 60 * 1000L;

    private final WechatKfClient client;
    private final KfAsrClient asrClient;
    private final boolean enabled;

    private final AtomicInteger consecutiveFailures = new AtomicInteger();
    private final AtomicLong skipUntil = new AtomicLong(0);

    public KfVoiceAsrService(WechatKfClient client,
                             KfAsrClient asrClient,
                             @Value("${wechat.kf.asr.enabled:true}") boolean enabled) {
        this.client = client;
        this.asrClient = asrClient;
        this.enabled = enabled;
    }

    /** @return 转写文本；未启用 / 断路 / 失败 ⇒ empty（调用方退回「[语音]」） */
    public Optional<String> transcribe(String accessToken, JsonNode msg) {
        if (!enabled || System.currentTimeMillis() < skipUntil.get()) {
            return Optional.empty();
        }
        String mediaId = msg.path("voice").path("media_id").asText("");
        if (mediaId.isBlank()) {
            return Optional.empty();
        }
        try {
            WechatKfClient.MediaFile media = client.getMedia(accessToken, mediaId);
            Optional<String> text = asrClient.transcribe(media.bytes(), "voice.amr", media.mime());
            if (text.isPresent()) {
                consecutiveFailures.set(0);
                return text;
            }
            recordFailure();
            return Optional.empty();
        } catch (RuntimeException e) {
            log.warn("[kf-asr] 下载语音失败（降级为请用文字）: {}", e.getMessage());
            recordFailure();
            return Optional.empty();
        }
    }

    private void recordFailure() {
        int n = consecutiveFailures.incrementAndGet();
        if (n >= FAILURE_THRESHOLD) {
            skipUntil.set(System.currentTimeMillis() + COOLDOWN_MS);
            consecutiveFailures.set(0);
            log.warn("[kf-asr] 连续 {} 次不可用 ⇒ 暂停 {} 分钟（语音先回「请用文字」）",
                    FAILURE_THRESHOLD, COOLDOWN_MS / 60000);
        }
    }
}
