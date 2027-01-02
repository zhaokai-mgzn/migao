// case_ids: PG-101, PG-103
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

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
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
    @Mock
    private FullRollOutboundService fullRollOutboundService;

    private ProductionCutBatchService service;

    @BeforeEach
    void setUp() {
        service = new ProductionCutBatchService(processingOrderShortLinkService, orderSetMapper,
                processingSetReadService, productionService, clientRequestIdService,
                fullRollOutboundService);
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
    @DisplayName("#10700 读面：整单报工头部带客户/订单号/制单人，套行带商品/尺寸/加工项/特殊选项/布料批次号")
    void readExposesOrderHeaderAndSetItemDetails() {
        ProcessingOrder po = po();
        Order order = new Order();
        order.setId("order-1");
        order.setOrderNo("261228-0002");
        order.setCustomerName("验收-1228-成品帘10套-重建");
        order.setCreatedByName("评测管理员");
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cut = op("op-cut", "裁剪", "裁剪", "set-1", "item-1");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(orderSetMapper.selectList(any(Wrapper.class))).thenReturn(List.of(s1));
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT))
                .thenReturn(List.of(cut));
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-1"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", true, "batch_no", "PC-1",
                        "batch_candidates", List.of()));
        when(productionService.resolveOrder("order-1", TENANT)).thenReturn(order);
        Map<String, Object> spec = new LinkedHashMap<>();
        spec.put("product_name", "遮光窗帘");
        spec.put("productCode", "EVAL-BLK-28");
        spec.put("colorName", "米白");
        spec.put("width", new BigDecimal("1.5"));
        spec.put("height", new BigDecimal("2.8"));
        spec.put("feeCombinationItems", List.of("定型", "韩褶", "接高布带"));
        spec.put("specialOptions", List.of("余料带回-布", "布绑带"));
        spec.put("batch_no", "PC-261227-002");
        when(productionService.orderSpecByItemId(order, TENANT)).thenReturn(Map.of("item-1", spec));

        Map<String, Object> result = service.read(SHORT_CODE, TENANT, List.of());

        assertThat(result.get("order_no")).isEqualTo("261228-0002");
        assertThat(result.get("customer_name")).isEqualTo("验收-1228-成品帘10套-重建");
        assertThat(result.get("created_by_name")).isEqualTo("评测管理员");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sets = (List<Map<String, Object>>) result.get("sets");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> items = (List<Map<String, Object>>) sets.get(0).get("items");
        assertThat(items).hasSize(1);
        Map<String, Object> item = items.get(0);
        assertThat(item.get("order_item_id")).isEqualTo("item-1");
        assertThat(item.get("position_name")).isEqualTo("布艺遮光帘A");
        assertThat(item.get("product_name")).isEqualTo("遮光窗帘");
        assertThat(item.get("color_name")).isEqualTo("米白");
        assertThat(item.get("width")).isEqualTo(new BigDecimal("1.5"));
        assertThat(item.get("height")).isEqualTo(new BigDecimal("2.8"));
        assertThat(item.get("fee_combination_items")).isEqualTo(List.of("定型", "韩褶", "接高布带"));
        assertThat(item.get("special_options")).isEqualTo(List.of("余料带回-布", "布绑带"));
        assertThat(item.get("batch_no")).isEqualTo("PC-261227-002");
        verify(productionService).stampBatchAssignments(any(Map.class), eq(po), eq(TENANT));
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
    @DisplayName("#11062 混合单读面：散剪裁剪工序与整卷批次出库同时返回")
    void readMixedOrderMergesFullRollPanelWithCutting() {
        ProcessingOrder po = fabricPo();
        Order order = Order.builder().id("order-fabric").tenantId(TENANT).orderNo("SO-FABRIC").build();
        ProcessingPositionOperation cut = op("op-fabric-cut", "裁剪", "裁剪-布", null, "item-fabric");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(productionService.resolveOrder("order-fabric", TENANT)).thenReturn(order);
        when(fullRollOutboundService.isFullRoll(po, TENANT)).thenReturn(true);
        when(fullRollOutboundService.read(eq(po), eq(order), eq(TENANT))).thenReturn(Map.of(
                "mode", "full_roll",
                "full_roll_items", List.of(Map.of("order_item_id", "item-roll", "roll_count", 1)),
                "outbound_registered", false));
        when(processingSetReadService.listOrderOperations("po-fabric", TENANT)).thenReturn(List.of(cut));
        when(productionService.isDone(cut)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-fabric"), eq(cut), eq(TENANT)))
                .thenReturn(Map.of("batch_required", false));

        Map<String, Object> result = service.read(SHORT_CODE, TENANT, List.of());

        assertThat(result.get("mode")).isEqualTo("mixed");
        assertThat(result).containsKey("full_roll_items");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sets = (List<Map<String, Object>>) result.get("sets");
        assertThat(sets).hasSize(1);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> ops = (List<Map<String, Object>>) sets.get(0).get("cut_operations");
        assertThat(ops).extracting(row -> row.get("operation_id")).containsExactly("op-fabric-cut");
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

    @Test
    @DisplayName("#10694 读面矩阵：group=其他 但逻辑名为「裁剪」也列出可报；裁剪组的「精裁」保持；非裁剪不混入")
    void readRecognizesLogicalCutOperationOutsideCutGroup() {
        ProcessingOrder po = po();
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cutOther = op("op-cut-other", "其他", "裁剪", "set-1", "item-1");
        ProcessingPositionOperation fineCut = op("op-fine-cut", "裁剪", "精裁-布", "set-1", "item-2");
        ProcessingPositionOperation cutVariant = op("op-cut-variant", "裁剪", "裁剪-布", "set-1", "item-3");
        ProcessingPositionOperation sewing = op("op-sewing", "车位", "韩褶-布", "set-1", "item-4");
        ProcessingPositionOperation packing = op("op-packing", "后道", "打包", "set-1", "item-5");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(orderSetMapper.selectList(any(Wrapper.class))).thenReturn(List.of(s1));
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT))
                .thenReturn(List.of(cutOther, fineCut, cutVariant, sewing, packing));
        for (ProcessingPositionOperation op : List.of(cutOther, fineCut, cutVariant)) {
            when(productionService.isDone(op)).thenReturn(false);
            when(productionService.cuttingBatchView(eq(po), eq(op.getOrderItemId()), eq(op), eq(TENANT)))
                    .thenReturn(Map.of("batch_required", false));
        }

        Map<String, Object> result = service.read(SHORT_CODE, TENANT, List.of());

        List<Map<String, Object>> ops = cutOperationsOf(result);
        assertThat(ops).extracting(row -> row.get("operation_id"))
                .containsExactly("op-cut-other", "op-fine-cut", "op-cut-variant");
        assertThat(ops).extracting(row -> row.get("logical_name"))
                .containsExactly("裁剪", "精裁", "裁剪");
        assertThat(ops).allSatisfy(row -> assertThat(row.get("eligible")).isEqualTo(true));
        @SuppressWarnings("unchecked")
        Map<String, Object> summary = (Map<String, Object>) result.get("summary");
        assertThat(summary.get("cut_sets")).isEqualTo(1);
        assertThat(summary.get("eligible_operations")).isEqualTo(3);
        assertThat(summary.get("selectable_sets")).isEqualTo(1);
    }

    @Test
    @DisplayName("#10694 裁剪与精裁是独立逻辑工序：工人绑定「精裁」不授权 group=其他 的「裁剪」，反之亦然")
    void logicalCutAndFineCutStayIndependentForWorkers() {
        ProcessingOrder po = po();
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cutOther = op("op-cut-other", "其他", "裁剪", "set-1", "item-1");
        ProcessingPositionOperation fineCut = op("op-fine-cut", "裁剪", "精裁-布", "set-1", "item-2");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(orderSetMapper.selectList(any(Wrapper.class))).thenReturn(List.of(s1));
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT))
                .thenReturn(List.of(cutOther, fineCut));
        for (ProcessingPositionOperation op : List.of(cutOther, fineCut)) {
            when(productionService.isDone(op)).thenReturn(false);
            when(productionService.cuttingBatchView(eq(po), eq(op.getOrderItemId()), eq(op), eq(TENANT)))
                    .thenReturn(Map.of("batch_required", false));
        }

        Map<String, Object> fineCutWorker = service.read(SHORT_CODE, TENANT, List.of("精裁"));
        assertThat(cutOperationsOf(fineCutWorker))
                .extracting(row -> row.get("operation_id") + ":" + row.get("worker_allowed") + ":" + row.get("eligible"))
                .containsExactly("op-cut-other:false:false", "op-fine-cut:true:true");

        Map<String, Object> cutWorker = service.read(SHORT_CODE, TENANT, List.of("裁剪"));
        assertThat(cutOperationsOf(cutWorker))
                .extracting(row -> row.get("operation_id") + ":" + row.get("worker_allowed") + ":" + row.get("eligible"))
                .containsExactly("op-cut-other:true:true", "op-fine-cut:false:false");
    }

    @Test
    @DisplayName("#10694 批量报工：group=其他 的「裁剪」照常落账；同套非裁剪工序不被带上")
    void reportAppliesLogicalCutOperationOutsideCutGroupAndSkipsNonCut() {
        ProcessingOrder po = po();
        Order order = new Order();
        order.setId("order-1");
        order.setOrderNo("SO-1");
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation cutOther = op("op-cut-other", "其他", "裁剪", "set-1", "item-1");
        ProcessingPositionOperation sewing = op("op-sewing", "车位", "韩褶-布", "set-1", "item-4");
        ProcessingPositionOperation packing = op("op-packing", "后道", "打包", "set-1", "item-5");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(clientRequestIdService.claim(eq(TENANT), eq("req-10694"),
                eq(ProductionCutBatchService.ENDPOINT_CUT_BATCH_REPORT))).thenReturn(true);
        when(productionService.resolveOrder(anyString(), eq(TENANT))).thenReturn(order);
        when(orderSetMapper.selectById("set-1")).thenReturn(s1);
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT))
                .thenReturn(List.of(cutOther, sewing, packing));
        when(productionService.isDone(cutOther)).thenReturn(false);
        when(productionService.cuttingBatchView(eq(po), eq("item-1"), eq(cutOther), eq(TENANT)))
                .thenReturn(Map.of("batch_required", false));
        Map<String, Object> applied = new LinkedHashMap<>();
        applied.put("actual_batch_no", null);
        when(productionService.applyScanComplete(eq(order), eq(po), eq(cutOther), eq(new BigDecimal("10.00")),
                eq(new BigDecimal("10.00")), eq("normal"), eq(WORKER), eq(TENANT), eq(null)))
                .thenReturn(applied);

        Map<String, Object> result = service.report(SHORT_CODE, List.of("set-1"),
                Map.of(), TENANT, WORKER, List.of("裁剪"), "req-10694");

        assertThat(result.get("reported_operations")).isEqualTo(1);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> items = (List<Map<String, Object>>) result.get("items");
        assertThat(items).extracting(row -> row.get("operation_id")).containsExactly("op-cut-other");
        assertThat(items).extracting(row -> row.get("logical_name")).containsExactly("裁剪");
        verify(productionService).applyScanComplete(eq(order), eq(po), eq(cutOther), eq(new BigDecimal("10.00")),
                eq(new BigDecimal("10.00")), eq("normal"), eq(WORKER), eq(TENANT), eq(null));
        verify(productionService, never()).applyScanComplete(any(), any(), eq(sewing), any(), any(), any(),
                any(), any(), any());
        verify(productionService, never()).applyScanComplete(any(), any(), eq(packing), any(), any(), any(),
                any(), any(), any());
        verify(clientRequestIdService).complete(eq(TENANT), eq("req-10694"), any(Map.class));
    }

    @Test
    @DisplayName("#10694 批量报工：整批只有非裁剪工序 ⇒ 拒绝，绝不落账")
    void reportRejectsSetWithOnlyNonCutOperations() {
        ProcessingOrder po = po();
        ProcessingOrderSet s1 = set("set-1", 1);
        ProcessingPositionOperation sewing = op("op-sewing", "车位", "韩褶-布", "set-1", "item-4");
        when(processingOrderShortLinkService.resolve(SHORT_CODE)).thenReturn(po);
        when(clientRequestIdService.claim(eq(TENANT), eq("req-10694-none"), anyString())).thenReturn(true);
        when(productionService.resolveOrder(anyString(), eq(TENANT))).thenReturn(new Order());
        when(orderSetMapper.selectById("set-1")).thenReturn(s1);
        when(processingSetReadService.listSetOperations("po-1", "set-1", TENANT)).thenReturn(List.of(sewing));
        when(productionService.isDone(sewing)).thenReturn(false);

        assertThatThrownBy(() -> service.report(SHORT_CODE, List.of("set-1"), Map.of(),
                TENANT, WORKER, List.of(), "req-10694-none"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("没有你当前可报的待裁剪项");

        verify(productionService, never()).applyScanComplete(any(), any(), any(), any(), any(), any(),
                any(), any(), any());
    }

    @Test
    @DisplayName("🧱 类级元守卫（#10694）：read/report 共用唯一 isCutOperation 判定；任一面绕开或内联第二份判定即红")
    void readAndReportShareSingleCutPredicate() throws IOException {
        String source = serviceSource();
        String helper = methodBody(source, "private static boolean isCutOperation(");
        String read = methodBody(source, "public Map<String, Object> read(");
        String report = methodBody(source, "public Map<String, Object> report(");

        assertThat(helper)
                .contains("CUT_GROUP.equals(op.getGroupName())")
                .contains("CUT_LOGICAL_NAME.equals(")
                .contains("ProductionOperationQueryService.logicalOperationName(op.getOperationName())");
        assertThat(countOccurrences(source, "CUT_GROUP.equals("))
                .as("分组判定只允许在 isCutOperation 里出现一次").isEqualTo(1);
        assertThat(countOccurrences(source, "CUT_LOGICAL_NAME.equals("))
                .as("逻辑名裁剪判定只允许在 isCutOperation 里出现一次").isEqualTo(1);
        assertThat(countOccurrences(source, "getGroupName()"))
                .as("任何筛选点都不许绕过 helper 直接读分组").isEqualTo(1);

        assertThat(read).contains("if (!isCutOperation(op))")
                .doesNotContain("CUT_GROUP").doesNotContain("CUT_LOGICAL_NAME");
        assertThat(report).contains("if (!isCutOperation(op) || productionService.isDone(op))")
                .doesNotContain("CUT_GROUP").doesNotContain("CUT_LOGICAL_NAME");
        assertThat(countOccurrences(read + report, "isCutOperation(op)"))
                .as("读面 + 报工写面恰好各接一次同一判定").isEqualTo(2);
    }

    private static List<Map<String, Object>> cutOperationsOf(Map<String, Object> readResult) {
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sets = (List<Map<String, Object>>) readResult.get("sets");
        assertThat(sets).isNotEmpty();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> operations = (List<Map<String, Object>>) sets.get(0).get("cut_operations");
        return operations;
    }

    private static String serviceSource() throws IOException {
        String relative = "backend/admin-api/src/main/java/com/migao/admin/service/ProductionCutBatchService.java";
        Path root = Paths.get(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.exists(root.resolve(relative))) {
            root = root.getParent();
        }
        assertThat(root).as("找不到含 backend/admin-api 的仓库根").isNotNull();
        return Files.readString(root.resolve(relative), StandardCharsets.UTF_8);
    }

    private static String methodBody(String source, String signature) {
        int start = source.indexOf(signature);
        assertThat(start).as("源码中找不到 " + signature).isGreaterThanOrEqualTo(0);
        int open = source.indexOf('{', start);
        int depth = 0;
        for (int i = open; i < source.length(); i++) {
            char c = source.charAt(i);
            if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return source.substring(open + 1, i);
                }
            }
        }
        throw new AssertionError("方法体括号未闭合：" + signature);
    }

    private static int countOccurrences(String text, String needle) {
        int count = 0;
        for (int i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length())) {
            count++;
        }
        return count;
    }
}
