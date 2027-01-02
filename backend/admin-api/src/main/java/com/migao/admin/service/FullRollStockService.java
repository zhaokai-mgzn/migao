package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.StockBatchMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 整卷面料单扫码出库的批次账（issue #11062）。
 *
 * <p>从冻结文件 {@link StockBatchConsumptionService} 拆出：后者只保留派工/裁剪/盘点口径，
 * 本类负责整卷按卷校验、候选批次、落账和已登记批次读面。余量派生统一走
 * {@link StockBatchConsumptionService#remainingMeters}，本类不另算一份 Σdelta。</p>
 */
@Service
@RequiredArgsConstructor
public class FullRollStockService {

    private static final String NOTE = "整卷面料单扫码出库登记";

    private final StockBatchMapper stockBatchMapper;
    private final StockBatchConsumptionMapper consumptionMapper;
    private final StockBatchConsumptionService batchStock;

    /** 整卷出库候选批次（余量读面；带每卷米数，供工人端按卷选择）。 */
    public record FullRollBatch(String batchNo, BigDecimal remainingMeters,
                                BigDecimal rollLengthM, LocalDate receivedDate) {
    }

    /**
     * 整卷出库的一卷指定（issue #11062）：一行 = 工人选的一卷批次。
     * {@code fallbackMeters} 是订单行的每卷米数，批次未记卷长时用它。
     */
    public record FullRollDesignation(String orderItemId, String productId, String skuCode,
                                      String batchNo, BigDecimal fallbackMeters) {
    }

    /** 已登记的整卷出库批次行（读面：给页面展示这一单出了哪些批次）。 */
    public record FullRollOutboundRow(String orderItemId, String batchNo, BigDecimal meters) {
    }

    /** 候选批次：本 SKU 还有余量的批次，按入库日期 FIFO 序。 */
    public List<FullRollBatch> fullRollCandidates(Long tenantId, String productId, Long skuId) {
        List<StockBatch> batches = listBatches(tenantId, productId, skuId);
        Map<Long, BigDecimal> remaining = batchStock.remainingMeters(tenantId, batches);
        List<FullRollBatch> out = new ArrayList<>();
        for (StockBatch b : batches) {
            BigDecimal qty = remaining.getOrDefault(b.getId(), BigDecimal.ZERO);
            if (qty.signum() <= 0) {
                continue;
            }
            out.add(new FullRollBatch(b.getBatchNo(), qty, b.getRollLengthM(), b.getReceivedDate()));
        }
        return out;
    }

    /**
     * 按卷校验：批次存在、属于该 SKU、余量够本卷；同一批次多卷累积判余量。
     * 扣减 = 批次卷长优先，缺省用订单行每卷米数；fail-closed。
     */
    public List<StockBatchConsumptionService.Deduction> planFullRoll(
            Long tenantId, List<FullRollDesignation> designations) {
        if (designations == null || designations.isEmpty()) {
            return List.of();
        }
        List<String> batchNos = designations.stream()
                .map(FullRollDesignation::batchNo)
                .filter(StringUtils::hasText)
                .map(String::trim)
                .distinct()
                .toList();
        Map<String, StockBatch> byNo = new LinkedHashMap<>();
        if (!batchNos.isEmpty()) {
            for (StockBatch b : stockBatchMapper.selectList(new LambdaQueryWrapper<StockBatch>()
                    .eq(StockBatch::getTenantId, tenantId)
                    .eq(StockBatch::getDeleted, 0)
                    .in(StockBatch::getBatchNo, batchNos))) {
                byNo.put(b.getBatchNo(), b);
            }
        }
        Map<Long, BigDecimal> running = new LinkedHashMap<>(
                batchStock.remainingMeters(tenantId, new ArrayList<>(byNo.values())));
        List<StockBatchConsumptionService.Deduction> plan = new ArrayList<>();
        for (FullRollDesignation d : designations) {
            StockBatch batch = StringUtils.hasText(d.batchNo()) ? byNo.get(d.batchNo().trim()) : null;
            if (batch == null) {
                throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_NOT_FOUND,
                        String.format("批次 %s 不存在或不属于当前租户", d.batchNo()), 400,
                        "请刷新候选批次列表后重新选择；批次只能由入库单过账产生");
            }
            if (!batch.getProductId().equals(d.productId())) {
                throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_SKU_MISMATCH,
                        String.format("批次 %s 属于商品 %s，与订单明细行的商品不一致",
                                batch.getBatchNo(), batch.getProductId()), 400,
                        "请选择与该行商品一致的批次");
            }
            if (!StockSatisfiability.sameSku(d.skuCode(), batch.getSkuCode())) {
                throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_SKU_MISMATCH,
                        String.format("批次 %s 属于 SKU %s，与订单明细行指定的 SKU %s 不一致",
                                batch.getBatchNo(), batch.getSkuCode(), d.skuCode()), 400,
                        "请选择与该行颜色/门幅一致的批次");
            }
            BigDecimal fallback = StockQuantity.toStockScaleByCeiling(d.fallbackMeters());
            BigDecimal meters = batch.getRollLengthM() != null && batch.getRollLengthM().signum() > 0
                    ? StockQuantity.toStockScaleByCeiling(batch.getRollLengthM())
                    : fallback;
            if (meters.signum() <= 0) {
                throw BusinessException.validationError(
                        "批次 " + batch.getBatchNo() + " 没有卷长，订单行也没有每卷米数，无法登记整卷出库");
            }
            BigDecimal before = running.getOrDefault(batch.getId(), BigDecimal.ZERO);
            if (before.compareTo(meters) < 0) {
                throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_STOCK_INSUFFICIENT,
                        String.format("批次 %s 余量不足：可用 %s 米，本卷需要 %s 米",
                                batch.getBatchNo(), plain(before), plain(meters)), 409,
                        "请选择其它余量足够的批次，或先入库补料");
            }
            running.put(batch.getId(), before.subtract(meters));
            plan.add(new StockBatchConsumptionService.Deduction(batch.getId(), batch.getBatchNo(),
                    batch.getProductId(), batch.getSkuId(),
                    StringUtils.hasText(batch.getSkuCode()) ? batch.getSkuCode() : d.skuCode(),
                    d.orderItemId(), meters, meters, batch.getUnitCost(), before));
        }
        return plan;
    }

    /** 落账：只插入批次分录，不排料、不登记余料；调用方已完成校验。 */
    @Transactional(rollbackFor = Exception.class)
    public int applyFullRollOutbound(Long tenantId, String processingOrderNo, String orderNo,
                                     List<StockBatchConsumptionService.Deduction> plan,
                                     String operator) {
        if (plan == null || plan.isEmpty()) {
            return 0;
        }
        String resolvedOperator = StringUtils.hasText(operator)
                ? operator : StockLedgerService.resolveOperator();
        for (StockBatchConsumptionService.Deduction d : plan) {
            BigDecimal delta = d.meters().negate();
            consumptionMapper.insert(StockBatchConsumption.builder()
                    .tenantId(tenantId)
                    .batchId(d.batchId())
                    .batchNo(d.batchNo())
                    .productId(d.productId())
                    .skuId(d.skuId())
                    .skuCode(d.skuCode())
                    .delta(delta)
                    .beforeQty(d.remainingBefore())
                    .afterQty(d.remainingBefore().add(delta))
                    .formulaMeters(d.formulaMeters())
                    .plannedMeters(d.plannedMeters())
                    .unitCost(d.unitCost())
                    .reason(StockBatchConsumption.REASON_FULL_ROLL_OUTBOUND)
                    .processingOrderNo(processingOrderNo)
                    .orderNo(orderNo)
                    .orderItemId(d.orderItemId())
                    .operator(resolvedOperator)
                    .note(NOTE)
                    .createdAt(OffsetDateTime.now())
                    .build());
        }
        return plan.size();
    }

    /** 一张整卷面料单已登记的出库批次（读面）。 */
    public List<FullRollOutboundRow> fullRollOutboundRows(Long tenantId, String processingOrderNo) {
        List<StockBatchConsumption> rows = consumptionMapper.selectList(
                new LambdaQueryWrapper<StockBatchConsumption>()
                        .eq(StockBatchConsumption::getTenantId, tenantId)
                        .eq(StockBatchConsumption::getProcessingOrderNo, processingOrderNo)
                        .eq(StockBatchConsumption::getReason, StockBatchConsumption.REASON_FULL_ROLL_OUTBOUND)
                        .eq(StockBatchConsumption::getDeleted, 0)
                        .orderByAsc(StockBatchConsumption::getId));
        List<FullRollOutboundRow> out = new ArrayList<>();
        if (rows == null) {
            return out;
        }
        for (StockBatchConsumption r : rows) {
            out.add(new FullRollOutboundRow(r.getOrderItemId(), r.getBatchNo(),
                    StockQuantity.orZero(r.getDelta()).negate()));
        }
        return out;
    }

    private List<StockBatch> listBatches(Long tenantId, String productId, Long skuId) {
        return stockBatchMapper.selectList(new LambdaQueryWrapper<StockBatch>()
                .eq(StockBatch::getTenantId, tenantId)
                .eq(StockBatch::getDeleted, 0)
                .eq(StringUtils.hasText(productId), StockBatch::getProductId, productId)
                .eq(skuId != null, StockBatch::getSkuId, skuId)
                .orderByAsc(StockBatch::getReceivedDate)
                .orderByAsc(StockBatch::getId));
    }

    private static String plain(BigDecimal value) {
        return StockQuantity.orZero(value).stripTrailingZeros().toPlainString();
    }
}
