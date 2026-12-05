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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.util.StringUtils;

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

    /** 转人工后的「按负载分配在线坐席 + 站内信」（issue #9604）。fail-soft，见该类注释。 */
    private final KfAutoAssignService kfAutoAssignService;

    /** 已绑定的客户档案（issue #9574）：转人工时把 customer_id 带上，订单/售后/新老客户直接可用。 */
    @Autowired(required = false)
    private KfCustomerBindingService kfCustomerBindingService;

    /** 人工/接口结束：trans(4) + 关闭当前段；下条客户消息 ingest 会建新会话。 */
    public void endHumanSession(Long tenantId, String sessionId, String reason) {
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(sessionId);
            if (remote == null || remote.getClosedAt() != null) {
                return;
            }
            // 🔴 真值表：直接结束只对**人工接待中（3）**成立（3→4 是企微唯一允许的结束边）。
            // 内部面 `/api/internal/kf/end` 绕过 KfSessionEndListener 的 state 守卫；这里补上，
            // 否则 2→4 会被发送（文档非法；#9553 实测 95016），0/1→4 同样非法。
            int state = remote.getState() == null ? 0 : remote.getState();
            if (state != STATE_HUMAN) {
                throw new IllegalStateException("只有企微人工接待中（state=3）的会话才能直接结束；当前 state="
                        + state + "（state=2 请走「交还智能客服」的 2→3→4）");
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

    /** 企微 service_state：0 未处理 / 1 由智能助手接待 / 2 待接入池 / 3 由人工接待 / 4 已结束。 */
    private static final int STATE_AI = 1;
    private static final int STATE_POOL = 2;
    private static final int STATE_HUMAN = 3;
    private static final int STATE_ENDED = 4;

    /**
     * 结束当前段、把会话交还智能客服（issue #9436 / #9438）。
     *
     * <p>企微**只允许特定变迁**（文档 94669）：`2(待接入池) → 3(人工接待) → 4(已结束)`；
     * 一旦离开 1，**没有**回 1 的路（`2→1`、`2→4` 都不合法 —— 这正是 2026-12-01 00:22
     * 线上 `return-to-ai` 报 500 的原因）。所以恢复 = 走到 4 结束本段，
     * 顾客**下一条消息**开新段（state=0）由 AI 接待。</p>
     *
     * @return 读数（stateBefore / steps / needNewMessage），便于线上核对
     */
    public java.util.Map<String, Object> returnToAi(Long tenantId, String sessionId) {
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(sessionId);
            if (remote == null || remote.getClosedAt() != null) {
                throw new IllegalStateException("会话当前段已结束: " + sessionId);
            }
            int state = remote.getState() == null ? 0 : remote.getState();
            java.util.List<String> steps = new java.util.ArrayList<>();
            if (state == STATE_ENDED) {
                // 🔴 issue #9556：企微侧已经是 4（已结束），但本地段没关掉（历史约束 bug 的反面：
                // V217 的 ck_kf_session_remote_close_reason 不含 'return_to_ai'，关段语句必然失败）。
                // 这时**不要再打企微**（4→4 无意义），直接把本地段补关；顾客下一条消息开新段。
                remoteMapper.closeSession(sessionId, "return_to_ai");
                steps.add("already-ended:closeSession");
                log.info("[kf-transfer] 企微侧已结束，本地补关段 session={}", sessionId);
                return java.util.Map.of("sessionId", sessionId, "stateBefore", state,
                        "steps", steps, "needNewMessage", true);
            }
            if (state == 0 || state == STATE_AI) {
                steps.add("already-ai:" + state);
                return java.util.Map.of("sessionId", sessionId, "stateBefore", state,
                        "steps", steps, "needNewMessage", false);
            }
            KfChannel channel = channelMapper.selectByOpenKfid(remote.getOpenKfid());
            if (channel == null) {
                throw new IllegalStateException("渠道不存在: " + remote.getOpenKfid());
            }
            String token = tokenService.token(channel);
            if (token == null) {
                throw new IllegalStateException("渠道 secret 不可用");
            }
            if (state == STATE_POOL) {
                // 企微不允许 2→4，必须先经 3（由人工接待）；而 →3 **必须**带接待人员 userid，
                // 否则 95014 user is not a servicer（issue #9455：库里该字段可能从未被回填）。
                //
                // 🔴 issue #9549（2026-12-03 生产现场）：客服账号**一个接待人员都没有**时（我们自己在接入页
                // 就是这么要求的，见 runbook「接待人员留空」），2→3 走不通 ⇒ 这段池中会话**谁也结束不了**，
                // 顾客从此永远收不到任何回复（AI 被 95018 拒、坐席也发不出）。现场实测：顾客连发 4 条、
                // 商家在企微点了「结束会话」都没用。
                // ⇒ 拿不到接待人员时**再试一次直连 2→4**：文档说非法，但那是唯一的出口；被拒也只是多一条错码。
                boolean directEnd;
                try {
                    client.transServiceState(token, remote.getOpenKfid(), remote.getExternalUserid(),
                            STATE_HUMAN, resolveServicer(remote, token));
                    steps.add("trans:" + STATE_POOL + "->" + STATE_HUMAN);
                    directEnd = false;
                } catch (RuntimeException e) {
                    log.warn("[kf-transfer] 2→3 走不通（{}），改试 2→4 直接结束本段 session={}",
                            e.getMessage(), sessionId);
                    steps.add("trans:" + STATE_POOL + "->3 FAILED: " + e.getMessage());
                    directEnd = true;
                }
                if (directEnd) {
                    try {
                        client.transServiceState(token, remote.getOpenKfid(),
                                remote.getExternalUserid(), STATE_ENDED);
                        steps.add("trans:" + STATE_POOL + "->" + STATE_ENDED);
                        remoteMapper.updateState(sessionId, STATE_ENDED);
                        remoteMapper.closeSession(sessionId, "return_to_ai_direct");
                        steps.add("closeSession");
                        log.info("[kf-transfer] 无接待人员，直接结束池中会话 session={} steps={}",
                                sessionId, steps);
                        return java.util.Map.of("sessionId", sessionId, "stateBefore", state,
                                "steps", steps, "needNewMessage", true);
                    } catch (RuntimeException e) {
                        throw new IllegalStateException("池中会话无法结束（2→3 缺接待人员，2→4 被企微拒绝）："
                                + e.getMessage()
                                + "。请在 企微客服工作台 → 接待人员 里添加成员后重试", e);
                    }
                }
            }
            client.transServiceState(token, remote.getOpenKfid(), remote.getExternalUserid(), STATE_ENDED);
            steps.add("trans:" + state + "->" + STATE_ENDED);
            remoteMapper.updateState(sessionId, STATE_ENDED);
            remoteMapper.closeSession(sessionId, "return_to_ai");
            steps.add("closeSession");
            log.info("[kf-transfer] 交还智能客服：结束当前段 session={} steps={}", sessionId, steps);
            return java.util.Map.of("sessionId", sessionId, "stateBefore", state,
                    "steps", steps, "needNewMessage", true);
        } finally {
            TenantContext.clear();
        }
    }

    /**
     * 解析「由人工接待」要带的 `servicer_userid`（issue #9455）。三级来源，**不需要任何配置**：
     *
     * <ol>
     *   <li><b>会话自己的 {@code servicer_userid}</b> —— 企微在人工接待时回填的真值，
     *       "这段会话归谁"只认它（客户扫码绑的是客服账号，不是某个成员）；</li>
     *   <li><b>该客服账号的接待人员列表</b>第一个「接待中」成员（{@code kf/servicer/list}）——
     *       小商户通常只绑一个，等价于"这个账号的默认客服"；</li>
     *   <li>列表为空 ⇒ **明确报错**（不是静默失败）：该账号在企微侧没人可接待。</li>
     * </ol>
     *
     * <p>🔴 刻意**不做**「配置页默认客服」：那是让人手工镜像企微已有的数据 ——
     * 多一个填错/过期的入口，且把"系统能自己知道"退化成"人必须记得"。</p>
     */
    private String resolveServicer(KfSessionRemote remote, String token) {
        String cached = remote.getServicerUserid();
        if (cached != null && !cached.isBlank()) {
            return cached;
        }
        java.util.List<String> servicers = client.listServicers(token, remote.getOpenKfid());
        if (servicers.isEmpty()) {
            throw new IllegalStateException(
                    "该客服账号在企微侧没有「接待中」的接待人员（open_kfid=" + remote.getOpenKfid()
                            + "）：请在 企微客服工作台 → 接待人员 里添加成员后重试");
        }
        return servicers.get(0);
    }

    public String transferToHuman(Long tenantId, String sessionId, String reason) {
        TenantContext.setTenantId(tenantId);
        try {
            KfSessionRemote remote = remoteMapper.selectBySessionId(sessionId);
            if (remote == null || remote.getClosedAt() != null) {
                throw new IllegalStateException("会话当前段已结束: " + sessionId);
            }
            // 🔴 接管只对 AI 可发送档（0/1）成立：2（排队等人工）与 3（企微侧人工）都发不出消息，
            // 在这里建一个本地人工会话 = 给坐席一个「能打字但发不出去」的假象（#9541/#9553）。
            int state = remote.getState() == null ? 0 : remote.getState();
            if (state != 0 && state != STATE_AI) {
                throw new IllegalStateException(switch (state) {
                    case 2 -> "会话正在企微排队等待人工接入（state=2），本平台不能直接接管；"
                            + "请先结束本段，顾客下一条消息会回到智能客服";
                    case 3 -> "会话正由企微侧人工客服接待（state=3），本平台发不出消息；请等本段结束";
                    default -> "会话当前段已结束（state=" + state + "），不能接管";
                });
            }
            Session session = sessionMapper.selectById(sessionId);
            if (session == null || !tenantId.equals(session.getTenantId())) {
                throw new IllegalArgumentException("不是本租户的会话: " + sessionId);
            }
            String customerId = session.getCustomerId();
            if (!StringUtils.hasText(customerId) && kfCustomerBindingService != null) {
                customerId = kfCustomerBindingService.findCustomerId(
                        tenantId, remote.getOpenKfid(), remote.getExternalUserid());
            }
            AgentSession agentSession = agentSessionService.createSessionForHandoff(
                    sessionId, customerId, tenantId,
                    reason == null || reason.isBlank() ? "客户请求转人工" : reason);
            // 转人工后按算法分给在线坐席并给他发站内信（issue #9604）。
            // fail-soft 在 KfAutoAssignService 内部：没人可接 / 分配失败 / 通知失败都不影响转人工本身。
            kfAutoAssignService.assignToOnlineSeat(agentSession);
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
