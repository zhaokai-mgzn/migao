// case_ids: KF-030
package com.migao.admin.service.kf;

import com.migao.admin.entity.KfChannel;
import com.migao.admin.mapper.KfChannelMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 渠道凭证低频复核（issue #9578）：`active` 渠道拿 token 凭证类失败 ⇒ `expired`。
 *
 * <p>判据面 = 「渠道状态生命周期」这一族（{@code kf.yml} 的 KF-030：接入自检 / 状态回写）：
 * 过期是同一状态机的第三个写入方（`active` → `expired`），回写 `active` 仍由现有 verify 负责。</p>
 *
 * <p>三条误伤面同样钉住：业务错（45009）/ 网络错 / 单条失败 —— 都不许把渠道标成过期，
 * 也不许让一个坏渠道挡住其它渠道的复核。</p>
 */
class KfChannelHealthCheckTest {

    private KfChannelMapper channelMapper;
    private KfAccessTokenService tokenService;
    private KfChannelHealthCheck healthCheck;

    @BeforeEach
    void setUp() {
        channelMapper = mock(KfChannelMapper.class);
        tokenService = mock(KfAccessTokenService.class);
        healthCheck = new KfChannelHealthCheck(channelMapper, tokenService);
    }

    private static KfChannel activeChannel(String id) {
        return KfChannel.builder().id(id).tenantId(1L).corpId("corp-" + id).openKfid("wk-" + id)
                .status(KfChannel.STATUS_ACTIVE).build();
    }

    @Test
    @DisplayName("凭证类失效（40001 Secret 被重置）⇒ active→expired（issue #9578）")
    void recheckExpiresChannelOnCredentialFailure() {
        KfChannel channel = activeChannel("ch1");
        when(channelMapper.selectActiveForRecheck()).thenReturn(List.of(channel));
        when(tokenService.refresh(channel)).thenThrow(new KfApiException(40001, "invalid credential"));
        // markExpired 返回「真的翻了几行」：mock 默认 0 会被读成「状态早就不是 active」
        when(channelMapper.markExpired("ch1", 1L)).thenReturn(1);

        assertThat(healthCheck.recheckOnce()).isEqualTo(1);
        verify(channelMapper).markExpired("ch1", 1L);
    }

    @Test
    @DisplayName("误伤面：业务错 45009（频率超限）⇒ 复核不改状态（issue #9578）")
    void businessErrorKeepsChannelActive() {
        KfChannel channel = activeChannel("ch1");
        when(channelMapper.selectActiveForRecheck()).thenReturn(List.of(channel));
        when(tokenService.refresh(channel)).thenThrow(new KfApiException(45009, "api freq out of limit"));

        assertThat(healthCheck.recheckOnce()).isZero();
        verify(channelMapper, never()).markExpired(anyString(), anyLong());
    }

    @Test
    @DisplayName("网络错 / 解密失败 ⇒ 复核失败 ≠ 授权失效，不改状态（issue #9578）")
    void networkErrorKeepsChannelActive() {
        KfChannel channel = activeChannel("ch1");
        when(channelMapper.selectActiveForRecheck()).thenReturn(List.of(channel));
        when(tokenService.refresh(channel)).thenThrow(new IllegalStateException("connect timed out"));

        assertThat(healthCheck.recheckOnce()).isZero();
        verify(channelMapper, never()).markExpired(anyString(), anyLong());
    }

    @Test
    @DisplayName("一条渠道失效不挡住其它渠道：坏的翻 expired，好的继续复核（issue #9578）")
    void oneFailureDoesNotStopOthers() {
        KfChannel bad = activeChannel("bad");
        KfChannel good = activeChannel("good");
        when(channelMapper.selectActiveForRecheck()).thenReturn(List.of(bad, good));
        when(tokenService.refresh(bad)).thenThrow(new KfApiException(40001, "invalid credential"));
        when(tokenService.refresh(good)).thenReturn("tok");
        when(channelMapper.markExpired("bad", 1L)).thenReturn(1);

        assertThat(healthCheck.recheckOnce()).isEqualTo(1);
        verify(channelMapper).markExpired("bad", 1L);
        verify(channelMapper, never()).markExpired("good", 1L);
    }

    @Test
    @DisplayName("复核成功 ⇒ 一个状态都不写（成功不动，issue #9578）")
    void successDoesNotTouchStatus() {
        KfChannel channel = activeChannel("ch1");
        when(channelMapper.selectActiveForRecheck()).thenReturn(List.of(channel));
        when(tokenService.refresh(channel)).thenReturn("tok");

        assertThat(healthCheck.recheckOnce()).isZero();
        verify(channelMapper, never()).markExpired(anyString(), anyLong());
    }
}
