package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.mapper.AgentSessionMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * {@code AI_REPLY} 一跳（issue #9302）：判定 → 内核产文 → 入队 → 失败兜底。
 *
 * <p><b>为什么需要这一跳</b>：{@link KfDecisionService} 早就会返回 {@code AI_REPLY}，但全仓没有
 * 消费者 ⇒ 客户在微信里发的消息永远等不到回复。本类补的就是「判定说 AI 可以答」之后的那一步。</p>
 *
 * <p><b>形态</b>：智能客服 = 通道（kf）+ 判定 + 回复。C 端对话内核只在这里被<b>内部调用</b>产文，
 * <b>没有 agent 形态</b>（无 persona 开场白 / 悬浮助手 / 独立聊天面板），本类也不发卡片、
 * 不说「已为您转接」这类它无权兑现的话。</p>
 *
 * <p><b>三条闸门</b>（母单 #9302 裁定 2026-11-28，依据 = 微信客服 48h ≤5 条 / 单条 ≤2048 字节）：</p>
 * <ol>
 *   <li><b>一次入站至多 1 条回复</b>：本类对一条客户消息只调一次
 *       {@link KfSendService#enqueueReply} —— 中间过程（「正在查询…」）由内核侧丢弃，
 *       这里再按话术兜一层；</li>
 *   <li><b>写动作不外包给通道</b>：内核只产文本，卡片/确认/落单不在本通道做；需要写动作的诉求
 *       由 {@link KfDecisionService} 升级为转人工；</li>
 *   <li><b>数值只能来自工具</b>：本轮 0 次工具调用却报出金额/价格 ⇒ 视为编造 ⇒ 转人工。</li>
 * </ol>
 *
 * <p><b>fail-closed（安全底线）</b>：生成失败 / 超时 / 空正文 / 不可投递（中间过程话术、过短、
 * 含 AI 无权承诺的话术、无工具支撑的数值）⇒ <b>不写 outbox</b> + 转人工。绝不把半句话、空话或
 * 假承诺发给客户。</p>
 *
 * <p><b>护栏一律复用</b>：入队只走 {@link KfSendService}（预算 / 48h 窗口 / 正文长度 / 会话有效），
 * 本类<b>不碰</b> {@code kf_outbox}。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfAiReplyLoop {

    public static final String AI_REPLY = "AI_REPLY";
    public static final String ESCALATE_HUMAN = "ESCALATE_HUMAN";
    /** 人工接待中：AI 主动让位，不生成、不转人工（issue #9432）。 */
    public static final String HUMAN_HANDLING = "HUMAN_HANDLING";

    /**
     * AI 无权承诺的话术族（与 C 端 prompt 禁令 / {@code capability_denial} 族同口径）：
     * 模型仍可能用自然语言承诺它做不到的事，出现即视为<b>不可投递</b>。
     */
    private static final List<String> FORBIDDEN_PROMISES =
            List.of("已为您转接", "已转接人工", "已通知人工", "已提交转人工");

    /**
     * 中间过程话术（闸门 1）：微信客服一条回复要占 48h/5 条预算里的一格，「正在查询…」这类
     * 中间气泡既烧预算又更差 ⇒ 出现即视为不可投递（正常路径由内核侧只留最终文本）。
     */
    private static final List<String> INTERMEDIATE_PROCESS_PHRASES =
            List.of("正在查询", "正在为您查", "正在帮您查", "稍等", "请稍候", "我看看", "马上为您查");

    /** 金额/价格的形态（闸门 3）：0 次工具调用却出现 ⇒ 视为模型自己编的。 */
    private static final Pattern PRICE_LIKE =
            Pattern.compile("\\d[\\d.,]*\\s*(元|块|万元)|[¥￥]\\s*\\d");

    /**
     * 「低置信」的<b>确定性代理</b>：模型自报的置信度在生成侧不可得（内核只回 final_answer，
     * 本包不引入 LLM 判据），所以只拦「短到没有信息量」的半成品（如「。」），短于此长度即不可投递。
     */
    private static final int MIN_VISIBLE_CHARS = 2;

    private final KfDecisionService decisionService;
    private final KfReplyClient replyClient;
    private final KfSendService sendService;
    private final KfTransferService transferService;
    private final AgentSessionMapper agentSessionMapper;
    /** 历史读侧（session_messages + kf_outbox 合并）；只读，不参与判定。 */
    private final KfSessionAdminService sessionAdminService;

    /** 一跳的结果（可解释；落日志，不落库）。 */
    public record Outcome(String decision, boolean replied, String reason) {
    }

    /**
     * 处理一条<b>已落库</b>的客户消息。
     *
     * @param state 会话当前段状态（来自 {@code kf_session_remote.state}）
     */
    public Outcome onCustomerMessage(Long tenantId, String sessionId, int state, String text,
                                     String externalUserid) {
        // 🔴 issue #9534：本方法由 {@link KfSyncWorker} 在 **kf-scheduler 线程**调用，而入参来处那一轮
        // （{@link KfSessionIngestService#ingest}）已在 finally 里清掉租户上下文 ⇒ 这里第一个查库动作
        // （{@link #humanHandling} 查 agent_sessions）就会被多租户拦截器 fail-closed 抛
        // 「Tenant context not initialized」，整跳被 {@link KfSyncWorker#replySafely} 吞成一行 ERROR：
        // 顾客侧纯沉默、kf_outbox 恒 0、也不转人工，而工作台仍显示「AI 接待中」（2026-12-03 生产现场）。
        // ⇒ 与 {@link KfSendService} / {@link KfTransferService} 同口径：自带上下文，进出**保存-恢复**，
        // 既不依赖调用方，也不把 ThreadLocal 漏给调度线程的后续任务。
        Long previousTenant = TenantContext.getTenantId();
        TenantContext.setTenantId(tenantId);
        try {
            return replyOnce(tenantId, sessionId, state, text, externalUserid);
        } finally {
            if (previousTenant != null) {
                TenantContext.setTenantId(previousTenant);
            } else {
                TenantContext.clear();
            }
        }
    }

    private Outcome replyOnce(Long tenantId, String sessionId, int state, String text,
                              String externalUserid) {
        // 🔴 issue #9432：人工接待期间 AI 必须让位 —— 依据是**本地**人工会话，
        // 不再依赖企微 service_state=2（那个状态会让 API 发消息被拒，已不再切换）。
        if (humanHandling(sessionId)) {
            return new Outcome(HUMAN_HANDLING, false, "人工接待中，AI 不回复");
        }
        KfDecisionService.Decision decision = decisionService.decide(tenantId, sessionId, state, text);
        if (!AI_REPLY.equals(decision.decision())) {
            if (ESCALATE_HUMAN.equals(decision.decision())) {
                escalate(tenantId, sessionId, decision.reason());
            }
            return new Outcome(decision.decision(), false, decision.reason());
        }

        // 跨轮历史：KF 的顾客消息在 session_messages、AI 回复只在 kf_outbox，
        // 由 admin-api 合并后传给内核（issue #9510）。历史读取失败不阻断回复（降级为空）。
        // 租户上下文由 {@link #onCustomerMessage} 的**外层**统一提供（issue #9534 起不再在这里单开一层）。
        List<KfReplyClient.Turn> history = List.of();
        try {
            history = sessionAdminService.messages(tenantId, sessionId, 12).stream()
                    .filter(m -> "user".equals(m.role()) || "assistant".equals(m.role()))
                    .filter(m -> m.content() != null && !m.content().isBlank())
                    // 与 Python 侧 KfHistoryTurn.max_length 对齐：超长历史截断，不让整轮请求 422。
                    .map(m -> new KfReplyClient.Turn(m.role(), m.content().length() > 2000
                            ? m.content().substring(0, 2000) : m.content()))
                    .toList();
        } catch (RuntimeException e) {
            log.warn("[kf-reply] 历史读取失败（降级为空）session={} err={}", sessionId, e.getMessage());
        }

        Optional<KfReplyClient.Generated> generated =
                replyClient.generate(tenantId, sessionId, text, externalUserid, history,
                        decisionService.isOrderingEnabled(tenantId),
                        decisionService.orderingMaxAmount(tenantId));
        if (generated.isEmpty() || !deliverable(generated.get())) {
            // 生成失败 / 超时 / 空正文 / 不可投递 ⇒ 转人工；绝不发半成品
            escalate(tenantId, sessionId, "AI 回复不可投递（生成失败/空文本/中间过程/无权承诺/无工具支撑的数值）");
            return new Outcome(ESCALATE_HUMAN, false, "AI 回复不可投递，转人工");
        }

        try {
            // 闸门 1：一次入站**只入队这一条**（中间过程不落 outbox）
            sendService.enqueueReply(tenantId, sessionId, generated.get().text());
        } catch (RuntimeException e) {
            // 预算耗尽 / 会话已结束 / 正文超限等既有护栏拒绝 ⇒ 不绕开它，转人工兜底
            escalate(tenantId, sessionId, "回复入队被护栏拒绝：" + e.getClass().getSimpleName());
            return new Outcome(ESCALATE_HUMAN, false, "入队失败，转人工");
        }
        log.info("[kf-reply] AI 回复已入队 session={} toolCalls={} reason={}",
                sessionId, generated.get().toolCalls(), decision.reason());
        return new Outcome(AI_REPLY, true, decision.reason());
    }

    /** 可投递判定：非空白、有信息量、不含中间过程 / 无权承诺话术、数值有工具支撑。 */
    /** 是否有在接待中的人工会话（waiting / active）—— 有则 AI 不说话（issue #9432）。 */
    private boolean humanHandling(String sessionId) {
        AgentSession human = agentSessionMapper.selectOne(new LambdaQueryWrapper<AgentSession>()
                .eq(AgentSession::getAiSessionId, sessionId)
                .in(AgentSession::getStatus, java.util.List.of("waiting", "active"))
                .last("LIMIT 1"));
        return human != null;
    }

    static boolean deliverable(KfReplyClient.Generated generated) {
        if (generated == null || generated.text() == null || generated.text().isBlank()) {
            return false;
        }
        String reply = generated.text().strip();
        if (reply.length() < MIN_VISIBLE_CHARS) {
            return false;
        }
        if (FORBIDDEN_PROMISES.stream().anyMatch(reply::contains)) {
            return false;
        }
        if (INTERMEDIATE_PROCESS_PHRASES.stream().anyMatch(reply::contains)) {
            return false;
        }
        // 闸门 3：没有任何工具调用却报出金额 ⇒ 模型编的数，不能发给客户
        return !(generated.toolCalls() == 0 && PRICE_LIKE.matcher(reply).find());
    }

    /** 转人工提示（issue #9420）：固定文案，不走 LLM —— 只负责「让顾客知道现在换人了」。 */
    static final String HANDOFF_NOTICE = "已经为您转接人工客服，请稍等片刻～";

    /**
     * 转人工（best-effort）：失败<b>只记日志</b> —— 客户消息已落库、同步轮必须继续推进游标，
     * 不能让企微接口异常把整轮 sync 打死（同 {@code KfSyncWorker} 的「消息优先」口径）。
     */
    private void escalate(Long tenantId, String sessionId, String reason) {
        try {
            transferService.transferToHuman(tenantId, sessionId, reason);
            log.info("[kf-reply] 转人工 session={} reason={}", sessionId, reason);
        } catch (RuntimeException e) {
            // 🔴 转人工没成 ⇒ **不许**发「已转人工」的提示（否则顾客在等一个不存在的人）
            log.warn("[kf-reply] 转人工失败（未发送任何回复）session={} reason={} err={}",
                    sessionId, reason, e.getMessage());
            return;
        }
        // 🔴 issue #9420：转人工成功后**必须让顾客知道** —— 改前这里什么都不发，顾客侧是纯沉默
        //（2026-11-30 真机：顾客问「我要买卧室的」后一直等到下一条追问，收不到任何回复）。
        // 走与 AI 回复同一条出站链路 ⇒ 48h 窗口 / 条数预算 / 卡片规则照旧生效；失败只记日志。
        try {
            sendService.enqueueReply(tenantId, sessionId, HANDOFF_NOTICE);
        } catch (RuntimeException e) {
            log.warn("[kf-reply] 转人工提示入队失败（顾客侧将看到沉默）session={} err={}",
                    sessionId, e.getMessage());
        }
    }
}
