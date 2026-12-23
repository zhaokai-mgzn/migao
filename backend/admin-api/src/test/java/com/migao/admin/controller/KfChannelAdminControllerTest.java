// case_ids: KF-030
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.kf.KfChannelAdminService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class KfChannelAdminControllerTest {

    private KfChannelAdminService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = mock(KfChannelAdminService.class);
        mvc = MockMvcBuilders.standaloneSetup(new KfChannelAdminController(service)).build();
        TenantContext.setTenantId(1L);
        SecurityUser securityUser = new SecurityUser(
                "42", 1L, "13800000000", List.of("admin"),
                List.of(new SimpleGrantedAuthority("ROLE_admin")));
        Authentication auth = mock(Authentication.class);
        when(auth.getPrincipal()).thenReturn(securityUser);
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
        SecurityContextHolder.clearContext();
    }

    @Test
    @DisplayName("列表只回渠道视图（无 secret；带回接入人/接入时间）")
    void list() throws Exception {
        when(service.list(1L)).thenReturn(List.of(new KfChannelAdminService.ChannelView(
                "ch-1", "corp", "wk-1", "self_built", "active", "t", "t", 0, "42", "王管理员")));

        mvc.perform(get("/api/admin/kf/channels"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].openKfid").value("wk-1"))
                .andExpect(jsonPath("$.data[0].secret").doesNotExist());
    }

    @Test
    @DisplayName("接入请求字段 snake_case 映射 + 返回 verified + 操作人/ip/ua 从当前请求取（issue #9577）")
    void create() throws Exception {
        when(service.create(eq(1L), any())).thenReturn(new KfChannelAdminService.CreateResult(
                new KfChannelAdminService.ChannelView("ch-1", "corp", "wk-1", "self_built",
                        "active", "t", "t", 0, "42", "王管理员"), true, "ok"));

        mvc.perform(post("/api/admin/kf/channels")
                        .header("X-Real-IP", "203.0.113.7")
                        .header("User-Agent", "ua-test")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"corp_id\":\"corp\",\"open_kfid\":\"wk-1\",\"secret\":\"sec\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.verified").value(true));

        ArgumentCaptor<KfChannelAdminService.CreateCommand> command =
                ArgumentCaptor.forClass(KfChannelAdminService.CreateCommand.class);
        verify(service).create(eq(1L), command.capture());
        assertThat(command.getValue().corpId()).isEqualTo("corp");
        assertThat(command.getValue().openKfid()).isEqualTo("wk-1");
        assertThat(command.getValue().operator())
                .isEqualTo(new KfChannelAdminService.Operator("42", "203.0.113.7", "ua-test"));
    }

    @Test
    @DisplayName("生成客服链接返回 url")
    void link() throws Exception {
        when(service.link(1L, "ch-1", "tenant:1")).thenReturn("https://kf.example/q");

        mvc.perform(post("/api/admin/kf/channels/ch-1/link")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scene_param\":\"tenant:1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.url").value("https://kf.example/q"));
    }

    @Test
    @DisplayName("接入页配置：回调 URL/Token/AESKey/可信 IP（不含 secret）")
    void setupInfo() throws Exception {
        when(service.setupInfo()).thenReturn(new KfChannelAdminService.SetupInfo(
                "https://api.example/api/kf/callback", "tok", "aes", List.of("1.1.1.1", "2.2.2.2")));

        mvc.perform(get("/api/admin/kf/channels/setup-info"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.callbackUrl").value("https://api.example/api/kf/callback"))
                .andExpect(jsonPath("$.data.callbackToken").value("tok"))
                .andExpect(jsonPath("$.data.trustedIps[1]").value("2.2.2.2"))
                .andExpect(jsonPath("$.data.secret").doesNotExist());
    }
}
