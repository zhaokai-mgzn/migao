// case_ids: PG-102
package com.migao.admin.service;

import com.migao.admin.entity.StockBatch;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.StockBatchMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 批次消耗 ↔ 报工流水关联 / 撤销回冲（V279，issue #10813）。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("StockBatchConsumptionLinkService 报工撤销回冲")
class StockBatchConsumptionLinkServiceTest {

    @Mock private StockBatchConsumptionMapper consumptionMapper;
    @Mock private StockBatchMapper stockBatchMapper;
    @Mock private StockBatchConsumptionService stockBatchConsumptionService;
    @InjectMocks private StockBatchConsumptionLinkService service;

    @Test
    @DisplayName("缺参数直接返回 0，不写批次台账")
    void skipsWhenLinkArgumentsMissing() {
        assertThat(service.linkWorkLog(1L, null, "item", "log", "op", null)).isZero();
        assertThat(service.moveWorkLogLinks(1L, "from", null, "op")).isZero();
        verify(consumptionMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("已回冲的报工再次回冲保持幂等")
    void reverseIsIdempotent() {
        when(consumptionMapper.selectList(any())).thenReturn(
                List.of(StockBatchConsumption.builder()
                        .id(1L).batchId(9L).reason(StockBatchConsumptionLinkService.REASON_CUTTING_REPORT_REVOKED)
                        .delta(new BigDecimal("-5")).build()));

        assertThat(service.reverseByWorkLog(1L, "log-1", "撤销")).isZero();
        verify(stockBatchMapper, never()).selectList(any());
        verify(consumptionMapper, never()).insert(any(StockBatchConsumption.class));
    }

    @Test
    @DisplayName("回冲写入原分录的精确反向行，并从当前余量重算 before/after")
    void reverseWritesExactOppositeRow() {
        StockBatchConsumption row = StockBatchConsumption.builder()
                .id(1L).batchId(9L).batchNo("B-9").productId("7").skuId(8L).skuCode("SKU-8")
                .reason(StockBatchConsumptionService.REASON_CUTTING_REPORT)
                .delta(new BigDecimal("-5")).formulaMeters(new BigDecimal("100"))
                .plannedMeters(new BigDecimal("50")).unitCost(new BigDecimal("12.5"))
                .processingOrderNo("PO-1").orderNo("ORD-1").orderItemId("ITEM-1").operationId("OP-1")
                .build();
        StockBatch batch = StockBatch.builder().id(9L).quantity(new BigDecimal("20")).build();
        when(consumptionMapper.selectList(any())).thenReturn(List.of(row));
        when(stockBatchMapper.selectList(any())).thenReturn(List.of(batch));
        when(stockBatchConsumptionService.remainingMeters(any(), any())).thenReturn(
                new java.util.HashMap<>(java.util.Map.of(9L, new BigDecimal("20"))));

        assertThat(service.reverseByWorkLog(1L, "log-1", "后台撤销报工")).isEqualTo(1);

        ArgumentCaptor<StockBatchConsumption> captor = ArgumentCaptor.forClass(StockBatchConsumption.class);
        verify(consumptionMapper).insert(captor.capture());
        StockBatchConsumption written = captor.getValue();
        assertThat(written.getDelta()).isEqualByComparingTo("5");
        assertThat(written.getFormulaMeters()).isEqualByComparingTo("-100");
        assertThat(written.getPlannedMeters()).isEqualByComparingTo("-50");
        assertThat(written.getBeforeQty()).isEqualByComparingTo("20");
        assertThat(written.getAfterQty()).isEqualByComparingTo("25");
        assertThat(written.getReason()).isEqualTo(StockBatchConsumptionLinkService.REASON_CUTTING_REPORT_REVOKED);
        assertThat(written.getWorkLogId()).isEqualTo("log-1");
        assertThat(written.getOperationId()).isEqualTo("OP-1");
    }
}
