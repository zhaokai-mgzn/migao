// case_ids: ST-018
package com.migao.admin.controller;

import com.migao.admin.dto.print.PrintStationDtos.PairCodeResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrinterInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.PrintStationJobService;
import com.migao.admin.service.PrintStationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 打印站管理面端点判据（issue #9871）：租户只来自 TenantContext、权限码 = system:manage、三个端点的读数。
 */
@DisplayName("PrintStationController 管理面（issue #9871）")
class PrintStationControllerTest extends BaseControllerTest {

    private static final String URL = "/api/admin/print-stations";

    private PrintStationService service;
    private PrintStationJobService jobService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        service = mock(PrintStationService.class);
        jobService = mock(PrintStationJobService.class);
        mockMvc = buildMockMvc(new PrintStationController(service, jobService));
    }

    @Test
    void createPairCode_returnsCodeForCurrentTenantAndUser() throws Exception {
        OffsetDateTime expiresAt = OffsetDateTime.now().plusMinutes(10);
        when(service.createPairCode(eq(TEST_TENANT_ID), eq(TEST_USER_ID)))
                .thenReturn(new PairCodeResponse("ABC234", expiresAt));

        mockMvc.perform(post(URL + "/pair-codes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.code").value("ABC234"))
                .andExpect(jsonPath("$.data.expiresAt").exists());

        verify(service).createPairCode(TEST_TENANT_ID, TEST_USER_ID);
    }

    @Test
    void list_returnsStationsOfCurrentTenant() throws Exception {
        when(service.list(TEST_TENANT_ID)).thenReturn(List.of(new PrintStationView(
                5L, "客服6电脑", "windows", "1.0.0",
                List.of(new PrinterInfo("HP LaserJet Pro MFP M126a", true)),
                true, OffsetDateTime.now(), OffsetDateTime.now())));

        mockMvc.perform(get(URL))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(5))
                .andExpect(jsonPath("$.data[0].name").value("客服6电脑"))
                .andExpect(jsonPath("$.data[0].online").value(true))
                .andExpect(jsonPath("$.data[0].printers[0].name").value("HP LaserJet Pro MFP M126a"));
    }

    @Test
    void revoke_callsServiceWithCurrentTenantAndStationId() throws Exception {
        mockMvc.perform(delete(URL + "/5"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));

        verify(service).revoke(TEST_TENANT_ID, 5L);
    }

    @Test
    void permissionCode_isSystemManageAtClassLevel() {
        RequirePermission classLevel = PrintStationController.class.getAnnotation(RequirePermission.class);
        assertThat(classLevel).isNotNull();
        assertThat(classLevel.value()).isEqualTo("system:manage");
    }

    @Test
    void agentFacingController_hasNoMerchantPermissionAnnotation() {
        // 打印站面不走商家权限（凭配对码 / 设备 token，认证在端点内）——
        // 若有人给它挂 @RequirePermission ⇒ 打印站请求全被商家权限拦截器拒绝（回归会红）
        assertThat(PrintStationAgentController.class.getAnnotation(RequirePermission.class)).isNull();
    }
}
