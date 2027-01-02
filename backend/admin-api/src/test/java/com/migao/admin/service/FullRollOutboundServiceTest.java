// case_ids: PG-103
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.OutboundOrderView;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.worker.WorkerIdentity;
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
import org.apache.ibatis.builder.MapperBuilderAssistant;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 整卷面料单扫码出库（issue #11062）。
 *
 * <p>纯整卷：登记完面料单转出库完成；混合单：只写订单级「整卷已登记」标记，面料单状态留给
 * 散剪裁剪完工流转，绝不能在裁剪未完成时提前出库完成。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("整卷面料单扫码出库")
class FullRollOutboundServiceTest {

    private static final Long TENANT = 1L;
    private static final WorkerIdentity WORKER =
            new WorkerIdentity("worker-1", "张三", WorkerIdentity.SOURCE_SERVER_SESSION, "sess-1");

    @Mock private OrderItemMapper orderItemMapper;
    @Mock private OrderMapper orderMapper;
    @Mock private ProcessingOrderMapper processingOrderMapper;
    @Mock private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock private StockBatchConsumptionService batchStock;
    @Mock private OutboundOrderService outboundOrderService;

    private FullRollOutboundService service;

    @BeforeEach
    void setUp() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, ProcessingOrder.class);
        service = new FullRollOutboundService(orderItemMapper, orderMapper, processingOrderMapper,
                positionOperationMapper, batchStock, outboundOrderService, new ObjectMapper());
    }

    private Order order() {
        return Order.builder().id("order-1").tenantId(TENANT).orderNo("SO-1").build();
    }

    private ProcessingOrder po(String status) {
        return ProcessingOrder.builder()
                .id("po-1").tenantId(TENANT).orderId("order-1")
                .processingOrderNo("JG-1").orderKind("outbound").status(status)
                .deleted(0).build();
    }

    private OrderItem fullRollItem() {
        return OrderItem.builder()
                .id("item-1").tenantId(TENANT).orderId("order-1")
                .productId("prod-1").skuId(12L).skuCode("SKU-A")
                .productName("遮光布").quantity(new BigDecimal("140"))
                .sellingMethod("full_roll").rollCount(2).rollLengthM(new BigDecimal("70"))
                .processingInfo(Map.of("sellingMethod", "full_roll"))
                .deleted(0).build();
    }

    private StockBatchConsumptionService.Deduction deduction(String batchNo, String before) {
        return new StockBatchConsumptionService.Deduction(
                1L, batchNo, "prod-1", 12L, "SKU-A", "item-1",
                new BigDecimal("70"), new BigDecimal("70"), new BigDecimal("12.5"),
                new BigDecimal(before));
    }

    @Test
    @DisplayName("纯整卷：登记批次出库 → 订单级标记 + 批次扣账 + 原料出库单 + 面料单出库完成")
    void pureFullRollMarksOutboundCompleted() {
        Order order = order();
        ProcessingOrder po = po("generated");
        when(orderItemMapper.selectList(any())).thenReturn(List.of(fullRollItem()));
        when(outboundOrderService.findFullRollOutbound("order-1", TENANT)).thenReturn(null);
        when(batchStock.planFullRoll(eq(TENANT), anyList()))
                .thenReturn(List.of(deduction("PC-1", "200"), deduction("PC-2", "100")));
        when(outboundOrderService.recordFullRollOutbound(eq(order), anyList(), eq("张三")))
                .thenReturn(outboundView("CK-1"));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of());

        Map<String, Object> result = service.register(po, order,
                List.of(new FullRollOutboundService.RollSelection("item-1", "PC-1"),
                        new FullRollOutboundService.RollSelection("item-1", "PC-2")),
                WORKER, TENANT);

        assertThat(result.get("outbound_no")).isEqualTo("CK-1");
        assertThat(result.get("registered_rolls")).isEqualTo(2);
        verify(batchStock).applyFullRollOutbound(eq(TENANT), eq("JG-1"), eq("SO-1"), anyList(), eq("张三"));
        verify(orderMapper).update(eq(null), any());
        ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper<ProcessingOrder>> poUpdate =
                ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper.class);
        verify(processingOrderMapper).update(eq(null), poUpdate.capture());
        assertThat(poUpdate.getValue().getSqlSet()).contains("outbound_completed");
    }

    @Test
    @DisplayName("混合单（仍有裁剪工序）：只登记整卷出库，不把面料单状态提前改成出库完成")
    void mixedOrderLeavesCuttingStatusToProduction() {
        Order order = order();
        ProcessingOrder po = po("generated");
        OrderItem bulkCut = OrderItem.builder()
                .id("item-cut").tenantId(TENANT).orderId("order-1")
                .productId("prod-2").skuId(13L).skuCode("SKU-B")
                .productName("散剪布").quantity(new BigDecimal("10"))
                .sellingMethod("bulk_cut")
                .processingInfo(Map.of("saleForm", "布料", "sellingMethod", "bulk_cut"))
                .deleted(0).build();
        when(orderItemMapper.selectList(any())).thenReturn(List.of(fullRollItem(), bulkCut));
        when(outboundOrderService.findFullRollOutbound("order-1", TENANT)).thenReturn(null);
        when(batchStock.planFullRoll(eq(TENANT), anyList()))
                .thenReturn(List.of(deduction("PC-1", "200"), deduction("PC-2", "100")));
        when(outboundOrderService.recordFullRollOutbound(eq(order), anyList(), eq("张三")))
                .thenReturn(outboundView("CK-1"));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                ProcessingPositionOperation.builder().id("op-1").tenantId(TENANT)
                        .processingOrderId("po-1").deleted(0).build()));

        service.register(po, order,
                List.of(new FullRollOutboundService.RollSelection("item-1", "PC-1"),
                        new FullRollOutboundService.RollSelection("item-1", "PC-2")),
                WORKER, TENANT);

        verify(orderMapper).update(eq(null), any());
        verify(processingOrderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("同一整卷重复登记：失败且不再次扣批次、不再次出库")
    void duplicateRegistrationIsRejected() {
        Order order = order();
        ProcessingOrder po = po("generated");
        when(orderItemMapper.selectList(any())).thenReturn(List.of(fullRollItem()));
        when(outboundOrderService.findFullRollOutbound("order-1", TENANT))
                .thenReturn(outboundView("CK-1"));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.register(po, order,
                        List.of(new FullRollOutboundService.RollSelection("item-1", "PC-1")),
                        WORKER, TENANT))
                .hasMessageContaining("已经登记过出库");
        verify(batchStock, never()).applyFullRollOutbound(any(), any(), any(), anyList(), any());
        verify(outboundOrderService, never()).recordFullRollOutbound(any(), anyList(), any());
    }

    private OutboundOrderView outboundView(String no) {
        OutboundOrderView view = new OutboundOrderView();
        view.setOutboundNo(no);
        return view;
    }
}
