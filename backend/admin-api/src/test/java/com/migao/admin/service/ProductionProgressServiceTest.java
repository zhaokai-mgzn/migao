// case_ids: PG-102
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.PieceworkSettlement;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionOperationHandover;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.entity.ReworkOrder;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.PieceworkSettlementMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionOperationHandoverMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.time.BusinessClock;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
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

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProductionProgressService 统一进度/撤销/移交（#10813）")
class ProductionProgressServiceTest {

    private static final Long TENANT = 1L;
    private static final String ORDER_ID = "order-1";
    private static final String PO_ID = "po-1";
    private static final String OP_ID = "op-1";
    private static final String A = "worker-a";
    private static final String B = "worker-b";
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-29T10:00:00+08:00");

    @Mock private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock private ProcessingOrderMapper processingOrderMapper;
    @Mock private ProductionWorkLogMapper workLogMapper;
    @Mock private PieceworkSettlementMapper pieceworkSettlementMapper;
    @Mock private ReworkOrderMapper reworkOrderMapper;
    @Mock private StockBatchConsumptionMapper stockBatchConsumptionMapper;
    @Mock private StockBatchConsumptionLinkService stockBatchConsumptionLinkService;
    @Mock private ProductionOperationHandoverMapper handoverMapper;
    @Mock private UserMapper userMapper;
    @Mock private OrderMapper orderMapper;
    @Mock private BusinessClock businessClock;

    @InjectMocks private ProductionProgressService service;

    private Order order;
    private ProcessingOrder po;
    private ProcessingPositionOperation op;
    private ProductionWorkLog logA;

