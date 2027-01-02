package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.OutboundOrderView;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.worker.WorkerIdentity;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 整卷面料单扫码出库（issue #11062）。
 *
 * <p>整卷单在「面料单」（{@code processing_orders.order_kind=outbound}，无工序）上印整单码；
 * 工人扫码后按卷逐卷指定批次并登记出库。本服务负责：读面（整卷行 + 候选批次 + 已登记状态）、
 * 写入面（校验批次 → 扣批次账 → 生成原料出库单 → 面料单出库完成）。订单状态**仍待发货**，
 * 发货动作另走既有流程；发货前置由 {@code OrderShipGuard} 要求面料单出库完成。</p>
 */
@Service
@RequiredArgsConstructor
public class FullRollOutboundService {

    private final OrderItemMapper orderItemMapper;
    private final OrderMapper orderMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    private final ProcessingPositionOperationMapper positionOperationMapper;
    private final StockBatchConsumptionService batchStock;
    private final OutboundOrderService outboundOrderService;
    private final ObjectMapper objectMapper;

    /** 工人选的一卷批次（一行 = 一卷）。 */
    public record RollSelection(String orderItemId, String batchNo) {
    }

    /** 该订单是否为整卷面料单（至少一行 full_roll 布料行）。 */
    public boolean isFullRoll(ProcessingOrder po, Long tenantId) {
        return po != null && !fullRollItems(po, tenantId).isEmpty();
    }

    /** 读面：整卷行、每卷候选批次、是否已登记出库。 */
    public Map<String, Object> read(ProcessingOrder po, Order order, Long tenantId) {
        List<OrderItem> items = fullRollItems(po, tenantId);
        OutboundOrderView existing = outboundOrderService.findFullRollOutbound(order.getId(), tenantId);
        List<StockBatchConsumptionService.FullRollOutboundRow> batchRows =
                batchStock.fullRollOutboundRows(tenantId, po.getProcessingOrderNo());

        List<Map<String, Object>> itemViews = new ArrayList<>();
        for (OrderItem item : items) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("order_item_id", item.getId());
            row.put("product_name", item.getProductName());
            row.put("sku", item.getSkuCode());
            row.put("quantity", item.getQuantity());
            row.put("unit", "m");
            row.put("selling_method", item.getSellingMethod());
            row.put("roll_count", rollCountOf(item));
            row.put("roll_length_m", perRollMeters(item));

            List<Map<String, Object>> candidates = new ArrayList<>();
            for (StockBatchConsumptionService.FullRollBatch b
                    : batchStock.fullRollCandidates(tenantId, item.getProductId(), item.getSkuId())) {
                Map<String, Object> c = new LinkedHashMap<>();
                c.put("batch_no", b.batchNo());
                c.put("remaining_meters", b.remainingMeters());
                c.put("roll_length_m", b.rollLengthM());
                c.put("received_date", b.receivedDate());
                candidates.add(c);
            }
            row.put("candidates", candidates);

            List<Map<String, Object>> registered = new ArrayList<>();
            for (StockBatchConsumptionService.FullRollOutboundRow b : batchRows) {
                if (!StringUtils.hasText(b.orderItemId())
                        || !b.orderItemId().equals(item.getId())) {
                    continue;
                }
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("batch_no", b.batchNo());
                r.put("meters", b.meters());
                registered.add(r);
            }
            row.put("outbound_batches", registered);
            itemViews.add(row);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("mode", "full_roll");
        result.put("processing_order_id", po.getId());
        result.put("processing_order_no", po.getProcessingOrderNo());
        result.put("order_id", po.getOrderId());
        result.put("order_no", order.getOrderNo());
        result.put("customer_name", order.getCustomerName());
        result.put("created_by_name", order.getCreatedByName());
        result.put("order_kind", po.getOrderKind());
        result.put("full_roll_items", itemViews);
        result.put("outbound_registered", existing != null);
        result.put("outbound_no", existing == null ? null : existing.getOutboundNo());
        result.put("sets", List.of());
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("total_sets", 0);
        summary.put("cut_sets", 0);
        summary.put("pending_sets", 0);
        summary.put("completed_sets", 0);
        summary.put("selectable_sets", 0);
        summary.put("eligible_operations", 0);
        result.put("summary", summary);
        return result;
    }

