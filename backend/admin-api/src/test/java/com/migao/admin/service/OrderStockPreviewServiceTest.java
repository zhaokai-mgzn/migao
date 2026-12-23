// case_ids: OR-081
package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.OrderCreateRequest.OrderItemRequest;
import com.migao.admin.dto.OrderStockPreviewView;
import com.migao.admin.mapper.ProcessingItemMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 下单时的批次库存预览（issue #10422）。
 *
 * <p>判据只有一条主线：**这一行在下单时有没有能裁出它的批次** —— 与派单前
 * {@code StockBatchConsumptionService#suggestedBatchNo} / 派单池 {@code stockSatisfiable}
 * 同源（同一份 {@code StockSatisfiability} 余量口径），所以下单界面能提前提示，
 * 而不是等订单创建后才发现「布料批次 —」。</p>
 *
 * <p>范围边界（同 #7091）：行级判据 = 单个批次最大余量是否足够覆盖该行需求
 * （不是池级排料 / 多行累计分配）。不参与生成加工单的行（整卷面料、无加工项的配件/赠品行）
 * 不出批次提示。</p>
 */
@DisplayName("下单库存预览：批次可满足性（issue #10422）")
class OrderStockPreviewServiceTest {

    private static final Long TENANT = 10422L;
    private static final String PRODUCT = "prod-1";
    private static final String SKU = "SKU-1";

    private ProcessingItemMapper processingItemMapper;
    private StockBatchConsumptionService batchStock;
    private OrderStockPreviewService service;

    @BeforeEach
    void setUp() {
        processingItemMapper = mock(ProcessingItemMapper.class);
        batchStock = mock(StockBatchConsumptionService.class);
        service = new OrderStockPreviewService(processingItemMapper, new ObjectMapper(), batchStock);
    }

    @Test
    @DisplayName("🔴 批次最大余量 < 需要米数 ⇒ needsBatch + 不足 + 可行动文案（商品名 / 需求 / 可用）")
    void flagsInsufficientBatchStock() {
        when(batchStock.maxRemainingByMaterial(eq(TENANT), any())).thenReturn(Map.of(demand(), new BigDecimal("5.0")));

        OrderStockPreviewView out = service.preview(List.of(fabricLine("遮光布", "7.6", "bulk_cut")), TENANT);

        assertThat(out.items()).hasSize(1);
        OrderStockPreviewView.Line line = out.items().get(0);
        assertThat(line.index()).isZero();
        assertThat(line.productName()).isEqualTo("遮光布");
        assertThat(line.needsBatch()).isTrue();
        assertThat(line.requiredMeters()).isEqualByComparingTo("7.6");
        assertThat(line.maxBatchRemaining()).isEqualByComparingTo("5.0");
        assertThat(line.batchSufficient()).isFalse();
        assertThat(line.message())
                .contains("遮光布").contains("7.6").contains("5")
                .contains("无法分配布料批次");
    }

    @Test
    @DisplayName("批次最大余量 ≥ 需要米数 ⇒ 足够、无提示文案")
    void sufficientBatchStockHasNoWarning() {
        when(batchStock.maxRemainingByMaterial(eq(TENANT), any())).thenReturn(Map.of(demand(), new BigDecimal("8.0")));

        OrderStockPreviewView out = service.preview(List.of(fabricLine("遮光布", "7.6", "bulk_cut")), TENANT);

        OrderStockPreviewView.Line line = out.items().get(0);
        assertThat(line.needsBatch()).isTrue();
        assertThat(line.batchSufficient()).isTrue();
        assertThat(line.message()).isNull();
    }

    @Test
    @DisplayName("整卷面料（full_roll）不进生产 ⇒ 不需要批次、无提示，也不查批次库存")
    void fullRollFabricDoesNotNeedBatch() {
        OrderStockPreviewView out = service.preview(List.of(fabricLine("整卷布", "72", "full_roll")), TENANT);

        assertThat(out.items()).hasSize(1);
        assertThat(out.items().get(0).needsBatch()).isFalse();
        assertThat(out.items().get(0).batchSufficient()).isTrue();
        assertThat(out.items().get(0).message()).isNull();
        verifyNoInteractions(batchStock);
    }

    @Test
    @DisplayName("非生产行（无加工项、非卖布）⇒ 不需要批次、无提示")
    void nonProductionLineDoesNotNeedBatch() {
        OrderItemRequest accessory = new OrderItemRequest();
        accessory.setProductId(PRODUCT);
        accessory.setProductName("赠品挂钩");
        accessory.setQuantity(new BigDecimal("2"));
        accessory.setProcessingInfo(Map.of("sku", SKU));

        OrderStockPreviewView out = service.preview(List.of(accessory), TENANT);

        assertThat(out.items()).hasSize(1);
        assertThat(out.items().get(0).needsBatch()).isFalse();
        assertThat(out.items().get(0).batchSufficient()).isTrue();
        verifyNoInteractions(batchStock);
    }

    @Test
    @DisplayName("请求里的 sellingMethod 参与「整卷不进生产」判定（即使 processingInfo 没带）")
    void requestSellingMethodParticipatesInClassification() {
        OrderItemRequest line = fabricLine("整卷布", "72", null);
        line.setSellingMethod("full_roll");
        // processingInfo 里不写 sellingMethod —— 判定必须也认请求层的售卖方式
        @SuppressWarnings("unchecked")
        Map<String, Object> info = (Map<String, Object>) line.getProcessingInfo();
        info.remove("sellingMethod");

        OrderStockPreviewView out = service.preview(List.of(line), TENANT);

        assertThat(out.items().get(0).needsBatch()).isFalse();
        verifyNoInteractions(batchStock);
    }

    @Test
    @DisplayName("需要米数按库存口径向上进位到 0.1 米（7.61 ⇒ 7.7），索引与入参逐行对齐")
    void roundsDemandAndKeepsIndexAlignment() {
        when(batchStock.maxRemainingByMaterial(eq(TENANT), any())).thenReturn(Map.of(demand(), new BigDecimal("7.6")));

        OrderStockPreviewView out = service.preview(List.of(
                fabricLine("遮光布", "7.61", "bulk_cut"),
                fabricLine("整卷布", "72", "full_roll")), TENANT);

        assertThat(out.items()).hasSize(2);
        assertThat(out.items().get(0).index()).isZero();
        assertThat(out.items().get(0).requiredMeters()).isEqualByComparingTo("7.7");
        assertThat(out.items().get(0).batchSufficient()).as("7.6 < 7.7 ⇒ 不足").isFalse();
        assertThat(out.items().get(1).index()).isEqualTo(1);
        assertThat(out.items().get(1).needsBatch()).isFalse();
    }

    @Test
    @DisplayName("同物料多行只查一次（去重后批量取余量，与派单池同口径）")
    void dedupesMaterialDemands() {
        when(batchStock.maxRemainingByMaterial(eq(TENANT), any())).thenReturn(Map.of(demand(), new BigDecimal("10")));

        service.preview(List.of(
                fabricLine("遮光布A", "2", "bulk_cut"),
                fabricLine("遮光布B", "3", "bulk_cut")), TENANT);

        @SuppressWarnings("unchecked")
        org.mockito.ArgumentCaptor<java.util.Collection<StockSatisfiability.MaterialDemand>> captor =
                org.mockito.ArgumentCaptor.forClass(java.util.Collection.class);
        verify(batchStock).maxRemainingByMaterial(eq(TENANT), captor.capture());
        assertThat(captor.getValue()).containsExactly(demand());
    }

    private StockSatisfiability.MaterialDemand demand() {
        return new StockSatisfiability.MaterialDemand(PRODUCT, SKU);
    }

    private OrderItemRequest fabricLine(String name, String quantity, String sellingMethod) {
        OrderItemRequest item = new OrderItemRequest();
        item.setProductId(PRODUCT);
        item.setProductName(name);
        item.setQuantity(new BigDecimal(quantity));
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("saleForm", "布料");
        if (sellingMethod != null) {
            info.put("sellingMethod", sellingMethod);
            item.setSellingMethod(sellingMethod);
        }
        info.put("sku", SKU);
        item.setProcessingInfo(info);
        return item;
    }
}
