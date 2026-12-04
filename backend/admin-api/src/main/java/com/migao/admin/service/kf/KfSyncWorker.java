package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfSyncCursor;
import com.migao.admin.entity.TenantAiConfig;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSyncCursorMapper;
import com.migao.admin.mapper.TenantAiConfigMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * 每 30s 拉取 dirty 游标（issue #9176）：claim → sync_msg（has_more 循环）→ ingest → 清 dirty。
 *
 * <p>回调只是加速器：即使回调丢失，worker 也会在下一轮把消息拉回来。失败只释放 claim，
 * dirty 保留 ⇒ 下一轮重试；连续失败不会推进 cursor（不会静默丢消息）。</p>
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfSyncWorker {

    private static final int PAGE_LIMIT = 100;
    private static final int MAX_PAGES = 10;
    /**
     * 默认欢迎语（issue #9374）：C 端统一称「智能客服」、不拟人、不自称租户配的名字
     * ⇒ 默认文案<b>不</b>拼 {@code botName}。
     */
    static final String DEFAULT_GREETING = "您好，我是智能客服，有什么可以帮您？";

    private final KfSyncCursorMapper cursorMapper;
    private final KfChannelMapper channelMapper;
    private final KfAccessTokenService tokenService;
    private final WechatKfClient client;
    private final KfSessionIngestService ingestService;
    private final KfOutboxMapper outboxMapper;
    private final KfMediaService mediaService;
    /** AI_REPLY 一跳（issue #9302）：判定 → 内核产文 → 入队 / 转人工。 */
    private final KfAiReplyLoop replyLoop;
    /** 语音转写（issue #9558）：失败只降级，不影响消息落库。 */
    private final KfVoiceAsrService voiceAsr;
    /** 租户欢迎语来源（issue #9374）：复用既有 tenant_ai_configs，不新造配置体系。 */
    private final TenantAiConfigMapper tenantAiConfigMapper;
    private final String instanceId;
    private final int claimStaleSeconds;

    public KfSyncWorker(KfSyncCursorMapper cursorMapper,
                        KfChannelMapper channelMapper,
                        KfAccessTokenService tokenService,
                        WechatKfClient client,
                        KfSessionIngestService ingestService,
                        KfOutboxMapper outboxMapper,
                        KfMediaService mediaService,
                        KfAiReplyLoop replyLoop,
                        KfVoiceAsrService voiceAsr,
                        TenantAiConfigMapper tenantAiConfigMapper,
                        @Value("${wechat.kf.sync.claim-stale-seconds:300}") int claimStaleSeconds) {
        this.cursorMapper = cursorMapper;
        this.channelMapper = channelMapper;
        this.tokenService = tokenService;
        this.client = client;
        this.ingestService = ingestService;
        this.outboxMapper = outboxMapper;
        this.mediaService = mediaService;
        this.replyLoop = replyLoop;
        this.voiceAsr = voiceAsr;
        this.tenantAiConfigMapper = tenantAiConfigMapper;
        this.instanceId = "kf-" + UUID.randomUUID().toString().substring(0, 8);
        this.claimStaleSeconds = claimStaleSeconds;
    }

    /** 租户欢迎语：无行 / 空串 ⇒ {@link #DEFAULT_GREETING}（设置页留空即走默认）。 */
    private String greetingTemplate(Long tenantId) {
        TenantAiConfig config = tenantAiConfigMapper.selectOne(new LambdaQueryWrapper<TenantAiConfig>()
                .eq(TenantAiConfig::getTenantId, tenantId)
                .last("LIMIT 1"));
        String template = config == null ? null : config.getGreetingTemplate();
        return template == null || template.isBlank() ? DEFAULT_GREETING : template;
    }

    /**
     * 媒体消息归档（issue #9200）：**消息优先** —— 归档失败只留日志，绝不把已落库的消息判成失败
     * （否则游标不前进，同一条消息会被反复重放）。
     */
    private void archiveMedia(Long tenantId, String openKfid, JsonNode msg, String accessToken) {
        String type = msg.path("msgtype").asText("text");
        if (!"image".equals(type) && !"voice".equals(type)
                && !"video".equals(type) && !"file".equals(type)) {
            return;
        }
        String mediaId = msg.path(type).path("media_id").asText("");
        if (mediaId.isBlank()) {
            return;
        }
        try {
            mediaService.archiveInbound(tenantId, openKfid, mediaId, accessToken);
        } catch (Exception e) {
            log.warn("[kf-sync] 媒体归档失败（消息已落库，游标照常前进）msgid={} type={} err={}",
                    msg.path("msgid").asText(""), type, e.getMessage());
        }
    }

    @Scheduled(fixedDelayString = "${wechat.kf.sync-interval-ms:30000}", scheduler = "kfScheduler")
    public void poll() {
        // 🔴 issue #9409：先把所有 active 渠道置脏再领 —— 否则没有企微回调时 claimDue 恒空，
        // 顾客消息永远进不来（接入页承诺「不配回调也能用，延迟 ≤30 秒」，靠的就是这一句）。
        // 独立 try：置脏失败只该让**本轮**退化成「只拉回调置脏的那些」，不该把整轮同步打死。
        try {
            cursorMapper.markAllActiveDirty();
        } catch (Exception e) {
            log.warn("[kf-sync] 心跳置脏失败（本轮只拉回调置脏的渠道）", e);
        }
        try {
            syncOnce();
        } catch (Exception e) {
            log.error("[kf-sync] 轮询失败", e);
        }
    }

    /** 可测入口：返回本轮成功 sync 的游标数。 */
    public int syncOnce() {
        OffsetDateTime staleBefore = OffsetDateTime.now().minusSeconds(claimStaleSeconds);
        List<KfSyncCursor> due = cursorMapper.claimDue(staleBefore, 20, instanceId);
        int ok = 0;
        for (KfSyncCursor cursor : due) {
            if (syncCursor(cursor)) {
                ok++;
            }
        }
        return ok;
    }

    /**
     * 事件分发（issue #9374）：`msg_send_fail` 回写 outbox，`enter_session` 发欢迎语。
     *
     * <p>改前本方法只认 `msg_send_fail`，`enter_session` 被静默丢弃 ⇒ 商家在设置页配的欢迎语
     * 从来没有发出去过（顾客进会话永远看不到）。</p>
     */
    private void handleEvent(Long tenantId, String openKfid, String accessToken, JsonNode msg) {
        String eventType = msg.path("event_type").asText();
        if ("msg_send_fail".equals(eventType)) {
            String failMsgid = msg.path("fail_msgid").asText("");
            int failType = msg.path("fail_type").asInt(0);
            int updated = outboxMapper.markFailedBySentMsgid(failMsgid, failType);
            if (updated == 0) {
                log.warn("[kf-sync] msg_send_fail 找不到 outbox（孤儿事件） fail_msgid={}", failMsgid);
            }
            return;
        }
        if ("enter_session".equals(eventType)) {
            sendWelcomeSafely(tenantId, openKfid, accessToken, msg);
        }
    }

    /**
     * 欢迎语（issue #9374）：`enter_session` 带的一次性 `welcome_code` 必须当场用掉。
     *
     * <p><b>为什么不入 outbox</b>：code 20 秒内一次性有效 —— 入队 / 重试 / 补偿全是必然失败的
     * 重复动作，还会白烧「48 小时内 ≤5 条」的预算。所以直发。</p>
     *
     * <p><b>失败只记日志</b>：与 {@link #replySafely} 同一纪律 —— 同步轮必须继续推进游标，
     * 绝不能因为一句欢迎语把整轮 sync 打死（否则同一条事件会被反复重放）。</p>
     */
    private void sendWelcomeSafely(Long tenantId, String openKfid, String accessToken, JsonNode msg) {
        String welcomeCode = msg.path("welcome_code").asText("");
        if (welcomeCode.isBlank()) {
            log.warn("[kf-sync] enter_session 缺 welcome_code，跳过欢迎语 openKfid={}", openKfid);
            return;
        }
        try {
            // issue #9412：商户自己写的欢迎语也可能带 Markdown，同款纯文本归一
            client.sendWelcome(accessToken, openKfid, welcomeCode,
                    KfPlainText.toPlain(greetingTemplate(tenantId)));
        } catch (RuntimeException e) {
            log.error("[kf-sync] 欢迎语发送失败（code 一次性，不重试；游标照常前进）openKfid={}", openKfid, e);
        }
    }

    /**
     * AI_REPLY 一跳（issue #9302）：判定 → 内核产文 → 入队 / 转人工。
     *
     * <p><b>失败只记日志</b>：客户消息已落库，同步轮必须继续推进游标（消息优先）——
     * 生成/转人工的任何异常都不得把整轮 sync 打死（否则同一条消息会被反复重放）。</p>
     */
    private void replySafely(Long tenantId, KfSessionIngestService.Ingested ingested) {
        try {
            replyLoop.onCustomerMessage(tenantId, ingested.sessionId(), ingested.state(),
                    ingested.text(), ingested.externalUserid());
        } catch (RuntimeException e) {
            // 🔴 issue #9534：只打栈的形态**不可检索** —— 真因藏在 cause 里
            // （"Tenant context not initialized"），现场 grep 首行什么都看不出来。
            // 摘要给人一眼归因，栈给机器定位，两样都要有。
            Throwable root = e;
            while (root.getCause() != null && root.getCause() != root) {
                root = root.getCause();
            }
            log.error("[kf-sync] AI_REPLY 一跳失败（消息已落库，游标照常前进）session={} cause={}: {}",
                    ingested.sessionId(), root.getClass().getSimpleName(), root.getMessage(), e);
        }
    }

    private boolean syncCursor(KfSyncCursor cursor) {
        Long tenantId = cursor.getTenantId();
        String openKfid = cursor.getOpenKfid();
        try {
            KfChannel channel = channelMapper.selectByOpenKfid(openKfid);
            if (channel == null) {
                log.warn("[kf-sync] 渠道不存在或未激活 openKfid={}", openKfid);
                cursorMapper.releaseClaim(tenantId, openKfid, instanceId);
                return false;
            }
            String accessToken;
            try {
                accessToken = tokenService.token(channel);
            } catch (KfApiException e) {
                // issue #9578：拿 token 就**凭证类**失败（Secret 被重置 / 应用停用 / 客服权限被收回）
                // ⇒ 渠道置 expired（条件更新，只从 active 起跳）。业务错（限流等）不动状态；
                // 两种情况都不推进游标 —— 抛给外层 catch，释放 claim、保留 dirty 等下一轮。
                if (e.isCredentialFailure()) {
                    int updated = channelMapper.markExpired(channel.getId(), channel.getTenantId());
                    log.warn("[kf-sync] 渠道凭证已失效 ⇒ status=expired openKfid={} errcode={} updated={}",
                            openKfid, e.getErrcode(), updated);
                }
                throw e;
            }
            if (accessToken == null) {
                cursorMapper.releaseClaim(tenantId, openKfid, instanceId);
                return false;
            }

            String current = cursor.getCursor();
            for (int page = 0; page < MAX_PAGES; page++) {
                JsonNode resp = client.syncMsg(accessToken, openKfid, current, null, PAGE_LIMIT);
                JsonNode list = resp.path("msg_list");
                if (list.isArray()) {
                    for (JsonNode msg : list) {
                        try {
                            if ("event".equals(msg.path("msgtype").asText())) {
                                handleEvent(tenantId, openKfid, accessToken, msg);
                                continue;
                            }
                            // 语音：先转写（失败返回 empty ⇒ ingest 退回「[语音]」占位）
                            String voiceText = "voice".equals(msg.path("msgtype").asText())
                                    ? voiceAsr.transcribe(accessToken, msg).orElse(null)
                                    : null;
                            KfSessionIngestService.Ingested ingested =
                                    ingestService.ingest(tenantId, openKfid, msg, voiceText);
                            if (ingested != null) {
                                archiveMedia(tenantId, openKfid, msg, accessToken);
                                replySafely(tenantId, ingested);
                            }
                        } catch (Exception e) {
                            log.error("[kf-sync] 单条消息落库失败 msgid={}", msg.path("msgid").asText(""), e);
                        }
                    }
                }
                String next = resp.path("next_cursor").asText(current);
                boolean hasMore = resp.path("has_more").asInt(0) == 1;
                if (!hasMore || next.equals(current)) {
                    current = next;
                    break;
                }
                current = next;
            }
            cursorMapper.clearDirty(tenantId, openKfid, current);
            return true;
        } catch (Exception e) {
            log.error("[kf-sync] 失败，保留 dirty 待重试 openKfid={}", openKfid, e);
            cursorMapper.releaseClaim(tenantId, openKfid, instanceId);
            return false;
        }
    }
}
