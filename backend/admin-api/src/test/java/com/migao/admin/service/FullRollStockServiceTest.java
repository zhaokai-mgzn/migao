// case_ids: PG-103
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.StockBatchMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("整卷面料扫码出库批次账（issue #11062）")
class FullRollStockServiceTest {

    private static final Long TENANT = 1L;
    private static final String PRODUCT_ID = "prod-1";
    private static final Long SKU_ID = 1L;

    @Mock private StockBatchMapper stockBatchMapper;
    @Mock private StockBatchConsumptionMapper consumptionMapper;
    @Mock private StockBatchConsumptionService batchStock;
    @InjectMocks private FullRollStockService service;

    @BeforeEach
    void setUp() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, StockBatch.class);
        TableInfoHelper.initTableInfo(assistant, StockBatchConsumption.class);
    }

    private StockBatch rollBatch(long id, String batchNo, String meters, String rollLengthM) {
        StockBatch b = new StockBatch();
        b.setId(id);
        b.setTenantId(TENANT);
        b.setBatchNo(batchNo);
        b.setProductId(PRODUCT_ID);
        b.setSkuId(SKU_ID);
        b.setSkuCode("SKU-A");
        b.setQuantity(new BigDecimal(meters));
        b.setRollLengthM(new BigDecimal(rollLengthM));
        b.setDeleted(0);
        return b;
    }

    private void stubBatches(StockBatch... batches) {
        when(stockBatchMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(batches));
    }

    @Nested
    @DisplayName("整卷按卷校验")
    class Plan {

        @Test
        @DisplayName("同一批次多卷累积判余量，扣减 = 批次每卷米数")
        void planFullRollUsesBatchRollLengthAndCumulatesSameBatch() {
            stubBatches(rollBatch(1L, "PC-1", "200", "70"));
            when(batchStock.remainingMeters(eq(TENANT), any())).thenReturn(Map.of(1L, new BigDecimal("200")));

            List<StockBatchConsumptionService.Deduction> plan = service.planFullRoll(TENANT, List.of(
                    new FullRollStockService.FullRollDesignation(
                            "item-1", PRODUCT_ID, "SKU-A", "PC-1", new BigDecimal("70")),
                    new FullRollStockService.FullRollDesignation(
                            "item-1", PRODUCT_ID, "SKU-A", "PC-1", new BigDecimal("70"))));

            assertThat(plan).hasSize(2);
            assertThat(plan.get(0).meters()).isEqualByComparingTo("70");
            assertThat(plan.get(0).remainingBefore()).isEqualByComparingTo("200");
            assertThat(plan.get(1).remainingBefore()).isEqualByComparingTo("130");
            assertThat(plan.get(1).remainingBefore().subtract(plan.get(1).meters()))
                    .isEqualByComparingTo("60");
        }
    }

    @Nested
    @DisplayName("整卷出库落账")
    class Apply {

        @Test
        @DisplayName("reason=full_roll_outbound，操作人来自工人身份")
        void applyFullRollOutboundWritesFullRollReason() {
            stubBatches(rollBatch(1L, "PC-1", "200", "70"));
            when(batchStock.remainingMeters(eq(TENANT), any())).thenReturn(Map.of(1L, new BigDecimal("200")));
            List<StockBatchConsumptionService.Deduction> plan = service.planFullRoll(TENANT, List.of(
                    new FullRollStockService.FullRollDesignation(
                            "item-1", PRODUCT_ID, "SKU-A", "PC-1", new BigDecimal("70"))));

            service.applyFullRollOutbound(TENANT, "JG-1", "SO-1", plan, "张三");

            ArgumentCaptor<StockBatchConsumption> captor = ArgumentCaptor.forClass(StockBatchConsumption.class);
            verify(consumptionMapper).insert(captor.capture());
            StockBatchConsumption row = captor.getValue();
            assertThat(row.getReason()).isEqualTo(StockBatchConsumption.REASON_FULL_ROLL_OUTBOUND);
            assertThat(row.getDelta()).isEqualByComparingTo("-70");
            assertThat(row.getBeforeQty()).isEqualByComparingTo("200");
            assertThat(row.getAfterQty()).isEqualByComparingTo("130");
            assertThat(row.getOperator()).isEqualTo("张三");
        }
    }

    @Nested
    @DisplayName("候选批次")
    class Candidates {

        @Test
        @DisplayName("带余量与每卷米数（工人端按卷选择）")
        void candidatesExposeRemainingAndRollLength() {
            stubBatches(rollBatch(1L, "PC-1", "200", "70"));
            when(batchStock.remainingMeters(eq(TENANT), any())).thenReturn(Map.of(1L, new BigDecimal("200")));

            List<FullRollStockService.FullRollBatch> rows =
                    service.fullRollCandidates(TENANT, PRODUCT_ID, SKU_ID);

            assertThat(rows).hasSize(1);
            assertThat(rows.get(0).batchNo()).isEqualTo("PC-1");
            assertThat(rows.get(0).remainingMeters()).isEqualByComparingTo("200");
            assertThat(rows.get(0).rollLengthM()).isEqualByComparingTo("70");
        }
    }
}