    /**
     * 登记整卷出库：逐卷校验批次 → 扣批次账 → 生成原料出库单（带批次）→ 面料单出库完成。
     * 订单状态不变（仍待发货）。调用方负责幂等占位与短码/工人身份校验。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> register(ProcessingOrder po, Order order,
                                        List<RollSelection> rolls, WorkerIdentity identity,
                                        Long tenantId) {
        List<OrderItem> items = fullRollItems(po, tenantId);
        if (items.isEmpty()) {
            throw BusinessException.validationError("这张面料单不是整卷单，不能整卷登记出库");
        }
        if (rolls == null || rolls.isEmpty()) {
            throw BusinessException.validationError("请按卷选择整卷批次后再登记出库");
        }
        OutboundOrderView existing = outboundOrderService.findFullRollOutbound(order.getId(), tenantId);
        if (existing != null) {
            throw new BusinessException("FULL_ROLL_OUTBOUND_ALREADY_RECORDED",
                    "这张整卷面料单已经登记过出库（" + existing.getOutboundNo() + "），不要重复登记", 409,
                    "如需改批次请联系商家处理；不要再次提交");
        }

        Map<String, OrderItem> itemById = new LinkedHashMap<>();
        for (OrderItem item : items) {
            itemById.put(item.getId(), item);
        }
        Map<String, List<String>> batchesByItem = new LinkedHashMap<>();
        for (RollSelection roll : rolls) {
            if (roll == null || !StringUtils.hasText(roll.orderItemId())) {
                throw BusinessException.validationError("整卷出库行缺少订单明细行");
            }
            OrderItem item = itemById.get(roll.orderItemId());
            if (item == null) {
                throw BusinessException.validationError("整卷出库行不属于本面料单的整卷商品行");
            }
            if (!StringUtils.hasText(roll.batchNo())) {
                throw BusinessException.validationError(
                        "「" + item.getProductName() + "」还有卷没有选择批次（本次未记账）");
            }
            batchesByItem.computeIfAbsent(item.getId(), k -> new ArrayList<>()).add(roll.batchNo().trim());
        }
        for (OrderItem item : items) {
            int expected = rollCountOf(item);
            int actual = batchesByItem.getOrDefault(item.getId(), List.of()).size();
            if (actual != expected) {
                throw BusinessException.validationError(
                        "「" + item.getProductName() + "」有 " + expected + " 卷，需要逐卷指定批次（已指定 "
                                + actual + " 卷；本次未记账）");
            }
        }

        List<StockBatchConsumptionService.FullRollDesignation> designations = new ArrayList<>();
        for (Map.Entry<String, List<String>> entry : batchesByItem.entrySet()) {
            OrderItem item = itemById.get(entry.getKey());
            for (String batchNo : entry.getValue()) {
                designations.add(new StockBatchConsumptionService.FullRollDesignation(
                        item.getId(), item.getProductId(), item.getSkuCode(), batchNo, perRollMeters(item)));
            }
        }
        List<StockBatchConsumptionService.Deduction> plan =
                batchStock.planFullRoll(tenantId, designations);

        String operator = identity == null ? null
                : (StringUtils.hasText(identity.workerName()) ? identity.workerName() : identity.workerId());
        List<OutboundOrderService.FullRollOutboundLine> outboundLines = new ArrayList<>();
        for (StockBatchConsumptionService.Deduction d : plan) {
            OrderItem item = itemById.get(d.orderItemId());
            outboundLines.add(new OutboundOrderService.FullRollOutboundLine(
                    d.orderItemId(), d.skuId(), d.productId(), d.skuCode(),
                    item == null ? null : item.getProductName(), d.batchNo(), d.meters(), d.unitCost()));
        }
        OutboundOrderView outbound = outboundOrderService.recordFullRollOutbound(order, outboundLines, operator);
        batchStock.applyFullRollOutbound(tenantId, po.getProcessingOrderNo(), order.getOrderNo(), plan, operator);
        OffsetDateTime now = OffsetDateTime.now();
        // 订单级标记：发货守卫要求整卷先登记批次出库；订单本身仍待发货（用户裁定）。
        orderMapper.update(null, new LambdaUpdateWrapper<Order>()
                .eq(Order::getId, order.getId())
                .eq(Order::getTenantId, tenantId)
                .set(Order::getFullRollOutboundAt, now));

        // 纯整卷 / 无工序的面料单：登记完即「出库完成」，发货页据此放行。
        // 混合单（整卷 + 散剪）还有裁剪工序：面料单状态留给裁剪完工流转，避免提前 completed。
        List<ProcessingPositionOperation> operations = positionOperationMapper.selectList(
                new LambdaQueryWrapper<ProcessingPositionOperation>()
                        .eq(ProcessingPositionOperation::getTenantId, tenantId)
                        .eq(ProcessingPositionOperation::getProcessingOrderId, po.getId())
                        .eq(ProcessingPositionOperation::getDeleted, 0));
        boolean hasOperations = operations != null && !operations.isEmpty();
        if (!hasOperations) {
            if (!ProcessingOrderService.allowsTransition(po.getStatus(),
                    ProcessingOrderService.STATUS_OUTBOUND_COMPLETED)) {
                throw BusinessException.validationError(
                        "面料单当前状态 [" + po.getStatus() + "] 不允许登记整卷出库");
            }
            processingOrderMapper.update(null, new LambdaUpdateWrapper<ProcessingOrder>()
                    .eq(ProcessingOrder::getId, po.getId())
                    .eq(ProcessingOrder::getTenantId, tenantId)
                    .eq(ProcessingOrder::getStatus, po.getStatus())
                    .set(ProcessingOrder::getStatus, ProcessingOrderService.STATUS_OUTBOUND_COMPLETED)
                    .set(ProcessingOrder::getOutboundCompletedAt, now)
                    .set(ProcessingOrder::getUpdatedAt, now));
        }

        List<Map<String, Object>> batches = new ArrayList<>();
        for (StockBatchConsumptionService.Deduction d : plan) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("order_item_id", d.orderItemId());
            row.put("batch_no", d.batchNo());
            row.put("meters", d.meters());
            batches.add(row);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("processing_order_id", po.getId());
        result.put("processing_order_no", po.getProcessingOrderNo());
        result.put("outbound_no", outbound == null ? null : outbound.getOutboundNo());
        result.put("registered_rolls", plan.size());
        result.put("batches", batches);
        return result;
    }

    private List<OrderItem> fullRollItems(ProcessingOrder po, Long tenantId) {
        if (po == null || !StringUtils.hasText(po.getOrderId())) {
            return List.of();
        }
        List<OrderItem> rows = orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>()
                .eq(OrderItem::getTenantId, tenantId)
                .eq(OrderItem::getOrderId, po.getOrderId())
                .eq(OrderItem::getDeleted, 0));
        List<OrderItem> out = new ArrayList<>();
        if (rows == null) {
            return out;
        }
        for (OrderItem item : rows) {
            if (OrderShipGuard.isFullRollFabricItem(objectMapper, item)) {
                out.add(item);
            }
        }
        return out;
    }

    private static int rollCountOf(OrderItem item) {
        Integer count = item.getRollCount();
        return count == null || count <= 0 ? 1 : count;
    }

    private static BigDecimal perRollMeters(OrderItem item) {
        if (item.getRollLengthM() != null && item.getRollLengthM().signum() > 0) {
            return item.getRollLengthM();
        }
        if (item.getQuantity() == null || item.getQuantity().signum() <= 0) {
            return null;
        }
        int count = rollCountOf(item);
        if (count <= 0) {
            return null;
        }
        return item.getQuantity().divide(BigDecimal.valueOf(count), 1, RoundingMode.CEILING);
    }
}
