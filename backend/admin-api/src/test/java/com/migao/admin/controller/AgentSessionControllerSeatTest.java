// case_ids: KF-054
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.AgentSeatView;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AgentSeatService;
import com.migao.admin.service.AgentSessionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 工作台坐席端点 + 结束原因（issue #9567）。
 *
 * <p>判的是契约：`/me` 用的是**登录身份**（不是请求参数）、`/me/status` 只改本人、
 * `/end` 的 reason 真的传到 service。租户与用户都从 SecurityContext 取，避免越权。</p>
 */
class AgentSessionControllerSeatTest {

    private AgentSessionService sessionService;
    private AgentSeatService seatService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        sessionService = mock(AgentSessionService.class);
        seatService = mock(AgentSeatService.class);
        mvc = MockMvcBuilders
                .standaloneSetup(new AgentSessionController(sessionService, seatService))
                .build();
        TenantContext.setTenantId(1L);
        SecurityUser user = new SecurityUser("u-1", 1L, "13800138000", List.of("admin"), List.of());
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(user, null, user.getAuthorities()));
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        TenantContext.clear();
    }

    private static AgentSeatView seat(String status) {
        return AgentSeatView.builder()
                .id("seat-1").name("张敏").status(status).activeCount(2).maxConcurrent(5)
                .build();
    }

    @Test
    @DisplayName("GET /me ⇒ 用登录身份开通/取回坐席（不吃任何请求参数）")
    void mySeat() throws Exception {
        when(seatService.ensureSeat(1L, "u-1", "13800138000")).thenReturn(seat("online"));

        mvc.perform(get("/api/admin/agent-sessions/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value("seat-1"))
                .andExpect(jsonPath("$.data.name").value("张敏"))
                .andExpect(jsonPath("$.data.activeCount").value(2))
                .andExpect(jsonPath("$.data.maxConcurrent").value(5));
    }

    @Test
    @DisplayName("PUT /me/status ⇒ 只切本人状态")
    void updateMyStatus() throws Exception {
        when(seatService.updateStatus(1L, "u-1", "13800138000", "busy")).thenReturn(seat("busy"));

        mvc.perform(put("/api/admin/agent-sessions/me/status")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"busy\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("busy"));
    }

    @Test
    @DisplayName("POST /{id}/end 带 reason ⇒ 原因传到 service（不是丢掉）")
    void endSessionWithReason() throws Exception {
        mvc.perform(post("/api/admin/agent-sessions/as-1/end")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"已解决\"}"))
                .andExpect(status().isOk());

        verify(sessionService).endSession("as-1", "已解决");
    }

    @Test
    @DisplayName("POST /{id}/end 不带 body ⇒ 兼容旧调用（reason=null）")
    void endSessionWithoutBody() throws Exception {
        mvc.perform(post("/api/admin/agent-sessions/as-2/end"))
                .andExpect(status().isOk());

        verify(sessionService).endSession("as-2", null);
    }
}