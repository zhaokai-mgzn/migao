// case_ids: PG-082, PG-083, PG-099
package com.migao.admin.service;

import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.QualityCheck;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.QualityCheckMapper;
import com.migao.admin.worker.WorkerIdentity;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 工人端质检写请求幂等（issue #10328）：按 租户 + 工人 + 端点 claim/replay。
 *
 * <p>钉住四件事：同键回放不新增质检单 / 不重复联动计件；首次执行落快照；
 * 校验失败释放占位；不同工人 / 不同原始键的作用域互不串。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("QualityCheckService 质检写请求幂等（#10328）")
class QualityCheckIdempotencyTest {

    private static final Long TENANT = 20L;
    private static final String ITEM_ID = "item-1";
    private static final String ORDER_ID = "order-1";
    private static final String PO_ID = "po-1";
    private static final String WORKER_ID = "worker-zhang";
    private static final String WORKER_NAME = "张三";
    private static final OffsetDateTime AT = OffsetDateTime.parse("2026-12-20T10:30:00+08:00");
    private static final WorkerIdentity ZHANG =
            new WorkerIdentity(WORKER_ID, WORKER_NAME, WorkerIdentity.SOURCE_SERVER_SESSION, "ws-1");

    @Mock
    private QualityCheckMapper qualityInspectionMapper;
    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private ProcessingOrderMapper processingOrderMapper;
    @Mock
    private OrderMapper orderMapper;
    @Mock
    private ProcessingOrderSetMapper processingOrderSetMapper;
    @Mock
    private ClientRequestIdService clientRequestIdService;

    private QualityCheckService service;

