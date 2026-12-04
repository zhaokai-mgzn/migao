package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.dto.kf.KfSessionMessageView;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.KfOutbox;
import com.migao.admin.entity.SessionMessage;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMessageMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

/**
 * 在线接待工作台里的「AI 接待中」会话（issue #9414）。
 *
 * <p><b>只读定位</b>：坐席能看到 AI 正在怎么答，必要时一键接管（复用
 * {@link KfTransferService#transferToHuman}，与顾客自己点「转人工」是同一条链路）。</p>
 *
 * <p><b>租户只来自登录上下文</b>：三个方法都不吃 tenantId 参数 —— 越权读到的是别家顾客的
 * 真实对话内容，且屏上完全看不出来。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfSessionAdminService {

    private final KfSessionRemoteMapper remoteMapper;
    private final SessionMessageMapper messageMapper;
    private final KfOutboxMapper outboxMapper;
    private final KfTransferService transferService;
    private final ObjectMapper objectMapper;
    private final AgentSessionMapper agentSessionMapper;

    /** 顾客昵称/头像（issue #9574）；未启用时为 null。 */
    @Autowired(required = false)
    private KfCustomerProfileService kfCustomerProfileService;

    /** AI 接待中的会话列表（新的在前）。 */
    public List<KfAiSessionRow> listAi(Long tenantId, int limit) {
        List<KfAiSessionRow> rows = remoteMapper.selectAiHandled(tenantId, Math.max(1, Math.min(limit, 200)));
        if (kfCustomerProfileService != null) {
            try {
                kfCustomerProfileService.decorateAiRows(rows);
            } catch (Exception e) {
                log.warn("微信顾客昵称装饰失败（AI 列表照常返回）: {}", e.getMessage());
            }
        }
        return rows;
    }

    /**
     * 只读对话：**两个来源合并**后按时间正序（issue #9418）。
     *
     * <p>KF 链路的对话是分开存的：顾客 → `session_messages`；AI → **只进 `kf_outbox`**
     * （{@code KfAiReplyLoop} 不写 `session_messages`）。只读一边的话坐席看到的是顾客自说自话，
     * 「判断 AI 答得对不对」这个功能目的就落空了（2026-11-30 上线后真机复探实证）。</p>
     */
    public List<KfSessionMessageView> messages(Long tenantId, String sessionId, int limit) {
        int size = Math.max(1, Math.min(limit, 500));
        List<KfSessionMessageView> rows = new ArrayList<>();

        LambdaQueryWrapper<SessionMessage> q = new LambdaQueryWrapper<SessionMessage>()
                .eq(SessionMessage::getTenantId, tenantId)
                .eq(SessionMessage::getSessionId, sessionId);
        for (SessionMessage m : messageMapper.selectList(q)) {
            rows.add(new KfSessionMessageView(m.getRole(), m.getContent(), m.getCreatedAt()));
        }
        // AI 那半边：出站 accepted 的文本段（卡片等非 text 段跳过，不编造内容）
        for (KfOutbox out : outboxMapper.selectAcceptedBySession(tenantId, sessionId)) {
            String text = firstText(out.getParts());
            if (text != null) {
                // 库里的 parts 是**发送前**的原文 ⇒ 展示时过同一道纯文本归一（#9412）
                rows.add(new KfSessionMessageView("assistant", KfPlainText.toPlain(text), out.getCreatedAt()));
            }
        }
        rows.sort(Comparator.comparing(KfSessionMessageView::createdAt,
                Comparator.nullsLast(Comparator.naturalOrder())));
        return rows.size() > size ? new ArrayList<>(rows.subList(0, size)) : rows;
    }

    /** 取 parts 里第一段 `text` 的内容（与 `KfOutboxSender` 同一取值口径）。 */
    private String firstText(String partsJson) {
        try {
            for (JsonNode p : objectMapper.readTree(partsJson)) {
                if ("text".equals(p.path("type").asText())) {
                    return p.path("content").asText(null);
                }
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    /** 接管：走与顾客「转人工」完全相同的链路（建人工会话 + 切企微接待状态）。 */
    public String takeover(Long tenantId, String sessionId) {
        String agentSessionId = transferService.transferToHuman(tenantId, sessionId, "坐席在在线接待工作台接管");
        log.info("[kf-takeover] 坐席接管 session={} agentSession={}", sessionId, agentSessionId);
        return agentSessionId;
    }

    /**
     * 把会话交还智能客服（issue #9436）：切回 service_state=1，并结束在接待中的人工会话。
     *
     * <p>不发布 {@code SessionEndedEvent} —— 那条联动在真机上没把段落关掉（2026-11-30 实测），
     * 这里直接把人工会话标 ended，AI 靠「有没有人工会话」自然恢复。</p>
     */
    public Map<String, Object> returnToAi(Long tenantId, String sessionId) {
        Map<String, Object> out = new java.util.HashMap<>();
        try {
            out.putAll(transferService.returnToAi(tenantId, sessionId));
        } catch (RuntimeException e) {
            // 救援动作失败时必须说清楚**为什么**（企微错码原样带回）；只回 500 等于黑盒，
            // 2026-12-01 00:22 / 07:35 两次都因为看不到 errcode 多绕了一轮。
            log.warn("[kf-transfer] 交还智能客服失败 session={} err={}", sessionId, e.getMessage());
            out.put("ok", false);
            out.put("sessionId", sessionId);
            out.put("error", e.getMessage());
            return out;
        }
        out.put("ok", true);
        int ended = 0;
        for (AgentSession human : agentSessionMapper.selectList(new LambdaQueryWrapper<AgentSession>()
                .eq(AgentSession::getAiSessionId, sessionId)
                .in(AgentSession::getStatus, List.of("waiting", "active")))) {
            AgentSession update = new AgentSession();
            update.setId(human.getId());
            update.setStatus(AgentSession.STATUS_ENDED);
            update.setEndedAt(OffsetDateTime.now());
            agentSessionMapper.updateById(update);
            ended++;
        }
        out.put("endedHumanSessions", ended);
        return out;
    }
}
