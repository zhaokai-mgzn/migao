package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.StockBatchMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 批次消耗与报工流水的关联 / 撤销回冲（V279，issue #10813）。
 *
 * <p>从 {@link StockBatchConsumptionService} 拆出：后者是 >2000 行的冻结文件，新增能力下沉到本类，
 * 既有裁剪报工 / 派工扣减 / 作废回补的口径一字不动。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class StockBatchConsumptionLinkService {

    public static final String REASON_CUTTING_REPORT_REVOKED = "cutting_report_revoked";

    private static final List<String> MATERIAL_REASONS = List.of(
            StockBatchConsumptionService.REASON_PROCESSING_ORDER,
            StockBatchConsumptionService.REASON_PROCESSING_ORDER_CANCELLED,
            StockBatchConsumptionService.REASON_CUTTING_REPORT,
            REASON_CUTTING_REPORT_REVOKED);

    private final StockBatchConsumptionMapper consumptionMapper;
    private final StockBatchMapper stockBatchMapper;
    private final StockBatchConsumptionService stockBatchConsumptionService;

        /**
     * 把一次裁剪报工刚写的批次消耗行关联到报工流水 / 工序实例（V279，issue #10813）。
     *
     * <p>applyCuttingReport 的 9 参签名是既有测试的冻结契约；关联通过「本次调用时间窗内、
     * 尚未关联」的行补齐，不改签名。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public int linkWorkLog(Long tenantId, String processingOrderNo, String orderItemId,
                           String workLogId, String operationId, OffsetDateTime since) {
        if (!StringUtils.hasText(workLogId) || !StringUtils.hasText(processingOrderNo)
                || !StringUtils.hasText(orderItemId) || since == null) {
            return 0;
        }
        return consumptionMapper.update(null, new LambdaUpdateWrapper<StockBatchConsumption>()
                .eq(StockBatchConsumption::getTenantId, tenantId)
                .eq(StockBatchConsumption::getProcessingOrderNo, processingOrderNo)
                .eq(StockBatchConsumption::getOrderItemId, orderItemId)
                .isNull(StockBatchConsumption::getWorkLogId)
                .ge(StockBatchConsumption::getCreatedAt, since)
                .eq(StockBatchConsumption::getDeleted, 0)
                .set(StockBatchConsumption::getWorkLogId, workLogId)
                .set(StockBatchConsumption::getOperationId, operationId));
    }

    /** 占工移交：把批次消耗行从原占工流水改挂到新占工流水（V279，issue #10813）。 */
    @Transactional(rollbackFor = Exception.class)
    public int moveWorkLogLinks(Long tenantId, String fromLogId, String toLogId, String operationId) {
        if (!StringUtils.hasText(fromLogId) || !StringUtils.hasText(toLogId)) {
            return 0;
        }
        return consumptionMapper.update(null, new LambdaUpdateWrapper<StockBatchConsumption>()
                .eq(StockBatchConsumption::getTenantId, tenantId)
                .eq(StockBatchConsumption::getWorkLogId, fromLogId)
                .eq(StockBatchConsumption::getDeleted, 0)
                .set(StockBatchConsumption::getWorkLogId, toLogId)
                .set(StockBatchConsumption::getOperationId, operationId));
    }

    /**
     * 裁剪报工撤销回冲（V279，issue #10813）：按该报工产生的批次分录做反向冲销。
     *
     * <p>原分录保留（台账不可删），新增 {@code cutting_report_revoked} 行；同一报工重复调用幂等。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public int reverseByWorkLog(Long tenantId, String workLogId, String note) {
        if (!StringUtils.hasText(workLogId)) {
            return 0;
        }
        List<StockBatchConsumption> rows = consumptionMapper.selectList(
                new LambdaQueryWrapper<StockBatchConsumption>()
                        .eq(StockBatchConsumption::getTenantId, tenantId)
                        .eq(StockBatchConsumption::getWorkLogId, workLogId)
                        .in(StockBatchConsumption::getReason, MATERIAL_REASONS)
                        .eq(StockBatchConsumption::getDeleted, 0)
                        .orderByAsc(StockBatchConsumption::getId));
        if (rows == null || rows.isEmpty()) {
            return 0;
        }
        for (StockBatchConsumption row : rows) {
            if (REASON_CUTTING_REPORT_REVOKED.equals(row.getReason())) {
                return 0; // 已回冲过
            }
        }
        Map<Long, BigDecimal> deltaByBatch = new LinkedHashMap<>();
        Map<Long, BigDecimal> formulaByBatch = new LinkedHashMap<>();
        Map<Long, BigDecimal> plannedByBatch = new LinkedHashMap<>();
        Map<Long, StockBatchConsumption> sample = new LinkedHashMap<>();
        for (StockBatchConsumption row : rows) {
            deltaByBatch.merge(row.getBatchId(), StockQuantity.orZero(row.getDelta()), BigDecimal::add);
            formulaByBatch.merge(row.getBatchId(), StockQuantity.orZero(row.getFormulaMeters()), BigDecimal::add);
            plannedByBatch.merge(row.getBatchId(), StockQuantity.orZero(row.getPlannedMeters()), BigDecimal::add);
            sample.putIfAbsent(row.getBatchId(), row);
        }
        List<Long> batchIds = new ArrayList<>(deltaByBatch.keySet());
        Map<Long, StockBatch> batches = new LinkedHashMap<>();
        for (StockBatch b : stockBatchMapper.selectList(new LambdaQueryWrapper<StockBatch>()
                .eq(StockBatch::getTenantId, tenantId)
                .in(StockBatch::getId, batchIds))) {
            batches.put(b.getId(), b);
        }
        Map<Long, BigDecimal> remaining = stockBatchConsumptionService.remainingMeters(tenantId, batches.values());
        int written = 0;
        for (Map.Entry<Long, BigDecimal> entry : deltaByBatch.entrySet()) {
            BigDecimal delta = entry.getValue().negate();
            if (delta.signum() == 0) {
                continue;
            }
            StockBatch batch = batches.get(entry.getKey());
            StockBatchConsumption c = sample.get(entry.getKey());
            if (batch == null || c == null) {
                throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_NOT_FOUND,
                        "撤销回冲失败：批次 " + entry.getKey() + " 不存在，请人工核对批次台账", 409,
                        "批次行不可删；请核对 stock_batch_consumptions 后重试");
            }
            BigDecimal before = remaining.getOrDefault(batch.getId(), StockQuantity.orZero(batch.getQuantity()));
            consumptionMapper.insert(StockBatchConsumption.builder()
                    .tenantId(tenantId)
                    .batchId(batch.getId())
                    .batchNo(batch.getBatchNo())
                    .productId(batch.getProductId())
                    .skuId(batch.getSkuId())
                    .skuCode(batch.getSkuCode())
                    .delta(delta)
                    .beforeQty(before)
                    .afterQty(before.add(delta))
                    .formulaMeters(formulaByBatch.getOrDefault(entry.getKey(), BigDecimal.ZERO).negate())
                    .plannedMeters(plannedByBatch.getOrDefault(entry.getKey(), BigDecimal.ZERO).negate())
                    .unitCost(c.getUnitCost())
                    .reason(REASON_CUTTING_REPORT_REVOKED)
                    .processingOrderNo(c.getProcessingOrderNo())
                    .orderNo(c.getOrderNo())
                    .orderItemId(c.getOrderItemId())
                    .workLogId(workLogId)
                    .operationId(c.getOperationId())
                    .operator(StockLedgerService.resolveOperator())
                    .note(note)
                    .createdAt(OffsetDateTime.now())
                    .deleted(0)
                    .build());
            remaining.put(batch.getId(), before.add(delta));
            written++;
        }
        return written;
    }

}
