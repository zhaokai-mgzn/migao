package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.PieceworkSettlement;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.entity.QualityCheck;
import com.migao.admin.entity.ReworkOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.exception.PermissionDeniedException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.PieceworkSettlementMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.QualityCheckMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.security.AdminGate;
import com.migao.admin.time.BusinessClock;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 订单作废（issue #10182）：仅企业管理员可操作。
 *
 * <p>作废 = 取消订单 + 作废订单的全部衍生数据（加工单 / 套 / 工序实例 / 报工 / 质检 / 返工 /
 * 计件结算），**只打作废标记，不物理删、不逻辑删**。作废数据仅供展示，不参与任何计算 / 衍生 / 操作
 * —— 读面必须按 {@code voided_at IS NULL} 过滤（本类只负责落标记）。</p>
 *
 * <p>权限判定走 {@link AdminGate#hasAllAdminPermissionCodes}（与 /api/auth/me 的 mibaoChat
 * 同一套管理员口径）；不是新造权限码。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderVoidService {

    private final OrderMapper orderMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    private final ProcessingOrderSetMapper processingOrderSetMapper;
    private final ProcessingPositionOperationMapper processingPositionOperationMapper;
    private final ProductionWorkLogMapper productionWorkLogMapper;
    private final QualityCheckMapper qualityCheckMapper;
    private final ReworkOrderMapper reworkOrderMapper;
    private final PieceworkSettlementMapper pieceworkSettlementMapper;
    private final OrderStockService orderStockService;
    private final OrderFeeSupport orderFeeSupport;
    private final StockBatchConsumptionService stockBatchConsumptionService;
    private final RoleService roleService;
    private final BusinessClock businessClock;

    /**
     * 作废订单（管理员专用）。
     *
     * @param orderId 订单 id
     * @param reason  作废原因（必填，留痕）
     * @param tenantId 当前租户
     * @param actorId 当前操作人（SecurityUser.userId）
     */
    @Transactional(rollbackFor = Exception.class)
    public void voidOrder(String orderId, String reason, Long tenantId, String actorId) {
        if (!StringUtils.hasText(actorId)
                || !AdminGate.hasAllAdminPermissionCodes(roleService.getUserPermissions(actorId))) {
            throw new PermissionDeniedException("仅企业管理员可以作废订单", "admin");
        }
        if (!StringUtils.hasText(reason)) {
            throw BusinessException.validationError("作废订单必须填写原因（留痕要答得出「为什么作废」）");
        }
        String trimmedReason = reason.trim();
        if (trimmedReason.length() > 500) {
            throw BusinessException.validationError("作废原因不能超过 500 个字符");
        }

        Order order = orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                .eq(Order::getId, orderId)
                .eq(Order::getTenantId, tenantId));
        if (order == null) {
            throw BusinessException.notFound("订单");
        }
        if (order.getVoidedAt() != null || OrderStatusTransitions.CANCELLED.equals(order.getStatus())) {
            throw BusinessException.conflict("订单已取消或已作废，不能重复作废",
                    "请刷新订单列表查看最新状态");
        }

        String previousStatus = order.getStatus();
        OffsetDateTime now = businessClock.nowOffset();

        int rows = orderMapper.update(null, new LambdaUpdateWrapper<Order>()
                .eq(Order::getId, order.getId())
                .eq(Order::getTenantId, tenantId)
                .eq(Order::getStatus, previousStatus)
                .isNull(Order::getVoidedAt)
                .set(Order::getStatus, OrderStatusTransitions.CANCELLED)
                .set(Order::getCloseReason, trimmedReason)
                .set(Order::getVoidedAt, now)
                .set(Order::getVoidedBy, actorId)
                .set(Order::getVoidReason, trimmedReason)
                .set(Order::getUpdatedAt, now));
        if (rows == 0) {
            throw BusinessException.conflict("订单状态已并发变更，请刷新后重试",
                    "请刷新订单详情后按当前状态重试");
        }

        List<ProcessingOrder> processingOrders = processingOrderMapper.selectList(
                new LambdaQueryWrapper<ProcessingOrder>()
                        .eq(ProcessingOrder::getOrderId, order.getId())
                        .eq(ProcessingOrder::getTenantId, tenantId)
                        .eq(ProcessingOrder::getDeleted, 0));
        List<String> poIds = new ArrayList<>();
        for (ProcessingOrder po : processingOrders) {
            poIds.add(po.getId());
        }

        if (!poIds.isEmpty()) {
            markProcessingOrders(poIds, order.getId(), tenantId, actorId, trimmedReason, now);
            // 计件结算单：受影响的「期间 × 工人」已有活跃结算单 ⇒ 一并作废（必须在报工打标前取受影响集）
            voidAffectedSettlements(poIds, tenantId, actorId, order.getOrderNo(), trimmedReason, now);
            markChildren(poIds, order.getId(), tenantId, actorId, trimmedReason, now);
        }

        // 批次库存回补：与既有取消/加工单作废同一条对称回补（幂等，已回补的行跳过）。
        for (ProcessingOrder po : processingOrders) {
            stockBatchConsumptionService.reverseForTermination(tenantId, po.getProcessingOrderNo(),
                    order.getOrderNo(), "订单作废，回补批次库存：" + trimmedReason);
        }

        // issue #10463：先释放未裁剪的库存占用、回退已确认销量（幂等，老单按标记处理）。
        // 已收款订单仍记退款流水（取消/作废的财务后果，与库存时点解耦）。
        if (order.getStockReservedAt() != null) {
            orderStockService.releaseStockReservation(order.getId());
        }
        if (order.getSalesConfirmedAt() != null) {
            orderStockService.reverseSalesAtTermination(order.getId());
        }
        if (previousStatus != null && !OrderStatusTransitions.PENDING.equals(previousStatus)) {
            BigDecimal actual = orderFeeSupport.effectiveActualAmount(order);
            BigDecimal alreadyRefunded = order.getRefundAmount() != null ? order.getRefundAmount() : BigDecimal.ZERO;
            BigDecimal remainingRefund = actual == null ? BigDecimal.ZERO : actual.subtract(alreadyRefunded);
            if (remainingRefund.compareTo(BigDecimal.ZERO) > 0) {
                orderFeeSupport.recordRefundFinanceTransaction(order, remainingRefund, "refund",
                        "订单作废退款：" + trimmedReason);
            }
        }

        log.info("订单作废成功: orderId={}, orderNo={}, previousStatus={}, actor={}, reason={}, processingOrders={}",
                order.getId(), order.getOrderNo(), previousStatus, actorId, trimmedReason, poIds.size());
    }

    private void markProcessingOrders(List<String> poIds, String orderId, Long tenantId,
                                      String actorId, String reason, OffsetDateTime now) {
        String cancelReason = "订单作废：" + reason;
        processingOrderMapper.update(null, new LambdaUpdateWrapper<ProcessingOrder>()
                .eq(ProcessingOrder::getOrderId, orderId)
                .eq(ProcessingOrder::getTenantId, tenantId)
                .eq(ProcessingOrder::getDeleted, 0)
                .ne(ProcessingOrder::getStatus, OrderStatusTransitions.CANCELLED)
                .isNull(ProcessingOrder::getVoidedAt)
                .set(ProcessingOrder::getStatus, OrderStatusTransitions.CANCELLED)
                .set(ProcessingOrder::getCancelledAt, now)
                .set(ProcessingOrder::getCancelledReason, cancelReason)
                .set(ProcessingOrder::getVoidedAt, now)
                .set(ProcessingOrder::getVoidedBy, actorId)
                .set(ProcessingOrder::getVoidReason, reason)
                .set(ProcessingOrder::getUpdatedAt, now));
        // 已取消但未作废标记的历史加工单：仅补作废留痕，不改已有取消原因/时刻。
        processingOrderMapper.update(null, new LambdaUpdateWrapper<ProcessingOrder>()
                .eq(ProcessingOrder::getOrderId, orderId)
                .eq(ProcessingOrder::getTenantId, tenantId)
                .eq(ProcessingOrder::getDeleted, 0)
                .eq(ProcessingOrder::getStatus, OrderStatusTransitions.CANCELLED)
                .isNull(ProcessingOrder::getVoidedAt)
                .set(ProcessingOrder::getVoidedAt, now)
                .set(ProcessingOrder::getVoidedBy, actorId)
                .set(ProcessingOrder::getVoidReason, reason)
                .set(ProcessingOrder::getUpdatedAt, now));
    }

    private void markChildren(List<String> poIds, String orderId, Long tenantId, String actorId,
                              String reason, OffsetDateTime now) {
        processingOrderSetMapper.update(null, new LambdaUpdateWrapper<ProcessingOrderSet>()
                .in(ProcessingOrderSet::getProcessingOrderId, poIds)
                .eq(ProcessingOrderSet::getTenantId, tenantId)
                .eq(ProcessingOrderSet::getDeleted, 0)
                .isNull(ProcessingOrderSet::getVoidedAt)
                .set(ProcessingOrderSet::getVoidedAt, now)
                .set(ProcessingOrderSet::getVoidedBy, actorId)
                .set(ProcessingOrderSet::getVoidReason, reason));

        processingPositionOperationMapper.update(null, new LambdaUpdateWrapper<ProcessingPositionOperation>()
                .in(ProcessingPositionOperation::getProcessingOrderId, poIds)
                .eq(ProcessingPositionOperation::getTenantId, tenantId)
                .eq(ProcessingPositionOperation::getDeleted, 0)
                .isNull(ProcessingPositionOperation::getVoidedAt)
                .set(ProcessingPositionOperation::getVoidedAt, now)
                .set(ProcessingPositionOperation::getVoidedBy, actorId)
                .set(ProcessingPositionOperation::getVoidReason, reason)
                .set(ProcessingPositionOperation::getUpdatedAt, now));

        productionWorkLogMapper.update(null, new LambdaUpdateWrapper<ProductionWorkLog>()
                .in(ProductionWorkLog::getProcessingOrderId, poIds)
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .set(ProductionWorkLog::getVoidedAt, now)
                .set(ProductionWorkLog::getVoidedBy, actorId)
                .set(ProductionWorkLog::getVoidReason, reason));

        qualityCheckMapper.update(null, new LambdaUpdateWrapper<QualityCheck>()
                .in(QualityCheck::getProcessingOrderId, poIds)
                .eq(QualityCheck::getTenantId, tenantId)
                .eq(QualityCheck::getDeleted, 0)
                .isNull(QualityCheck::getVoidedAt)
                .set(QualityCheck::getVoidedAt, now)
                .set(QualityCheck::getVoidedBy, actorId)
                .set(QualityCheck::getVoidReason, reason));

        reworkOrderMapper.update(null, new LambdaUpdateWrapper<ReworkOrder>()
                .and(w -> w.in(ReworkOrder::getProcessingOrderId, poIds)
                        .or().eq(ReworkOrder::getOrderId, orderId))
                .eq(ReworkOrder::getTenantId, tenantId)
                .eq(ReworkOrder::getDeleted, 0)
                .isNull(ReworkOrder::getVoidedAt)
                .set(ReworkOrder::getVoidedAt, now)
                .set(ReworkOrder::getVoidedBy, actorId)
                .set(ReworkOrder::getVoidReason, reason)
                .set(ReworkOrder::getUpdatedAt, now));
    }

    private void voidAffectedSettlements(List<String> poIds, Long tenantId, String actorId,
                                         String orderNo, String reason, OffsetDateTime now) {
        if (poIds.isEmpty()) {
            return;
        }
        List<ProductionWorkLog> logs = productionWorkLogMapper.selectList(
                new LambdaQueryWrapper<ProductionWorkLog>()
                        .in(ProductionWorkLog::getProcessingOrderId, poIds)
                        .eq(ProductionWorkLog::getTenantId, tenantId)
                        .eq(ProductionWorkLog::getDeleted, 0)
                        .isNull(ProductionWorkLog::getVoidedAt));
        Set<String> workers = new LinkedHashSet<>();
        Set<String> periods = new LinkedHashSet<>();
        for (ProductionWorkLog logRow : logs) {
            if (StringUtils.hasText(logRow.getWorkerName())) {
                workers.add(logRow.getWorkerName());
            }
            if (logRow.getWorkDate() != null) {
                periods.add(YearMonth.from(logRow.getWorkDate()).toString());
            }
        }
        if (workers.isEmpty() || periods.isEmpty()) {
            return;
        }
        String voidReason = "订单 " + (orderNo == null ? "" : orderNo) + " 作废：" + reason;
        List<PieceworkSettlement> active = pieceworkSettlementMapper.selectList(
                new LambdaQueryWrapper<PieceworkSettlement>()
                        .eq(PieceworkSettlement::getTenantId, tenantId)
                        .eq(PieceworkSettlement::getDeleted, 0)
                        .isNull(PieceworkSettlement::getVoidedAt)
                        .in(PieceworkSettlement::getPeriod, periods)
                        .in(PieceworkSettlement::getWorkerName, workers));
        for (PieceworkSettlement settlement : active) {
            pieceworkSettlementMapper.voidActive(settlement.getId(), tenantId, actorId,
                    voidReason, now);
        }
    }
}
