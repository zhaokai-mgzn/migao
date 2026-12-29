// case_ids: PG-102
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.service.ProductionProgressService;
import com.migao.admin.service.ProductionReworkService;
import com.migao.admin.service.ProductionScanCompleteService;
import com.migao.admin.service.ProductionScanService;
import com.migao.admin.service.ProductionService;
import com.migao.admin.service.WorkerAdminService;
import com.migao.admin.service.WorkerCuttingHeightService;
import com.migao.admin.worker.WorkerIdentity;
import com.migao.admin.worker.WorkerSessionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 工人端占工移交端点（V279，issue #10813）：身份只来自 session，body 的 worker_id 不读。 */
@DisplayName("工人端占工移交端点（#10813）")
class WorkerHandoverEndpointsTest {

    private static final Long TENANT = 20L;
    private static final String SESSION = "ws-1";
    private static final WorkerIdentity ZHANG =
            new WorkerIdentity("worker-zhang", "张三", WorkerIdentity.SOURCE_SERVER_SESSION, SESSION);

    private ProductionProgressService progressService;
    private WorkerSessionService workerSessionService;
    private WorkerProductionController controller;

    @BeforeEach
    void setUp() {
        progressService = Mockito.mock(ProductionProgressService.class);
        workerSessionService = Mockito.mock(WorkerSessionService.class);
        controller = new WorkerProductionController(
                Mockito.mock(ProductionService.class), workerSessionService,
                Mockito.mock(ProductionScanService.class), Mockito.mock(ProductionScanCompleteService.class),
                Mockito.mock(WorkerCuttingHeightService.class), Mockito.mock(WorkerAdminService.class));
        controller.productionReworkService = Mockito.mock(ProductionReworkService.class);
        controller.productionProgressService = progressService;
        TenantContext.setTenantId(TENANT);
        when(workerSessionService.resolveIdentity(SESSION)).thenReturn(ZHANG);
        when(progressService.transferClaim(any(), any(), any(), any(), anyLong(), any(), anyBoolean()))
                .thenReturn(Map.of("to_worker_id", "worker-li"));
        when(progressService.handoverCandidates(any(), anyLong(), any()))
                .thenReturn(List.of(Map.of("worker_id", "worker-li")));
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("移交：身份只认 session；body 里的 worker_id 不参与")
    void transferUsesSessionIdentity() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("order_id", "order-1");
        body.put("operation_id", "op-1");
        body.put("to_worker_id", "worker-li");
        body.put("reason", "我忙不过来");
        body.put("worker_id", "worker-forged");

        Map<String, Object> data = controller.transferClaim(body, SESSION).getData();

        assertThat(data).containsEntry("to_worker_id", "worker-li");
        verify(progressService).transferClaim(eq("order-1"), eq("op-1"), eq("worker-li"),
                eq("我忙不过来"), eq(TENANT), eq("worker-zhang"), eq(false));
    }

    @Test
    @DisplayName("候选工人：排除自己")
    void candidatesExcludeSelf() {
        List<Map<String, Object>> rows = controller.handoverCandidates("op-1", SESSION).getData();

        assertThat(rows).extracting(m -> m.get("worker_id")).containsExactly("worker-li");
        verify(progressService).handoverCandidates("op-1", TENANT, "worker-zhang");
    }
}
