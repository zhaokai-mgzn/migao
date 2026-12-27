// case_ids: ST-018, ST-027
package com.migao.admin.controller;

import com.migao.admin.dto.print.PrintStationDtos.PrintDefault;
import com.migao.admin.dto.print.PrintStationDtos.PrinterInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.PrintStationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 打印站工作台租户内只读面（issue #10665）：普通商户员工可读、严格租户隔离、不挂 system:manage。
 */
@DisplayName("PrintStationTeamController 打印站工作台只读面（issue #10665）")
class PrintStationTeamControllerTest extends BaseControllerTest {

    private PrintStationService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        service = mock(PrintStationService.class);
        mockMvc = buildMockMvc(new PrintStationTeamController(service));
    }

    @Test
    void list_returnsCurrentTenantReadOnlyStations() throws Exception {
        when(service.list(TEST_TENANT_ID)).thenReturn(List.of(new PrintStationView(
                5L, "客服6电脑", "windows", "1.0.0",
                List.of(new PrinterInfo("HP LaserJet", true)),
                true, OffsetDateTime.now(), OffsetDateTime.now())));

        mockMvc.perform(get("/api/admin/print-stations/team"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(5))
                .andExpect(jsonPath("$.data[0].online").value(true));

        verify(service).list(TEST_TENANT_ID);
    }

    @Test
    void defaults_usesCurrentTenantAndStationId() throws Exception {
        when(service.defaultsForTenant(TEST_TENANT_ID, 5L))
                .thenReturn(List.of(new PrintDefault("sales", "a4", "HP LaserJet")));

        mockMvc.perform(get("/api/admin/print-stations/team/5/defaults"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].docTarget").value("sales"))
                .andExpect(jsonPath("$.data[0].mediaId").value("a4"))
                .andExpect(jsonPath("$.data[0].printerName").value("HP LaserJet"));

        verify(service).defaultsForTenant(TEST_TENANT_ID, 5L);
    }

    @Test
    void readOnlyTeamSurface_isDeliberatelyNotSystemManage() throws Exception {
        assertThat(PrintStationTeamController.class.getAnnotation(RequirePermission.class)).isNull();
        assertThat(PrintStationTeamController.class.getMethod("list").getAnnotation(RequirePermission.class)).isNull();
        assertThat(PrintStationTeamController.class.getMethod("defaults", Long.class)
                .getAnnotation(RequirePermission.class)).isNull();
    }
}
