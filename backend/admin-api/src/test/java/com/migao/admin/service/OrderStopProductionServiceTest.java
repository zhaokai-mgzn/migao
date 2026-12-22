// case_ids: OR-081
package com.migao.admin.service;

import com.migao.admin.dto.OrderStopProductionRequest;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.PieceworkSettlement;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.entity.ReworkOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.PieceworkSettlementMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.time.BusinessClock;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 改单截停并续产（issue #10418）：旧单作废/旧码失效、新单生成、已报工进度继承、
 * 勾选撤销的工序作废报工并从待做开始。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("OrderStopProductionService 改单截停并续产（issue #10418）")
class OrderStopProductionServiceTest {

    private static final Long TENANT = 1L;
    private static final String ORDER_ID = "order-1";
    private static final String OLD_PO = "po-old";
    private static final String NEW_PO = "po-new";
    private static final String OLD_ITEM_1 = "oi-old-1";
    private static final String OLD_ITEM_2 = "oi-old-2";
    private static final String NEW_ITEM_1 = "oi-new-1";
    private static final String NEW_ITEM_2 = "oi-new-2";
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-22T23:00:00+08:00");

    @Mock private OrderMapper orderMapper;
    @Mock private ProcessingOrderMapper processingOrderMapper;
    @Mock private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock private ProductionWorkLogMapper workLogMapper;
    @Mock private PieceworkSettlementMapper pieceworkSettlementMapper;
    @Mock private ReworkOrderMapper reworkOrderMapper;
    @Mock private ProcessingOrderService processingOrderService;
    @Mock private BusinessClock businessClock;

    @InjectMocks private OrderStopProductionService service;

    private Order order;
    private ProcessingOrder oldPo;
    private ProcessingOrder newPo;
    private List<ProcessingPositionOperation> oldOps;
    private List<ProcessingPositionOperation> newOps;

