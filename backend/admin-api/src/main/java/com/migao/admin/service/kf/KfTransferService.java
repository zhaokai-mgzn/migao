package com.migao.admin.service.kf;

import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Session;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMapper;
import com.migao.admin.service.AgentSessionService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/**
 * 转人工（issue #9185）：先建工作台 waiting 会话，再 trans(2)；trans 失败回滚工作台会话。
 * 这里不是 human_handoff 工具复活——是通道能力。
 */
@Slf4j
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfTransferService {

    private final KfSessionRemoteMapper remoteMapper;
    private final KfChannelMapper channelMapper;
    private final SessionMapper sessionMapper;
    private final KfAccessTokenService tokenService;
    private final WechatKfClient client;
    private final AgentSessionService agentSessionService;

    /** 人工/接口结束：trans(4) + 关闭当前段；下条客户消息 ingest 会建新会话。 */
    public void endHumanSession(Long tenantId, String sessionId, String reason) {
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(sessionId);
            if (remote == null || remote.getClosedAt() != null) {
                return;
            }
            KfChannel channel = channelMapper.selectByOpenKfid(remote.getOpenKfid());
            if (channel == null) {
                throw new IllegalStateException("渠道不存在: " + remote.getOpenKfid());
            }
            String token = tokenService.token(channel);
            if (token == null) {
                throw new IllegalStateException("渠道 secret 不可用");
            }
            client.transServiceState(token, remote.getOpenKfid(), remote.getExternalUserid(), 4);
            remoteMapper.closeSession(sessionId, reason == null || reason.isBlank() ? "human_end" : reason);
        } finally {
            TenantContext.clear();
        }
    }

    /**
     * 把会话交还「由智能助手接待」（issue #9436）。
     *
     * <p>为什么必须能回到 1：企微只在 service_state = 0/1 时允许 `kf/send_msg`；一旦被切到 2
     * （人工接待），**AI 和坐席都发不出话**，会话彻底哑掉，且没有任何 API 能自愈。
     * 幂等：已经是 1 就直接返回，不打企微。</p>
     */
    public void returnToAi(Long tenantId, String sessionId) {
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(sessionId);
            if (remote == null || remote.getClosedAt() != null) {
                throw new IllegalStateException("会话当前段已结束: " + sessionId);
            }
            if (remote.getState() != null && remote.getState() == 1) {
                return;
            }
            KfChannel channel = channelMapper.selectByOpenKfid(remote.getOpenKfid());
            if (channel == null) {
                throw new IllegalStateException("渠道不存在: " + remote.getOpenKfid());
            }
            String token = tokenService.token(channel);
            if (token == null) {
                throw new IllegalStateException("渠道 secret 不可用");
            }
            client.transServiceState(token, remote.getOpenKfid(), remote.getExternalUserid(), 1);
            remoteMapper.updateState(sessionId, 1);
            log.info("[kf-transfer] 交还智能助手接待 session={} (was state={})", sessionId, remote.getState());
        } finally {
            TenantContext.clear();
        }
    }

    public String transferToHuman(Long tenantId, String sessionId, String reason) {
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(sessionId);
            if (remote == null || remote.getClosedAt() != null) {
                throw new IllegalStateException("会话当前段已结束: " + sessionId);
            }
            Session session = sessionMapper.selectById(sessionId);
            if (session == null || !tenantId.equals(session.getTenantId())) {
                throw new IllegalArgumentException("不是本租户的会话: " + sessionId);
            }
            AgentSession agentSession = agentSessionService.createSessionForHandoff(
                    sessionId, session.getCustomerId(), tenantId,
                    reason == null || reason.isBlank() ? "客户请求转人工" : reason);
            // 🔴 刻意**不**调用 trans_service_state(2)（issue #9432）：企微只允许在
            // 「新接入待处理(0)」或「由智能助手接待(1)」状态下调 `kf/send_msg`；
            // 一旦切到「由人工接待(2)」，坐席在本工作台回复的消息会被企微一律拒收
            // （2026-11-30 真机：转人工后坐席发「你好」⇒ sendStatus=failed）。
            // 我们的「人工接待」发生在**自己的工作台**，对企微而言消息仍由企业应用发出，
            // 所以会话保持在 state=1；AI 是否让位由本地 agent_sessions 判断。
            log.info("[kf-transfer] 转人工成功（企微状态保持智能助手接待） session={} agentSession={}",
                    sessionId, agentSession.getId());
            return agentSession.getId();
        } finally {
            TenantContext.clear();
        }
    }
}
