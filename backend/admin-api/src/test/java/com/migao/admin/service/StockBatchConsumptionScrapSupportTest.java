// case_ids: OR-085
package com.migao.admin.service;

import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.mapper.OrderItemMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 批次回补的已裁剪行策略（issue #10469）—— 独立成件后的纯行为判据。 */
@ExtendWith(MockitoExtension.class)
class StockBatchConsumptionScrapSupportTest {

    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private RawMaterialScrapService scrapService;

    private StockBatchConsumption row(String itemId) {
        return StockBatchConsumption.builder().id(1L).tenantId(1L).batchId(77L).batchNo("PC-1")
                .orderItemId(itemId).delta(new BigDecimal("-2.7")).build();
    }

    private StockBatch batch() {
        return StockBatch.builder().id(77L).tenantId(1L).batchNo("PC-1").productId("prod-1")
                .skuId(12L).skuCode("SKU-1").dyeLot("L1").build();
    }

    @Test
    @DisplayName("consumedItems：只返回 material_consumed_at 非空的订单行")
    void consumedItemsKeepsOnlyCutRows() {
        OrderItem cut = OrderItem.builder().id("item-1").tenantId(1L).productName("布艺")
                .materialConsumedAt(OffsetDateTime.now()).build();
        OrderItem uncut = OrderItem.builder().id("item-2").tenantId(1L).productName("纱帘").build();
        when(orderItemMapper.selectList(any())).thenReturn(List.of(cut, uncut));

        Map<String, OrderItem> result = StockBatchConsumptionScrapSupport.consumedItems(
                orderItemMapper, 1L, List.of(row("item-1"), row("item-2")));

        assertThat(result).containsOnlyKeys("item-1");
        assertThat(result.get("item-1").getProductName()).isEqualTo("布艺");
    }

    @Test
    @DisplayName("skipAndScrap：已裁剪行返回 true；终止时登记报废，停止生产不登记")
    void skipAndScrapRespectsTerminationFlag() {
        OrderItem cut = OrderItem.builder().id("item-1").tenantId(1L).productName("布艺")
                .materialConsumedAt(OffsetDateTime.now()).build();
        Map<String, OrderItem> items = Map.of("item-1", cut);
        StockBatchConsumption row = row("item-1");
        StockBatch batch = batch();

        assertThat(StockBatchConsumptionScrapSupport.skipAndScrap(items, row, batch,
                new BigDecimal("2.7"), false, scrapService, 1L, "ORD-1", "JG-1")).isTrue();
        verify(scrapService, never()).recordIfAbsent(any(), any(), any(), any(), any(), any(), any(), any());

        assertThat(StockBatchConsumptionScrapSupport.skipAndScrap(items, row, batch,
                new BigDecimal("2.7"), true, scrapService, 1L, "ORD-1", "JG-1")).isTrue();
        verify(scrapService).recordIfAbsent(1L, "ORD-1", "JG-1", "item-1", batch,
                new BigDecimal("2.7"), "布艺", "订单终止，已裁剪原料不可回库");
    }

    @Test
    @DisplayName("skipAndScrap：未裁剪行返回 false（继续原回补口径）")
    void skipAndScrapLeavesUncutRowAlone() {
        assertThat(StockBatchConsumptionScrapSupport.skipAndScrap(Map.of(), row("item-2"),
                batch(), new BigDecimal("2.7"), true, scrapService, 1L, "ORD-1", "JG-1")).isFalse();
        verify(scrapService, never()).recordIfAbsent(any(), any(), any(), any(), any(), any(), any(), any());
    }
}
