// case_ids: PG-101
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.worker.WorkerIdentity;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("整单批量裁剪码（/s/b）读面与批量报工（issue #10453）")
class ProductionCutBatchServiceTest {

    private static final Long TENANT = 1L;
    private static final String SHORT_CODE = "7K3M9QP2";
    private static final WorkerIdentity WORKER =
            new WorkerIdentity("worker-1", "张三", WorkerIdentity.SOURCE_SERVER_SESSION, "sess-1");

    @Mock
    private ProcessingOrderShortLinkService processingOrderShortLinkService;
    @Mock
    private ProcessingOrderSetMapper orderSetMapper;
    @Mock
    private ProcessingSetReadService processingSetReadService;
    @Mock
    private ProductionService productionService;
    @Mock
    private ClientRequestIdService clientRequestIdService;

    private ProductionCutBatchService service;

    @BeforeEach
    void setUp() {
        service = new ProductionCutBatchService(processingOrderShortLinkService, orderSetMapper,
                processingSetReadService, productionService, clientRequestIdService);
    }

    private ProcessingOrder po() {
        return ProcessingOrder.builder()
                .id("po-1")
                .tenantId(TENANT)
                .orderId("order-1")
                .processingOrderNo("JG-20261223-0001")
                .status("issued")
                .qrToken("a".repeat(32))
                .shortCode(SHORT_CODE)
                .deleted(0)
                .build();
    }

    private ProcessingOrderSet set(String id, int index) {
        return ProcessingOrderSet.builder()
                .id(id)
                .tenantId(TENANT)
                .processingOrderId("po-1")
                .setIndex(index)
                .setNo("JG-20261223-0001-" + String.format("%03d", index))
                .deleted(0)
                .build();
    }

    private ProcessingPositionOperation op(String id, String group, String name, String set, String item) {
        return ProcessingPositionOperation.builder()
                .id(id)
                .tenantId(TENANT)
                .processingOrderId("po-1")
                .setId(set)
                .orderItemId(item)
                .positionKind("布帘")
                .positionName("布艺遮光帘A")
                .operationName(name)
                .groupName(group)
                .unit("米")
                .qty(new BigDecimal("10.00"))
                .doneQty(BigDecimal.ZERO)
                .status("pending")
                .deleted(0)
                .build();
    }

