// case_ids: OR-078, OR-086
package com.migao.admin.service;

import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.PieceworkSettlement;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.exception.PermissionDeniedException;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.PieceworkSettlementMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.QualityCheckMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.time.BusinessClock;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 订单作废（issue #10182）行为判据：
 * ① 仅管理员可操作；② 作废订单 + 衍生数据只打标记不删除；③ 计件结算单随受影响期间×工人作废；
 * ④ 已取消 / 已作废订单不可重复作废；⑤ 作废原因必填。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("OrderVoidService 订单作废")
class OrderVoidServiceTest {

    private static final Long TENANT = 1L;
    private static final String ORDER_ID = "order-1";
    private static final String PO_ID = "po-1";
    private static final String ACTOR = "admin-1";

    @Mock private OrderMapper orderMapper;
    @Mock private ProcessingOrderMapper processingOrderMapper;
    @Mock private ProcessingOrderSetMapper processingOrderSetMapper;
    @Mock private ProcessingPositionOperationMapper processingPositionOperationMapper;
    @Mock private ProductionWorkLogMapper productionWorkLogMapper;
    @Mock private QualityCheckMapper qualityCheckMapper;
    @Mock private ReworkOrderMapper reworkOrderMapper;
    @Mock private PieceworkSettlementMapper pieceworkSettlementMapper;
    @Mock private OrderStockService orderStockService;
    @Mock private OrderFeeSupport orderFeeSupport;
    @Mock private StockBatchConsumptionService stockBatchConsumptionService;
    @Mock private RoleService roleService;
    @Mock private FinishedGoodsStockMapper finishedGoodsStockMapper;

    private OrderVoidService service;

    @BeforeEach
    void setUp() {
        MybatisConfiguration configuration = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(configuration, "");
        for (Class<?> entity : List.of(Order.class, ProcessingOrder.class,
                com.migao.admin.entity.ProcessingOrderSet.class,
                com.migao.admin.entity.ProcessingPositionOperation.class,
                ProductionWorkLog.class, com.migao.admin.entity.QualityCheck.class,
                com.migao.admin.entity.ReworkOrder.class, PieceworkSettlement.class)) {
            TableInfoHelper.initTableInfo(assistant, entity);
        }
        OrderTerminationService terminationService = new OrderTerminationService(
                orderStockService, orderFeeSupport, stockBatchConsumptionService, finishedGoodsStockMapper);
        service = new OrderVoidService(orderMapper, processingOrderMapper, processingOrderSetMapper,
                processingPositionOperationMapper, productionWorkLogMapper, qualityCheckMapper,
                reworkOrderMapper, pieceworkSettlementMapper, roleService,
                new BusinessClock(Clock.fixed(Instant.parse("2026-12-19T02:00:00Z"), ZoneOffset.UTC)),
                terminationService);
        when(finishedGoodsStockMapper.selectInStockByOrder(any(), any())).thenReturn(List.of());
    }

    private Order order(String status) {
        return Order.builder()
                .id(ORDER_ID).tenantId(TENANT).orderNo("20261219000000001")
                .status(status).totalAmount(new BigDecimal("100.00"))
                .actualAmount(new BigDecimal("100.00")).refundAmount(BigDecimal.ZERO)
                .deleted(0).build();
    }

    private ProcessingOrder processingOrder() {
        return ProcessingOrder.builder()
                .id(PO_ID).tenantId(TENANT).orderId(ORDER_ID)
                .processingOrderNo("JG-20261219-0001").status("completed").deleted(0).build();
    }

    private void adminCanOperate() {
        when(roleService.getUserPermissions(ACTOR)).thenReturn(List.of("*"));
        Order confirmed = order("confirmed");
        confirmed.setStockReservedAt(java.time.OffsetDateTime.now());
        confirmed.setSalesConfirmedAt(java.time.OffsetDateTime.now());
        when(orderMapper.selectOne(any())).thenReturn(confirmed);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(processingOrderMapper.selectList(any())).thenReturn(List.of(processingOrder()));
        when(productionWorkLogMapper.selectList(any())).thenReturn(List.of(
                ProductionWorkLog.builder().id("log-1").tenantId(TENANT).processingOrderId(PO_ID)
                        .workerName("张三").workDate(LocalDate.of(2026, 12, 18)).deleted(0).build()));
        when(pieceworkSettlementMapper.selectList(any())).thenReturn(List.of(
                PieceworkSettlement.builder().id("st-1").tenantId(TENANT)
                        .period("2026-12").workerName("张三").deleted(0).build()));
        when(orderFeeSupport.effectiveActualAmount(any())).thenReturn(new BigDecimal("100.00"));
    }

