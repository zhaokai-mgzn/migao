// case_ids: PR-119
package com.migao.admin.service;

import com.migao.admin.dto.BatchLossViews;
import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.entity.StockBatchClosure;
import com.migao.admin.mapper.StockBatchClosureMapper;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 批次损耗结清（V277 / issue #10745）—— 口径 = 入库米数 − 累计裁出米数，用尽/报废时一次结算。
 */
@DisplayName("StockBatchClosureService 批次损耗结清（issue #10745）")
class StockBatchClosureServiceTest {

    private static final Long TENANT = 3L;
    private static final Long BATCH_ID = 7L;

    private StockBatchClosureMapper closureMapper;
    private StockBatchConsumptionMapper consumptionMapper;
    private StockBatchClosureService service;

    @BeforeEach
    void setUp() {
        closureMapper = mock(StockBatchClosureMapper.class);
        consumptionMapper = mock(StockBatchConsumptionMapper.class);
        service = new StockBatchClosureService(closureMapper, consumptionMapper);
    }

    private static BatchStockViews.BatchRemaining batch(String inbound, String unitCost) {
        return new BatchStockViews.BatchRemaining(BATCH_ID, "PC-20261228-0001", "prod-1", 12L,
                "SKU-A", "RK-1", "L1", LocalDate.of(2026, 12, 1),
                unitCost == null ? null : new BigDecimal(unitCost),
                new BigDecimal(inbound), BigDecimal.ZERO, new BigDecimal(inbound));
    }

    @Test
    @DisplayName("结清：损耗 = 入库 − 累计裁出；率 = 损耗/入库；金额 = 损耗 × 均价；原因原样落库")
    void closesWithLossEqualsInboundMinusCut() {
        when(closureMapper.selectOne(any())).thenReturn(null);
        when(consumptionMapper.sumMaterialCutByBatch(TENANT, BATCH_ID)).thenReturn(new BigDecimal("55.5"));
        when(closureMapper.insertIgnoreConflict(any(StockBatchClosure.class))).thenReturn(1);

        StockBatchClosure c = service.closeIfAbsent(TENANT, batch("60", "12.5"),
                "wc-r1", StockBatchClosure.REASON_SCRAPPED, "张三", "工人库存修正");

        ArgumentCaptor<StockBatchClosure> captor = ArgumentCaptor.forClass(StockBatchClosure.class);
        verify(closureMapper).insertIgnoreConflict(captor.capture());
        StockBatchClosure row = captor.getValue();
        assertThat(row.getInboundMeters()).isEqualByComparingTo("60");
        assertThat(row.getCutMeters()).isEqualByComparingTo("55.5");
        assertThat(row.getLossMeters()).isEqualByComparingTo("4.5");
        assertThat(row.getLossRate()).isEqualByComparingTo("0.0750");
        assertThat(row.getLossAmount()).isEqualByComparingTo("56.25");
        assertThat(row.getCloseReason()).isEqualTo("scrapped");
        assertThat(row.getStocktakeRunId()).isEqualTo("wc-r1");
        assertThat(row.getClosedBy()).isEqualTo("张三");
        assertThat(c.getLossMeters()).isEqualByComparingTo("4.5");
    }

    @Test
    @DisplayName("负数损耗（裁出 > 入库，即溢余）如实保留，不 clamp 为 0；未知均价 ⇒ 金额 null、率 null")
    void negativeLossAndUnknownCostAreKeptHonest() {
        when(closureMapper.selectOne(any())).thenReturn(null);
        when(consumptionMapper.sumMaterialCutByBatch(TENANT, BATCH_ID)).thenReturn(new BigDecimal("62"));
        when(closureMapper.insertIgnoreConflict(any(StockBatchClosure.class))).thenReturn(1);

        StockBatchClosure c = service.closeIfAbsent(TENANT, batch("60", null),
                "PD-1", StockBatchClosure.REASON_EXHAUSTED, null, null);

        assertThat(c.getLossMeters()).isEqualByComparingTo("-2");
        assertThat(c.getLossRate()).isEqualByComparingTo("-0.0333");
        assertThat(c.getLossAmount()).isNull();
    }

