// case_ids: KF-021, KF-050, KF-052
package com.migao.admin.service.kf;

import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Session;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMapper;
import com.migao.admin.service.AgentSessionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfTransferServiceTest {

    private KfSessionRemoteMapper remoteMapper;
    private KfChannelMapper channelMapper;
    private SessionMapper sessionMapper;
    private KfAccessTokenService tokenService;
    private WechatKfClient client;
    private AgentSessionService agentSessionService;
    private KfAutoAssignService kfAutoAssignService;
    private KfTransferService service;

    @BeforeEach
    void setUp() {
        remoteMapper = mock(KfSessionRemoteMapper.class);
        channelMapper = mock(KfChannelMapper.class);
        sessionMapper = mock(SessionMapper.class);
        tokenService = mock(KfAccessTokenService.class);
        client = mock(WechatKfClient.class);
        agentSessionService = mock(AgentSessionService.class);
        kfAutoAssignService = mock(KfAutoAssignService.class);
        service = new KfTransferService(remoteMapper, channelMapper, sessionMapper, tokenService,
                client, agentSessionService, kfAutoAssignService);
    }

    @Test
    @DisplayName("转人工只建本地会话，**不切企微状态**（issue #9432：state=2 会让 API 发消息被拒）")
    void transferOk() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(1).build());
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).customerId("c1").channel("wechat_kf").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(agentSessionService.createSessionForHandoff(anyString(), anyString(), anyLong(), anyString()))
                .thenReturn(AgentSession.builder().id("a1").build());

        assertThat(service.transferToHuman(1L, "s1", "客户要人工")).isEqualTo("a1");
        // issue #9604：建出 waiting 会话后要跑「按负载分配在线坐席 + 站内信」（fail-soft 在那一侧）
        verify(kfAutoAssignService).assignToOnlineSeat(
                org.mockito.ArgumentMatchers.argThat(s -> s != null && "a1".equals(s.getId())));
        // 🔴 改前这里会 trans(2) + updateState(2) ⇒ 之后所有出站被企微拒收
        verify(client, never()).transServiceState(anyString(), anyString(), anyString(), eq(2));
        verify(remoteMapper, never()).updateState(anyString(), anyInt());
    }

    @Test
    @DisplayName("建人工会话失败 ⇒ 原样抛出，不吞异常")
    void transferSurfacesCreateFailure() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        when(agentSessionService.createSessionForHandoff(anyString(), any(), anyLong(), anyString()))
                .thenThrow(new IllegalStateException("库挂了"));

        assertThatThrownBy(() -> service.transferToHuman(1L, "s1", "x"))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("接管只允许 0/1；state=2/3/4 ⇒ 拒绝，不建一个发不出消息的人工会话")
    void transferRejectsNonAiState() {
        for (int state : new int[]{2, 3, 4}) {
            when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                    .sessionId("s1").openKfid("wk").externalUserid("wm").state(state).build());
            assertThatThrownBy(() -> service.transferToHuman(1L, "s1", "x"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("state=" + state);
        }
        verify(agentSessionService, never())
                .createSessionForHandoff(anyString(), any(), anyLong(), anyString());
    }

    @Test
    @DisplayName("结束人工：trans(4) + closeSession；已关闭则幂等返回")
    void endHuman() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(3).build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");

        service.endHumanSession(1L, "s1", "human_end");
        verify(client).transServiceState("tok", "wk", "wm", 4);
        verify(remoteMapper).closeSession("s1", "human_end");

        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").closedAt(java.time.OffsetDateTime.now()).build());
        service.endHumanSession(1L, "s1", "human_end");
        verify(client, times(1)).transServiceState(anyString(), anyString(), anyString(), anyInt());
    }

    @Test
    @DisplayName("直接结束只允许 state=3；state=2 不得发 2→4（#9553：95016）")
    void endHumanRejectsPool() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(2).build());

        assertThatThrownBy(() -> service.endHumanSession(1L, "s1", "human_end"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("state=2");
        verify(client, never()).transServiceState(anyString(), anyString(), anyString(), anyInt());
        verify(remoteMapper, never()).closeSession(anyString(), anyString());
    }

    @Test
    @DisplayName("交还智能客服：state=2（待接入池）⇒ 先 trans(3) 再 trans(4) + 关段（唯一合法变迁链）")
    void returnToAiFromPool() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(2).build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        // 库里没有 servicer_userid ⇒ 回落到该客服账号的接待人员列表（issue #9455）
        when(client.listServicers("tok", "wk")).thenReturn(java.util.List.of("zhangsan"));

        java.util.Map<String, Object> out = service.returnToAi(1L, "s1");

        org.mockito.InOrder inOrder = org.mockito.Mockito.inOrder(client);
        inOrder.verify(client).transServiceState("tok", "wk", "wm", 3, "zhangsan");
        inOrder.verify(client).transServiceState("tok", "wk", "wm", 4);
        verify(remoteMapper).closeSession("s1", "return_to_ai");
        assertThat(out.get("needNewMessage")).isEqualTo(true);
    }

    @Test
    @DisplayName("交还智能客服：state=3（人工接待）⇒ 直接 trans(4)")
    void returnToAiFromHuman() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(3).build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");

        service.returnToAi(1L, "s1");

        verify(client, never()).transServiceState(anyString(), anyString(), anyString(), eq(3));
        verify(client).transServiceState("tok", "wk", "wm", 4);
        verify(remoteMapper).closeSession("s1", "return_to_ai");
    }

    @Test
    @DisplayName("交还智能客服：state=1 ⇒ 幂等，不打企微、不关段")
    void returnToAiIsIdempotent() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(1).build());

        service.returnToAi(1L, "s1");

        verify(client, never()).transServiceState(anyString(), anyString(), anyString(), anyInt());
        verify(remoteMapper, never()).closeSession(anyString(), anyString());
    }

    @Test
    @DisplayName("交还智能客服：会话自己有 servicer_userid ⇒ 直接用它，**不**再问企微列表（一级真值）")
    void returnToAiPrefersSessionServicer() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(2)
                .servicerUserid("lisi").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");

        service.returnToAi(1L, "s1");

        verify(client).transServiceState("tok", "wk", "wm", 3, "lisi");
        verify(client, never()).listServicers(anyString(), anyString());
    }

    @Test
    @DisplayName("池中会话且账号无接待人员 ⇒ 不再直接抛错，改试 2→4 结束本段（issue #9549）")
    void returnToAiWithoutServicerFallsBackToDirectEnd() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(2).build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.listServicers("tok", "wk")).thenReturn(java.util.List.of());

        java.util.Map<String, Object> out = service.returnToAi(1L, "s1");

        // 2→3 缺接待人员 ⇒ 不许假装切过人工（那会 95014）
        verify(client, never()).transServiceState(anyString(), anyString(), anyString(), eq(3), anyString());
        org.assertj.core.api.Assertions.assertThat(String.valueOf(out.get("steps")))
                .as("唯一的出口是直连 2→4；拿不到接待人员时也必须给读数")
                .contains("trans:2->4");
        verify(remoteMapper).closeSession(eq("s1"), eq("return_to_ai_direct"));
    }


    @Test
    @DisplayName("2→4 也被企微拒绝 ⇒ 报错里点名「去企微加接待人员」（不吞成黑盒）")
    void pooledSessionEndFailureNamesTheFix() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").tenantId(1L).openKfid("wk").externalUserid("wm").state(2).build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.listServicers("tok", "wk")).thenReturn(List.of());
        when(client.transServiceState("tok", "wk", "wm", 4))
                .thenThrow(new KfApiException(95018, "send msg session status invalid"));

        assertThatThrownBy(() -> service.returnToAi(1L, "s1"))
                .hasMessageContaining("接待人员")
                .hasMessageContaining("95018");
        verify(remoteMapper, never()).closeSession(anyString(), anyString());
    }

    @Test
    @DisplayName("企微侧已结束(4)但本地段没关 ⇒ 不再打企微，直接补关本地段（issue #9556）")
    void returnToAiClosesLocallyWhenRemoteAlreadyEnded() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").tenantId(1L).openKfid("wk").externalUserid("wm").state(4).build());

        java.util.Map<String, Object> out = service.returnToAi(1L, "s1");

        org.mockito.Mockito.verifyNoInteractions(client);
        verify(remoteMapper).closeSession("s1", "return_to_ai");
        org.assertj.core.api.Assertions.assertThat(out.get("needNewMessage")).isEqualTo(true);
        org.assertj.core.api.Assertions.assertThat(String.valueOf(out.get("steps")))
                .contains("already-ended:closeSession");
    }
}
