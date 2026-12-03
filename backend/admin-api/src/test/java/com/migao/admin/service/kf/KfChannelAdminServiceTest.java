// case_ids: KF-030, KF-046, KF-051
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfChannelAdminServiceTest {

    private KfChannelMapper mapper;
    private SecretCipher cipher;
    private WechatKfClient client;
    private KfSessionRemoteMapper sessionRemoteMapper;
    private KfChannelAdminService service;

    @BeforeEach
    void setUp() {
        mapper = mock(KfChannelMapper.class);
        cipher = mock(SecretCipher.class);
        client = mock(WechatKfClient.class);
        sessionRemoteMapper = mock(KfSessionRemoteMapper.class);
        service = new KfChannelAdminService(mapper, cipher, client,
                "https://api.example/api/kf/callback", "tok", "aes", "1.1.1.1, 2.2.2.2",
                sessionRemoteMapper);
    }

    @Test
    @DisplayName("接入成功：secret 加密落库，自检命中 open_kfid ⇒ active")
    void createAndVerifyOk() {
        when(cipher.encrypt("sec")).thenReturn("v1:default:enc");
        when(cipher.decrypt("v1:default:enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");
        var accounts = new ObjectMapper().createObjectNode();
        accounts.putArray("account_list").addObject().put("open_kfid", "wk-1");
        when(client.listAccounts("tok")).thenReturn(accounts);
        when(mapper.selectOne(any())).thenReturn(null);
        when(mapper.selectById(anyString())).thenReturn(null);

        // create() 内部 verify() 会按 id 重新查一次 ⇒ 用 insert 回调把实体回填
        org.mockito.Mockito.doAnswer(inv -> {
            KfChannel c = inv.getArgument(0);
            c.setId("ch-1");
            when(mapper.selectOne(any())).thenReturn(c);
            return 1;
        }).when(mapper).insert(any(KfChannel.class));

        var result = service.create(1L, new KfChannelAdminService.CreateCommand("corp", "wk-1", "sec"));

        assertThat(result.verified()).isTrue();
        assertThat(result.channel().status()).isEqualTo("active");
        assertThat(result.channel().openKfid()).isEqualTo("wk-1");
        verify(cipher).encrypt("sec");
        verify(mapper).updateById(any(KfChannel.class));
    }

    @Test
    @DisplayName("自检不命中 open_kfid ⇒ unauthorized + verified=false（仍保留渠道）")
    void createSelfCheckMiss() {
        when(cipher.encrypt("sec")).thenReturn("enc");
        when(cipher.decrypt("enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");
        var accounts = new ObjectMapper().createObjectNode();
        accounts.putArray("account_list").addObject().put("open_kfid", "other");
        when(client.listAccounts("tok")).thenReturn(accounts);
        when(mapper.selectOne(any())).thenReturn(null);
        org.mockito.Mockito.doAnswer(inv -> {
            KfChannel c = inv.getArgument(0);
            c.setId("ch-1");
            when(mapper.selectOne(any())).thenReturn(c);
            return 1;
        }).when(mapper).insert(any(KfChannel.class));

        var result = service.create(1L, new KfChannelAdminService.CreateCommand("corp", "wk-1", "sec"));

        assertThat(result.verified()).isFalse();
        assertThat(result.channel().status()).isEqualTo("unauthorized");
        assertThat(result.message()).contains("不在该企业微信的客服账号列表");
    }

    @Test
    @DisplayName("重复 corp_id + open_kfid ⇒ 409，不插入")
    void duplicateRejected() {
        when(mapper.selectOne(any())).thenReturn(KfChannel.builder().id("old").build());

        assertThatThrownBy(() -> service.create(1L,
                new KfChannelAdminService.CreateCommand("corp", "wk-1", "sec")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已接入");
        verify(mapper, org.mockito.Mockito.never()).insert(any(KfChannel.class));
    }

    @Test
    @DisplayName("生成客服链接：scene_param 透传；>128B 拒绝")
    void link() {
        KfChannel channel = KfChannel.builder().id("ch-1").tenantId(1L)
                .corpId("corp").openKfid("wk-1").secretEnc("enc").status("active").build();
        when(mapper.selectOne(any())).thenReturn(channel);
        when(cipher.decrypt("enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");
        when(client.createContactWay("tok", "wk-1", "tenant:1")).thenReturn("https://kf.example/q");

        assertThat(service.link(1L, "ch-1", "tenant:1")).isEqualTo("https://kf.example/q");
        assertThatThrownBy(() -> service.link(1L, "ch-1", "x".repeat(129)))
                .isInstanceOf(BusinessException.class);
    }

    @Test
    @DisplayName("停用 ⇒ revoked；列表不回传 secret")
    void disableAndListView() {
        KfChannel channel = KfChannel.builder().id("ch-1").tenantId(1L)
                .corpId("corp").openKfid("wk-1").secretEnc("enc").authMode("self_built")
                .status("active").build();
        when(mapper.selectOne(any())).thenReturn(channel);
        when(mapper.selectList(any())).thenReturn(java.util.List.of(channel));

        assertThat(service.disable(1L, "ch-1").status()).isEqualTo("revoked");
        var views = service.list(1L);
        assertThat(views).hasSize(1);
        assertThat(views.get(0).toString()).doesNotContain("enc");
    }

    @Test
    @DisplayName("接入页配置：部署级回调值 + 可信 IP 拆分（不含商户 Secret）")
    void setupInfo() {
        var info = service.setupInfo();
        assertThat(info.callbackUrl()).isEqualTo("https://api.example/api/kf/callback");
        assertThat(info.callbackToken()).isEqualTo("tok");
        assertThat(info.encodingAesKey()).isEqualTo("aes");
        assertThat(info.trustedIps()).containsExactly("1.1.1.1", "2.2.2.2");
    }


    // ===== 接待人员绑定检测（issue #9509） =====

    private KfChannel channel(String id, String status) {
        return KfChannel.builder().id(id).tenantId(1L).corpId("corp").openKfid("wk-1")
                .secretEnc("enc").authMode("self_built").status(status).build();
    }

    @Test
    @DisplayName("自检：客服账号绑了接待人员 ⇒ servicerCount 返回实际人数")
    void verifyReportsServicerCount() {
        KfChannel ch = channel("ch-1", KfChannel.STATUS_ACTIVE);
        when(mapper.selectOne(any())).thenReturn(ch);
        when(cipher.decrypt("enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");
        var accounts = new ObjectMapper().createObjectNode();
        accounts.putArray("account_list").addObject().put("open_kfid", "wk-1");
        when(client.listAccounts("tok")).thenReturn(accounts);
        when(client.listServicers("tok", "wk-1")).thenReturn(java.util.List.of("zhangsan", "lisi"));

        var view = service.verify(1L, "ch-1");

        assertThat(view.status()).isEqualTo("active");
        assertThat(view.servicerCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("fail-open：接待人员列表读失败 ⇒ 自检仍通过，servicerCount=null（未知≠0）")
    void verifyFailsOpenWhenServicerListFails() {
        KfChannel ch = channel("ch-1", KfChannel.STATUS_ACTIVE);
        when(mapper.selectOne(any())).thenReturn(ch);
        when(cipher.decrypt("enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");
        var accounts = new ObjectMapper().createObjectNode();
        accounts.putArray("account_list").addObject().put("open_kfid", "wk-1");
        when(client.listAccounts("tok")).thenReturn(accounts);
        when(client.listServicers("tok", "wk-1")).thenThrow(new RuntimeException("no permission"));

        var view = service.verify(1L, "ch-1");

        assertThat(view.status()).isEqualTo("active");
        assertThat(view.servicerCount()).isNull();
    }

    @Test
    @DisplayName("列表：只对 active 渠道查接待人员；非 active ⇒ null 且不发请求")
    void listIncludesServicerCountForActiveOnly() {
        KfChannel active = channel("ch-1", KfChannel.STATUS_ACTIVE);
        KfChannel revoked = channel("ch-2", KfChannel.STATUS_REVOKED);
        when(mapper.selectList(any())).thenReturn(java.util.List.of(active, revoked));
        when(cipher.decrypt("enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");
        when(client.listServicers("tok", "wk-1")).thenReturn(java.util.List.of("zhangsan"));

        var views = service.list(1L);

        assertThat(views).hasSize(2);
        assertThat(views.get(0).servicerCount()).isEqualTo(1);
        assertThat(views.get(1).servicerCount()).isNull();
        verify(client, org.mockito.Mockito.times(1)).listServicers(anyString(), anyString());
    }

    @Test
    @DisplayName("删除：已停用且无会话 ⇒ 物理删除该渠道")
    void deleteRevokedWithoutSessions() {
        KfChannel ch = KfChannel.builder().id("c1").tenantId(7L).corpId("corp")
                .openKfid("wk-1").status(KfChannel.STATUS_REVOKED).build();
        when(mapper.selectOne(any())).thenReturn(ch);
        when(sessionRemoteMapper.countByChannel(7L, "wk-1")).thenReturn(0L);

        service.delete(7L, "c1");

        verify(mapper).deleteById("c1");
    }

    @Test
    @DisplayName("删除：有历史会话 ⇒ 拒绝（指引改用停用），且不删")
    void deleteRejectedWhenSessionsExist() {
        KfChannel ch = KfChannel.builder().id("c1").tenantId(7L).corpId("corp")
                .openKfid("wk-1").status(KfChannel.STATUS_REVOKED).build();
        when(mapper.selectOne(any())).thenReturn(ch);
        when(sessionRemoteMapper.countByChannel(7L, "wk-1")).thenReturn(3L);

        var ex = org.junit.jupiter.api.Assertions.assertThrows(
                com.migao.admin.exception.BusinessException.class, () -> service.delete(7L, "c1"));
        org.junit.jupiter.api.Assertions.assertTrue(ex.getMessage().contains("3 个会话"),
                "报错必须带会话数，商户才知道为什么不能删：" + ex.getMessage());
        verify(mapper, org.mockito.Mockito.never()).deleteById(org.mockito.ArgumentMatchers.anyString());
    }

    @Test
    @DisplayName("绑定接待人员：解密 secret → gettoken → kf/servicer/add（应用托管账号的唯一入口，#9555）")
    void bindServicerAddsToCurrentChannel() {
        when(mapper.selectOne(any())).thenReturn(KfChannel.builder()
                .id("ch-1").tenantId(1L).corpId("corp").openKfid("wk-1")
                .secretEnc("v1:default:enc").status(KfChannel.STATUS_ACTIVE).build());
        when(cipher.decrypt("v1:default:enc")).thenReturn("sec");
        when(client.getAccessToken("corp", "sec")).thenReturn("tok");

        service.bindServicer(1L, "ch-1", "zhaoxp");

        verify(client).addServicers("tok", "wk-1", java.util.List.of("zhaoxp"));
    }

    @Test
    @DisplayName("绑定接待人员：渠道不存在 ⇒ NOT_FOUND（不静默成功）")
    void bindServicerRejectsUnknownChannel() {
        when(mapper.selectOne(any())).thenReturn(null);

        assertThatThrownBy(() -> service.bindServicer(1L, "ch-x", "zhaoxp"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("渠道不存在");
    }
}
