package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfOutbox;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * 发件箱 sender（issue #9181）：claim → send_msg（同一 msgid 重试）→ accepted/failed。
 *
 * <p>accepted ≠ 送达；`msg_send_fail` 事件到达后按 `sent_msgid` 回写终态。</p>
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfOutboxSender {

    private final KfOutboxMapper outboxMapper;
    private final KfSessionRemoteMapper remoteMapper;
    private final KfChannelMapper channelMapper;
    private final KfAccessTokenService tokenService;
    private final WechatKfClient client;
    private final KfMediaStore mediaStore;
    private final ObjectMapper objectMapper;
    private final String instanceId;
    private final int staleSeconds;

    public KfOutboxSender(KfOutboxMapper outboxMapper,
                          KfSessionRemoteMapper remoteMapper,
                          KfChannelMapper channelMapper,
                          KfAccessTokenService tokenService,
                          WechatKfClient client,
                          KfMediaStore mediaStore,
                          ObjectMapper objectMapper,
                          @Value("${wechat.kf.outbox.stale-seconds:120}") int staleSeconds) {
        this.outboxMapper = outboxMapper;
        this.remoteMapper = remoteMapper;
        this.channelMapper = channelMapper;
        this.tokenService = tokenService;
        this.client = client;
        this.mediaStore = mediaStore;
        this.objectMapper = objectMapper;
        this.instanceId = "kf-out-" + UUID.randomUUID().toString().substring(0, 8);
        this.staleSeconds = staleSeconds;
    }

    @Scheduled(fixedDelayString = "${wechat.kf.outbox-interval-ms:5000}", scheduler = "kfScheduler")
    public void poll() {
        try {
            sendOnce();
        } catch (Exception e) {
            log.error("[kf-outbox] 轮询失败", e);
        }
    }

    public int sendOnce() {
        List<KfOutbox> due = outboxMapper.claimDue(
                OffsetDateTime.now().minusSeconds(staleSeconds), 10, instanceId);
        int ok = 0;
        for (KfOutbox out : due) {
            if (sendOne(out)) {
                ok++;
            }
        }
        return ok;
    }

    private boolean sendOne(KfOutbox out) {
        // 提到 try 外：KfApiException 的 catch 分支要靠它把渠道置 expired（issue #9578）
        KfChannel channel = null;
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(out.getSessionId());
            if (remote == null || remote.getClosedAt() != null) {
                outboxMapper.markFailed(out.getId(), "failed", 5);
                return false;
            }
            channel = channelMapper.selectByOpenKfid(remote.getOpenKfid());
            if (channel == null) {
                outboxMapper.markFailed(out.getId(), "failed", 0);
                return false;
            }
            String token = tokenService.token(channel);
            if (token == null) {
                outboxMapper.markFailed(out.getId(), "failed", 0);
                return false;
            }
            JsonNode part = firstPart(out.getParts());
            if (part == null) {
                outboxMapper.markFailed(out.getId(), "failed", 12);
                return false;
            }
            String sent;
            if ("image".equals(part.path("type").asText())) {
                // issue #9628：先上传临时素材取 media_id，再发 msgtype=image（客服消息只认临时素材）
                String key = part.path("content").asText("");
                String filename = key.substring(key.lastIndexOf('/') + 1);
                byte[] bytes = mediaStore.read(out.getTenantId(), key);
                String mediaId = client.uploadMedia(token, "image", filename,
                        KfMediaStore.mimeOfKey(key), bytes);
                sent = client.sendImage(token, remote.getOpenKfid(), remote.getExternalUserid(),
                        mediaId, out.getMsgid());
            } else {
                String text = KfPlainText.toPlain(part.path("content").asText(null));
                if (text == null) {
                    outboxMapper.markFailed(out.getId(), "failed", 12);
                    return false;
                }
                sent = client.sendText(token, remote.getOpenKfid(), remote.getExternalUserid(),
                        text, out.getMsgid());
            }
            outboxMapper.markAccepted(out.getId(), sent);
            return true;
        } catch (KfApiException e) {
            // 5 条/48h/未认证等：落 failed + fail_type，让运营看见可执行原因
            log.warn("[kf-outbox] send_msg 失败 msgid={} errcode={}", out.getMsgid(), e.getErrcode());
            // issue #9578：凭证类失效（Secret 被重置 / 应用停用 / 客服权限被收回）⇒ 渠道置 expired，
            // 接入页显示「已过期」+「重新自检」。**业务错（45009 限流 / 45015 窗口外）不动状态** ——
            // 授权没坏，把渠道标成「已过期」只会让商户去做无效的重连。
            if (channel != null && e.isCredentialFailure()) {
                try {
                    int updated = channelMapper.markExpired(channel.getId(), channel.getTenantId());
                    log.warn("[kf-outbox] 渠道凭证已失效 ⇒ status=expired channelId={} errcode={} updated={}",
                            channel.getId(), e.getErrcode(), updated);
                } catch (RuntimeException stateError) {
                    // 状态写失败**不许**吃掉发送失败归因（下面还要 markFailed）
                    log.warn("[kf-outbox] 渠道置 expired 失败（不影响 outbox 归因）channelId={}",
                            channel.getId(), stateError);
                }
            }
            outboxMapper.markFailed(out.getId(), "failed", e.getErrcode());
            return false;
        } catch (Exception e) {
            // 网络超时：结果未知，保留 unknown 等对账（同 msgid 重试不会重复）
            log.error("[kf-outbox] 发送结果未知 msgid={}", out.getMsgid(), e);
            outboxMapper.markFailed(out.getId(), "unknown", null);
            return false;
        }
    }

    /**
     * 取第一条可发送的 part（text / image）。
     *
     * <p>改前只认 text（issue #9628 的前置缺陷形态）：图片 part 会被判「无法发送」并落 failed。</p>
     */
    private JsonNode firstPart(String partsJson) {
        try {
            JsonNode parts = objectMapper.readTree(partsJson);
            for (JsonNode p : parts) {
                String type = p.path("type").asText();
                // issue #9412：微信客服 text 消息**没有富文本渲染** ⇒ 出站前把 Markdown 标记收敛成纯文本
                if ("text".equals(type) || "image".equals(type)) {
                    return p;
                }
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }
}
