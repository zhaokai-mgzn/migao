package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.PieceworkSettlement;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionOperationHandover;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.entity.ReworkOrder;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.exception.PermissionDeniedException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.PieceworkSettlementMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionOperationHandoverMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.time.BusinessClock;
import com.migao.admin.worker.WorkerOperations;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 生产进度统一投影服务（V279，issue #10813）。
 *
 * <p>口径：{@code production_work_logs} 是事实；{@code done_qty = carried_qty + Σ有效 normal 流水}。
 * 后台撤销、占工移交、截停撤销、报返工/取消返工、整单作废都走这里，不再各自加减 {@code done_qty}。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionProgressService {

    public static final String SOURCE_ADMIN_REVOKE = "admin_revoke";
    public static final String SOURCE_STOP_PRODUCTION = "stop_production";
    public static final String SOURCE_ORDER_VOID = "order_void";
    public static final String SOURCE_HANDOVER = "handover";
    public static final String STOCK_REVERSED = "reversed";
    public static final String STOCK_KEPT = "kept";

    private final ProcessingPositionOperationMapper positionOperationMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    private final ProductionWorkLogMapper workLogMapper;
    private final PieceworkSettlementMapper pieceworkSettlementMapper;
    private final ReworkOrderMapper reworkOrderMapper;
    private final StockBatchConsumptionMapper stockBatchConsumptionMapper;
    private final StockBatchConsumptionLinkService stockBatchConsumptionLinkService;
    private final ProductionOperationHandoverMapper handoverMapper;
    private final UserMapper userMapper;
    private final OrderMapper orderMapper;
    private final BusinessClock businessClock;

    /**
     * 后台撤销报工（V279，issue #10813）。
     *
     * @param source       admin_revoke / stop_production / order_void；只有 admin_revoke 按流水回冲裁剪批次库存
     * @param reverseStock 裁剪工序必填；true = 回冲库存，false = 保留消耗；非裁剪忽略
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> revoke(String orderId, String operationId, List<String> logIds,
                                      String reason, Long tenantId, String actor,
                                      String source, Boolean reverseStock) {
        if (!StringUtils.hasText(reason)) {
            throw BusinessException.validationError("撤销报工必须填写原因（留痕要答得出为什么撤销）");
        }
        String trimmedReason = reason.trim();
        if (trimmedReason.length() > 500) {
            throw BusinessException.validationError("撤销原因不能超过 500 个字符");
        }
        Order order = requireOrder(orderId, tenantId);
        ProcessingOrder po = requireActiveProcessingOrder(order, tenantId);
        ProcessingPositionOperation op = requireActiveOperation(po.getId(), operationId, tenantId);
        if (isOrderLocked(order)) {
            throw new BusinessException("ORDER_LOCKED", "订单已打包/发货/完成或已取消，不能撤销报工", 409,
                    "请按售后或订单取消流程处理；已出库数据只读");
        }
        Set<String> wanted = new LinkedHashSet<>();
        if (logIds != null) {
            for (String id : logIds) {
                if (StringUtils.hasText(id)) {
                    wanted.add(id.trim());
                }
            }
        }
        if (wanted.isEmpty()) {
            throw BusinessException.validationError("必须指定要撤销的报工流水");
        }
        List<ProductionWorkLog> logs = workLogMapper.selectList(new LambdaQueryWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getProcessingOrderId, po.getId())
                .eq(ProductionWorkLog::getOperationId, op.getId())
                .in(ProductionWorkLog::getId, wanted)
                .eq(ProductionWorkLog::getDeleted, 0));
        if (logs == null || logs.size() != wanted.size()) {
            throw BusinessException.validationError("要撤销的报工流水不属于当前工序或不存在，请刷新后重试");
        }
        List<ProductionWorkLog> active = new ArrayList<>();
        for (ProductionWorkLog row : logs) {
            if (row.getVoidedAt() == null) {
                active.add(row);
            }
        }
        if (active.isEmpty()) {
            return revokeResult(op, 0, logs.size(), List.of(), null);
        }
        for (ProductionWorkLog row : active) {
            if (StringUtils.hasText(row.getReworkOrderId())) {
                ReworkOrder rework = reworkOrderMapper.selectById(row.getReworkOrderId());
                if (rework != null && !ReworkState.CANCELLED.equals(rework.getStatus()) && rework.getVoidedAt() == null) {
                    throw new BusinessException("REPORT_IN_REWORK",
                            "这笔报工被返工单 " + rework.getReworkNo() + " 引用，不能直接撤销", 409,
                            "请先取消/处理该返工单；返工已完成需走返工单的纠正流程");
                }
            }
        }
        List<ReworkOrder> referencing = reworkOrderMapper.selectList(new LambdaQueryWrapper<ReworkOrder>()
                .eq(ReworkOrder::getTenantId, tenantId)
                .in(ReworkOrder::getWorkLogId, wanted)
                .eq(ReworkOrder::getDeleted, 0)
                .isNull(ReworkOrder::getVoidedAt)
                .ne(ReworkOrder::getStatus, ReworkState.CANCELLED));
        if (referencing != null && !referencing.isEmpty()) {
            throw new BusinessException("REPORT_IN_REWORK",
                    "有返工单引用这些报工，不能直接撤销", 409,
                    "请先取消/处理返工单 " + referencing.get(0).getReworkNo());
        }

        boolean cutting = ProductionService.OPERATION_CUTTING.equals(
                ProductionOperationQueryService.logicalOperationName(op.getOperationName()));
        List<StockBatchConsumption> stockRows = stockRowsOf(tenantId, wanted);
        boolean hasStock = stockRows != null && !stockRows.isEmpty();
        if (cutting && SOURCE_ADMIN_REVOKE.equals(source) && reverseStock == null) {
            throw BusinessException.validationError(
                    "裁剪报工撤销必须明确是否回冲批次库存（reverse_stock 必填）");
        }
        if (cutting && SOURCE_ADMIN_REVOKE.equals(source) && Boolean.TRUE.equals(reverseStock) && !hasStock) {
            throw new BusinessException("NO_STOCK_TO_REVERSE",
                    "这笔裁剪报工没有可精确回冲的批次消耗（历史数据可能未关联流水）", 422,
                    "请选择「不回冲库存」，或先做库存盘点调整");
        }
        String stockAction = null;
        if (cutting && SOURCE_ADMIN_REVOKE.equals(source)) {
            stockAction = Boolean.TRUE.equals(reverseStock) ? STOCK_REVERSED : STOCK_KEPT;
        }

        OffsetDateTime now = businessClock.nowOffset();
        LambdaUpdateWrapper<ProductionWorkLog> voidUpdate = new LambdaUpdateWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .in(ProductionWorkLog::getId, wanted)
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .set(ProductionWorkLog::getVoidedAt, now)
                .set(ProductionWorkLog::getVoidedBy, actor)
                .set(ProductionWorkLog::getVoidReason, trimmedReason)
                .set(ProductionWorkLog::getVoidSource, source);
        if (stockAction != null) {
            voidUpdate.set(ProductionWorkLog::getVoidStockAction, stockAction);
        }
        workLogMapper.update(null, voidUpdate);

        if (cutting && SOURCE_ADMIN_REVOKE.equals(source) && Boolean.TRUE.equals(reverseStock)) {
            for (ProductionWorkLog row : active) {
                stockBatchConsumptionLinkService.reverseByWorkLog(tenantId, row.getId(),
                        "撤销报工回冲：" + trimmedReason);
            }
        }
        op = recomputeOperation(op.getId(), tenantId);
        recomputeProcessingOrder(po.getId(), tenantId);
        List<String> settlements = voidSettlements(active, tenantId, actor, "撤销报工", now);
        return revokeResult(op, active.size(), logs.size() - active.size(), settlements, stockAction);
    }

    /** 统一重算一道工序的进度/状态/时刻/报工人（CAS：并发变更则 409，绝不静默覆盖）。 */
    public ProcessingPositionOperation recomputeOperation(String operationId, Long tenantId) {
        ProcessingPositionOperation op = positionOperationMapper.selectById(operationId);
        if (op == null || !tenantId.equals(op.getTenantId())
                || !Integer.valueOf(0).equals(op.getDeleted()) || op.getVoidedAt() != null) {
            throw BusinessException.notFound("工序");
        }
        List<ProductionWorkLog> logs = activeNormalLogs(tenantId, op.getId());
        BigDecimal carried = nz(op.getCarriedQty());
        BigDecimal sum = BigDecimal.ZERO;
        for (ProductionWorkLog row : logs) {
            sum = sum.add(nz(row.getQualifiedQty()));
        }
        BigDecimal done = carried.add(sum);
        String status = done.signum() > 0 ? ProcessingPositionOperation.STATUS_DONE
                : ProcessingPositionOperation.STATUS_PENDING;
        OffsetDateTime now = businessClock.nowOffset();
        OffsetDateTime doneAt = nz(op.getQty()).signum() > 0 && done.compareTo(nz(op.getQty())) >= 0
                ? (op.getDoneAt() != null ? op.getDoneAt() : now) : null;
        OffsetDateTime startedAt;
        if (!logs.isEmpty()) {
            startedAt = op.getStartedAt() != null ? op.getStartedAt() : logs.stream()
                    .map(ProductionWorkLog::getCreatedAt).filter(java.util.Objects::nonNull)
                    .min(OffsetDateTime::compareTo).orElse(now);
        } else {
            startedAt = carried.signum() > 0 ? op.getStartedAt() : null;
        }
        ProductionWorkLog latest = null;
        for (ProductionWorkLog row : logs) {
            if (latest == null || (row.getCreatedAt() != null && latest.getCreatedAt() != null
                    && row.getCreatedAt().isAfter(latest.getCreatedAt()))) {
                latest = row;
            }
        }
        String workerId = latest == null ? null : latest.getWorkerId();
        String workerName = latest == null ? null : latest.getWorkerName();

        LambdaUpdateWrapper<ProcessingPositionOperation> update = new LambdaUpdateWrapper<ProcessingPositionOperation>()
                .eq(ProcessingPositionOperation::getId, op.getId())
                .eq(ProcessingPositionOperation::getTenantId, tenantId)
                .eq(ProcessingPositionOperation::getDeleted, 0)
                .set(ProcessingPositionOperation::getDoneQty, done)
                .set(ProcessingPositionOperation::getStatus, status)
                .set(ProcessingPositionOperation::getDoneAt, doneAt)
                .set(ProcessingPositionOperation::getStartedAt, startedAt)
                .set(ProcessingPositionOperation::getWorkerId, workerId)
                .set(ProcessingPositionOperation::getWorkerName, workerName)
                .set(ProcessingPositionOperation::getUpdatedAt, now);
        if (op.getDoneQty() == null) {
            update.isNull(ProcessingPositionOperation::getDoneQty);
        } else {
            update.eq(ProcessingPositionOperation::getDoneQty, op.getDoneQty());
        }
        if (op.getStatus() == null) {
            update.isNull(ProcessingPositionOperation::getStatus);
        } else {
            update.eq(ProcessingPositionOperation::getStatus, op.getStatus());
        }
        if (positionOperationMapper.update(null, update) == 0) {
            throw new BusinessException("PROGRESS_CHANGED", "工序进度刚被另一次操作改过，请刷新后重试", 409,
                    "请下拉刷新本加工单工序进度后再操作");
        }
        op.setDoneQty(done);
        op.setStatus(status);
        op.setDoneAt(doneAt);
        op.setStartedAt(startedAt);
        op.setWorkerId(workerId);
        op.setWorkerName(workerName);
        return op;
    }

    /** 重算加工单完成态：全绿 → completed；不再全绿且当前 completed → 回加工中。 */
    public void recomputeProcessingOrder(String processingOrderId, Long tenantId) {
        ProcessingOrder po = processingOrderMapper.selectById(processingOrderId);
        if (po == null) {
            return;
        }
        List<ProcessingPositionOperation> ops = positionOperationMapper.selectList(
                new LambdaQueryWrapper<ProcessingPositionOperation>()
                        .eq(ProcessingPositionOperation::getTenantId, tenantId)
                        .eq(ProcessingPositionOperation::getProcessingOrderId, processingOrderId)
                        .eq(ProcessingPositionOperation::getDeleted, 0)
                        .isNull(ProcessingPositionOperation::getVoidedAt));
        boolean allDone = ops != null && !ops.isEmpty();
        if (ops != null) {
            for (ProcessingPositionOperation op : ops) {
                if (nz(op.getDoneQty()).compareTo(nz(op.getQty())) < 0) {
                    allDone = false;
                    break;
                }
            }
        }
        OffsetDateTime now = businessClock.nowOffset();
        if (allDone) {
            processingOrderMapper.markCompletedIfActive(processingOrderId, tenantId, now);
        } else if ("completed".equals(po.getStatus())) {
            processingOrderMapper.reopenCompletedIfAny(processingOrderId, tenantId, now);
        }
    }

    /**
     * 占工移交（V279，issue #10813）：A 的整道工序占工流水直接转给 B。
     *
     * <p>报工 = 占工；不做剩余量/部分移交/接手确认。净进度不变；库存关联随流水转移。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> transferClaim(String orderId, String operationId, String toWorkerId,
                                             String reason, Long tenantId, String actor, boolean admin) {
        Order order = requireOrder(orderId, tenantId);
        ProcessingOrder po = requireActiveProcessingOrder(order, tenantId);
        ProcessingPositionOperation op = requireActiveOperation(po.getId(), operationId, tenantId);
        if (isOrderLocked(order) || "outbound_completed".equals(po.getStatus())
                || OrderStatusTransitions.CANCELLED.equals(po.getStatus())) {
            throw new BusinessException("ORDER_LOCKED", "订单已打包/发货/完成或加工单已出库，不能移交占工", 409,
                    "请按售后或订单取消流程处理");
        }
        List<ProductionWorkLog> logs = activeNormalLogs(tenantId, op.getId());
        if (logs.isEmpty()) {
            throw new BusinessException("NO_CLAIM_TO_TRANSFER",
                    "这道工序没有可移交的占工记录（继承进度没有占工人，不能移交）", 422,
                    "请让工人重新扫码占工后再移交");
        }
        String fromWorkerId = logs.get(0).getWorkerId();
        String fromWorkerName = logs.get(0).getWorkerName();
        for (ProductionWorkLog row : logs) {
            if (!StringUtils.hasText(fromWorkerId) || !fromWorkerId.equals(row.getWorkerId())) {
                throw new BusinessException("MULTI_WORKER_CLAIM",
                        "这道工序存在多位工人的有效占工流水，不能整道移交", 409,
                        "请先处理多报记录（撤销多余占工）后再移交");
            }
            if (StringUtils.hasText(row.getReworkOrderId())) {
                throw new BusinessException("REPORT_IN_REWORK", "这笔占工被返工单引用，不能移交", 409,
                        "请先取消/处理该返工单");
            }
        }
        List<ReworkOrder> openReworks = reworkOrderMapper.selectList(new LambdaQueryWrapper<ReworkOrder>()
                .eq(ReworkOrder::getTenantId, tenantId)
                .eq(ReworkOrder::getProcessingOrderId, po.getId())
                .eq(ReworkOrder::getOperationId, op.getId())
                .eq(ReworkOrder::getDeleted, 0)
                .isNull(ReworkOrder::getVoidedAt)
                .in(ReworkOrder::getStatus, "draft", "in_progress"));
        if (openReworks != null && !openReworks.isEmpty()) {
            throw new BusinessException("REWORK_OPEN", "这道工序还有未完结返工单（" + openReworks.get(0).getReworkNo()
                    + "），不能移交", 409, "请先完成或取消返工单");
        }
        if (!admin && !actor.equals(fromWorkerId)) {
            throw new PermissionDeniedException("只能移交自己占工的工序", "worker");
        }
        User target = userMapper.selectById(toWorkerId);
        if (target == null || !tenantId.equals(target.getTenantId()) || !"worker".equals(target.getRole())
                || !"active".equals(target.getStatus()) || !StringUtils.hasText(target.getWorkerNo())) {
            throw BusinessException.validationError("接手人不是本企业的在职工人");
        }
        String logical = ProductionOperationQueryService.logicalOperationName(op.getOperationName());
        List<String> targetOps = WorkerOperations.storedList(target.getWorkerOperations());
        if (!WorkerOperations.contains(targetOps, logical)) {
            throw BusinessException.validationError(
                    "接手人没有这道工序的权限（需在工人档案绑定「" + logical + "」）");
        }
        if (fromWorkerId.equals(target.getId())) {
            throw BusinessException.validationError("不能把工序移交给自己");
        }

        OffsetDateTime now = businessClock.nowOffset();
        String trimmedReason = StringUtils.hasText(reason) ? reason.trim() : "移交给 " + target.getNickname();
        if (trimmedReason.length() > 500) {
            throw BusinessException.validationError("移交原因不能超过 500 个字符");
        }
        String handoverId = java.util.UUID.randomUUID().toString().replace("-", "");
        ProductionOperationHandover handover = ProductionOperationHandover.builder()
                .id(handoverId)
                .tenantId(tenantId)
                .processingOrderId(po.getId())
                .operationId(op.getId())
                .fromWorkerId(fromWorkerId)
                .fromWorkerName(fromWorkerName)
                .toWorkerId(target.getId())
                .toWorkerName(target.getNickname())
                .reason(trimmedReason)
                .createdBy(actor)
                .createdAt(now)
                .deleted(0)
                .build();
        handoverMapper.insert(handover);

        List<String> createdIds = new ArrayList<>();
        List<ProductionWorkLog> createdLogs = new ArrayList<>();
        for (ProductionWorkLog row : logs) {
            boolean hasStock = !stockRowsOf(tenantId, Set.of(row.getId())).isEmpty();
            String newLogId = java.util.UUID.randomUUID().toString().replace("-", "");
            ProductionWorkLog transferred = ProductionWorkLog.builder()
                    .id(newLogId)
                    .tenantId(tenantId)
                    .processingOrderId(row.getProcessingOrderId())
                    .operationId(row.getOperationId())
                    .operationName(row.getOperationName())
                    .workerId(target.getId())
                    .workerName(target.getNickname())
                    .qty(row.getQty())
                    .qualifiedQty(row.getQualifiedQty())
                    .unitPrice(row.getUnitPrice())
                    .factor(row.getFactor())
                    .priceState(row.getPriceState())
                    .workType(row.getWorkType())
                    .assignedBatchNo(row.getAssignedBatchNo())
                    .actualBatchNo(row.getActualBatchNo())
                    .workDate(businessClock.today())
                    .createdAt(now)
                    .source(SOURCE_HANDOVER)
                    .handoverId(handover.getId())
                    .transferredFromLogId(row.getId())
                    .deleted(0)
                    .build();
            workLogMapper.insert(transferred);
            createdIds.add(newLogId);
            createdLogs.add(transferred);
            LambdaUpdateWrapper<ProductionWorkLog> voidUpdate = new LambdaUpdateWrapper<ProductionWorkLog>()
                    .eq(ProductionWorkLog::getId, row.getId())
                    .eq(ProductionWorkLog::getTenantId, tenantId)
                    .eq(ProductionWorkLog::getDeleted, 0)
                    .isNull(ProductionWorkLog::getVoidedAt)
                    .set(ProductionWorkLog::getVoidedAt, now)
                    .set(ProductionWorkLog::getVoidedBy, actor)
                    .set(ProductionWorkLog::getVoidReason, trimmedReason)
                    .set(ProductionWorkLog::getVoidSource, SOURCE_HANDOVER);
            if (hasStock) {
                voidUpdate.set(ProductionWorkLog::getVoidStockAction, STOCK_KEPT);
            }
            workLogMapper.update(null, voidUpdate);
            if (hasStock) {
                stockBatchConsumptionLinkService.moveWorkLogLinks(tenantId, row.getId(), transferred.getId(), op.getId());
            }
        }
        recomputeOperation(op.getId(), tenantId);
        recomputeProcessingOrder(po.getId(), tenantId);
        List<ProductionWorkLog> affected = new ArrayList<>(logs);
        affected.addAll(createdLogs);
        List<String> settlements = voidSettlements(affected, tenantId, actor, "占工移交", now);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("handover_id", handover.getId());
        result.put("operation_id", op.getId());
        result.put("from_worker_id", fromWorkerId);
        result.put("from_worker_name", fromWorkerName);
        result.put("to_worker_id", target.getId());
        result.put("to_worker_name", target.getNickname());
        result.put("transferred_log_ids", createdIds);
        result.put("voided_log_ids", logs.stream().map(ProductionWorkLog::getId).toList());
        result.put("done_qty", op.getDoneQty());
        result.put("status", op.getStatus());
        result.put("voided_settlements", settlements);
        return result;
    }

    /** 可接手的同工序权限工人（排除自己）。 */
    public List<Map<String, Object>> handoverCandidates(String operationId, Long tenantId, String selfWorkerId) {
        ProcessingPositionOperation op = positionOperationMapper.selectById(operationId);
        if (op == null || !tenantId.equals(op.getTenantId())
                || !Integer.valueOf(0).equals(op.getDeleted()) || op.getVoidedAt() != null) {
            throw BusinessException.notFound("工序");
        }
        String logical = ProductionOperationQueryService.logicalOperationName(op.getOperationName());
        List<User> workers = userMapper.selectList(new LambdaQueryWrapper<User>()
                .eq(User::getTenantId, tenantId)
                .eq(User::getRole, "worker")
                .eq(User::getStatus, "active")
                .eq(User::getDeleted, 0)
                .orderByAsc(User::getWorkerNo));
        List<Map<String, Object>> out = new ArrayList<>();
        if (workers != null) {
            for (User worker : workers) {
                if (worker.getId().equals(selfWorkerId)) {
                    continue;
                }
                if (!WorkerOperations.contains(WorkerOperations.storedList(worker.getWorkerOperations()), logical)) {
                    continue;
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("worker_id", worker.getId());
                row.put("worker_no", worker.getWorkerNo());
                row.put("worker_name", worker.getNickname());
                out.add(row);
            }
        }
        return out;
    }

    /** 返工单取消时还原被改记的流水 / carry（V279）。 */
    @Transactional(rollbackFor = Exception.class)
    public boolean restoreRework(ReworkOrder order) {
        if (order == null || order.getRevertedQty() == null || !StringUtils.hasText(order.getRevertedFrom())) {
            return false;
        }
        Long tenantId = order.getTenantId();
        if ("carry".equals(order.getRevertedFrom())) {
            // carry 返工可能带一笔 work_type='rework' 的展示流水（不计进度）⇒ 取消时一并作废
            OffsetDateTime now = businessClock.nowOffset();
            workLogMapper.update(null, new LambdaUpdateWrapper<ProductionWorkLog>()
                    .eq(ProductionWorkLog::getTenantId, tenantId)
                    .eq(ProductionWorkLog::getReworkOrderId, order.getId())
                    .eq(ProductionWorkLog::getWorkType, "rework")
                    .eq(ProductionWorkLog::getDeleted, 0)
                    .isNull(ProductionWorkLog::getVoidedAt)
                    .set(ProductionWorkLog::getVoidedAt, now)
                    .set(ProductionWorkLog::getVoidedBy, order.getCreatedBy())
                    .set(ProductionWorkLog::getVoidReason, "取消返工")
                    .set(ProductionWorkLog::getVoidSource, "rework_cancelled"));
            ProcessingPositionOperation op = positionOperationMapper.selectById(order.getOperationId());
            if (op == null || !tenantId.equals(op.getTenantId())) {
                return false;
            }
            BigDecimal expected = nz(op.getCarriedQty());
            BigDecimal restored = expected.add(order.getRevertedQty());
            int rows = positionOperationMapper.update(null, new LambdaUpdateWrapper<ProcessingPositionOperation>()
                    .eq(ProcessingPositionOperation::getId, op.getId())
                    .eq(ProcessingPositionOperation::getTenantId, tenantId)
                    .eq(ProcessingPositionOperation::getDeleted, 0)
                    .eq(ProcessingPositionOperation::getCarriedQty, expected)
                    .set(ProcessingPositionOperation::getCarriedQty, restored)
                    .set(ProcessingPositionOperation::getUpdatedAt, businessClock.nowOffset()));
            if (rows == 0) {
                throw new BusinessException("PROGRESS_CHANGED", "工序进度刚被另一次操作改过，请刷新后重试", 409,
                        "请刷新后重试");
            }
            recomputeOperation(op.getId(), tenantId);
            recomputeProcessingOrder(op.getProcessingOrderId(), tenantId);
            return true;
        }
        if (!"work_log".equals(order.getRevertedFrom()) || !StringUtils.hasText(order.getWorkLogId())) {
            return false;
        }
        ProductionWorkLog logRow = workLogMapper.selectById(order.getWorkLogId());
        if (logRow == null || logRow.getVoidedAt() != null) {
            return false;
        }
        if ("normal".equals(logRow.getWorkType())) {
            return false; // 已还原（幂等）
        }
        if (StringUtils.hasText(logRow.getReworkOrderId()) && !logRow.getReworkOrderId().equals(order.getId())) {
            throw new BusinessException("REWORK_OWNED", "这笔报工已被另一张返工单占用，不能还原", 409,
                    "请刷新返工单列表后重试");
        }
        int rows = workLogMapper.update(null, new LambdaUpdateWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getId, logRow.getId())
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .eq(ProductionWorkLog::getWorkType, "rework")
                .set(ProductionWorkLog::getWorkType, "normal")
                .set(ProductionWorkLog::getQualifiedQty, order.getRevertedQty())
                .set(ProductionWorkLog::getReworkOrderId, null));
        if (rows == 0) {
            throw new BusinessException("REWORK_ALREADY_RESTORED", "这笔报工刚被还原过（本次未重复还原）", 409,
                    "请刷新后查看返工单/报工流水");
        }
        logRow.setWorkType("normal");
        logRow.setQualifiedQty(order.getRevertedQty());
        recomputeOperation(logRow.getOperationId(), tenantId);
        recomputeProcessingOrder(logRow.getProcessingOrderId(), tenantId);
        voidSettlements(List.of(logRow), tenantId, order.getCreatedBy(), "取消返工", businessClock.nowOffset());
        return true;
    }

    /** 作废命中活跃计件结算单（工人 × 报工月份）；返回被作废的结算单 id。 */
    public List<String> voidSettlements(List<ProductionWorkLog> logs, Long tenantId,
                                        String actor, String reason, OffsetDateTime now) {
        Set<String> workers = new LinkedHashSet<>();
        Set<String> periods = new LinkedHashSet<>();
        if (logs != null) {
            for (ProductionWorkLog row : logs) {
                if (StringUtils.hasText(row.getWorkerName())) {
                    workers.add(row.getWorkerName());
                }
                if (row.getWorkDate() != null) {
                    periods.add(YearMonth.from(row.getWorkDate()).toString());
                }
            }
        }
        if (workers.isEmpty() || periods.isEmpty()) {
            return List.of();
        }
        List<PieceworkSettlement> active = pieceworkSettlementMapper.selectList(
                new LambdaQueryWrapper<PieceworkSettlement>()
                        .eq(PieceworkSettlement::getTenantId, tenantId)
                        .eq(PieceworkSettlement::getDeleted, 0)
                        .isNull(PieceworkSettlement::getVoidedAt)
                        .in(PieceworkSettlement::getPeriod, periods)
                        .in(PieceworkSettlement::getWorkerName, workers));
        List<String> voided = new ArrayList<>();
        if (active != null) {
            for (PieceworkSettlement settlement : active) {
                if (pieceworkSettlementMapper.voidActive(settlement.getId(), tenantId, actor, reason, now) == 1) {
                    voided.add(settlement.getId());
                }
            }
        }
        return voided;
    }

    public List<ProductionWorkLog> activeNormalLogs(Long tenantId, String operationId) {
        List<ProductionWorkLog> rows = workLogMapper.selectList(new LambdaQueryWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getOperationId, operationId)
                .eq(ProductionWorkLog::getWorkType, "normal")
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .orderByAsc(ProductionWorkLog::getCreatedAt));
        return rows == null ? List.of() : rows;
    }

    private List<StockBatchConsumption> stockRowsOf(Long tenantId, Set<String> logIds) {
        if (logIds == null || logIds.isEmpty()) {
            return List.of();
        }
        List<StockBatchConsumption> rows = stockBatchConsumptionMapper.selectList(
                new LambdaQueryWrapper<StockBatchConsumption>()
                        .eq(StockBatchConsumption::getTenantId, tenantId)
                        .in(StockBatchConsumption::getWorkLogId, logIds)
                        .eq(StockBatchConsumption::getReason, StockBatchConsumptionService.REASON_CUTTING_REPORT)
                        .eq(StockBatchConsumption::getDeleted, 0));
        return rows == null ? List.of() : rows;
    }

    private Order requireOrder(String orderId, Long tenantId) {
        Order order = orderMapper.selectById(orderId);
        if (order == null || !tenantId.equals(order.getTenantId())
                || (order.getDeleted() != null && order.getDeleted() != 0)) {
            throw BusinessException.notFound("订单");
        }
        return order;
    }

    private ProcessingOrder requireActiveProcessingOrder(Order order, Long tenantId) {
        ProcessingOrder po = processingOrderMapper.selectActiveByOrderId(order.getId(), tenantId);
        if (po == null) {
            throw new BusinessException("PRODUCTION_NOT_ACTIVE", "当前订单没有活跃加工单", 409,
                    "请刷新订单详情");
        }
        return po;
    }

    private ProcessingPositionOperation requireActiveOperation(String poId, String operationId, Long tenantId) {
        ProcessingPositionOperation op = positionOperationMapper.selectById(operationId);
        if (op == null || !tenantId.equals(op.getTenantId())
                || !Integer.valueOf(0).equals(op.getDeleted()) || op.getVoidedAt() != null
                || !poId.equals(op.getProcessingOrderId())) {
            throw BusinessException.notFound("工序");
        }
        return op;
    }

    private static boolean isOrderLocked(Order order) {
        String status = order.getStatus();
        return OrderStatusTransitions.PACKED.equals(status) || OrderStatusTransitions.SHIPPED.equals(status)
                || OrderStatusTransitions.COMPLETED.equals(status) || OrderStatusTransitions.CANCELLED.equals(status);
    }

    private Map<String, Object> revokeResult(ProcessingPositionOperation op, int revoked, int already,
                                             List<String> settlements, String stockAction) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("revoked_count", revoked);
        result.put("already_voided", already);
        result.put("operation_id", op.getId());
        result.put("done_qty", op.getDoneQty());
        result.put("status", op.getStatus());
        result.put("voided_settlements", settlements);
        result.put("stock_action", stockAction);
        return result;
    }

    private static BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