    @Test
    @DisplayName("幂等：并发/重放撞唯一索引 ⇒ 返回库内既有结清记录，不返回未落库候选值")
    void conflictReturnsPersistedClosure() {
        StockBatchClosure persisted = StockBatchClosure.builder()
                .id(99L).batchId(BATCH_ID).inboundMeters(new BigDecimal("60"))
                .cutMeters(new BigDecimal("56")).lossMeters(new BigDecimal("4"))
                .closeReason("exhausted").stocktakeRunId("wc-first").build();
        when(closureMapper.selectOne(any())).thenReturn(null, persisted);
        when(consumptionMapper.sumMaterialCutByBatch(TENANT, BATCH_ID)).thenReturn(new BigDecimal("55"));
        when(closureMapper.insertIgnoreConflict(any(StockBatchClosure.class))).thenReturn(0);

        StockBatchClosure c = service.closeIfAbsent(TENANT, batch("60", "10"),
                "wc-second", StockBatchClosure.REASON_EXHAUSTED, null, null);

        assertThat(c.getId()).isEqualTo(99L);
        assertThat(c.getStocktakeRunId()).isEqualTo("wc-first");
    }

    @Test
    @DisplayName("统计汇总：逐批次行 + 合计；均价未知行数显式给出；空数据合计/比率均为 null（不冒充 0）")
    void lossStatsAggregatesAndKeepsEmptyHonest() {
        StockBatchClosure known = StockBatchClosure.builder()
                .id(1L).batchId(7L).batchNo("B1").productId("p").skuId(12L).skuCode("S")
                .inboundMeters(new BigDecimal("60")).cutMeters(new BigDecimal("55"))
                .lossMeters(new BigDecimal("5")).unitCost(new BigDecimal("10"))
                .closeReason("exhausted").stocktakeRunId("r1").closedAt(OffsetDateTime.now())
                .build();
        StockBatchClosure unknown = StockBatchClosure.builder()
                .id(2L).batchId(8L).batchNo("B2").productId("p").skuId(14L).skuCode("T")
                .inboundMeters(new BigDecimal("40")).cutMeters(new BigDecimal("42"))
                .lossMeters(new BigDecimal("-2")).unitCost(null)
                .closeReason("scrapped").stocktakeRunId("r2").closedAt(OffsetDateTime.now())
                .build();
        when(closureMapper.selectList(any())).thenReturn(List.of(known, unknown));

        BatchLossViews.LossStats stats = service.lossStats(TENANT, "p", null);

        assertThat(stats.closedCount()).isEqualTo(2);
        assertThat(stats.totalInboundMeters()).isEqualByComparingTo("100");
        assertThat(stats.totalCutMeters()).isEqualByComparingTo("97");
        assertThat(stats.totalLossMeters()).isEqualByComparingTo("3");
        assertThat(stats.lossRate()).isEqualByComparingTo("0.0300");
        assertThat(stats.totalLossAmount()).isEqualByComparingTo("50");
        assertThat(stats.unknownCostCount()).isEqualTo(1);
        assertThat(stats.rows()).hasSize(2);
        assertThat(stats.rows().get(1).lossRate()).isEqualByComparingTo("-0.0500");

        when(closureMapper.selectList(any())).thenReturn(List.of());
        BatchLossViews.LossStats empty = service.lossStats(TENANT, "p", null);
        assertThat(empty.closedCount()).isZero();
        assertThat(empty.totalInboundMeters()).isNull();
        assertThat(empty.totalLossMeters()).isNull();
        assertThat(empty.lossRate()).isNull();
        assertThat(empty.totalLossAmount()).isNull();
    }
}
