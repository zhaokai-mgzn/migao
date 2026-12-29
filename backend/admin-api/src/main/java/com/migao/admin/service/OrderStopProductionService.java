package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.dto.OrderStopProductionRequest;
import com.migao.admin.dto.ProcessingOrderUpdateRequest;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.PieceworkSettlement;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.entity.ReworkOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.PieceworkSettlementMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.time.BusinessClock;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 改单截停并续产（issue #10418）。
 *
 * <p>一次事务内完成：撤销操作员勾选的已报工工序 → 作废旧加工单（旧码明确失效）→
 * 重新生成新加工单（新水洗唛）→ 把未撤销的已报工进度按「订单套数（商品行次序）+ 工序名」
 * 继承到新加工单。新单不复制旧报工凭证（工资/返工单仍引用旧单），只继承进度；
 * 被撤销工序的旧报工记录作废并同步作废命中的活跃计件结算单，工人用新码重报只计一次。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderStopProductionService {

    private static final Set<String> STOPPABLE_PO_STATUSES = Set.of(
            ProcessingOrderService.STATUS_GENERATED, "issued", ProcessingOrderService.STATUS_IN_PROCESSING);
    private static final Set<String> STOPPABLE_ORDER_STATUSES = Set.of(
            OrderStatusTransitions.PENDING, OrderStatusTransitions.CONFIRMED, OrderStatusTransitions.PRODUCING);
    private static final String REVOKE_REASON = "订单修改后截停：撤销该工序报工以重新报工";
    private static final String MOVE_SETTLEMENT_REASON = "改单截停撤销报工";

    private final OrderMapper orderMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    private final ProcessingPositionOperationMapper positionOperationMapper;
    private final ProductionWorkLogMapper workLogMapper;
    private final PieceworkSettlementMapper pieceworkSettlementMapper;
    private final ReworkOrderMapper reworkOrderMapper;
    private final ProcessingOrderService processingOrderService;
    private final BusinessClock businessClock;

    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> stopProduction(String orderId, OrderStopProductionRequest request,
                                               Long tenantId, String operator) {
        String actor = StringUtils.hasText(operator) ? operator : "system";
        Order order = orderMapper.selectById(orderId);
        if (order == null || !tenantId.equals(order.getTenantId())
                || (order.getDeleted() != null && order.getDeleted() != 0)) {
            throw BusinessException.notFound("订单");
        }
        ProcessingOrder oldPo = processingOrderMapper.selectActiveByOrderId(orderId, tenantId);
        if (oldPo == null) {
            throw new BusinessException("PRODUCTION_NOT_ACTIVE",
                    "当前订单没有可截停的活跃加工单（可能已截停或已完成），请刷新订单详情",
                    409);
        }
        if (!STOPPABLE_PO_STATUSES.contains(oldPo.getStatus())) {
            throw BusinessException.validationError(String.format(
                    "加工单 %s 当前状态为 [%s]，不支持截停并重新生成加工单",
                    oldPo.getProcessingOrderNo(), oldPo.getStatus()));
        }
        if (!STOPPABLE_ORDER_STATUSES.contains(order.getStatus())) {
            throw BusinessException.validationError(String.format(
                    "订单当前状态为 [%s]，不支持截停后重新生成加工单（已打包/已发货/已完成订单请走对应处理流程）",
                    order.getStatus()));
        }

        List<ProcessingPositionOperation> oldOps = activeOperations(oldPo.getId(), tenantId);
        Map<String, ProcessingPositionOperation> oldOpById = new LinkedHashMap<>();
        for (ProcessingPositionOperation op : oldOps) {
            oldOpById.put(op.getId(), op);
        }
        Set<String> revokeIds = normalizeRevokeIds(request);
        for (String id : revokeIds) {
            ProcessingPositionOperation op = oldOpById.get(id);
            if (op == null) {
                throw BusinessException.validationError("要撤销的工序不属于当前加工单或已失效，请刷新后重试");
            }
            if (nz(op.getDoneQty()).signum() <= 0) {
                throw BusinessException.validationError(String.format(
                        "工序「%s」尚未报工，无需撤销", op.getOperationName()));
            }
        }

        // 已报工打包涉及成品入库/仓位/打包工资凭证；继承到新单会失去打包工资凭证，
        // 旧单作废又会让成品悬空 ⇒ 先拒绝截停（先处理成品或选择不截停）。
        for (ProcessingPositionOperation op : oldOps) {
            if (FinishedGoodsService.isPackOperation(op.getOperationName())
                    && nz(op.getDoneQty()).signum() > 0) {
                throw new BusinessException("PRODUCTION_PACKED",
                        "当前加工单已有打包/成品入库报工，不能截停重排；请先处理成品入库/发货，或选择不截停",
                        409);
            }
        }
        // 未完结返工单仍引用旧加工单/旧报工，截停会让新码无法继续处理返工。
        List<ReworkOrder> openReworks = reworkOrderMapper.selectList(new LambdaQueryWrapper<ReworkOrder>()
                .eq(ReworkOrder::getTenantId, tenantId)
                .eq(ReworkOrder::getProcessingOrderId, oldPo.getId())
                .eq(ReworkOrder::getDeleted, 0)
                .isNull(ReworkOrder::getVoidedAt)
                .in(ReworkOrder::getStatus, ReworkState.DRAFT, ReworkState.IN_PROGRESS)
                .last("LIMIT 1"));
        if (openReworks != null && !openReworks.isEmpty()) {
            throw new BusinessException("PRODUCTION_REWORK_OPEN",
                    String.format("当前加工单还有未完结返工单（%s），请先完成或取消返工单后再截停",
                            openReworks.get(0).getReworkNo()), 409);
        }

        OffsetDateTime now = businessClock.nowOffset();
        List<ProductionWorkLog> revokedLogs = new ArrayList<>();
        if (!revokeIds.isEmpty()) {
            revokedLogs = workLogMapper.selectList(new LambdaQueryWrapper<ProductionWorkLog>()
                    .eq(ProductionWorkLog::getTenantId, tenantId)
                    .eq(ProductionWorkLog::getProcessingOrderId, oldPo.getId())
                    .in(ProductionWorkLog::getOperationId, revokeIds)
                    .eq(ProductionWorkLog::getWorkType, "normal")
                    .eq(ProductionWorkLog::getDeleted, 0)
                    .isNull(ProductionWorkLog::getVoidedAt));
            voidAffectedSettlements(revokedLogs, tenantId, actor, now);
            workLogMapper.update(null, new LambdaUpdateWrapper<ProductionWorkLog>()
                    .eq(ProductionWorkLog::getTenantId, tenantId)
                    .eq(ProductionWorkLog::getProcessingOrderId, oldPo.getId())
                    .in(ProductionWorkLog::getOperationId, revokeIds)
                    .eq(ProductionWorkLog::getDeleted, 0)
                    .isNull(ProductionWorkLog::getVoidedAt)
                    .set(ProductionWorkLog::getVoidedAt, now)
                    .set(ProductionWorkLog::getVoidedBy, actor)
                    .set(ProductionWorkLog::getVoidReason, REVOKE_REASON)
                    .set(ProductionWorkLog::getVoidSource, "stop_production"));
            for (String id : revokeIds) {
                positionOperationMapper.update(null, new LambdaUpdateWrapper<ProcessingPositionOperation>()
                        .eq(ProcessingPositionOperation::getId, id)
                        .eq(ProcessingPositionOperation::getTenantId, tenantId)
                        .eq(ProcessingPositionOperation::getDeleted, 0)
                        .set(ProcessingPositionOperation::getDoneQty, BigDecimal.ZERO)
                        .set(ProcessingPositionOperation::getCarriedQty, BigDecimal.ZERO)
                        .set(ProcessingPositionOperation::getCarriedFromOperationId, null)
                        .set(ProcessingPositionOperation::getStatus, ProcessingPositionOperation.STATUS_PENDING)
                        .set(ProcessingPositionOperation::getDoneAt, null)
                        .set(ProcessingPositionOperation::getStartedAt, null)
                        .set(ProcessingPositionOperation::getUpdatedAt, now));
            }
        }

        // 作废旧加工单（原因沿用截停常量，旧码扫码/报工会被明确拦截；订单 producing→confirmed、批次回补）。
        ProcessingOrderUpdateRequest cancel = new ProcessingOrderUpdateRequest();
        cancel.setAction("cancel");
        cancel.setReason(ProcessingOrderService.CANCEL_REASON_ORDER_MODIFIED_STOPPED);
        processingOrderService.updateStatus(oldPo.getId(), cancel, tenantId, actor);

        // 重新生成新加工单（新水洗唛）。失败 ⇒ 整笔事务回滚，旧加工单/报工保持原样。
        String processorSupplierId = Boolean.TRUE.equals(order.getIsOutsourced())
                ? oldPo.getProcessorSupplierId() : null;
        var expectedDeliveryDate = Boolean.TRUE.equals(order.getIsOutsourced())
                ? oldPo.getExpectedDeliveryDate() : null;
        ProcessingOrderService.GenerateResult generated = processingOrderService.generateAfterStop(
                orderId, tenantId, actor, processorSupplierId, expectedDeliveryDate);
        if (generated == null || !generated.isSuccess()) {
            String code = generated == null || !StringUtils.hasText(generated.getCode())
                    ? "PRODUCTION_STOP_GENERATE_FAILED"
                    : generated.getCode();
            throw new BusinessException(code,
                    "截停后重新生成加工单失败：" + (generated == null ? "未知原因" : generated.getMessage()),
                    422, generated == null ? null : generated.getSuggestion());
        }
        ProcessingOrder newPo = processingOrderMapper.selectActiveByOrderId(orderId, tenantId);
        if (newPo == null) {
            throw new BusinessException("PRODUCTION_STOP_GENERATE_FAILED",
                    "截停后没有找到新生成的加工单，请刷新订单详情", 500);
        }

        List<Map<String, Object>> carried = new ArrayList<>();
        List<Map<String, Object>> unmatched = new ArrayList<>();
        carryProgress(oldPo, newPo, oldOps, revokeIds, tenantId, now, carried, unmatched);
        if (!carried.isEmpty()) {
            // 继承到已报工进度 ⇒ 新单实际已进入生产，不能停在 generated（否则订单已 producing、
            // 加工单却“未开工”，进度条与状态自相矛盾）。
            ProcessingOrderUpdateRequest start = new ProcessingOrderUpdateRequest();
            start.setAction("start");
            processingOrderService.updateStatus(newPo.getId(), start, tenantId, actor);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("old_processing_order_id", oldPo.getId());
        result.put("old_processing_order_no", oldPo.getProcessingOrderNo());
        result.put("new_processing_order_id", newPo.getId());
        result.put("new_processing_order_no", newPo.getProcessingOrderNo());
        result.put("revoked_operation_ids", new ArrayList<>(revokeIds));
        result.put("carried_operations", carried);
        result.put("unmatched_operations", unmatched);
        log.info("改单截停并重新生成加工单: orderId={}, oldPo={}, newPo={}, revokedOps={}, carried={}, unmatched={}",
                orderId, oldPo.getProcessingOrderNo(), newPo.getProcessingOrderNo(),
                revokeIds.size(), carried.size(), unmatched.size());
        return result;
    }

    private List<ProcessingPositionOperation> activeOperations(String poId, Long tenantId) {
        List<ProcessingPositionOperation> rows = positionOperationMapper.selectList(
                new LambdaQueryWrapper<ProcessingPositionOperation>()
                        .eq(ProcessingPositionOperation::getProcessingOrderId, poId)
                        .eq(ProcessingPositionOperation::getTenantId, tenantId)
                        .eq(ProcessingPositionOperation::getDeleted, 0)
                        .isNull(ProcessingPositionOperation::getVoidedAt));
        return rows == null ? List.of() : rows;
    }

    private Set<String> normalizeRevokeIds(OrderStopProductionRequest request) {
        Set<String> out = new LinkedHashSet<>();
        if (request == null || request.getRevokeOperationIds() == null) {
            return out;
        }
        for (String id : request.getRevokeOperationIds()) {
            if (StringUtils.hasText(id)) {
                out.add(id.trim());
            }
        }
        return out;
    }

    private void voidAffectedSettlements(List<ProductionWorkLog> logs, Long tenantId,
                                         String actor, OffsetDateTime now) {
        Set<String> workers = new LinkedHashSet<>();
        Set<String> periods = new LinkedHashSet<>();
        for (ProductionWorkLog row : logs) {
            if (StringUtils.hasText(row.getWorkerName())) {
                workers.add(row.getWorkerName());
            }
            if (row.getWorkDate() != null) {
                periods.add(YearMonth.from(row.getWorkDate()).toString());
            }
        }
        if (workers.isEmpty() || periods.isEmpty()) {
            return;
        }
        List<PieceworkSettlement> active = pieceworkSettlementMapper.selectList(
                new LambdaQueryWrapper<PieceworkSettlement>()
                        .eq(PieceworkSettlement::getTenantId, tenantId)
                        .eq(PieceworkSettlement::getDeleted, 0)
                        .isNull(PieceworkSettlement::getVoidedAt)
                        .in(PieceworkSettlement::getPeriod, periods)
                        .in(PieceworkSettlement::getWorkerName, workers));
        if (active == null) {
            return;
        }
        for (PieceworkSettlement settlement : active) {
            pieceworkSettlementMapper.voidActive(settlement.getId(), tenantId, actor,
                    MOVE_SETTLEMENT_REASON, now);
        }
    }

    private void carryProgress(ProcessingOrder oldPo, ProcessingOrder newPo,
                               List<ProcessingPositionOperation> oldOps, Set<String> revokeIds,
                               Long tenantId, OffsetDateTime now,
                               List<Map<String, Object>> carried,
                               List<Map<String, Object>> unmatched) {
        List<ProcessingPositionOperation> newOps = activeOperations(newPo.getId(), tenantId);
        Map<String, Integer> oldOrdinal = itemOrdinals(oldPo.getItemsSnapshot());
        Map<String, Integer> newOrdinal = itemOrdinals(newPo.getItemsSnapshot());
        Map<String, Deque<ProcessingPositionOperation>> newByKey = new LinkedHashMap<>();
        for (ProcessingPositionOperation op : newOps) {
            Integer ord = newOrdinal.get(op.getOrderItemId());
            if (ord == null || !StringUtils.hasText(op.getOperationName())) {
                continue;
            }
            newByKey.computeIfAbsent(operationKey(ord, op.getOperationName()), k -> new ArrayDeque<>())
                    .addLast(op);
        }
        for (ProcessingPositionOperation oldOp : oldOps) {
            if (revokeIds.contains(oldOp.getId())) {
                continue;
            }
            BigDecimal oldDone = nz(oldOp.getDoneQty());
            if (oldDone.signum() <= 0) {
                continue;
            }
            Integer ord = oldOrdinal.get(oldOp.getOrderItemId());
            Deque<ProcessingPositionOperation> queue = ord == null || !StringUtils.hasText(oldOp.getOperationName())
                    ? null : newByKey.get(operationKey(ord, oldOp.getOperationName()));
            ProcessingPositionOperation target = queue == null ? null : queue.pollFirst();
            if (target == null) {
                unmatched.add(operationView(oldOp, oldDone));
                continue;
            }
            BigDecimal newQty = nz(target.getQty());
            BigDecimal carriedDone = newQty.signum() > 0 && oldDone.compareTo(newQty) > 0
                    ? newQty : oldDone;
            positionOperationMapper.update(null, new LambdaUpdateWrapper<ProcessingPositionOperation>()
                    .eq(ProcessingPositionOperation::getId, target.getId())
                    .eq(ProcessingPositionOperation::getTenantId, tenantId)
                    .eq(ProcessingPositionOperation::getDeleted, 0)
                    .set(ProcessingPositionOperation::getDoneQty, carriedDone)
                    .set(ProcessingPositionOperation::getCarriedQty, carriedDone)
                    .set(ProcessingPositionOperation::getCarriedFromOperationId, oldOp.getId())
                    .set(ProcessingPositionOperation::getStatus, ProcessingPositionOperation.STATUS_DONE)
                    .set(ProcessingPositionOperation::getDoneAt, oldOp.getDoneAt())
                    .set(ProcessingPositionOperation::getStartedAt, oldOp.getStartedAt())
                    .set(ProcessingPositionOperation::getUpdatedAt, now));
            Map<String, Object> view = operationView(target, carriedDone);
            carried.add(view);
        }
    }

    private Map<String, Object> operationView(ProcessingPositionOperation op, BigDecimal doneQty) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("operation_id", op.getId());
        view.put("operation_name", op.getOperationName());
        view.put("logical_name",
                ProductionOperationQueryService.logicalOperationName(op.getOperationName()));
        view.put("position",
                ProductionOperationQueryService.displayPosition(op.getOperationName(), op.getPositionKind()));
        view.put("order_item_id", op.getOrderItemId());
        view.put("set_no", op.getSetNo());
        view.put("done_qty", doneQty);
        return view;
    }

    private String operationKey(int ordinal, String operationName) {
        return ordinal + "\u0000" + operationName;
    }

    private Map<String, Integer> itemOrdinals(Object snapshot) {
        Map<String, Integer> out = new LinkedHashMap<>();
        if (!(snapshot instanceof List<?> rows)) {
            return out;
        }
        for (int i = 0; i < rows.size(); i++) {
            Object row = rows.get(i);
            if (row instanceof Map<?, ?> map) {
                Object itemId = map.get("itemId");
                if (itemId != null) {
                    out.put(String.valueOf(itemId), i);
                }
            }
        }
        return out;
    }

    private BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
