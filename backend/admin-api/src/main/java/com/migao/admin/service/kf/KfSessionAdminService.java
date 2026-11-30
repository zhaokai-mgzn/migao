package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.dto.kf.KfSessionMessageView;
import com.migao.admin.entity.SessionMessage;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMessageMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.util.List;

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
    private final KfTransferService transferService;

    /** AI 接待中的会话列表（新的在前）。 */
    public List<KfAiSessionRow> listAi(Long tenantId, int limit) {
        return remoteMapper.selectAiHandled(tenantId, Math.max(1, Math.min(limit, 200)));
    }

    /** 只读对话：按时间正序，带租户隔离。 */
    public List<KfSessionMessageView> messages(Long tenantId, String sessionId, int limit) {
        int size = Math.max(1, Math.min(limit, 500));
        LambdaQueryWrapper<SessionMessage> q = new LambdaQueryWrapper<SessionMessage>()
                .eq(SessionMessage::getTenantId, tenantId)
                .eq(SessionMessage::getSessionId, sessionId)
                .orderByAsc(SessionMessage::getCreatedAt)
                .last("LIMIT " + size);
        return messageMapper.selectList(q).stream()
                .map(m -> new KfSessionMessageView(m.getRole(), m.getContent(), m.getCreatedAt()))
                .toList();
    }

    /** 接管：走与顾客「转人工」完全相同的链路（建人工会话 + 切企微接待状态）。 */
    public String takeover(Long tenantId, String sessionId) {
        String agentSessionId = transferService.transferToHuman(tenantId, sessionId, "坐席在在线接待工作台接管");
        log.info("[kf-takeover] 坐席接管 session={} agentSession={}", sessionId, agentSessionId);
        return agentSessionId;
    }
}
