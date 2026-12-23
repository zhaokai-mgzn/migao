// case_ids: ST-025
package com.migao.admin.controller;

import com.migao.admin.dto.print.PrintStationDtos.CreateLocalPrintPageRequest;
import com.migao.admin.dto.print.PrintStationDtos.LocalPrintPageResponse;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.PrintStationJobService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

import java.time.OffsetDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 本机直打端点判据（issue #10157）：租户只来自 TenantContext、权限码 = order:detail、返回一次性打印页 URL。
 */
@DisplayName("LocalPrintController 本机直打（issue #10157）")
class LocalPrintControllerTest extends BaseControllerTest {

    private static final String URL = "/api/admin/print/local-pages";

    private PrintStationJobService jobService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        jobService = mock(PrintStationJobService.class);
        mockMvc = buildMockMvc(new LocalPrintController(jobService));
    }

    @Test
    void createLocalPage_returnsOneTimePrintPageUrl() throws Exception {
        when(jobService.createLocalPrintPage(eq(TEST_TENANT_ID), eq(TEST_USER_ID),
                eq(new CreateLocalPrintPageRequest("TSC TTP-244 Pro", "labels", "order-1", "label-50x140"))))
                .thenReturn(new LocalPrintPageResponse(
                        "https://merchant.migaozn.com/print/tok", OffsetDateTime.now().plusMinutes(10)));

        mockMvc.perform(post(URL)
                        .contentType("application/json")
                        .content("{\"printerName\":\"TSC TTP-244 Pro\",\"docTarget\":\"labels\","
                                + "\"orderId\":\"order-1\",\"mediaId\":\"label-50x140\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.url").value("https://merchant.migaozn.com/print/tok"));

        verify(jobService).createLocalPrintPage(eq(TEST_TENANT_ID), eq(TEST_USER_ID),
                eq(new CreateLocalPrintPageRequest("TSC TTP-244 Pro", "labels", "order-1", "label-50x140")));
    }

    @Test
    void permissionCode_isOrderDetailAtClassLevel() {
        RequirePermission classLevel = LocalPrintController.class.getAnnotation(RequirePermission.class);
        assertThat(classLevel).isNotNull();
        assertThat(classLevel.value()).isEqualTo("order:detail");
    }
}
