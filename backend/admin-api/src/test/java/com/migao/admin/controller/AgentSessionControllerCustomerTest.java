// case_ids: KF-057
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.AgentSessionCustomerView;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AgentSeatService;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.kf.KfCustomerBindingService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 顾客档案绑定的**端点级**契约（issue #9574 / 类级元守卫 #6318）。
 *
 * <p>断言的是坐席真正看到的回执：重复点「关联」必须是 200 + 同一份档案（幂等回执），
 * 而不是第二次 500；而不是只测 service 方法。</p>
 */
class AgentSessionControllerCustomerTest {

    private KfCustomerBindingService bindingService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        AgentSessionService sessionService = mock(AgentSessionService.class);
        AgentSeatService seatService = mock(AgentSeatService.class);
        bindingService = mock(KfCustomerBindingService.class);
        AgentSessionController controller = new AgentSessionController(sessionService, seatService);
        ReflectionTestUtils.setField(controller, "kfCustomerBindingService", bindingService);
        mvc = MockMvcBuilders.standaloneSetup(controller).build();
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

    @Test
    @DisplayName("重复关联同一客户：端点返回 200 + 同一份老客户档案（幂等回执，不是 500）")
    void bindEndpointReturnsIdempotentReceipt() throws Exception {
        AgentSessionCustomerView view = AgentSessionCustomerView.builder()
                .customerId("c-1").name("赵小佩").stage("old").build();
        when(bindingService.bind(eq("s-1"), eq("c-1"))).thenReturn(view);

        for (int i = 0; i < 2; i++) {
            mvc.perform(post("/api/admin/agent-sessions/s-1/customer/bind")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"customerId\":\"c-1\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.customerId").value("c-1"))
                    .andExpect(jsonPath("$.data.stage").value("old"));
        }
        verify(bindingService, times(2)).bind("s-1", "c-1");
    }

    @Test
    @DisplayName("新建档案并绑定：端点返回老客户档案")
    void createEndpointReturnsOldCustomer() throws Exception {
        when(bindingService.createAndBind(eq("s-1"), org.mockito.ArgumentMatchers.any()))
                .thenReturn(AgentSessionCustomerView.builder()
                        .customerId("c-new").name("张女士").stage("old").build());

        mvc.perform(post("/api/admin/agent-sessions/s-1/customer/create")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"张女士\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.customerId").value("c-new"))
                .andExpect(jsonPath("$.data.stage").value("old"));
    }
}
