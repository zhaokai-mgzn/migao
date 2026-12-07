// case_ids: KF-015, KF-020, KF-021, KF-047
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Session;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSendBudgetMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.atMost;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * {@code AI_REPLY} 一跳测试（issue #9302）。
 *
 * <p>四条不可退让的口径：① 判定 {@code AI_REPLY} ⇒ outbox <b>恰 1 条</b>、正文非空、
 * tenant/session 对得上；② 生成失败 / 超时 / 空正文 ⇒ <b>0 条 outbox</b> 且决策落
 * {@code ESCALATE_HUMAN}（安全底线）；③ 正文不得含 AI 无权承诺的话术、也不得含中间过程话术、
 * 且 0 次工具调用时不得报金额；④ 入队只走 {@code KfSendService}（预算护栏不得绕过）。</p>
 *
 * <p>这里用<b>真的</b> {@link KfSendService} + 假 mapper：断言直接落在
 * {@code kf_outbox.enqueue} 调用数与 parts 文本上，而不是「某个方法被调过」。</p>
 */
@DisplayName("KfAiReplyLoop — AI_REPLY 一跳")
class KfAiReplyLoopTest {

    private SessionMapper sessionMapper;
    private KfSessionRemoteMapper remoteMapper;
    private KfSendBudgetMapper budgetMapper;
    private KfOutboxMapper outboxMapper;
    private KfSendService sendService;
    private KfDecisionService decisionService;
    private KfReplyClient replyClient;
    private KfTransferService transferService;
    private KfAiReplyLoop loop;
    private com.migao.admin.mapper.AgentSessionMapper agentSessionMapper;
    private KfSessionAdminService sessionAdminService;

    @BeforeEach
    void setUp() {
        sessionMapper = mock(SessionMapper.class);
        remoteMapper = mock(KfSessionRemoteMapper.class);
        budgetMapper = mock(KfSendBudgetMapper.class);
        outboxMapper = mock(KfOutboxMapper.class);
        decisionService = mock(KfDecisionService.class);
        replyClient = mock(KfReplyClient.class);
        transferService = mock(KfTransferService.class);
        // 状态探测默认返回 0（可发）；本类判的是 AI_REPLY 一跳，不判状态门禁
        sendService = new KfSendService(sessionMapper, remoteMapper, budgetMapper, outboxMapper,
                new ObjectMapper(), mock(KfStateRefresher.class));
        agentSessionMapper = mock(com.migao.admin.mapper.AgentSessionMapper.class);
        sessionAdminService = mock(KfSessionAdminService.class);
        loop = new KfAiReplyLoop(decisionService, replyClient, sendService, transferService,
                agentSessionMapper, sessionAdminService);
    }

