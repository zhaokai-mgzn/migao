// case_ids: KF-038
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.KfStatsResponse;
import com.migao.admin.service.kf.KfStatsService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** {@code GET /api/admin/kf/stats} 的契约面（issue #9376）：租户只来自上下文、days 透传、null 不被 0 顶替。 */
class KfStatsControllerTest {

    private KfStatsService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = mock(KfStatsService.class);
        mvc = MockMvcBuilders.standaloneSetup(new KfStatsController(service)).build();
        TenantContext.setTenantId(7L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("租户来自登录上下文：?tenantId=999 被忽略；days 透传给 service")
    void tenantComesFromContextNotQuery() throws Exception {
        when(service.stats(eq(7L), eq(30))).thenReturn(KfStatsResponse.builder()
                .days(30).sessions(10).humanSessions(3).aiResolvedRate(0.7)
                .avgFirstResponseSeconds(36L).avgTurns(2.5).sendFailures(2L)
                .handoffReasons(List.of(new KfStatsResponse.HandoffReason("客户要人工", 2L)))
                .build());

        mvc.perform(get("/api/admin/kf/stats").param("days", "30").param("tenantId", "999"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.days").value(30))
                .andExpect(jsonPath("$.data.sessions").value(10))
                .andExpect(jsonPath("$.data.humanSessions").value(3))
                .andExpect(jsonPath("$.data.aiResolvedRate").value(0.7))
                .andExpect(jsonPath("$.data.avgFirstResponseSeconds").value(36))
                .andExpect(jsonPath("$.data.handoffReasons[0].reason").value("客户要人工"))
                .andExpect(jsonPath("$.data.handoffReasons[0].count").value(2));

        verify(service).stats(7L, 30);
        verify(service, never()).stats(eq(999L), anyInt());
    }

    @Test
    @DisplayName("无会话 ⇒ 响应里是 null，不是 0（前端据此画「—」）")
    void nullsAreNotCoercedToZero() throws Exception {
        when(service.stats(eq(7L), eq(7))).thenReturn(KfStatsResponse.builder()
                .days(7).sessions(0).humanSessions(0).aiResolvedRate(null)
                .avgFirstResponseSeconds(null).avgTurns(null).sendFailures(0)
                .handoffReasons(List.of())
                .build());

        String body = mvc.perform(get("/api/admin/kf/stats"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();

        assertThat(body).as("null 必须原样下发（三处都是 null，不是 0）")
                .contains("\"aiResolvedRate\":null")
                .contains("\"avgFirstResponseSeconds\":null")
                .contains("\"avgTurns\":null")
                .contains("\"sessions\":0");
    }
}