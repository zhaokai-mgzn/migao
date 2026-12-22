// case_ids: PG-101
package com.migao.admin.controller;

import com.migao.admin.config.GlobalExceptionHandler;
import com.migao.admin.config.TenantContext;
import com.migao.admin.service.ClientRequestIdService;
import com.migao.admin.service.ProductionCutBatchService;
import com.migao.admin.service.WorkerAdminService;
import com.migao.admin.worker.WorkerIdentity;
import com.migao.admin.worker.WorkerSessionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(MockitoExtension.class)
@DisplayName("WorkerCutBatchController（issue #10453）")
class WorkerCutBatchControllerTest {

    private static final Long TENANT = 1L;
    private static final WorkerIdentity WORKER =
            new WorkerIdentity("worker-1", "张三", WorkerIdentity.SOURCE_SERVER_SESSION, "sess-1");

    @Mock
    private ProductionCutBatchService cutBatchService;
    @Mock
    private WorkerSessionService workerSessionService;
    @Mock
    private WorkerAdminService workerAdminService;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(TENANT);
        mockMvc = MockMvcBuilders.standaloneSetup(
                        new WorkerCutBatchController(cutBatchService, workerSessionService, workerAdminService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("无工人 session ⇒ 401，读面与写面都不进服务层")
    void rejectsWithoutWorkerSession() throws Exception {
        when(workerSessionService.resolveIdentity(any())).thenReturn(null);

        mockMvc.perform(get("/api/worker/production/cut-batch").param("code", "7K3M9QP2"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/worker/production/cut-batch/report")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"7K3M9QP2\",\"set_ids\":[\"set-1\"]}"))
                .andExpect(status().isUnauthorized());

        verify(cutBatchService, never()).read(any(), any(), anyList());
        verify(cutBatchService, never()).report(any(), anyList(), anyMap(), any(), any(), anyList(), any());
    }

    @Test
    @DisplayName("有工人 session ⇒ 读面用服务端解出的身份与租户；body 里的 worker 字段不参与")
    void readUsesServerIdentity() throws Exception {
        when(workerSessionService.resolveIdentity("sess-1")).thenReturn(WORKER);
        when(workerAdminService.findOwnedWorker("worker-1")).thenReturn(null);
        when(cutBatchService.read("7K3M9QP2", TENANT, List.of()))
                .thenReturn(Map.of("summary", Map.of("total_sets", 1)));

        mockMvc.perform(get("/api/worker/production/cut-batch")
                        .header(WorkerSessionService.SESSION_HEADER, "sess-1")
                        .param("code", "7K3M9QP2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.summary.total_sets").value(1));
    }

    @Test
    @DisplayName("批量报工 body 的 set_ids / batches / 幂等键原样交给服务层")
    void reportPassesSelectionAndBatches() throws Exception {
        when(workerSessionService.resolveIdentity("sess-1")).thenReturn(WORKER);
        when(workerAdminService.findOwnedWorker("worker-1")).thenReturn(null);
        when(cutBatchService.report(eq("7K3M9QP2"), anyList(), anyMap(), eq(TENANT), eq(WORKER),
                anyList(), eq("req-1"))).thenReturn(Map.of("reported_operations", 2));

        mockMvc.perform(post("/api/worker/production/cut-batch/report")
                        .header(WorkerSessionService.SESSION_HEADER, "sess-1")
                        .header(ClientRequestIdService.HEADER, "req-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"7K3M9QP2\",\"set_ids\":[\"set-1\",\"set-2\"],"
                                + "\"batches\":{\"op-1\":\"PC-1\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reported_operations").value(2));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<String>> setIdCaptor = ArgumentCaptor.forClass(List.class);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, String>> batchCaptor = ArgumentCaptor.forClass(Map.class);
        verify(cutBatchService).report(eq("7K3M9QP2"), setIdCaptor.capture(), batchCaptor.capture(),
                eq(TENANT), eq(WORKER), anyList(), eq("req-1"));
        assertThat(setIdCaptor.getValue()).containsExactly("set-1", "set-2");
        assertThat(batchCaptor.getValue()).containsEntry("op-1", "PC-1");
    }
}
