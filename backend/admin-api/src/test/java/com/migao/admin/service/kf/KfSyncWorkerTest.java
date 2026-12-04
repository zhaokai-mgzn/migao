// case_ids: KF-010, KF-028
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfSyncCursor;
import com.migao.admin.entity.TenantAiConfig;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSyncCursorMapper;
import com.migao.admin.mapper.TenantAiConfigMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfSyncWorkerTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private KfSyncCursorMapper cursorMapper;
    private KfChannelMapper channelMapper;
    private KfAccessTokenService tokenService;
    private WechatKfClient client;
    private KfSessionIngestService ingestService;
    private KfOutboxMapper outboxMapper;
    private KfMediaService mediaService;
    private KfAiReplyLoop replyLoop;
    private KfVoiceAsrService voiceAsr;
    private TenantAiConfigMapper tenantAiConfigMapper;
    private KfSyncWorker worker;

    @BeforeEach
    void setUp() {
        cursorMapper = mock(KfSyncCursorMapper.class);
        channelMapper = mock(KfChannelMapper.class);
        tokenService = mock(KfAccessTokenService.class);
        client = mock(WechatKfClient.class);
        ingestService = mock(KfSessionIngestService.class);
        outboxMapper = mock(KfOutboxMapper.class);
        mediaService = mock(KfMediaService.class);
        replyLoop = mock(KfAiReplyLoop.class);
        voiceAsr = mock(KfVoiceAsrService.class);
        tenantAiConfigMapper = mock(TenantAiConfigMapper.class);
        worker = new KfSyncWorker(cursorMapper, channelMapper, tokenService, client, ingestService,
                outboxMapper, mediaService, replyLoop, voiceAsr, tenantAiConfigMapper, 300);
    }

    @Test
    @DisplayName("poll() 先给所有 active 渠道置脏再领 —— 没有回调也能拉到消息（issue #9409）")
    void pollMarksActiveDirtyBeforeClaiming() {
        when(cursorMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of());

        worker.poll();

        InOrder inOrder = inOrder(cursorMapper);
        inOrder.verify(cursorMapper).markAllActiveDirty();
        inOrder.verify(cursorMapper).claimDue(any(), anyInt(), anyString());
    }

    @Test
    @DisplayName("心跳置脏失败不打死本轮同步：claimDue 仍然被调（issue #9409）")
    void pollSurvivesSweepFailure() {
        when(cursorMapper.markAllActiveDirty()).thenThrow(new IllegalStateException("boom"));
        when(cursorMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of());

        worker.poll();

        verify(cursorMapper).claimDue(any(), anyInt(), anyString());
    }

    @Test
    @DisplayName("claim → sync → ingest → 推进 cursor 并清 dirty")
    void syncOk() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        JsonNode resp = mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"text","text":{"content":"hi"}}]}
                """);
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(resp);

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(ingestService).ingest(eq(1L), eq("wk"), any(JsonNode.class), any());
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    @Test
    @DisplayName("新消息落库 ⇒ 触发 AI_REPLY 一跳（session/正文/状态全来自 ingest，issue #9302）")
    void triggersAiReplyLoopForNewMessage() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"text","text":{"content":"多少钱"}}]}
                """));
        when(ingestService.ingest(eq(1L), eq("wk"), any(JsonNode.class), any()))
                .thenReturn(new KfSessionIngestService.Ingested("s1", "多少钱", 0, "wm"));

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(replyLoop).onCustomerMessage(1L, "s1", 0, "多少钱", "wm");
    }

    @Test
    @DisplayName("重复消息（ingest 返回 null）⇒ 不触发 AI_REPLY 一跳（同一条消息不重复打扰客户）")
    void skipsAiReplyLoopForDuplicateMessage() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"text","text":{"content":"多少钱"}}]}
                """));
        when(ingestService.ingest(eq(1L), eq("wk"), any(JsonNode.class), any())).thenReturn(null);

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(replyLoop, never()).onCustomerMessage(anyLong(), anyString(), anyInt(), anyString(), any());
    }

    @Test
    @DisplayName("AI_REPLY 一跳抛错 ⇒ 消息不回滚、游标照常前进（消息优先）")
    void replyLoopFailureDoesNotBlockSync() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"text","text":{"content":"多少钱"}}]}
                """));
        when(ingestService.ingest(eq(1L), eq("wk"), any(JsonNode.class), any()))
                .thenReturn(new KfSessionIngestService.Ingested("s1", "多少钱", 0, "wm"));
        doThrow(new IllegalStateException("回复一跳内部异常"))
                .when(replyLoop).onCustomerMessage(1L, "s1", 0, "多少钱", "wm");

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    @Test
    @DisplayName("图片消息落库后归档媒体（issue #9200）")
    void archivesMediaAfterIngest() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"image","image":{"media_id":"mid-1"}}]}
                """));
        when(ingestService.ingest(eq(1L), eq("wk"), any(JsonNode.class), any()))
                .thenReturn(new KfSessionIngestService.Ingested("s1", "hi", 0, "wm"));

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(mediaService).archiveInbound(1L, "wk", "mid-1", "tok");
    }

    @Test
    @DisplayName("媒体归档失败 ⇒ 消息不回滚、游标照常前进（消息优先）")
    void mediaFailureDoesNotBlockSync() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"origin":3,"msgid":"m1","external_userid":"wm","msgtype":"file","file":{"media_id":"mid-2"}}]}
                """));
        when(ingestService.ingest(eq(1L), eq("wk"), any(JsonNode.class), any()))
                .thenReturn(new KfSessionIngestService.Ingested("s1", "hi", 0, "wm"));
        doThrow(new KfMediaException("媒体下载失败"))
                .when(mediaService).archiveInbound(1L, "wk", "mid-2", "tok");

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    @Test
    @DisplayName("has_more=1 且空列表 ⇒ 用 next_cursor 继续，不死循环")
    void emptyListWithMoreAdvances() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100))
                .thenReturn(mapper.readTree("{\"has_more\":1,\"next_cursor\":\"c1\",\"msg_list\":[]}"));
        when(client.syncMsg("tok", "wk", "c1", null, 100))
                .thenReturn(mapper.readTree("{\"has_more\":0,\"next_cursor\":\"c2\",\"msg_list\":[]}"));

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(client, times(2)).syncMsg(anyString(), anyString(), anyString(), any(), anyInt());
        verify(cursorMapper).clearDirty(1L, "wk", "c2");
    }

    @Test
    @DisplayName("接口异常 ⇒ 只释放 claim，不推进 cursor")
    void apiErrorKeepsDirty() {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg(anyString(), anyString(), anyString(), any(), anyInt()))
                .thenThrow(new KfApiException(42001, "access_token expired"));

        assertThat(worker.syncOnce()).isZero();
        verify(cursorMapper).releaseClaim(eq(1L), eq("wk"), anyString());
        verify(cursorMapper, never()).clearDirty(anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("msg_send_fail 事件 ⇒ 按 sent_msgid 回写 outbox")
    void msgSendFailEvent() throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree("""
                {"has_more":0,"next_cursor":"c1","msg_list":[
                  {"msgtype":"event","event_type":"msg_send_fail","fail_msgid":"sent-1","fail_type":6}]}
                """));

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(outboxMapper).markFailedBySentMsgid("sent-1", 6);
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    /** 单条事件消息的公共桩：一个 dirty 游标 + 渠道 + token + 一轮 sync_msg 返回给定事件。 */
    private void stubEventRound(String eventJson) throws Exception {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk"))
                .thenReturn(KfChannel.builder().tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.syncMsg("tok", "wk", "c0", null, 100)).thenReturn(mapper.readTree(
                "{\"has_more\":0,\"next_cursor\":\"c1\",\"msg_list\":[" + eventJson + "]}"));
    }

    @Test
    @DisplayName("enter_session 事件 ⇒ 取该租户 greetingTemplate 发一次欢迎语（issue #9374）")
    void sendsWelcomeOnEnterSession() throws Exception {
        stubEventRound("""
                {"msgtype":"event","event_type":"enter_session","welcome_code":"wc-1","external_userid":"wm"}""");
        when(tenantAiConfigMapper.selectOne(any()))
                .thenReturn(TenantAiConfig.builder().tenantId(1L).greetingTemplate("欢迎光临，需要什么布？").build());

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(client).sendWelcome("tok", "wk", "wc-1", "欢迎光临，需要什么布？");
        // 事件不是顾客消息：不得走 ingest / AI_REPLY 一跳
        verify(ingestService, never()).ingest(anyLong(), anyString(), any(JsonNode.class), any());
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    @Test
    @DisplayName("enter_session 事件 ⇒ 租户没配欢迎语时用默认「智能客服」文案")
    void welcomeFallsBackToDefaultGreeting() throws Exception {
        stubEventRound("""
                {"msgtype":"event","event_type":"enter_session","welcome_code":"wc-1"}""");
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(null);

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(client).sendWelcome("tok", "wk", "wc-1", "您好，我是智能客服，有什么可以帮您？");
    }

    @Test
    @DisplayName("enter_session 缺 welcome_code ⇒ 不发欢迎语，sync 轮照常推进")
    void skipsWelcomeWhenCodeMissing() throws Exception {
        stubEventRound("""
                {"msgtype":"event","event_type":"enter_session","welcome_code":""}""");

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(client, never()).sendWelcome(anyString(), anyString(), anyString(), anyString());
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    @Test
    @DisplayName("欢迎语发送失败 ⇒ 只记日志，游标照常前进（code 一次性，不重试）")
    void welcomeFailureDoesNotBlockSync() throws Exception {
        stubEventRound("""
                {"msgtype":"event","event_type":"enter_session","welcome_code":"wc-1"}""");
        when(tenantAiConfigMapper.selectOne(any())).thenReturn(null);
        doThrow(new KfApiException(42001, "welcome_code expired"))
                .when(client).sendWelcome(anyString(), anyString(), anyString(), anyString());

        assertThat(worker.syncOnce()).isEqualTo(1);
        verify(cursorMapper).clearDirty(1L, "wk", "c1");
    }

    @Test
    @DisplayName("凭证类失效（40001）取 token 失败 ⇒ 渠道 expired，且不推进游标（issue #9578）")
    void credentialFailureExpiresChannel() {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(
                KfChannel.builder().id("ch1").tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class)))
                .thenThrow(new KfApiException(40001, "invalid credential"));

        assertThat(worker.syncOnce()).isZero();
        verify(channelMapper).markExpired("ch1", 1L);
        // 失败游标不得当成功推进：释放 claim、保留 dirty、不调 sync_msg
        verify(cursorMapper).releaseClaim(eq(1L), eq("wk"), anyString());
        verify(cursorMapper, never()).clearDirty(anyLong(), anyString(), anyString());
        verify(client, never()).syncMsg(anyString(), anyString(), anyString(), any(), anyInt());
    }

    @Test
    @DisplayName("误伤面：取 token 返回业务错 45009 ⇒ 状态不动，游标同样保留（issue #9578）")
    void businessErrorKeepsChannelActive() {
        when(cursorMapper.claimDue(any(), anyInt(), anyString()))
                .thenReturn(List.of(KfSyncCursor.builder().tenantId(1L).openKfid("wk").cursor("c0").build()));
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(
                KfChannel.builder().id("ch1").tenantId(1L).openKfid("wk").corpId("corp").build());
        when(tokenService.token(any(KfChannel.class)))
                .thenThrow(new KfApiException(45009, "api freq out of limit"));

        assertThat(worker.syncOnce()).isZero();
        verify(channelMapper, never()).markExpired(anyString(), anyLong());
        verify(cursorMapper).releaseClaim(eq(1L), eq("wk"), anyString());
    }
}
