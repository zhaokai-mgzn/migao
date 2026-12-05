package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.migao.admin.config.TenantContext;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.AgentMessage;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Session;
import com.migao.admin.entity.SessionMessage;
import com.migao.admin.mapper.AgentMessageMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.KfSendBudgetMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMapper;
import com.migao.admin.mapper.SessionMessageMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * sync_msg → sessions / session_messages（issue #9176）。
 *
 * <p>只处理 {@code origin=3}（客户）消息；客服端/系统事件只推进游标。
 * 会话以 {@code (open_kfid, external_userid, closed_at IS NULL)} 为当前段，
 * 消息以微信 {@code msgid} 做幂等（{@code session_messages.external_msg_id} 唯一）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfSessionIngestService {

    private final SessionMapper sessionMapper;
    private final SessionMessageMapper sessionMessageMapper;
    private final KfSessionRemoteMapper remoteMapper;
    private final KfSendBudgetMapper budgetMapper;
    private final AgentSessionMapper agentSessionMapper;
    private final AgentMessageMapper agentMessageMapper;
    private final KfTransferService transferService;
    /** issue #9494：`state` 列不会自己更新，进池/被接管要问企微。 */
    private final KfStateRefresher stateRefresher;

    /**
     * 「进了企微待接入池」的自动拉回节流（issue #9457）：同一段最多每 5 分钟试一次。
     *
     * <p>为什么要节流：拉回要打企微 `service_state/trans`；若企微侧没有接待人员（或临时故障），
     * 失败会随**每一条顾客消息**重试 ⇒ 噪声与配额双重浪费，还会把日志刷满。</p>
     */
    private final java.util.Map<String, Long> poolRecoveryAttempts = new java.util.concurrent.ConcurrentHashMap<>();

    private static final long POOL_RECOVERY_COOLDOWN_MS = 5 * 60 * 1000L;

    /**
     * 把顾客消息镜像进**在接待中**的人工会话（issue #9424）。
     *
     * <p>只在存在 `waiting` / `active` 的人工会话时写 —— 没有人工会话时工作台不会展示这条，
     * 写进去只是一个没人读的副本（还会让 `messageCount` 虚高）。</p>
     *
     * <p>失败只记日志：消息本身已经落在 `session_messages`，镜像失败不能把整轮同步打死
     * （同既有的「消息优先」口径）。</p>
     */
    /**
     * 镜像进人工会话（issue #9424）。图片带媒体引用（issue #9628）：`contentType=image` +
     * `content=in/<企微 media_id>`，工作台据此渲染；没有 media_id 时回落占位文本。
     */
    private void mirrorToHumanSession(Long tenantId, String sessionId, String externalUserid,
                                      SessionMessage message) {
        try {
            AgentSession human = agentSessionMapper.selectOne(new LambdaQueryWrapper<AgentSession>()
                    .eq(AgentSession::getAiSessionId, sessionId)
                    .in(AgentSession::getStatus, java.util.List.of("waiting", "active"))
                    .orderByDesc(AgentSession::getCreatedAt)
                    .last("LIMIT 1"));
            if (human == null) {
                return;
            }
            String mediaId = null;
            if (message.getMetadata() instanceof java.util.Map<?, ?> meta
                    && meta.get("media_id") instanceof String mid) {
                mediaId = mid;
            }
            boolean image = "image".equals(message.getContentType()) && mediaId != null && !mediaId.isBlank();
            agentMessageMapper.insert(AgentMessage.builder()
                    .tenantId(tenantId)
                    .sessionId(human.getId())
                    .senderType("customer")
                    .senderId(externalUserid)
                    .contentType(image ? "image" : "text")
                    .content(image ? "in/" + mediaId : message.getContent())
                    .isInternal(false)
                    .build());
        } catch (RuntimeException e) {
            log.warn("[kf-ingest] 顾客消息镜像进人工会话失败 session={} err={}", sessionId, e.getMessage());
        }
    }

    /**
     * 已落库的客户消息 —— {@code AI_REPLY} 一跳（issue #9302）的入参。
     *
     * <p>{@code state} 是**企微真实状态**（issue #9494：探测不可用时回落到本地列；新建段恒 0）。
     * 本地列只在建段/结束时被写，直接读它会把「企微已进池」读成 0。</p>
     */
    public record Ingested(String sessionId, String text, int state, String externalUserid) {
    }

    /** @return 新消息（含会话/正文/状态）；重复 / 忽略 / 非客户消息 ⇒ {@code null} */
    public Ingested ingest(Long tenantId, String openKfid, JsonNode msg) {
        return ingest(tenantId, openKfid, msg, null);
    }

    /**
     * 同上，但可带**语音转写文本**（issue #9558）。
     *
     * @param voiceText 语音消息的转写结果；{@code null}/空白 ⇒ 退回 {@code [语音]} 占位（如实降级）
     */
    public Ingested ingest(Long tenantId, String openKfid, JsonNode msg, String voiceText) {
        if (msg.path("origin").asInt(0) != 3) {
            return null;
        }
        String externalUserid = msg.path("external_userid").asText("");
        String msgid = msg.path("msgid").asText("");
        if (externalUserid.isBlank() || msgid.isBlank()) {
            return null;
        }
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectCurrent(tenantId, openKfid, externalUserid);
            String sessionId = remote != null ? remote.getSessionId() : createSession(tenantId, openKfid, externalUserid);
            if (sessionId == null) {
                return null;
            }

            boolean asr = voiceText != null && !voiceText.isBlank();
            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("kf_msgid", msgid);
            String msgType = msg.path("msgtype").asText("text");
            meta.put("msgtype", msgType);
            meta.put("origin", 3);
            // issue #9628：图片留媒体引用，人工会话镜像才能渲染出图（归档落盘由 sync worker 后续做）
            if ("image".equals(msgType)) {
                String mediaId = msg.path("image").path("media_id").asText("");
                if (!mediaId.isBlank()) {
                    meta.put("media_id", mediaId);
                }
            }
            if (asr) {
                // 语音被转写过：原文在 kf_media（归档件），正文是转写文本（issue #9558）
                meta.put("asr", true);
            }
            SessionMessage message = SessionMessage.builder()
                    .id(UUID.randomUUID().toString().replace("-", ""))
                    .tenantId(tenantId)
                    .sessionId(sessionId)
                    .role(SessionMessage.ROLE_USER)
                    .contentType(contentType(msg))
                    .content(asr ? voiceText.strip() : content(msg))
                    .externalMsgId(msgid)
                    .metadata(meta)
                    .tokenCount(0)
                    .build();
            try {
                sessionMessageMapper.insert(message);
            } catch (DuplicateKeyException e) {
                return null;
            }
            // 🔴 issue #9424：**转人工之后**顾客的新消息必须同时进人工会话（`agent_messages`）——
            // 工作台详情读的是 `agent_messages`，只写 `session_messages` 的话坐席永远看不到
            // 顾客后来发的消息（2026-11-30 真机：顾客发了「我选择1」，工作台一片空白）。
            mirrorToHumanSession(tenantId, sessionId, externalUserid, message);
            remoteMapper.touch(sessionId);
            resetBudgetWindow(sessionId, tenantId);
            // 🔴 issue #9494：改前读的是本地列（只在建段/结束被写）⇒ 企微把顾客推进池子后
            // 这里仍然读到 0，自动拉回**永远不触发**。现在先问企微要真实状态（fail-open）。
            int state = remote == null ? 0 : stateRefresher.refresh(remote);
            if (state == 2) {
                // issue #9457：顾客被企微推进了「待接入池」(2) ⇒ 企微不再允许第三方发消息
                // （kf/send_msg 仅在 0/1 可用），这段会话在我们的工作台里**永远发不出去**。
                // 自动结束本段（2→3→4，2→4 企微不允许）⇒ 顾客下一条消息开新段回到 0，
                // AI 与工作台都能接。不这么做就只能干等 48h 自动过期。
                recoverPooledSession(tenantId, sessionId);
            }
            return new Ingested(sessionId, message.getContent(), state, externalUserid);
        } finally {
            TenantContext.clear();
        }
    }

    /**
     * 池中会话自动拉回（issue #9457）。**失败只记日志**：消息已经收下，拉回失败不能把同步打死。
     *
     * <p>⚠️ {@code returnToAi} 内部会 {@code TenantContext.clear()}（它自己 set/clear 一对），
     * 所以返回后必须把租户上下文**重新装上** —— 否则本方法之后的 `touch` / 预算重置会跑在
     * 没有租户的上下文里（RLS 口径下就是查不到 / 写不进）。</p>
     */
    private void recoverPooledSession(Long tenantId, String sessionId) {
        long now = System.currentTimeMillis();
        Long last = poolRecoveryAttempts.get(sessionId);
        if (last != null && now - last < POOL_RECOVERY_COOLDOWN_MS) {
            return;
        }
        poolRecoveryAttempts.put(sessionId, now);
        try {
            transferService.returnToAi(tenantId, sessionId);
            poolRecoveryAttempts.remove(sessionId);
            log.info("[kf-ingest] 顾客进入企微待接入池，已自动结束本段 session={}", sessionId);
        } catch (RuntimeException e) {
            log.warn("[kf-ingest] 池中会话自动拉回失败（消息已收下）session={} err={}",
                    sessionId, e.getMessage());
        } finally {
            TenantContext.setTenantId(tenantId);
        }
    }

    /**
     * 客户新消息 ⇒ 预算窗口重置（issue #9302）：窗口起点 = <b>客户最后一条消息</b>。
     *
     * <p>失败<b>只记日志</b>：消息已经落库，不能因为预算表写失败把收下的消息判成失败（消息优先）；
     * 代价是该会话可能少一次额度（退回旧行为），绝不会多发。</p>
     */
    private void resetBudgetWindow(String sessionId, Long tenantId) {
        try {
            budgetMapper.resetWindow(sessionId, tenantId);
        } catch (RuntimeException e) {
            log.warn("[kf-ingest] 预算窗口重置失败（消息已落库）session={} err={}",
                    sessionId, e.getMessage());
        }
    }

    private String createSession(Long tenantId, String openKfid, String externalUserid) {
        String sessionId = UUID.randomUUID().toString().replace("-", "");
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("open_kfid", openKfid);
        meta.put("external_userid", externalUserid);
        meta.put("source", "wechat_kf");
        sessionMapper.insert(Session.builder()
                .id(sessionId)
                .tenantId(tenantId)
                .channel("wechat_kf")
                .aiEnabled(true)
                .metadata(meta)
                .build());
        // 并发下另一个实例已建当前段 ⇒ 回读它，避免本实例拿不到 sessionId
        int inserted = remoteMapper.insertIgnore(sessionId, tenantId, openKfid, externalUserid);
        if (inserted == 0) {
            KfSessionRemote current = remoteMapper.selectCurrent(tenantId, openKfid, externalUserid);
            return current == null ? null : current.getSessionId();
        }
        return sessionId;
    }

    private static String contentType(JsonNode msg) {
        return switch (msg.path("msgtype").asText("text")) {
            case "image" -> "image";
            case "voice" -> "voice";
            case "video" -> "video";
            case "file" -> "file";
            default -> "text";
        };
    }

    private static String content(JsonNode msg) {
        String type = msg.path("msgtype").asText("text");
        return switch (type) {
            case "text" -> msg.path("text").path("content").asText("");
            case "image" -> "[图片]";
            case "voice" -> "[语音]";
            case "video" -> "[视频]";
            case "file" -> "[文件]";
            default -> "[" + type + "]";
        };
    }
}
