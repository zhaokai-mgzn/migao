// case_ids: KF-021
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
    private KfTransferService service;

    @BeforeEach
    void setUp() {
        remoteMapper = mock(KfSessionRemoteMapper.class);
        channelMapper = mock(KfChannelMapper.class);
        sessionMapper = mock(SessionMapper.class);
        tokenService = mock(KfAccessTokenService.class);
        client = mock(WechatKfClient.class);
        agentSessionService = mock(AgentSessionService.class);
        service = new KfTransferService(remoteMapper, channelMapper, sessionMapper, tokenService,
                client, agentSessionService);
    }

    @Test
    @DisplayName("转人工只建本地会话，**不切企微状态**（issue #9432：state=2 会让 API 发消息被拒）")
    void transferOk() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).customerId("c1").channel("wechat_kf").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(agentSessionService.createSessionForHandoff(anyString(), anyString(), anyLong(), anyString()))
                .thenReturn(AgentSession.builder().id("a1").build());

        assertThat(service.transferToHuman(1L, "s1", "客户要人工")).isEqualTo("a1");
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
    @DisplayName("结束人工：trans(4) + closeSession；已关闭则幂等返回")
    void endHuman() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").build());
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
    @DisplayName("交还智能客服：该客服账号没有接待人员 ⇒ 明确报错（不静默失败）")
    void returnToAiFailsWhenNoServicer() {
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(2).build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.listServicers("tok", "wk")).thenReturn(java.util.List.of());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.returnToAi(1L, "s1"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("接待人员");

        verify(client, never()).transServiceState(anyString(), anyString(), anyString(), eq(3), anyString());
        verify(remoteMapper, never()).closeSession(anyString(), anyString());
    }
}
