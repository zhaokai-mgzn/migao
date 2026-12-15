// case_ids: ST-019, ST-020
package com.migao.admin.controller;

import com.migao.admin.dto.print.PrintStationDtos.CreateJobRequest;
import com.migao.admin.dto.print.PrintStationDtos.PrintPageInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationJobView;
import com.migao.admin.entity.PrintStation;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.PrintStationJobService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.time.OffsetDateTime;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 打印任务端点判据（issue #9871 切片 2）：发起打印 / 任务列表 / 打印站回报 / 打印页 token 入口。
 */
@DisplayName("打印任务端点（issue #9871 切片 2）")
class PrintStationJobControllerTest extends BaseControllerTest {

    private PrintStationJobService jobService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        jobService = mock(PrintStationJobService.class);
        mockMvc = buildMockMvc(new PrintStationController(
                mock(com.migao.admin.service.PrintStationService.class), jobService));
    }

    private static PrintStationJobView jobView(Long id, String status) {
        return new PrintStationJobView(id, 5L, "HP LaserJet Pro MFP M126a", "sales", "order-1", "a4",
                status, null, OffsetDateTime.now(), OffsetDateTime.now(), null, null);
    }

    @Test
    void createJob_usesCurrentTenantAndUser() throws Exception {
        when(jobService.createJob(eq(TEST_TENANT_ID), eq(TEST_USER_ID), any()))
                .thenReturn(jobView(77L, "dispatched"));

        mockMvc.perform(post("/api/admin/print-stations/jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"stationId\":5,\"printerName\":\"HP LaserJet Pro MFP M126a\","
                                + "\"docTarget\":\"sales\",\"orderId\":\"order-1\",\"mediaId\":\"a4\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(77))
                .andExpect(jsonPath("$.data.status").value("dispatched"));

        verify(jobService).createJob(TEST_TENANT_ID, TEST_USER_ID,
                new CreateJobRequest(5L, "HP LaserJet Pro MFP M126a", "sales", "order-1", "a4"));
    }

    @Test
    void listJobs_returnsTenantJobsWithOptionalStationFilter() throws Exception {
        when(jobService.list(TEST_TENANT_ID, 5L, 10)).thenReturn(List.of(jobView(77L, "succeeded")));

        mockMvc.perform(get("/api/admin/print-stations/jobs").param("stationId", "5").param("limit", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(77))
                .andExpect(jsonPath("$.data[0].status").value("succeeded"));
    }

    @Test
    void offlineStation_returns409() throws Exception {
        when(jobService.createJob(any(), any(), any()))
                .thenThrow(new BusinessException("PRINT_STATION_OFFLINE", "打印站离线", 409));

        mockMvc.perform(post("/api/admin/print-stations/jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"stationId\":5,\"printerName\":\"HP\",\"docTarget\":\"sales\","
                                + "\"orderId\":\"order-1\",\"mediaId\":\"a4\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("PRINT_STATION_OFFLINE"));
    }

    @Test
    void agentJobResult_authenticatesByTokenAndReports() throws Exception {
        PrintStation station = PrintStation.builder().id(5L).tenantId(7L).build();
        PrintStationJobService service = mock(PrintStationJobService.class);
        com.migao.admin.service.PrintStationService stationService =
                mock(com.migao.admin.service.PrintStationService.class);
        when(stationService.authenticate("tok")).thenReturn(station);
        when(service.reportResult(eq(station), eq(77L), any()))
                .thenReturn(jobView(77L, "succeeded"));
        MockMvc agentMvc = buildMockMvc(new PrintStationAgentController(
                stationService, service, mock(com.migao.admin.service.PrintStationChannel.class),
                new com.fasterxml.jackson.databind.ObjectMapper()));

        agentMvc.perform(post("/api/print-stations/agent/jobs/77/result")
                        .header("X-Print-Station-Token", "tok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"succeeded\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("succeeded"));

        verify(service).reportResult(eq(station), eq(77L),
                eq(new com.migao.admin.dto.print.PrintStationDtos.AgentJobResultRequest("succeeded", null)));
    }

    @Test
    void printPage_resolvesTokenAndMapsGoneTo410() throws Exception {
        PrintStationJobService service = mock(PrintStationJobService.class);
        when(service.resolvePrintPage("tok")).thenReturn(
                new PrintPageInfo(77L, "labels", "order-1", "label-50x140", "TSC TTP-244 Pro", "short-token"));
        MockMvc pageMvc = buildMockMvc(new PrintPageController(service));

        pageMvc.perform(get("/api/print/pages/tok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.jobId").value(77))
                .andExpect(jsonPath("$.data.docTarget").value("labels"))
                .andExpect(jsonPath("$.data.mediaId").value("label-50x140"));

        when(service.resolvePrintPage("used"))
                .thenThrow(new BusinessException("PRINT_PAGE_TOKEN_USED", "打印页链接已使用", 410));
        pageMvc.perform(get("/api/print/pages/used"))
                .andExpect(status().isGone())
                .andExpect(jsonPath("$.error.code").value("PRINT_PAGE_TOKEN_USED"));
    }

}