    @BeforeEach
    void setUp() {
        service = new QualityCheckService(qualityInspectionMapper, orderItemMapper, processingOrderMapper,
                orderMapper, new com.fasterxml.jackson.databind.ObjectMapper());
        ReflectionTestUtils.setField(service, "processingOrderSetMapper", processingOrderSetMapper);
        ReflectionTestUtils.setField(service, "clientRequestIdService", clientRequestIdService);
        when(orderItemMapper.selectById(ITEM_ID)).thenReturn(OrderItem.builder()
                .id(ITEM_ID).tenantId(TENANT).orderId(ORDER_ID).productName("布帘").deleted(0).build());
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT))
                .thenReturn(ProcessingOrder.builder().id(PO_ID).tenantId(TENANT).orderId(ORDER_ID).build());
        when(processingOrderSetMapper.selectList(any())).thenReturn(List.of());
        when(clientRequestIdService.claim(anyLong(), any(), anyString())).thenReturn(true);
        when(qualityInspectionMapper.insert(any(QualityCheck.class))).thenReturn(1);
    }

    private Map<String, Object> create(String key, String result, boolean recheck) {
        return service.createForWorker(TENANT, ITEM_ID, result, "reason", "fabric_stain",
                WORKER_ID, WORKER_NAME, QualityCheckService.INSPECTOR_WORKER, AT, ZHANG,
                null, recheck, key);
    }

    @Test
    @DisplayName("① 首次请求 claim=true ⇒ 正常落库并把结果快照写入幂等存储")
    void firstRequestCreatesAndCompletesSnapshot() {
        Map<String, Object> created = create("req-1", "pass", false);

        String scoped = QualityCheckService.scopedKey(WORKER_ID, "req-1");
        verify(clientRequestIdService).claim(TENANT, scoped, QualityCheckService.ENDPOINT_CREATE);
        verify(qualityInspectionMapper).insert(any(QualityCheck.class));
        verify(clientRequestIdService).complete(eq(TENANT), eq(scoped), eq(created));
        verify(clientRequestIdService, never()).discard(anyLong(), any());
    }

    @Test
    @DisplayName("② 同键重复请求 claim=false ⇒ 直接回放首次结果，不新增质检单")
    void duplicateRequestReplaysWithoutInsert() {
        String scoped = QualityCheckService.scopedKey(WORKER_ID, "req-1");
        when(clientRequestIdService.claim(TENANT, scoped, QualityCheckService.ENDPOINT_CREATE)).thenReturn(false);
        Map<String, Object> snapshot = Map.of("id", "qi-1", "result", "rework", "replayed", true);
        when(clientRequestIdService.replay(TENANT, scoped, Map.class)).thenReturn(Optional.of(snapshot));

        Map<String, Object> result = create("req-1", "rework", false);

        assertThat(result).isEqualTo(snapshot);
        verify(qualityInspectionMapper, never()).insert(any(QualityCheck.class));
        // 回放必须先于待复检门禁：否则首次「记返工」成功后重试会被 409 挡住
        verifyNoInteractions(orderItemMapper);
    }

    @Test
    @DisplayName("③ 校验失败 ⇒ discard 释放占位，且不落库")
    void validationFailureDiscardsClaim() {
        when(clientRequestIdService.claim(anyLong(), any(), anyString())).thenReturn(true);

        assertThatThrownBy(() -> service.createForWorker(TENANT, ITEM_ID, "ok", "reason", "fabric_stain",
                WORKER_ID, WORKER_NAME, QualityCheckService.INSPECTOR_WORKER, AT, ZHANG,
                null, false, "req-bad"))
                .isInstanceOf(BusinessException.class);

        verify(clientRequestIdService).discard(TENANT, QualityCheckService.scopedKey(WORKER_ID, "req-bad"));
        verify(qualityInspectionMapper, never()).insert(any(QualityCheck.class));
        verify(clientRequestIdService, never()).complete(anyLong(), any(), any());
    }

    @Test
    @DisplayName("④ 作用域：同原始键换工人 / 换端点不会互相回放（64 位摘要稳定且不同）")
    void scopedKeyIncludesWorkerAndEndpoint() {
        String a = QualityCheckService.scopedKey("worker-a", "req-1");
        String b = QualityCheckService.scopedKey("worker-b", "req-1");

        assertThat(a).hasSize(64).isNotEqualTo(b);
        assertThat(a).isEqualTo(QualityCheckService.scopedKey(" worker-a ", " req-1 "));
        assertThat(QualityCheckService.scopedKey(WORKER_ID, "  ")).isNull();
    }

    @Test
    @DisplayName("⑤ 待复检门禁仍生效：普通记返工 409 且零写入；recheck=true 放行")
    void pendingReworkGateStillBlocksAndRecheckPasses() {
        // V273 / issue #10643：件 = 商品行 —— latest 按 order_item_id 读（套号不再参与件键）
        when(qualityInspectionMapper.selectLatestByOrderItemIds(List.of(ITEM_ID)))
                .thenReturn(List.of(QualityCheck.builder()
                .id("old").tenantId(TENANT).orderItemId(ITEM_ID).setNo("JG-001")
                .inspectionResult("rework").inspectedAt(AT).deleted(0).build()));

        assertThatThrownBy(() -> service.createForWorker(TENANT, ITEM_ID, "rework", "缝线开裂",
                "stitching_defect", WORKER_ID, WORKER_NAME, QualityCheckService.INSPECTOR_WORKER, AT,
                ZHANG, "JG-001", false, "req-pending"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("正在等复检");
        verify(qualityInspectionMapper, never()).insert(any(QualityCheck.class));
        verify(clientRequestIdService).discard(TENANT,
                QualityCheckService.scopedKey(WORKER_ID, "req-pending"));

        service.createForWorker(TENANT, ITEM_ID, "rework", "缝线开裂", "stitching_defect",
                WORKER_ID, WORKER_NAME, QualityCheckService.INSPECTOR_WORKER, AT, ZHANG,
                "JG-001", true, "req-recheck");
        verify(qualityInspectionMapper).insert(any(QualityCheck.class));
    }
}