    @Test
    @DisplayName("读面：全部套都列出，但只保留裁剪组；可报待做项计入默认可选")
    void readKeepsAllSetsButOnlyCuttingOperations() {
        ProcessingOrder po = po();
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cut = op("op-cut", "裁剪", "裁剪-布", "set-1", "item-1");
        ProcessingPositionOperation sewing = op("op-sew", "车位", "韩褶-布", "set-1", "item-1");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(orderSetMapper.selectList(any(Wrapper.class))).thenReturn(List.of(s1));
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT))
                .thenReturn(List.of(cut, sewing));
        Map<String, Object> overview = new LinkedHashMap<>();
        overview.put("cut_plan", List.of(Map.of("order_item_id", "item-1")));
        when(processingSetReadService.setOverview(eq(s1), anyList(), eq(po), eq(TENANT)))
                .thenReturn(overview);
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.isDone(sewing)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-1"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", true, "batch_no", "PC-1",
                        "batch_candidates", List.of()));

        Map<String, Object> result = service.read(SHORT_CODE, TENANT, List.of());

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sets = (List<Map<String, Object>>) result.get("sets");
        assertThat(sets).hasSize(1);
        assertThat(sets.get(0).get("status")).isEqualTo("pending");
        assertThat(sets.get(0).get("selectable")).isEqualTo(true);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> ops = (List<Map<String, Object>>) sets.get(0).get("cut_operations");
        assertThat(ops).hasSize(1);
        assertThat(ops.get(0).get("operation_id")).isEqualTo("op-cut");
        assertThat(ops.get(0).get("eligible")).isEqualTo(true);
        assertThat(ops.get(0).get("batch_required")).isEqualTo(true);
        @SuppressWarnings("unchecked")
        Map<String, Object> summary = (Map<String, Object>) result.get("summary");
        assertThat(summary.get("cut_sets")).isEqualTo(1);
        assertThat(summary.get("eligible_operations")).isEqualTo(1);
    }

    @Test
    @DisplayName("批量报工：一道裁剪项落账、裁剪批次写入、结果快照只写一次")
    void reportAppliesSelectedSetCuttingAndConfirmsBatch() {
        ProcessingOrder po = po();
        Order order = new Order();
        order.setId("order-1");
        order.setOrderNo("SO-1");
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cut = op("op-cut", "裁剪", "裁剪-布", "set-1", "item-1");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(clientRequestIdService.claim(eq(TENANT), eq("req-1"), eq(ProductionCutBatchService.ENDPOINT_CUT_BATCH_REPORT)))
                .thenReturn(true);
        when(productionService.resolveOrder(anyString(), eq(TENANT))).thenReturn(order);
        when(orderSetMapper.selectById("set-1")).thenReturn(s1);
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT)).thenReturn(List.of(cut));
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-1"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", true, "batch_no", "PC-allocated",
                        "batch_candidates", List.of()));
        Map<String, Object> applied = new LinkedHashMap<>();
        applied.put("actual_batch_no", "PC-actual");
        when(productionService.applyScanComplete(eq(order), eq(po), eq(cut), eq(new BigDecimal("10.00")),
                eq(new BigDecimal("10.00")), eq("normal"), eq(WORKER), eq(TENANT), eq("PC-actual")))
                .thenReturn(applied);

        Map<String, Object> result = service.report(SHORT_CODE, List.of("set-1"),
                Map.of("op-cut", "PC-actual"), TENANT, WORKER, List.of(), "req-1");

        assertThat(result.get("reported_sets")).isEqualTo(1);
        assertThat(result.get("reported_operations")).isEqualTo(1);
        verify(productionService).applyScanComplete(eq(order), eq(po), eq(cut), eq(new BigDecimal("10.00")),
                eq(new BigDecimal("10.00")), eq("normal"), eq(WORKER), eq(TENANT), eq("PC-actual"));
        verify(clientRequestIdService).complete(eq(TENANT), eq("req-1"), any(Map.class));
    }

    @Test
    @DisplayName("批量报工：裁剪批次必填但没确认 ⇒ 拒绝且不落任何报工")
    void reportRejectsMissingCuttingBatch() {
        ProcessingOrder po = po();
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cut = op("op-cut", "裁剪", "裁剪-布", "set-1", "item-1");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(clientRequestIdService.claim(eq(TENANT), eq("req-2"), anyString())).thenReturn(true);
        when(productionService.resolveOrder(anyString(), eq(TENANT))).thenReturn(new Order());
        when(orderSetMapper.selectById("set-1")).thenReturn(s1);
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT)).thenReturn(List.of(cut));
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-1"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", true, "batch_no", "PC-allocated",
                        "batch_candidates", List.of()));

        assertThatThrownBy(() -> service.report(SHORT_CODE, List.of("set-1"), Map.of(),
                TENANT, WORKER, List.of(), "req-2"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("批次");

        verify(productionService, never()).applyScanComplete(any(), any(), any(), any(), any(), any(),
                any(), any(), any());
    }

    @Test
    @DisplayName("批量报工：同 key 已成功过 ⇒ 回放首次结果，绝不再次写账")
    void replayedRequestDoesNotApplyAgain() {
        when(clientRequestIdService.claim(eq(TENANT), eq("req-replay"), anyString())).thenReturn(false);
        when(productionService.replayFirstResult(TENANT, "req-replay"))
                .thenReturn(Map.of("reported_sets", 1, "replayed", true));

        Map<String, Object> result = service.report(SHORT_CODE, List.of("set-1"),
                Map.of(), TENANT, WORKER, List.of(), "req-replay");

        assertThat(result.get("replayed")).isEqualTo(true);
        verify(productionService, never()).applyScanComplete(any(), any(), any(), any(), any(), any(),
                any(), any(), any());
    }

    private ProcessingOrder fabricPo() {
        return ProcessingOrder.builder()
                .id("po-fabric")
                .tenantId(TENANT)
                .orderId("order-fabric")
                .processingOrderNo("JG-20261224-0009")
                .orderKind(ProcessingOrderService.ORDER_KIND_OUTBOUND)
                .status("issued")
                .qrToken("b".repeat(32))
                .shortCode(SHORT_CODE)
                .deleted(0)
                .build();
    }

    @Test
    @DisplayName("#10397 面料单读面：无成品套帘 ⇒ 虚拟 1 套，列出唯一裁剪工序")
    void readFabricOrderReturnsVirtualSingleSet() {
        ProcessingOrder po = fabricPo();
        ProcessingPositionOperation cut = op("op-fabric-cut", "裁剪", "裁剪-布", null, "item-fabric");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(processingSetReadService.listOrderOperations("po-fabric", TENANT)).thenReturn(List.of(cut));
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-fabric"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", false));

        Map<String, Object> result = service.read(SHORT_CODE, TENANT, List.of());

        assertThat(result.get("order_kind")).isEqualTo(ProcessingOrderService.ORDER_KIND_OUTBOUND);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sets = (List<Map<String, Object>>) result.get("sets");
        assertThat(sets).hasSize(1);
        assertThat(sets.get(0).get("set_id")).isEqualTo("po-fabric");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> ops = (List<Map<String, Object>>) sets.get(0).get("cut_operations");
        assertThat(ops).extracting(row -> row.get("operation_id")).containsExactly("op-fabric-cut");
        verify(orderSetMapper, never()).selectList(any(Wrapper.class));
    }

    @Test
    @DisplayName("#10397 面料单批量报工：虚拟套 id = 加工单 id，裁剪一道走既有记账")
    void reportFabricOrderAppliesSingleCuttingOperation() {
        ProcessingOrder po = fabricPo();
        Order order = new Order();
        order.setId("order-fabric");
        order.setOrderNo("SO-FABRIC");
        ProcessingPositionOperation cut = op("op-fabric-cut", "裁剪", "裁剪-布", null, "item-fabric");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(clientRequestIdService.claim(eq(TENANT), eq("req-fabric"), anyString())).thenReturn(true);
        when(productionService.resolveOrder(anyString(), eq(TENANT))).thenReturn(order);
        when(processingSetReadService.listOrderOperations("po-fabric", TENANT)).thenReturn(List.of(cut));
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-fabric"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", false));
        when(productionService.applyScanComplete(eq(order), eq(po), eq(cut), eq(new BigDecimal("10.00")),
                eq(new BigDecimal("10.00")), eq("normal"), eq(WORKER), eq(TENANT), eq(null)))
                .thenReturn(new LinkedHashMap<>());

        Map<String, Object> result = service.report(SHORT_CODE, List.of("po-fabric"),
                Map.of(), TENANT, WORKER, List.of(), "req-fabric");

        assertThat(result.get("reported_sets")).isEqualTo(1);
        assertThat(result.get("reported_operations")).isEqualTo(1);
        verify(productionService).applyScanComplete(eq(order), eq(po), eq(cut), eq(new BigDecimal("10.00")),
                eq(new BigDecimal("10.00")), eq("normal"), eq(WORKER), eq(TENANT), eq(null));
        verify(orderSetMapper, never()).selectById(anyString());
    }
}
