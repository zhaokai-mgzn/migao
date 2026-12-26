package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.StockBatchMapper;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.mapper.OrderItemMapper;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 批次回补时的「已裁剪行」策略（issue #10469）—— 独立成件，StockBatchConsumptionService 保持冻结行数。
 *
 * <p>口径：订单行一旦裁剪（{@code order_items.material_consumed_at} 非空），批次消耗就不回补；
 * 订单终止（{@code recordScrap=true}）时把该净消耗登记为报废原料。</p>
 */
final class StockBatchConsumptionScrapSupport {

    private StockBatchConsumptionScrapSupport() {
    }

    /** 取本批消耗行涉及的已裁剪订单行（id → OrderItem）；查不到或未裁剪的不在表内。 */
    static Map<String, OrderItem> consumedItems(OrderItemMapper mapper, Long tenantId,
                                                List<StockBatchConsumption> rows) {
        Map<String, OrderItem> out = new LinkedHashMap<>();
        if (mapper == null) {
            return out;
        }
        Set<String> ids = new LinkedHashSet<>();
        for (StockBatchConsumption row : rows) {
            if (StringUtils.hasText(row.getOrderItemId())) {
                ids.add(row.getOrderItemId());
            }
        }
        if (ids.isEmpty()) {
            return out;
        }
        for (OrderItem item : mapper.selectList(new QueryWrapper<OrderItem>()
                .eq("tenant_id", tenantId).in("id", ids))) {
            if (item != null && item.getMaterialConsumedAt() != null) {
                out.put(item.getId(), item);
            }
        }
        return out;
    }

    /** 按 id 取批次行（回补腿用；批次行不可删 ⇒ 查不到即账坏了，fail-closed）。 */
    static StockBatch requireBatch(StockBatchMapper mapper, Long tenantId, Long batchId, String batchNo) {
        StockBatch batch = batchById(mapper, tenantId, batchId);
        if (batch == null) {
            throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_NOT_FOUND,
                    String.format("回补失败：批次 id=%s（%s）不存在 —— 批次行不可删，出现即账目异常",
                            batchId, batchNo), 409,
                    "请人工核对 stock_batch_consumptions 与该批次；不要手工删台账行");
        }
        return batch;
    }

    private static StockBatch batchById(StockBatchMapper mapper, Long tenantId, Long batchId) {
        return mapper.selectOne(new com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<StockBatch>()
                .eq(StockBatch::getTenantId, tenantId)
                .eq(StockBatch::getId, batchId));
    }

    /**
     * 该净消耗行是否应跳过回补；是 ⇒ 返回 true，并在订单终止时登记报废原料（幂等由台账唯一键保证）。
     */
    static boolean skipAndScrap(Map<String, OrderItem> consumedItems, StockBatchConsumption row,
                                StockBatch batch, BigDecimal consumedMeters, boolean recordScrap,
                                RawMaterialScrapService scrapService, Long tenantId, String orderNo,
                                String processingOrderNo) {
        OrderItem item = consumedItems.get(row.getOrderItemId());
        if (item == null) {
            return false;
        }
        if (recordScrap && scrapService != null) {
            scrapService.recordIfAbsent(tenantId, orderNo, processingOrderNo, row.getOrderItemId(),
                    batch, consumedMeters, item.getProductName(), "订单终止，已裁剪原料不可回库");
        }
        return true;
    }
}