    @BeforeEach
    void setUp() {
        MybatisConfiguration conf = new MybatisConfiguration();
        for (Class<?> entity : List.of(ProductionWorkLog.class, ProcessingPositionOperation.class,
                PieceworkSettlement.class, ReworkOrder.class, StockBatchConsumption.class,
                ProductionOperationHandover.class, User.class, Order.class, ProcessingOrder.class)) {
            TableInfoHelper.initTableInfo(new MapperBuilderAssistant(conf, ""), entity);
        }
        when(businessClock.nowOffset()).thenReturn(NOW);
        when(businessClock.today()).thenReturn(LocalDate.of(2026, 12, 29));
        order = Order.builder().id(ORDER_ID).tenantId(TENANT).status("producing").deleted(0).build();
        po = ProcessingOrder.builder().id(PO_ID).tenantId(TENANT).orderId(ORDER_ID)
                .processingOrderNo("JG-1").status("in_processing").deleted(0).build();
        op = ProcessingPositionOperation.builder().id(OP_ID).tenantId(TENANT)
                .processingOrderId(PO_ID).operationName("车缝").qty(new BigDecimal("10"))
                .doneQty(new BigDecimal("6")).carriedQty(BigDecimal.ZERO).status("done")
                .workerId(A).workerName("张三").deleted(0).build();
        logA = ProductionWorkLog.builder().id("log-a").tenantId(TENANT).processingOrderId(PO_ID)
                .operationId(OP_ID).operationName("车缝").workerId(A).workerName("张三")
                .qty(new BigDecimal("6")).qualifiedQty(new BigDecimal("6")).workType("normal")
                .workDate(LocalDate.of(2026, 12, 20)).createdAt(NOW.minusDays(1)).deleted(0).build();
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order);
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT)).thenReturn(po);
        when(processingOrderMapper.selectById(PO_ID)).thenReturn(po);
        when(positionOperationMapper.selectById(OP_ID)).thenReturn(op);
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(op));
        when(positionOperationMapper.update(any(), any())).thenReturn(1);
        when(workLogMapper.selectList(any())).thenReturn(List.of(logA));
        when(workLogMapper.update(any(), any())).thenReturn(1);
        when(reworkOrderMapper.selectList(any())).thenReturn(List.of());
        when(stockBatchConsumptionMapper.selectList(any())).thenReturn(List.of());
        when(pieceworkSettlementMapper.selectList(any())).thenReturn(List.of());
        when(pieceworkSettlementMapper.voidActive(anyString(), anyLong(), anyString(), anyString(), any())).thenReturn(1);
        when(handoverMapper.insert(any(ProductionOperationHandover.class))).thenReturn(1);
        when(workLogMapper.insert(any(ProductionWorkLog.class))).thenReturn(1);
    }

    @Test
    @DisplayName("后台撤销：void 流水后重算 done_qty（扣掉该笔），并作废命中结算单")
    void revokeRecomputesAndVoidsSettlement() {
        // 第一次 selectList 是撤销目标；recompute 的 activeNormalLogs 在 void 后为空
        when(workLogMapper.selectList(any())).thenReturn(List.of(logA), List.of());
        PieceworkSettlement settlement = PieceworkSettlement.builder().id("settle-1").build();
        when(pieceworkSettlementMapper.selectList(any())).thenReturn(List.of(settlement));

        Map<String, Object> result = service.revoke(ORDER_ID, OP_ID, List.of("log-a"), "数量记错了",
                TENANT, "admin-1", "admin_revoke", null);

        assertThat(result.get("revoked_count")).isEqualTo(1);
        assertThat(result.get("done_qty")).isEqualTo(BigDecimal.ZERO);
        assertThat(result.get("status")).isEqualTo("pending");
        verify(workLogMapper).update(any(), any());
        verify(pieceworkSettlementMapper).voidActive(eq("settle-1"), eq(TENANT), eq("admin-1"),
                anyString(), eq(NOW));
    }

    @Test
    @DisplayName("裁剪报工撤销：必须显式给 reverse_stock；true 按流水回冲，false 保留消耗")
    void cuttingRevokeRequiresHumanStockChoice() {
        op.setOperationName("裁剪-布");
        StockBatchConsumption row = StockBatchConsumption.builder().id(1L).tenantId(TENANT)
                .batchId(9L).batchNo("PC-1").reason("cutting_report").workLogId("log-a").deleted(0).build();
        when(stockBatchConsumptionMapper.selectList(any())).thenReturn(List.of(row));

        assertThatThrownBy(() -> service.revoke(ORDER_ID, OP_ID, List.of("log-a"), "记错了",
                TENANT, "admin-1", "admin_revoke", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("reverse_stock");

        service.revoke(ORDER_ID, OP_ID, List.of("log-a"), "记错了", TENANT, "admin-1",
                "admin_revoke", Boolean.TRUE);
        verify(stockBatchConsumptionLinkService).reverseByWorkLog(eq(TENANT), eq("log-a"), anyString());
    }

    @Test
    @DisplayName("裁剪报工撤销选择不回冲：库存不动，记录 kept")
    void cuttingRevokeKeepDoesNotReverseStock() {
        op.setOperationName("裁剪-布");
        StockBatchConsumption row = StockBatchConsumption.builder().id(1L).tenantId(TENANT)
                .batchId(9L).batchNo("PC-1").reason("cutting_report").workLogId("log-a").deleted(0).build();
        when(stockBatchConsumptionMapper.selectList(any())).thenReturn(List.of(row));

        Map<String, Object> result = service.revoke(ORDER_ID, OP_ID, List.of("log-a"), "记录错了",
                TENANT, "admin-1", "admin_revoke", Boolean.FALSE);

        assertThat(result.get("stock_action")).isEqualTo("kept");
        verify(stockBatchConsumptionLinkService, never()).reverseByWorkLog(anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("被返工单引用的报工不能直接撤销")
    void revokeBlockedByRework() {
        ReworkOrder rework = ReworkOrder.builder().id("rw-1").reworkNo("RW-1")
                .status("in_progress").build();
        when(reworkOrderMapper.selectList(any())).thenReturn(List.of(rework));

        assertThatThrownBy(() -> service.revoke(ORDER_ID, OP_ID, List.of("log-a"), "记错了",
                TENANT, "admin-1", "admin_revoke", null))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "REPORT_IN_REWORK");
    }

    @Test
    @DisplayName("占工移交：A 流水 voided、B 新流水落库、批次关联转移、净进度不变")
    void transferClaimMovesClaimAndStockLink() {
        User target = User.builder().id(B).tenantId(TENANT).role("worker").status("active")
                .workerNo("W-2").nickname("李四").workerOperations("[\"车缝\"]").deleted(0).build();
        when(userMapper.selectById(B)).thenReturn(target);
        StockBatchConsumption row = StockBatchConsumption.builder().id(1L).tenantId(TENANT)
                .batchId(9L).batchNo("PC-1").reason("cutting_report").workLogId("log-a").deleted(0).build();
        when(stockBatchConsumptionMapper.selectList(any())).thenReturn(List.of(row));

        Map<String, Object> result = service.transferClaim(ORDER_ID, OP_ID, B, "转给李四",
                TENANT, A, false);

        assertThat(result.get("to_worker_id")).isEqualTo(B);
        assertThat(result.get("from_worker_id")).isEqualTo(A);
        assertThat(result.get("transferred_log_ids")).asList().hasSize(1);
        verify(handoverMapper).insert(any(ProductionOperationHandover.class));
        verify(workLogMapper).insert(any(ProductionWorkLog.class));
        verify(stockBatchConsumptionLinkService).moveWorkLogLinks(eq(TENANT), eq("log-a"), anyString(), eq(OP_ID));
    }

    @Test
    @DisplayName("移交目标必须绑定同一逻辑工序")
    void transferTargetMustHaveSameOperationPermission() {
        User target = User.builder().id(B).tenantId(TENANT).role("worker").status("active")
                .workerNo("W-2").nickname("李四").workerOperations("[\"打包\"]").deleted(0).build();
        when(userMapper.selectById(B)).thenReturn(target);

        assertThatThrownBy(() -> service.transferClaim(ORDER_ID, OP_ID, B, "转给李四",
                TENANT, A, false))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("没有这道工序的权限");
    }

    @Test
    @DisplayName("可接手候选：只列同工序权限、在职、排除自己")
    void handoverCandidatesFilterByOperationAndSelf() {
        User self = User.builder().id(A).tenantId(TENANT).role("worker").status("active")
                .workerNo("W-1").nickname("张三").workerOperations("[\"车缝\"]").deleted(0).build();
        User other = User.builder().id(B).tenantId(TENANT).role("worker").status("active")
                .workerNo("W-2").nickname("李四").workerOperations("[\"车缝\"]").deleted(0).build();
        User wrong = User.builder().id("worker-c").tenantId(TENANT).role("worker").status("active")
                .workerNo("W-3").nickname("王五").workerOperations("[\"打包\"]").deleted(0).build();
        when(userMapper.selectList(any())).thenReturn(List.of(self, other, wrong));

        List<Map<String, Object>> rows = service.handoverCandidates(OP_ID, TENANT, A);

        assertThat(rows).extracting(m -> m.get("worker_id")).containsExactly(B);
    }

    @Test
    @DisplayName("重算包含 carried_qty：done_qty = carried + Σ有效 normal")
    void recomputeIncludesCarriedQty() {
        op.setCarriedQty(new BigDecimal("4"));
        op.setDoneQty(new BigDecimal("4"));
        op.setStatus("done");
        when(workLogMapper.selectList(any())).thenReturn(List.of());

        ProcessingPositionOperation updated = service.recomputeOperation(OP_ID, TENANT);

        assertThat(updated.getDoneQty()).isEqualByComparingTo("4");
        assertThat(updated.getStatus()).isEqualTo("done");
        verify(positionOperationMapper).update(any(), any());
    }

    @Test
    @DisplayName("取消返工还原：carry 来源把回退数量加回 carried_qty")
    void restoreReworkRestoresCarry() {
        ReworkOrder rework = ReworkOrder.builder().id("rw-2").tenantId(TENANT).operationId(OP_ID)
                .revertedQty(new BigDecimal("2")).revertedFrom("carry").createdBy(A).build();
        ProcessingPositionOperation before = ProcessingPositionOperation.builder().id(OP_ID).tenantId(TENANT)
                .processingOrderId(PO_ID).operationName("车缝").qty(new BigDecimal("10"))
                .doneQty(new BigDecimal("4")).carriedQty(new BigDecimal("4")).status("done")
                .deleted(0).build();
        ProcessingPositionOperation after = ProcessingPositionOperation.builder().id(OP_ID).tenantId(TENANT)
                .processingOrderId(PO_ID).operationName("车缝").qty(new BigDecimal("10"))
                .doneQty(new BigDecimal("6")).carriedQty(new BigDecimal("6")).status("done")
                .deleted(0).build();
        when(positionOperationMapper.selectById(OP_ID)).thenReturn(before, after);
        when(workLogMapper.selectList(any())).thenReturn(List.of());

        boolean restored = service.restoreRework(rework);

        assertThat(restored).isTrue();
        verify(positionOperationMapper, times(2)).update(any(), any());
    }

    @Test
    @DisplayName("取消返工还原：work_log 来源恢复 normal 与原合格数")
    void restoreReworkRestoresWorkLog() {
        ReworkOrder rework = ReworkOrder.builder().id("rw-1").tenantId(TENANT).operationId(OP_ID)
                .workLogId("log-a").revertedQty(new BigDecimal("4")).revertedFrom("work_log")
                .createdBy(A).build();
        ProductionWorkLog amended = ProductionWorkLog.builder().id("log-a").tenantId(TENANT)
                .processingOrderId(PO_ID).operationId(OP_ID).workerId(A).workerName("张三")
                .workType("rework").qualifiedQty(BigDecimal.ZERO).workDate(LocalDate.of(2026, 12, 20))
                .reworkOrderId("rw-1").deleted(0).build();
        when(workLogMapper.selectById("log-a")).thenReturn(amended);
        when(workLogMapper.selectList(any())).thenReturn(List.of());

        boolean restored = service.restoreRework(rework);

        assertThat(restored).isTrue();
        verify(workLogMapper).update(any(), any());
        verify(positionOperationMapper).update(any(), any());
    }
}