    @BeforeEach
    void setUp() {
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, ProductionWorkLog.class);
        TableInfoHelper.initTableInfo(assistant, ProcessingPositionOperation.class);
        TableInfoHelper.initTableInfo(assistant, PieceworkSettlement.class);
        TableInfoHelper.initTableInfo(assistant, ReworkOrder.class);
        when(businessClock.nowOffset()).thenReturn(NOW);
        order = Order.builder().id(ORDER_ID).tenantId(TENANT).orderNo("ORD-1")
                .status("producing").isOutsourced(false).build();
        oldPo = po(OLD_PO, "JG-OLD", List.of(OLD_ITEM_1, OLD_ITEM_2));
        newPo = po(NEW_PO, "JG-NEW", List.of(NEW_ITEM_1, NEW_ITEM_2));
        oldOps = new ArrayList<>(List.of(
                op("op-a", OLD_PO, OLD_ITEM_1, "精裁-布", "11", "6", "done"),
                op("op-b", OLD_PO, OLD_ITEM_1, "定型-布", "11", "11", "done"),
                op("op-c", OLD_PO, OLD_ITEM_2, "精裁-纱", "8", "8", "done"),
                op("op-pending", OLD_PO, OLD_ITEM_2, "打包-纱", "1", "0", "pending")));
        newOps = new ArrayList<>(List.of(
                op("new-a", NEW_PO, NEW_ITEM_1, "精裁-布", "11", "0", "pending"),
                op("new-b", NEW_PO, NEW_ITEM_1, "定型-布", "11", "0", "pending"),
                op("new-c", NEW_PO, NEW_ITEM_2, "精裁-纱", "8", "0", "pending")));
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order);
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT)).thenReturn(oldPo, newPo);
        when(positionOperationMapper.selectList(any())).thenReturn(oldOps, newOps);
        when(workLogMapper.selectList(any())).thenReturn(List.of());
        when(pieceworkSettlementMapper.selectList(any())).thenReturn(List.of());
        when(reworkOrderMapper.selectList(any())).thenReturn(List.of());
        when(processingOrderService.generateAfterStop(eq(ORDER_ID), eq(TENANT), anyString(),
                any(), any())).thenReturn(ProcessingOrderService.GenerateResult.ok(ORDER_ID, "JG-NEW"));
    }

    @Test
    @DisplayName("勾选撤销的工序旧报工作废且不继承；未撤销进度按套序+工序名继承到新加工单")
    void carriesProgressAndRevokesSelectedOperation() {
        ProductionWorkLog revoked = ProductionWorkLog.builder()
                .id("log-b").workerName("张三").workDate(LocalDate.of(2026, 12, 22)).build();
        when(workLogMapper.selectList(any())).thenReturn(List.of(revoked));
        PieceworkSettlement settlement = PieceworkSettlement.builder().id("settle-1").build();
        when(pieceworkSettlementMapper.selectList(any())).thenReturn(List.of(settlement));
        OrderStopProductionRequest req = new OrderStopProductionRequest();
        req.setRevokeOperationIds(List.of("op-b"));

        Map<String, Object> result = service.stopProduction(ORDER_ID, req, TENANT, "admin");

        assertThat(result.get("new_processing_order_no")).isEqualTo("JG-NEW");
        assertThat(result.get("revoked_operation_ids")).isEqualTo(List.of("op-b"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> carried = (List<Map<String, Object>>) result.get("carried_operations");
        assertThat(carried).extracting(m -> m.get("operation_id")).containsExactly("new-a", "new-c");
        assertThat(carried).extracting(m -> m.get("done_qty"))
                .containsExactly(new BigDecimal("6"), new BigDecimal("8"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> unmatched = (List<Map<String, Object>>) result.get("unmatched_operations");
        assertThat(unmatched).isEmpty();

        // 旧单取消（截停原因）→ 新单生成
        ArgumentCaptor<com.migao.admin.dto.ProcessingOrderUpdateRequest> cancel =
                ArgumentCaptor.forClass(com.migao.admin.dto.ProcessingOrderUpdateRequest.class);
        verify(processingOrderService).updateStatus(eq(OLD_PO), cancel.capture(), eq(TENANT), eq("admin"));
        assertThat(cancel.getValue().getAction()).isEqualTo("cancel");
        assertThat(cancel.getValue().getReason())
                .isEqualTo(ProcessingOrderService.CANCEL_REASON_ORDER_MODIFIED_STOPPED);
        verify(processingOrderService).generateAfterStop(eq(ORDER_ID), eq(TENANT), eq("admin"),
                any(), any());
        // 新单继承到进度 ⇒ 实际已进入生产，不能停在 generated
        verify(processingOrderService).updateStatus(eq(NEW_PO), any(), eq(TENANT), eq("admin"));

        // 撤销工序的旧报工作废 + 命中的计件结算单作废
        verify(workLogMapper).update(any(), any());
        verify(pieceworkSettlementMapper).voidActive(eq("settle-1"), eq(TENANT), eq("admin"),
                anyString(), eq(NOW));
        // 新单两个被继承的工序写入进度；撤销的 op-b 不写
        verify(positionOperationMapper, times(3)).update(any(), any());
    }

    @Test
    @DisplayName("改单后新路线没有的已报工工序不静默继承，返回 unmatched 清单")
    void reportsUnmatchedOperations() {
        oldOps.add(op("op-old-only", OLD_PO, OLD_ITEM_1, "旧特殊工序", "1", "1", "done"));
        newOps.removeIf(o -> "new-a".equals(o.getId()));
        when(positionOperationMapper.selectList(any())).thenReturn(oldOps, newOps);

        Map<String, Object> result = service.stopProduction(ORDER_ID, null, TENANT, "admin");

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> unmatched = (List<Map<String, Object>>) result.get("unmatched_operations");
        assertThat(unmatched).extracting(m -> m.get("operation_name"))
                .contains("旧特殊工序", "精裁-布");
        verify(processingOrderService).generateAfterStop(eq(ORDER_ID), eq(TENANT), eq("admin"),
                any(), any());
    }

    @Test
    @DisplayName("勾选未报工/不属于当前加工单的工序 ⇒ 422，不取消旧单")
    void rejectsRevokingPendingOperation() {
        OrderStopProductionRequest req = new OrderStopProductionRequest();
        req.setRevokeOperationIds(List.of("op-pending"));

        assertThatThrownBy(() -> service.stopProduction(ORDER_ID, req, TENANT, "admin"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("尚未报工");
        verify(processingOrderService, never()).updateStatus(anyString(), any(), anyLong(), anyString());
    }

    @Test
    @DisplayName("已报工打包/成品入库 ⇒ 拒绝截停重排")
    void rejectsStoppingAfterPackReported() {
        oldOps.add(op("op-pack", OLD_PO, OLD_ITEM_2, "打包-布", "1", "1", "done"));

        assertThatThrownBy(() -> service.stopProduction(ORDER_ID, null, TENANT, "admin"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "PRODUCTION_PACKED");
        verify(processingOrderService, never()).generateAfterStop(anyString(), anyLong(), anyString(),
                any(), any());
    }

    @Test
    @DisplayName("有未完结返工单 ⇒ 拒绝截停（避免新码无法处理旧返工单）")
    void rejectsStoppingWithOpenRework() {
        ReworkOrder rework = ReworkOrder.builder().id("rw-1").reworkNo("RW-001")
                .status(ReworkState.DRAFT).build();
        when(reworkOrderMapper.selectList(any())).thenReturn(List.of(rework));

        assertThatThrownBy(() -> service.stopProduction(ORDER_ID, null, TENANT, "admin"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "PRODUCTION_REWORK_OPEN")
                .hasMessageContaining("RW-001");
        verify(processingOrderService, never()).updateStatus(anyString(), any(), anyLong(), anyString());
    }

    @Test
    @DisplayName("重新生成新加工单失败 ⇒ 抛业务异常（外层事务回滚，旧单不丢）")
    void failsWhenGenerateFails() {
        when(processingOrderService.generateAfterStop(eq(ORDER_ID), eq(TENANT), anyString(), any(), any()))
                .thenReturn(ProcessingOrderService.GenerateResult.fail(ORDER_ID,
                        "PRODUCTION_ROUTING_NOT_FOUND", "工序库找不到路线", "补工序库"));

        assertThatThrownBy(() -> service.stopProduction(ORDER_ID, null, TENANT, "admin"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("截停后重新生成加工单失败")
                .hasMessageContaining("工序库找不到路线");
    }

    @Test
    @DisplayName("没有活跃加工单 ⇒ 409（重复截停不会静默成功）")
    void rejectsWhenNoActiveProcessingOrder() {
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT)).thenReturn(null);

        assertThatThrownBy(() -> service.stopProduction(ORDER_ID, null, TENANT, "admin"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("httpStatus", 409)
                .hasMessageContaining("没有可截停的活跃加工单");
    }

    private ProcessingOrder po(String id, String no, List<String> itemIds) {
        List<Map<String, Object>> snapshot = new ArrayList<>();
        for (String itemId : itemIds) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("itemId", itemId);
            snapshot.add(row);
        }
        return ProcessingOrder.builder().id(id).tenantId(TENANT).orderId(ORDER_ID)
                .processingOrderNo(no).status("in_processing").itemsSnapshot(snapshot).build();
    }

    private ProcessingPositionOperation op(String id, String poId, String itemId, String name,
                                            String qty, String done, String status) {
        return ProcessingPositionOperation.builder()
                .id(id).tenantId(TENANT).processingOrderId(poId).orderItemId(itemId)
                .setNo(poId + "-" + itemId).operationName(name).qty(new BigDecimal(qty))
                .doneQty(new BigDecimal(done)).status(status).deleted(0).build();
    }
}
