package com.migao.admin.service;

import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Supplier;

/**
 * 裁剪批次候选的**只读**实现（issue #7647 / #10798）：
 * 扫码视图的三键（`batch_required` / `batch_no` / `batch_candidates`）与工人端批次模糊搜索。
 *
 * <p>从 {@code ProductionService} 拆出（LOC 冻结：该文件只许缩短）。判定与记账面仍是同一份：
 * 「要批次」= 裁剪工序 + 该 SKU 有批次入库（{@link #cuttingBatchItem}），候选取数 =
 * {@code StockBatchConsumptionService#remaining}，SKU 一致性 = {@link StockSatisfiability#sameSku}。</p>
 *
 * <p>🔴 搜索范围 = 同一 SKU 且余量 ≥ 应做数量（裁剪按需一次裁剪到位，不减已做）；余量不足不返回。</p>
 */
public class CuttingBatchCandidateReader {

    private final StockBatchConsumptionService stockBatchConsumptionService;
    private final OrderItemMapper orderItemMapper;
    private final ProcessingPositionOperationMapper positionOperationMapper;

    public CuttingBatchCandidateReader(StockBatchConsumptionService stockBatchConsumptionService,
                                       OrderItemMapper orderItemMapper,
                                       ProcessingPositionOperationMapper positionOperationMapper) {
        this.stockBatchConsumptionService = stockBatchConsumptionService;
        this.orderItemMapper = orderItemMapper;
        this.positionOperationMapper = positionOperationMapper;
    }

    /**
     * 本道工序是否要确认批次（**唯一判据**，解析面与记账面共用 —— 两处各写一份必然漂）。
     *
     * @return 该行明细（需要批次时）；`null` = 本道工序不涉及裁剪批次（非「裁剪」/ 明细取不到 /
     *         该 SKU 零批次入库 / 批次服务未装配）
     */
    public OrderItem cuttingBatchItem(ProcessingPositionOperation op, Long tenantId) {
        if (stockBatchConsumptionService == null || op == null
                || !ProductionService.OPERATION_CUTTING.equals(
                        ProductionOperationQueryService.logicalOperationName(op.getOperationName()))
                || !StringUtils.hasText(op.getOrderItemId())) {
            return null;
        }
        OrderItem item = orderItemMapper.selectById(op.getOrderItemId());
        if (item == null || !tenantId.equals(item.getTenantId())
                || !Integer.valueOf(0).equals(item.getDeleted())) {
            return null; // 取不到 = 不知道是哪一行的布 ⇒ 不猜、不拦生产（解析面同款降级）
        }
        return stockBatchConsumptionService.tracksBatches(tenantId, item.getProductId(), item.getSkuId())
                ? item : null;
    }

    /**
     * 裁剪批次**可见面**（issue #7647）：三键恒在 —— `batch_required` / `batch_no` / `batch_candidates`。
     * 候选上限 8 条（常驻面克制），按入库先后（FIFO）。
     *
     * @param assignments 派工指定批次（懒取：只在需要时查台账）
     */
    public Map<String, Object> view(ProcessingOrder po, String orderItemId, ProcessingPositionOperation op,
                                    Long tenantId,
                                    Supplier<Map<String, StockBatchConsumptionService.BatchAssignment>> assignments) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("batch_required", Boolean.FALSE);
        view.put("batch_no", null);
        view.put("batch_candidates", List.of());
        OrderItem item = cuttingBatchItem(op, tenantId);
        if (item == null || (StringUtils.hasText(orderItemId) && !orderItemId.equals(item.getId()))) {
            return view;
        }
        view.put("batch_required", Boolean.TRUE);
        if (po != null) {
            StockBatchConsumptionService.BatchAssignment assignment = assignments.get().get(item.getId());
            if (assignment != null) {
                view.put("batch_no", assignment.batchNo());
            }
        }
        view.put("batch_candidates", candidates(item, op, tenantId, null, 8, false));
        return view;
    }

    /**
     * 裁剪批次候选 / **模糊搜索**（issue #10798）：空关键词 = 前 8 条满足条件的批次（点输入框即展示）；
     * 有关键词 = 在同一批满足条件的批次里按批次号包含关键词（忽略大小写）取前 20 条。
     *
     * @param operationId 工序实例 id（非裁剪 / 不属于本租户 ⇒ 空列表）
     */
    public List<Map<String, Object>> search(Long tenantId, String operationId, String keyword) {
        if (!StringUtils.hasText(operationId)) {
            return List.of();
        }
        ProcessingPositionOperation op = positionOperationMapper.selectById(operationId);
        if (op == null || (op.getTenantId() != null && !tenantId.equals(op.getTenantId()))) {
            return List.of();
        }
        OrderItem item = cuttingBatchItem(op, tenantId);
        if (item == null) {
            return List.of();
        }
        boolean hasKeyword = StringUtils.hasText(keyword);
        return candidates(item, op, tenantId, hasKeyword ? keyword : null, hasKeyword ? 20 : 8, true);
    }

    /** 裁剪批次候选（同 SKU；keyword 非空 ⇒ 批次号包含关键词，忽略大小写；enoughOnly ⇒ 余量 ≥ 应做）。 */
    private List<Map<String, Object>> candidates(OrderItem item, ProcessingPositionOperation op,
                                                 Long tenantId, String keyword, int limit, boolean enoughOnly) {
        if (stockBatchConsumptionService == null) {
            return List.of();
        }
        // 裁剪按需一次裁剪到位（用户 2026-12-29 裁定）：用料需求 = 应做数量，不减已做
        BigDecimal needed = op.getQty();
        String query = keyword == null ? "" : keyword.trim().toLowerCase(Locale.ROOT);
        List<Map<String, Object>> out = new ArrayList<>();
        for (BatchStockViews.BatchRemaining row
                : stockBatchConsumptionService.remaining(tenantId, item.getProductId(), item.getSkuId(), true)) {
            if (out.size() >= limit) {
                break;
            }
            if (!StockSatisfiability.sameSku(item.getSkuCode(), row.skuCode())) { continue; }
            if (!query.isEmpty()
                    && (row.batchNo() == null || !row.batchNo().toLowerCase(Locale.ROOT).contains(query))) {
                continue;
            }
            boolean enough = needed == null || row.remainingMeters().compareTo(needed) >= 0;
            if (enoughOnly && !enough) { continue; }
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("batch_no", row.batchNo());
            c.put("remaining_meters", row.remainingMeters());
            c.put("enough", enough);
            out.add(c);
        }
        return out;
    }
}
