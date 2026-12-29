// case_ids: PG-018, PG-057
package com.migao.admin.service;

import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 裁剪批次候选读面（issue #7647 / #10798）：三键可见面 + 同一 SKU 且余量够应做的模糊搜索。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CuttingBatchCandidateReader：裁剪批次候选 / 搜索")
class CuttingBatchCandidateReaderTest {

    private static final Long TENANT = 1L;
    private static final String ITEM = "item-cut";
    private static final String OP = "op-cut";

    @Mock
    private StockBatchConsumptionService stockBatchConsumptionService;
    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private ProcessingPositionOperationMapper positionOperationMapper;

    private CuttingBatchCandidateReader reader;

    @BeforeEach
    void setUp() {
        reader = new CuttingBatchCandidateReader(
                stockBatchConsumptionService, orderItemMapper, positionOperationMapper);
    }

    @Test
    @DisplayName("搜索：只搜同一 SKU 且余量 ≥ 应做（不减已做）的批次，按批次号包含关键词（忽略大小写）")
    void searchStaysWithinSameSkuAndEnoughForFullQty() {
        stubCuttingOp("裁剪", new BigDecimal("11"), new BigDecimal("5"));
        when(stockBatchConsumptionService.remaining(TENANT, "prod-1", 12L, true)).thenReturn(List.of(
                batchRow(1L, "PC-20261229-001", "SKU-A", "30"),   // 够裁（30 ≥ 应做 11）
                batchRow(2L, "PC-20261229-002", "SKU-B", "30"),   // 别的 SKU ⇒ 排除
                batchRow(3L, "pc-20261229-003", "SKU-A", "8"),    // 8 < 11 ⇒ 排除（误减已做 5 会算出 6 而错放）
                batchRow(4L, "PC-20261229-004", "SKU-A", "11"))); // 刚好够裁（11 ≥ 11）

        List<Map<String, Object>> hits = reader.search(TENANT, OP, "20261229");

        assertThat(hits).extracting(m -> m.get("batch_no"))
                .containsExactly("PC-20261229-001", "PC-20261229-004");
        assertThat(hits).allSatisfy(hit -> assertThat(hit.get("enough")).isEqualTo(true));
    }

    @Test
    @DisplayName("空关键词：点输入框先展示满足条件的前 8 条（FIFO）；非裁剪工序 / 别的租户不给候选")
    void blankKeywordBrowsesFirstEightAndRejectsNonCuttingOrOtherTenant() {
        stubCuttingOp("裁剪", new BigDecimal("11"), BigDecimal.ZERO);
        List<BatchStockViews.BatchRemaining> rows = new ArrayList<>();
        for (int i = 1; i <= 10; i++) {
            rows.add(batchRow(i, String.format("PC-20261229-%03d", i), "SKU-A", "30"));
        }
        rows.add(batchRow(11L, "PC-20261229-011", "SKU-A", "5")); // 余量不足 ⇒ 排除
        when(stockBatchConsumptionService.remaining(TENANT, "prod-1", 12L, true)).thenReturn(rows);

        List<Map<String, Object>> browse = reader.search(TENANT, OP, " ");

        assertThat(browse).extracting(m -> m.get("batch_no")).containsExactly(
                "PC-20261229-001", "PC-20261229-002", "PC-20261229-003", "PC-20261229-004",
                "PC-20261229-005", "PC-20261229-006", "PC-20261229-007", "PC-20261229-008");

        when(positionOperationMapper.selectById("op-sew")).thenReturn(ProcessingPositionOperation.builder()
                .id("op-sew").tenantId(TENANT).orderItemId(ITEM).operationName("车位")
                .groupName("车位").qty(new BigDecimal("11")).doneQty(BigDecimal.ZERO).deleted(0).build());
        assertThat(reader.search(TENANT, "op-sew", "PC")).isEmpty();

        when(positionOperationMapper.selectById("op-other")).thenReturn(ProcessingPositionOperation.builder()
                .id("op-other").tenantId(999L).orderItemId(ITEM).operationName("裁剪")
                .groupName("裁剪").qty(new BigDecimal("11")).doneQty(BigDecimal.ZERO).deleted(0).build());
        assertThat(reader.search(TENANT, "op-other", "PC")).isEmpty();
    }

    @Test
    @DisplayName("可见面：裁剪工序 ⇒ batch_required=true + 派工批次预填 + 候选；非裁剪 ⇒ 三键恒在的降级值")
    void viewKeepsThreeKeysAndPrefillsAssignedBatch() {
        stubCuttingOp("裁剪", new BigDecimal("11"), BigDecimal.ZERO);
        when(stockBatchConsumptionService.remaining(TENANT, "prod-1", 12L, true))
                .thenReturn(List.of(batchRow(1L, "PC-A", "SKU-A", "30")));

        Map<String, Object> view = reader.view(processingOrder(), ITEM, op("裁剪"), TENANT,
                () -> Map.of(ITEM, new StockBatchConsumptionService.BatchAssignment("PC-A", new BigDecimal("11"))));

        assertThat(view.get("batch_required")).isEqualTo(true);
        assertThat(view.get("batch_no")).isEqualTo("PC-A");
        assertThat((List<?>) view.get("batch_candidates")).hasSize(1);

        Map<String, Object> sewing = reader.view(processingOrder(), ITEM, op("车位"), TENANT, Map::of);
        assertThat(sewing).containsEntry("batch_required", false).containsEntry("batch_no", null);
        assertThat((List<?>) sewing.get("batch_candidates")).isEmpty();
    }

    private void stubCuttingOp(String name, BigDecimal qty, BigDecimal doneQty) {
        when(positionOperationMapper.selectById(OP)).thenReturn(ProcessingPositionOperation.builder()
                .id(OP).tenantId(TENANT).orderItemId(ITEM).operationName(name)
                .groupName("裁剪").qty(qty).doneQty(doneQty).deleted(0).build());
        when(orderItemMapper.selectById(ITEM)).thenReturn(OrderItem.builder()
                .id(ITEM).tenantId(TENANT).productId("prod-1").skuId(12L).skuCode("SKU-A")
                .deleted(0).build());
        when(stockBatchConsumptionService.tracksBatches(TENANT, "prod-1", 12L)).thenReturn(true);
    }

    private static ProcessingPositionOperation op(String name) {
        return ProcessingPositionOperation.builder()
                .id(OP).tenantId(TENANT).orderItemId(ITEM).operationName(name)
                .groupName("裁剪").qty(new BigDecimal("11")).doneQty(BigDecimal.ZERO).deleted(0).build();
    }

    private static ProcessingOrder processingOrder() {
        return ProcessingOrder.builder().id("po-1").tenantId(TENANT).processingOrderNo("JG-1").build();
    }

    private static BatchStockViews.BatchRemaining batchRow(long id, String batchNo, String skuCode, String remaining) {
        return new BatchStockViews.BatchRemaining(id, batchNo, "prod-1", 12L, skuCode, "RK-1", "L1",
                LocalDate.of(2026, 12, 1), new BigDecimal("12.5"), new BigDecimal(remaining),
                BigDecimal.ZERO, new BigDecimal(remaining));
    }
}
