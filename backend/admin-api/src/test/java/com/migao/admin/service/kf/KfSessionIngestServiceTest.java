// case_ids: KF-009, KF-043, KF-053
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfSessionIngestServiceTest {

    private com.migao.admin.service.kf.KfTransferService transferService;

    private final ObjectMapper mapper = new ObjectMapper();
    private SessionMapper sessionMapper;
    private SessionMessageMapper messageMapper;
    private KfSessionRemoteMapper remoteMapper;
    private KfSendBudgetMapper budgetMapper;
    private AgentSessionMapper agentSessionMapper;
    private AgentMessageMapper agentMessageMapper;
    private KfStateRefresher stateRefresher;
    private KfSessionIngestService service;

    @BeforeEach
    void setUp() {
        sessionMapper = mock(SessionMapper.class);
        messageMapper = mock(SessionMessageMapper.class);
        remoteMapper = mock(KfSessionRemoteMapper.class);
        budgetMapper = mock(KfSendBudgetMapper.class);
        agentSessionMapper = mock(AgentSessionMapper.class);
        agentMessageMapper = mock(AgentMessageMapper.class);
        transferService = mock(com.migao.admin.service.kf.KfTransferService.class);
        stateRefresher = mock(KfStateRefresher.class);
        // 默认：探测回落到本地列（等价于「企微不可达」），让存量用例语义不变
        when(stateRefresher.refresh(any(KfSessionRemote.class))).thenAnswer(inv -> {
            KfSessionRemote r = inv.getArgument(0);
            return r.getState() == null ? 0 : r.getState();
        });
        service = new KfSessionIngestService(sessionMapper, messageMapper, remoteMapper, budgetMapper,
                agentSessionMapper, agentMessageMapper, transferService, stateRefresher);
    }

    @Test
    @DisplayName("首条客户消息 ⇒ 建 sessions + 当前段 + session_messages")
    void firstMessageCreatesSession() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(null);
        when(remoteMapper.insertIgnore(anyString(), anyLong(), anyString(), anyString())).thenReturn(1);

        KfSessionIngestService.Ingested ok = service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"text","text":{"content":"你好"}}
                """));

        assertThat(ok).isNotNull();
        assertThat(ok.text()).isEqualTo("你好");
        assertThat(ok.externalUserid()).isEqualTo("wm");
        assertThat(ok.state()).isZero();
        ArgumentCaptor<Session> session = ArgumentCaptor.forClass(Session.class);
        verify(sessionMapper).insert(session.capture());
        assertThat(session.getValue().getChannel()).isEqualTo("wechat_kf");
        assertThat(session.getValue().getTenantId()).isEqualTo(1L);

        ArgumentCaptor<SessionMessage> msg = ArgumentCaptor.forClass(SessionMessage.class);
        verify(messageMapper).insert(msg.capture());
        assertThat(msg.getValue().getExternalMsgId()).isEqualTo("m1");
        assertThat(msg.getValue().getContent()).isEqualTo("你好");
        assertThat(msg.getValue().getRole()).isEqualTo("user");
        verify(remoteMapper).touch(session.getValue().getId());
        // 客户新消息 ⇒ 预算窗口重置（窗口起点 = 客户最后一条消息，issue #9302）
        verify(budgetMapper).resetWindow(session.getValue().getId(), 1L);
    }

    @Test
    @DisplayName("重复 msgid ⇒ 幂等返回 false，不重复落库")
    void duplicateMessage() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").build());
        when(messageMapper.insert(any(SessionMessage.class))).thenThrow(new DuplicateKeyException("dup"));

        KfSessionIngestService.Ingested ok = service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"text","text":{"content":"你好"}}
                """));

        assertThat(ok).isNull();
        verify(sessionMapper, never()).insert(any(Session.class));
        // 重放不得白送 5 条额度
        verify(budgetMapper, never()).resetWindow(anyString(), anyLong());
    }

    @Test
    @DisplayName("非客户消息（origin=5）⇒ 忽略")
    void ignoresServicerEcho() throws Exception {
        KfSessionIngestService.Ingested ok = service.ingest(1L, "wk", mapper.readTree("""
                {"origin":5,"msgid":"m1","external_userid":"wm","msgtype":"text"}
                """));
        assertThat(ok).isNull();
        verify(messageMapper, never()).insert(any(SessionMessage.class));
        verify(budgetMapper, never()).resetWindow(anyString(), anyLong());
    }

    @Test
    @DisplayName("转人工后顾客的新消息要镜像进人工会话（issue #9424：工作台读的是 agent_messages）")
    void mirrorsCustomerMessageIntoHumanSession() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").build());
        when(agentSessionMapper.selectOne(any())).thenReturn(
                AgentSession.builder().id("as-1").tenantId(1L).aiSessionId("s1").status("active").build());

        service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m2","external_userid":"wm","msgtype":"text","text":{"content":"我选择1"}}
                """));

        ArgumentCaptor<com.migao.admin.entity.AgentMessage> cap =
                ArgumentCaptor.forClass(com.migao.admin.entity.AgentMessage.class);
        verify(agentMessageMapper).insert(cap.capture());
        assertThat(cap.getValue().getSessionId()).isEqualTo("as-1");
        assertThat(cap.getValue().getSenderType()).isEqualTo("customer");
        assertThat(cap.getValue().getContent()).isEqualTo("我选择1");
    }

    @Test
    @DisplayName("没有在接待中的人工会话 ⇒ 不镜像（副本没人读，还会让 messageCount 虚高）")
    void doesNotMirrorWithoutHumanSession() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").build());
        when(agentSessionMapper.selectOne(any())).thenReturn(null);

        service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m3","external_userid":"wm","msgtype":"text","text":{"content":"在吗"}}
                """));

        verify(agentMessageMapper, never()).insert(any(com.migao.admin.entity.AgentMessage.class));
    }

    @Test
    @DisplayName("顾客在企微待接入池(2) ⇒ 自动结束本段（顾客下一条消息才能回到 AI 可接的状态）")
    void pooledSessionIsRecoveredAutomatically() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(
                KfSessionRemote.builder().sessionId("s1").state(2).build());

        KfSessionIngestService.Ingested ok = service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m2","external_userid":"wm","msgtype":"text","text":{"content":"转人工"}}
                """));

        assertThat(ok).isNotNull();
        assertThat(ok.state()).isEqualTo(2);
        verify(transferService).returnToAi(1L, "s1");
    }

    @Test
    @DisplayName("本地列说 0、企微说 2 ⇒ 仍要触发拉回（issue #9494：状态列不会自己更新）")
    void pooledDetectedFromWecomNotLocalColumn() throws Exception {
        KfSessionRemote remote = KfSessionRemote.builder().sessionId("s1").state(0).build();
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(remote);
        // 关键：本地列 = 0（改前读它 ⇒ 永远不拉回），企微真实状态 = 2
        when(stateRefresher.refresh(remote)).thenReturn(2);

        KfSessionIngestService.Ingested ok = service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m5","external_userid":"wm","msgtype":"text","text":{"content":"转人工"}}
                """));

        assertThat(ok).isNotNull();
        assertThat(ok.state()).isEqualTo(2);
        verify(transferService).returnToAi(1L, "s1");
    }

    @Test
    @DisplayName("拉回失败不许打死同步：消息照收，异常只记日志（消息优先）")
    void poolRecoveryFailureDoesNotBreakIngest() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(
                KfSessionRemote.builder().sessionId("s1").state(2).build());
        when(transferService.returnToAi(1L, "s1"))
                .thenThrow(new IllegalStateException("该客服账号在企微侧没有接待人员"));

        KfSessionIngestService.Ingested ok = service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m3","external_userid":"wm","msgtype":"text","text":{"content":"在吗"}}
                """));

        assertThat(ok).isNotNull();
        assertThat(ok.text()).isEqualTo("在吗");
        verify(messageMapper).insert(any(SessionMessage.class));
    }

    @Test
    @DisplayName("状态 1（智能助手接待）⇒ 不触发拉回（这是正常工作状态）")
    void aiServingSessionIsNotRecovered() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(
                KfSessionRemote.builder().sessionId("s1").state(1).build());

        service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"m4","external_userid":"wm","msgtype":"text","text":{"content":"你好"}}
                """));

        verify(transferService, never()).returnToAi(anyLong(), anyString());
    }

    @Test
    @DisplayName("语音带转写文本 ⇒ 正文用转写、metadata.asr=true（issue #9558）")
    void voiceMessageUsesAsrText() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(null);
        when(remoteMapper.insertIgnore(anyString(), anyLong(), anyString(), anyString())).thenReturn(1);

        service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"v1","external_userid":"wm","msgtype":"voice",
                 "voice":{"media_id":"mid-1"}}
                """), "我想订一套客厅窗帘");

        ArgumentCaptor<SessionMessage> saved = ArgumentCaptor.forClass(SessionMessage.class);
        verify(messageMapper).insert(saved.capture());
        assertThat(saved.getValue().getContent()).isEqualTo("我想订一套客厅窗帘");
        assertThat((java.util.Map<String, Object>) saved.getValue().getMetadata())
                .containsEntry("asr", true);
    }

    @Test
    @DisplayName("语音没有转写（ASR 不可用）⇒ 如实退回「[语音]」，不编造内容")
    void voiceMessageFallsBackToPlaceholder() throws Exception {
        when(remoteMapper.selectCurrent(1L, "wk", "wm")).thenReturn(null);
        when(remoteMapper.insertIgnore(anyString(), anyLong(), anyString(), anyString())).thenReturn(1);

        service.ingest(1L, "wk", mapper.readTree("""
                {"origin":3,"msgid":"v2","external_userid":"wm","msgtype":"voice",
                 "voice":{"media_id":"mid-2"}}
                """), null);

        ArgumentCaptor<SessionMessage> saved = ArgumentCaptor.forClass(SessionMessage.class);
        verify(messageMapper).insert(saved.capture());
        assertThat(saved.getValue().getContent()).isEqualTo("[语音]");
        assertThat((java.util.Map<String, Object>) saved.getValue().getMetadata())
                .doesNotContainKey("asr");
    }
}