    @Test
    @DisplayName("非管理员不可作废（403，零写入）")
    void nonAdminIsRejected() {
        when(roleService.getUserPermissions(ACTOR)).thenReturn(List.of("order:view", "order:manage"));

        assertThatThrownBy(() -> service.voidOrder(ORDER_ID, "录错单", TENANT, ACTOR))
                .isInstanceOf(PermissionDeniedException.class);

        verify(orderMapper, never()).update(any(), any());
        verify(processingOrderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("管理员作废：订单/加工单/衍生数据打标记（不删除），计件结算单联动作废，库存余额回补")
    void adminVoidMarksEverythingWithoutDeleting() {
        adminCanOperate();

        service.voidOrder(ORDER_ID, "录错单", TENANT, ACTOR);

        verify(orderMapper).update(any(), any());
        // 加工单：未取消的走状态+作废两段，已取消的补作废标记（两条 update 都在同一次调用里）
        verify(processingOrderMapper, org.mockito.Mockito.times(2)).update(any(), any());
        verify(processingOrderSetMapper).update(any(), any());
        verify(processingPositionOperationMapper).update(any(), any());
        verify(productionWorkLogMapper).update(any(), any());
        verify(qualityCheckMapper).update(any(), any());
        verify(reworkOrderMapper).update(any(), any());
        verify(stockBatchConsumptionService).reverseForTermination(eq(TENANT), eq("JG-20261219-0001"),
                eq("20261219000000001"), anyString());
        verify(pieceworkSettlementMapper).voidActive(eq("st-1"), eq(TENANT), eq(ACTOR), anyString(), any());
        verify(orderStockService).releaseStockReservation(ORDER_ID);
        verify(orderStockService).reverseSalesAtTermination(ORDER_ID);
        verify(orderFeeSupport).recordRefundFinanceTransaction(any(Order.class), any(BigDecimal.class),
                eq("refund"), anyString());
        // 只打标记：没有删除调用（覆盖订单 / 加工单 / 套 / 工序 / 报工 / 质检 / 返工 / 结算）
        verify(orderMapper, never()).deleteById(anyString());
        verify(processingOrderMapper, never()).deleteById(anyString());
        verify(processingOrderSetMapper, never()).deleteById(anyString());
        verify(processingPositionOperationMapper, never()).deleteById(anyString());
        verify(productionWorkLogMapper, never()).deleteById(anyString());
        verify(qualityCheckMapper, never()).deleteById(anyString());
        verify(reworkOrderMapper, never()).deleteById(anyString());
        verify(pieceworkSettlementMapper, never()).deleteById(anyString());
    }

    @Test
    @DisplayName("已发货订单直接作废被拒（409），零写入")
    void shippedOrderIsRejectedBeforeAnyWrite() {
        when(roleService.getUserPermissions(ACTOR)).thenReturn(List.of("*"));
        Order shipped = order(OrderStatusTransitions.SHIPPED);
        shipped.setShippedAt(java.time.OffsetDateTime.now());
        when(orderMapper.selectOne(any())).thenReturn(shipped);

        assertThatThrownBy(() -> service.voidOrder(ORDER_ID, "录错单", TENANT, ACTOR))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已发货");

        verify(orderMapper, never()).update(any(), any());
        verify(processingOrderMapper, never()).update(any(), any());
        verify(orderStockService, never()).releaseStockReservation(any());
        verify(stockBatchConsumptionService, never()).reverseForTermination(any(), any(), any(), any());
    }

    @Test
    @DisplayName("仍有成品在库的订单直接作废被拒（409），必须先成品冲销")
    void orderWithFinishedGoodsInStockIsRejected() {
        when(roleService.getUserPermissions(ACTOR)).thenReturn(List.of("*"));
        Order confirmed = order("confirmed");
        confirmed.setStockReservedAt(java.time.OffsetDateTime.now());
        confirmed.setSalesConfirmedAt(java.time.OffsetDateTime.now());
        when(orderMapper.selectOne(any())).thenReturn(confirmed);
        when(finishedGoodsStockMapper.selectInStockByOrder(TENANT, ORDER_ID)).thenReturn(List.of(
                FinishedGoodsStock.builder().id(9L).tenantId(TENANT).orderId(ORDER_ID)
                        .status(FinishedGoodsStock.STATUS_IN_STOCK).build()));

        assertThatThrownBy(() -> service.voidOrder(ORDER_ID, "录错单", TENANT, ACTOR))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("成品在库");

        verify(orderMapper, never()).update(any(), any());
        verify(processingOrderMapper, never()).update(any(), any());
        verify(orderStockService, never()).releaseStockReservation(any());
        verify(stockBatchConsumptionService, never()).reverseForTermination(any(), any(), any(), any());
    }

    @Test
    @DisplayName("已取消/已作废订单不可重复作废（409）")
    void alreadyCancelledIsRejected() {
        when(roleService.getUserPermissions(ACTOR)).thenReturn(List.of("*"));
        when(orderMapper.selectOne(any())).thenReturn(order("cancelled"));

        assertThatThrownBy(() -> service.voidOrder(ORDER_ID, "重复", TENANT, ACTOR))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不能重复作废");
        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("作废原因必填")
    void reasonIsRequired() {
        when(roleService.getUserPermissions(ACTOR)).thenReturn(List.of("*"));

        assertThatThrownBy(() -> service.voidOrder(ORDER_ID, "  ", TENANT, ACTOR))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("作废订单必须填写原因");
        verify(orderMapper, never()).selectOne(any());
    }
}