    private void givenSessionReady() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").tenantId(1L).openKfid("wk").externalUserid("wm").build());
        when(budgetMapper.tryConsume("s1", 1L)).thenReturn(1);
    }

    private void givenDecision(String decision) {
        when(decisionService.decide(1L, "s1", 0, "这款雪尼尔多少钱"))
                .thenReturn(new KfDecisionService.Decision(decision, "stub"));
    }

    private void givenGenerated(String text, int toolCalls) {
        when(replyClient.generate(1L, "s1", "这款雪尼尔多少钱", null, java.util.List.of(), false, null))
                .thenReturn(Optional.of(new KfReplyClient.Generated(text, toolCalls)));
    }

    @Test
    @DisplayName("企业开闸 ⇒ 内核上下文允许建单（issue #9682）")
    void passesOrderingGateWhenTenantEnablesIt() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        when(decisionService.isOrderingEnabled(1L)).thenReturn(true);
        when(replyClient.generate(1L, "s1", "这款雪尼尔多少钱", null, java.util.List.of(), true, null))
                .thenReturn(Optional.of(new KfReplyClient.Generated("好的", 1)));

        KfAiReplyLoop.Outcome outcome = loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null);

        assertThat(outcome.replied()).isTrue();
        verify(replyClient).generate(1L, "s1", "这款雪尼尔多少钱", null, java.util.List.of(), true, null);
    }

    /**
     * 断言本次入站**没有 AI 正文**进入 outbox、走了转人工，并且给顾客发了转人工提示（issue #9420）。
     *
     * <p>允许的唯一出站是 {@link KfAiReplyLoop#HANDOFF_NOTICE}：预算耗尽的场景里连它都发不出去
     * （`enqueueReply` 会被预算护栏拒绝）⇒ 这里用 `atMost(1)`，逐条核对「发出去的只能是提示」。</p>
     */
    private void assertEscalatedWithoutOutbox(KfAiReplyLoop.Outcome outcome) {
        assertThat(outcome.decision()).isEqualTo(KfAiReplyLoop.ESCALATE_HUMAN);
        assertThat(outcome.replied()).isFalse();
        ArgumentCaptor<String> parts = ArgumentCaptor.forClass(String.class);
        verify(outboxMapper, atMost(1)).enqueue(anyLong(), anyString(), anyString(), parts.capture());
        for (String p : parts.getAllValues()) {
            assertThat(p).contains(KfAiReplyLoop.HANDOFF_NOTICE);
        }
        verify(transferService).transferToHuman(eq(1L), eq("s1"), anyString());
    }

    @Test
    @DisplayName("跨轮历史（顾客 + AI）传给内核；external_userid 同批带上（issue #9510）")
    void passesMergedHistoryAndExternalUserid() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        when(sessionAdminService.messages(1L, "s1", 12)).thenReturn(java.util.List.of(
                new com.migao.admin.dto.kf.KfSessionMessageView(
                        "user", "刚才那单到哪了", java.time.OffsetDateTime.now()),
                new com.migao.admin.dto.kf.KfSessionMessageView(
                        "assistant", "已经发货了", java.time.OffsetDateTime.now())));
        when(replyClient.generate(eq(1L), eq("s1"), eq("这款雪尼尔多少钱"), eq("wm"),
                any(), eq(false), any())).thenReturn(Optional.of(new KfReplyClient.Generated("已经发货了", 1)));

        ArgumentCaptor<java.util.List<KfReplyClient.Turn>> captor =
                ArgumentCaptor.forClass(java.util.List.class);
        loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", "wm");

        verify(replyClient).generate(eq(1L), eq("s1"), eq("这款雪尼尔多少钱"), eq("wm"),
                captor.capture(), eq(false), any());
        assertThat(captor.getValue()).extracting(KfReplyClient.Turn::role)
                .containsExactly("user", "assistant");
    }

    @Test
    @DisplayName("转人工成功后必须给顾客发一句提示（改前是纯沉默，issue #9420）")
    void handoffNoticeIsSentToCustomer() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        when(replyClient.generate(1L, "s1", "这款雪尼尔多少钱", null, java.util.List.of(), false, null)).thenReturn(Optional.empty());

        ArgumentCaptor<String> parts = ArgumentCaptor.forClass(String.class);
        loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null);

        verify(outboxMapper).enqueue(eq(1L), eq("s1"), anyString(), parts.capture());
        assertThat(parts.getValue()).contains(KfAiReplyLoop.HANDOFF_NOTICE);
    }

    @Test
    @DisplayName("AI_REPLY + 正常生成 ⇒ outbox 恰 1 条、正文非空、tenant/session 对得上")
    void aiReplyEnqueuesExactlyOneReply() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("这款雪尼尔 68 元一米，门幅 2.8 米", 1);

        KfAiReplyLoop.Outcome outcome = loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null);

        assertThat(outcome.decision()).isEqualTo(KfAiReplyLoop.AI_REPLY);
        assertThat(outcome.replied()).isTrue();
        ArgumentCaptor<String> parts = ArgumentCaptor.forClass(String.class);
        verify(outboxMapper, times(1)).enqueue(eq(1L), eq("s1"), anyString(), parts.capture());
        assertThat(parts.getValue()).contains("这款雪尼尔 68 元一米");
        verify(transferService, never()).transferToHuman(anyLong(), anyString(), anyString());
        verify(budgetMapper, times(1)).tryConsume("s1", 1L);
    }

    @Test
    @DisplayName("生成失败（内核不可用/超时）⇒ 0 条 outbox + 决策转 ESCALATE_HUMAN")
    void generationFailureEscalatesWithoutOutbox() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        when(replyClient.generate(1L, "s1", "这款雪尼尔多少钱", null, java.util.List.of(), false, null)).thenReturn(Optional.empty());

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
    }

    @Test
    @DisplayName("生成空正文 / 只有空白 ⇒ 0 条 outbox + 转人工（绝不发空话）")
    void blankGenerationEscalates() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("   ", 0);

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
    }

    @Test
    @DisplayName("正文含 AI 无权承诺的话术（已为您转接/已通知人工）⇒ 转人工，不发给客户")
    void forbiddenPromiseEscalates() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("已为您转接人工客服，请稍等", 1);

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
    }

    @Test
    @DisplayName("正文是中间过程话术（正在查询/请稍等）⇒ 转人工（48h/5 条预算不许烧在中间气泡上）")
    void intermediateProcessEscalates() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("正在查询库存，请稍等", 1);

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
    }

    @Test
    @DisplayName("0 次工具调用却报出金额 ⇒ 视为模型编造 ⇒ 转人工")
    void priceWithoutToolCallEscalates() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("这款雪尼尔 68 元一米", 0);

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
    }

    @Test
    @DisplayName("金额来自工具调用（toolCalls≥1）⇒ 正常发送，不误杀")
    void priceWithToolCallIsDelivered() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("这款雪尼尔 68 元一米", 2);

        assertThat(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null).replied()).isTrue();
        verify(outboxMapper, times(1)).enqueue(eq(1L), eq("s1"), anyString(), anyString());
    }

    @Test
    @DisplayName("判定 ESCALATE_HUMAN ⇒ 不生成、不发、直接转人工")
    void decisionEscalateSkipsGeneration() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.ESCALATE_HUMAN);

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
        verify(replyClient, never()).generate(anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("判定 SILENT（人工接待中）⇒ 不抢话：不发也不转人工")
    void silentDecisionDoesNothing() {
        when(decisionService.decide(1L, "s1", 2, "这款雪尼尔多少钱"))
                .thenReturn(new KfDecisionService.Decision("SILENT", "state=2"));

        KfAiReplyLoop.Outcome outcome = loop.onCustomerMessage(1L, "s1", 2, "这款雪尼尔多少钱", null);

        assertThat(outcome.decision()).isEqualTo("SILENT");
        verify(outboxMapper, never()).enqueue(anyLong(), anyString(), anyString(), anyString());
        verify(transferService, never()).transferToHuman(anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("预算耗尽（KfSendService 拒绝入队）⇒ 不绕开护栏、0 条 outbox + 转人工")
    void budgetExhaustedEscalates() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").tenantId(1L).openKfid("wk").build());
        when(budgetMapper.tryConsume("s1", 1L)).thenReturn(0);
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("这款雪尼尔 68 元一米", 1);

        assertEscalatedWithoutOutbox(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null));
    }

    @Test
    @DisplayName("转人工失败不冒泡（客户消息已落库，同步轮必须继续推进游标）")
    void transferFailureDoesNotBubble() {
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        when(replyClient.generate(1L, "s1", "这款雪尼尔多少钱", null, java.util.List.of(), false, null)).thenReturn(Optional.empty());
        doThrow(new IllegalStateException("渠道 secret 不可用"))
                .when(transferService).transferToHuman(eq(1L), eq("s1"), anyString());

        assertThat(loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null).decision())
                .isEqualTo(KfAiReplyLoop.ESCALATE_HUMAN);
        // 🔴 转人工没成 ⇒ **不许**告诉顾客「已转人工」（否则他在等一个不存在的人）
        verify(outboxMapper, never()).enqueue(anyLong(), anyString(), anyString(), anyString());
    }

    @Test
    @DisplayName("人工接待中 ⇒ AI 不生成、不转人工（issue #9432：让位依据是本地人工会话）")
    void staysSilentWhileHumanHandles() {
        when(agentSessionMapper.selectOne(any())).thenReturn(
                com.migao.admin.entity.AgentSession.builder().id("as-1").status("active").build());

        KfAiReplyLoop.Outcome outcome = loop.onCustomerMessage(1L, "s1", 1, "在吗", null);

        assertThat(outcome.decision()).isEqualTo(KfAiReplyLoop.HUMAN_HANDLING);
        assertThat(outcome.replied()).isFalse();
        verifyNoInteractions(replyClient);
        verify(transferService, never()).transferToHuman(anyLong(), anyString(), anyString());
    }

    /**
     * issue #9534（2026-12-03 生产现场）：这一跳跑在 **kf-scheduler 线程**里，调用方
     * {@code KfSyncWorker#replySafely} 已经不在租户上下文里（{@code ingest} 的 finally 清掉了）。
     *
     * <p>改前：{@code humanHandling} 的查询被多租户拦截器 fail-closed 抛
     * "Tenant context not initialized" ⇒ 整跳被 catch 吞成一行 ERROR ⇒ 顾客永远收不到回复。
     * 本用例的断言落在「mapper 被调用时上下文是什么」，而不是「某个方法被调过」。</p>
     */
    @Test
    @DisplayName("调度线程里没有租户上下文也要能跑通：查库时上下文已就位，出栈后不泄漏（issue #9534）")
    void worksWithoutPreSetTenantContext() {
        TenantContext.clear(); // 模拟 kf-scheduler 线程：进来时没有上下文
        givenSessionReady();
        givenDecision(KfAiReplyLoop.AI_REPLY);
        givenGenerated("亲，这款雪尼尔有货，您把窗户尺寸发我，我帮您算用量～", 1);
        when(agentSessionMapper.selectOne(any())).thenAnswer(invocation -> {
            assertThat(TenantContext.getTenantId())
                    .as("查 agent_sessions 时必须带租户上下文（否则拦截器抛错、整跳被吞）")
                    .isEqualTo(1L);
            return null;
        });

        KfAiReplyLoop.Outcome outcome = loop.onCustomerMessage(1L, "s1", 0, "这款雪尼尔多少钱", null);

        assertThat(outcome.replied()).as("上下文缺失时这一跳被吞 ⇒ 顾客侧纯沉默").isTrue();
        verify(outboxMapper).enqueue(eq(1L), eq("s1"), anyString(), anyString());
        assertThat(TenantContext.getTenantId()).as("不许把上下文漏给调度线程的后续任务").isNull();
    }
}
