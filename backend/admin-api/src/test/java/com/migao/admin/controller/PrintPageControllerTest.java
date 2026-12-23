// case_ids: ST-020
package com.migao.admin.controller;

import com.migao.admin.dto.print.PrintStationDtos.PrintPageInfo;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.PrintStationJobService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 打印页入口判据（issue #9871）：一次性 token 换单据描述（404 无效 / 410 过期或用过）。
 */
@DisplayName("PrintPageController 打印页入口（issue #9871）")
class PrintPageControllerTest extends BaseControllerTest {

    private PrintStationJobService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        service = mock(PrintStationJobService.class);
        mockMvc = buildMockMvc(new PrintPageController(service));
    }

    @Test
    void resolve_returnsDescriptorForValidToken() throws Exception {
        when(service.resolvePrintPage("tok")).thenReturn(
                new PrintPageInfo(77L, "labels", "order-1", "label-50x140", "TSC TTP-244 Pro", "short-token"));

        mockMvc.perform(get("/api/print/pages/tok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.jobId").value(77))
                .andExpect(jsonPath("$.data.docTarget").value("labels"))
                .andExpect(jsonPath("$.data.mediaId").value("label-50x140"))
                .andExpect(jsonPath("$.data.accessToken").value("short-token"));

        verify(service).resolvePrintPage("tok");
    }

    @Test
    void resolve_unknownToken_returns404() throws Exception {
        when(service.resolvePrintPage("bad"))
                .thenThrow(new BusinessException("PRINT_PAGE_TOKEN_INVALID", "打印页链接无效", 404));

        mockMvc.perform(get("/api/print/pages/bad"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("PRINT_PAGE_TOKEN_INVALID"));
    }

    @Test
    void resolve_usedOrExpiredToken_returns410() throws Exception {
        when(service.resolvePrintPage("used"))
                .thenThrow(new BusinessException("PRINT_PAGE_TOKEN_USED", "打印页链接已使用", 410));

        mockMvc.perform(get("/api/print/pages/used"))
                .andExpect(status().isGone())
                .andExpect(jsonPath("$.error.code").value("PRINT_PAGE_TOKEN_USED"));
    }
}
