// case_ids: KF-055
package com.migao.admin.service.kf;

import com.migao.admin.dto.AgentSessionDetailResponse;
import com.migao.admin.dto.AgentSessionListResponse;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.mapper.KfChannelMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 顾客昵称/头像装饰（issue #9574）。
 *
 * <p>判据口径：只补空缺（CRM 真名优先）；企微失败/没昵称 ⇒ 保持 null（前端回落尾号）；
 * 同一顾客 10 分钟内只拉一次；AI 段行也要能拿到昵称。</p>
 */
@ExtendWith(MockitoExtension.class)
class KfCustomerProfileServiceTest {

    @Mock
    private KfChannelMapper channelMapper;
    @Mock
    private KfAccessTokenService tokenService;
    @Mock
    private WechatKfClient client;

    private KfCustomerProfileService service;
    private KfChannel channel;

    @BeforeEach
    void setUp() {
        service = new KfCustomerProfileService(channelMapper, tokenService, client);
        channel = new KfChannel();
        channel.setOpenKfid("wk-1");
    }

    @Test
    @DisplayName("列表：只补 customerName 为空的 KF 行，CRM 真名不覆盖")
    void fillsOnlyMissingNames() {
        when(channelMapper.selectByOpenKfid("wk-1")).thenReturn(channel);
        when(tokenService.token(channel)).thenReturn("tok");
        when(client.batchGetCustomers("tok", List.of("wm-1")))
                .thenReturn(Map.of("wm-1", new WechatKfClient.KfCustomer("wm-1", "张女士", "http://a/1")));

        AgentSessionListResponse crmNamed = AgentSessionListResponse.builder()
                .id("s-crm").customerName("李四").openKfid("wk-1").externalUserid("wm-1").build();
        AgentSessionListResponse blank = AgentSessionListResponse.builder()
                .id("s-kf").openKfid("wk-1").externalUserid("wm-1").build();

        service.decorateNames(List.of(crmNamed, blank));

        assertThat(crmNamed.getCustomerName()).isEqualTo("李四");
        assertThat(blank.getCustomerName()).isEqualTo("张女士");
    }

    @Test
    @DisplayName("同一个顾客 10 分钟内只拉一次（列表 5s 轮询不打爆企微配额）")
    void cachesProfiles() {
        when(channelMapper.selectByOpenKfid("wk-1")).thenReturn(channel);
        when(tokenService.token(channel)).thenReturn("tok");
        when(client.batchGetCustomers("tok", List.of("wm-1")))
                .thenReturn(Map.of("wm-1", new WechatKfClient.KfCustomer("wm-1", "张女士", null)));

        service.decorateNames(List.of(row("wm-1")));
        service.decorateNames(List.of(row("wm-1")));

        verify(client, times(1)).batchGetCustomers("tok", List.of("wm-1"));
    }

    @Test
    @DisplayName("企微失败不抛错、不缓存失败结果（列表可用性优先）")
    void failureIsSwallowed() {
        when(channelMapper.selectByOpenKfid("wk-1")).thenReturn(channel);
        when(tokenService.token(channel)).thenReturn("tok");
        when(client.batchGetCustomers("tok", List.of("wm-1")))
                .thenThrow(new KfApiException(95000, "system busy"));

        AgentSessionListResponse row = row("wm-1");
        assertThatCode(() -> service.decorateNames(List.of(row))).doesNotThrowAnyException();
        assertThat(row.getCustomerName()).isNull();
    }

    @Test
    @DisplayName("渠道没配 secret ⇒ 跳过拉取，不调用企微")
    void skipsChannelWithoutToken() {
        when(channelMapper.selectByOpenKfid("wk-1")).thenReturn(channel);
        when(tokenService.token(channel)).thenReturn(null);

        AgentSessionListResponse row = row("wm-1");
        service.decorateNames(List.of(row));

        assertThat(row.getCustomerName()).isNull();
        verify(client, times(0)).batchGetCustomers(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyList());
    }

    @Test
    @DisplayName("详情：补昵称与头像；AI 段行补 externalName")
    void decoratesDetailAndAiRows() {
        when(channelMapper.selectByOpenKfid("wk-1")).thenReturn(channel);
        when(tokenService.token(channel)).thenReturn("tok");
        when(client.batchGetCustomers("tok", List.of("wm-1")))
                .thenReturn(Map.of("wm-1", new WechatKfClient.KfCustomer("wm-1", "张女士", "http://a/1")));

        AgentSessionDetailResponse detail = AgentSessionDetailResponse.builder()
                .id("s-1").openKfid("wk-1").externalUserid("wm-1").build();
        service.decorateDetail(detail);
        assertThat(detail.getCustomerName()).isEqualTo("张女士");
        assertThat(detail.getCustomerAvatarUrl()).isEqualTo("http://a/1");

        KfAiSessionRow ai = new KfAiSessionRow();
        ai.setSessionId("s-ai");
        ai.setOpenKfid("wk-1");
        ai.setExternalUserid("wm-1");
        service.decorateAiRows(List.of(ai));
        assertThat(ai.getExternalName()).isEqualTo("张女士");
    }

    private AgentSessionListResponse row(String externalUserid) {
        return AgentSessionListResponse.builder()
                .id("s-" + externalUserid)
                .openKfid("wk-1")
                .externalUserid(externalUserid)
                .build();
    }
}
