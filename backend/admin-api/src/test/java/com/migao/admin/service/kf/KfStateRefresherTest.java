// case_ids: KF-043
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 企微真实会话状态探测（issue #9494）。
 *
 * <p>为什么它必须单独判：`kf_session_remote.state` 只在建段/结束时被写，而企微侧
 * 「顾客进池(2)」「接待人员接管(3)」**没有回调**。探测不生效时，
 * 界面会拿旧值骗人（以为能发），池中自动拉回也永远不触发。</p>
 */
class KfStateRefresherTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private KfSessionRemoteMapper remoteMapper;
    private KfChannelMapper channelMapper;
    private KfAccessTokenService tokenService;
    private WechatKfClient client;
    private KfStateRefresher refresher;

    @BeforeEach
    void setUp() {
        remoteMapper = mock(KfSessionRemoteMapper.class);
        channelMapper = mock(KfChannelMapper.class);
        tokenService = mock(KfAccessTokenService.class);
        client = mock(WechatKfClient.class);
        refresher = new KfStateRefresher(remoteMapper, channelMapper, tokenService, client);
    }

    private KfSessionRemote remote(int localState) {
        return KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").state(localState).build();
    }

    private void tokenReady() {
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().openKfid("wk").build());
        when(tokenService.token(org.mockito.ArgumentMatchers.any())).thenReturn("tok");
    }

    @Test
    @DisplayName("企微说 3、本地说 1 ⇒ 返回 3 并回写本地（界面才会拦住）")
    void refreshesChangedState() throws Exception {
        tokenReady();
        when(client.getServiceState("tok", "wk", "wm"))
                .thenReturn(mapper.readTree("{\"errcode\":0,\"service_state\":3}"));

        assertThat(refresher.refresh(remote(1))).isEqualTo(3);
        verify(remoteMapper).updateState("s1", 3);
    }

    @Test
    @DisplayName("状态没变 ⇒ 不写库（别把 5 秒轮询放大成写压力）")
    void noWriteWhenUnchanged() throws Exception {
        tokenReady();
        when(client.getServiceState("tok", "wk", "wm"))
                .thenReturn(mapper.readTree("{\"errcode\":0,\"service_state\":1}"));

        assertThat(refresher.refresh(remote(1))).isEqualTo(1);
        verify(remoteMapper, never()).updateState(anyString(), anyInt());
    }

    @Test
    @DisplayName("探测报错 ⇒ fail-open 回落到本地旧值（探测是增强，不能把坐席挡死）")
    void failsOpenOnProbeError() {
        tokenReady();
        when(client.getServiceState("tok", "wk", "wm"))
                .thenThrow(new KfApiException(95018, "send msg session status invalid"));

        assertThat(refresher.refresh(remote(2))).isEqualTo(2);
        verify(remoteMapper, never()).updateState(anyString(), anyInt());
    }

    @Test
    @DisplayName("没有渠道 / 没有 token ⇒ 不打企微，直接用本地值")
    void skipsWithoutChannel() {
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(null);

        assertThat(refresher.refresh(remote(0))).isZero();
        verify(client, never()).getServiceState(anyString(), anyString(), anyString());
    }
}
