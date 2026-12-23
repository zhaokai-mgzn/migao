// case_ids: KF-016
package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfOutbox;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfOutboxSenderTest {

    private KfOutboxMapper outboxMapper;
    private KfSessionRemoteMapper remoteMapper;
    private KfChannelMapper channelMapper;
    private KfAccessTokenService tokenService;
    private WechatKfClient client;
    private KfMediaStore mediaStore;
    private KfOutboxSender sender;

    @BeforeEach
    void setUp() {
        outboxMapper = mock(KfOutboxMapper.class);
        remoteMapper = mock(KfSessionRemoteMapper.class);
        channelMapper = mock(KfChannelMapper.class);
        tokenService = mock(KfAccessTokenService.class);
        client = mock(WechatKfClient.class);
        mediaStore = mock(KfMediaStore.class);
        sender = new KfOutboxSender(outboxMapper, remoteMapper, channelMapper, tokenService, client,
                mediaStore, new ObjectMapper(), 120);
    }

    @Test
    @DisplayName("图片消息：先上传临时素材取 media_id，再 send_msg(image)（issue #9628）")
    void sendsImage() {
        when(outboxMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of(
                KfOutbox.builder().id(11L).tenantId(1L).sessionId("s1").msgid("m3")
                        .parts("[{\"type\":\"image\",\"content\":\"out/a.jpg\"}]").build()));
        when(remoteMapper.selectBySessionId("s1"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(mediaStore.read(1L, "out/a.jpg")).thenReturn(new byte[]{1, 2, 3});
        when(client.uploadMedia(eq("tok"), eq("image"), eq("a.jpg"), eq("image/jpeg"), any(byte[].class)))
                .thenReturn("mid-1");
        when(client.sendImage("tok", "wk", "wm", "mid-1", "m3")).thenReturn("m3");

        assertThat(sender.sendOnce()).isEqualTo(1);

        verify(client).sendImage("tok", "wk", "wm", "mid-1", "m3");
        verify(outboxMapper).markAccepted(11L, "m3");
    }

    @Test
    @DisplayName("出站前把 Markdown 收敛成纯文本（顾客侧不渲染，issue #9412）")
    void sendsPlainText() {
        when(outboxMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of(
                KfOutbox.builder().id(10L).sessionId("s1").msgid("m2")
                        .parts("[{\"type\":\"text\",\"content\":\"**窗帘布帘**\\n\\n1. 奶油风（有货）\"}]").build()));
        when(remoteMapper.selectBySessionId("s1"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.sendText(eq("tok"), eq("wk"), eq("wm"), anyString(), eq("m2"))).thenReturn("sent-2");

        assertThat(sender.sendOnce()).isEqualTo(1);
        verify(client).sendText("tok", "wk", "wm", "窗帘布帘\n\n1. 奶油风（有货）", "m2");
    }

    @Test
    @DisplayName("claim → sendText → accepted（sent_msgid 回写）")
    void sendOk() {
        when(outboxMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of(
                KfOutbox.builder().id(9L).sessionId("s1").msgid("m1")
                        .parts("[{\"type\":\"text\",\"content\":\"hi\"}]").build()));
        when(remoteMapper.selectBySessionId("s1"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.sendText("tok", "wk", "wm", "hi", "m1")).thenReturn("sent-1");

        assertThat(sender.sendOnce()).isEqualTo(1);
        verify(outboxMapper).markAccepted(9L, "sent-1");
    }

    @Test
    @DisplayName("send_msg 失败 ⇒ failed + fail_type（不是静默）")
    void sendFailed() {
        when(outboxMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of(
                KfOutbox.builder().id(9L).sessionId("s1").msgid("m1")
                        .parts("[{\"type\":\"text\",\"content\":\"hi\"}]").build()));
        when(remoteMapper.selectBySessionId("s1"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(KfChannel.builder().corpId("corp").build());
        when(tokenService.token(any(KfChannel.class))).thenReturn("tok");
        when(client.sendText(anyString(), anyString(), anyString(), anyString(), anyString()))
                .thenThrow(new KfApiException(45015, "out of window"));

        assertThat(sender.sendOnce()).isZero();
        verify(outboxMapper).markFailed(9L, "failed", 45015);
    }

    @Test
    @DisplayName("凭证类失效（40001 Secret 被重置）⇒ 渠道 active→expired（issue #9578）")
    void credentialFailureExpiresChannel() {
        stubSingleOutbox("m1");
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(activeChannel());
        when(tokenService.token(any(KfChannel.class)))
                .thenThrow(new KfApiException(40001, "invalid credential"));

        assertThat(sender.sendOnce()).isZero();
        verify(channelMapper).markExpired("ch1", 1L);
        // 状态变更不替代失败归因：outbox 照旧落 failed + fail_type
        verify(outboxMapper).markFailed(9L, "failed", 40001);
    }

    @Test
    @DisplayName("误伤面：业务错 45009（接口频率超限）⇒ 渠道状态不动（issue #9578）")
    void businessErrorKeepsChannelActive() {
        stubSingleOutbox("m1");
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(activeChannel());
        when(tokenService.token(any(KfChannel.class)))
                .thenThrow(new KfApiException(45009, "api freq out of limit"));

        assertThat(sender.sendOnce()).isZero();
        verify(channelMapper, never()).markExpired(anyString(), anyLong());
        verify(outboxMapper).markFailed(9L, "failed", 45009);
    }

    @Test
    @DisplayName("幂等：同渠道两条 outbox 同时失效也只从 active 翻一次，不覆盖 revoked/unauthorized")
    void credentialFailureIsIdempotent() throws Exception {
        when(outboxMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of(
                outboxRow(9L, "m1"), outboxRow(10L, "m2")));
        when(remoteMapper.selectBySessionId("s1")).thenReturn(
                KfSessionRemote.builder().sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(activeChannel());
        when(tokenService.token(any(KfChannel.class)))
                .thenThrow(new KfApiException(42001, "access_token expired"));
        // 第一次真的翻了（1 行）；第二次条件已不满足（0 行）—— 调用方不需要、也不许再写别的状态
        when(channelMapper.markExpired("ch1", 1L)).thenReturn(1, 0);

        assertThat(sender.sendOnce()).isZero();

        verify(channelMapper, times(2)).markExpired("ch1", 1L);
        verify(outboxMapper, times(2)).markFailed(anyLong(), eq("failed"), eq(42001));

        // 幂等的真正落点是 SQL 谓词（mock 掉 mapper 时断言不到它）⇒ 直接读注解
        Method m = KfChannelMapper.class.getMethod("markExpired", String.class, Long.class);
        String sql = String.join(" ", m.getAnnotation(Update.class).value());
        assertThat(sql)
                .as("只允许 active → expired；覆盖 revoked/unauthorized 会把人工结论改掉")
                .contains("status = 'expired'")
                .contains("status = 'active'")
                .contains("id = #{id}")
                .contains("tenant_id = #{tenantId}");
        assertThat(m.getAnnotation(InterceptorIgnore.class).tenantLine())
                .as("调度线程没有 TenantContext ⇒ 必须显式 @InterceptorIgnore")
                .isEqualTo("true");
    }

    @Test
    @DisplayName("expired 写失败不影响发送失败归因（outbox 照旧 failed + fail_type）")
    void stateWriteFailureDoesNotEatOutboxAttribution() {
        stubSingleOutbox("m1");
        when(channelMapper.selectByOpenKfid("wk")).thenReturn(activeChannel());
        when(tokenService.token(any(KfChannel.class)))
                .thenThrow(new KfApiException(40001, "invalid credential"));
        when(channelMapper.markExpired("ch1", 1L)).thenThrow(new IllegalStateException("db down"));

        assertThat(sender.sendOnce()).isZero();
        verify(outboxMapper).markFailed(9L, "failed", 40001);
    }

    private static KfChannel activeChannel() {
        return KfChannel.builder().id("ch1").tenantId(1L).corpId("corp").openKfid("wk")
                .status(KfChannel.STATUS_ACTIVE).build();
    }

    private static KfOutbox outboxRow(long id, String msgid) {
        return KfOutbox.builder().id(id).sessionId("s1").msgid(msgid)
                .parts("[{\"type\":\"text\",\"content\":\"hi\"}]").build();
    }

    private void stubSingleOutbox(String msgid) {
        when(outboxMapper.claimDue(any(), anyInt(), anyString())).thenReturn(List.of(outboxRow(9L, msgid)));
        when(remoteMapper.selectBySessionId("s1")).thenReturn(
                KfSessionRemote.builder().sessionId("s1").openKfid("wk").externalUserid("wm").build());
    }
}
