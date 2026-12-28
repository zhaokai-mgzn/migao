package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.BatchLossViews;
import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.entity.StockBatchClosure;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.StockBatchClosureMapper;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 批次损耗结清（V277 / issue #10745）—— 在用尽/报废时一次结算「入库 − 累计裁出」。
 *
 * <h2>口径（用户 2026-12-28 会话裁定，逐字采纳）</h2>
 * <ol>
 *   <li><b>损耗 = 入库米数 − 累计裁出米数</b>：不区分裁剪超耗与来料短米（现场无法精确区分），统一按差额算；</li>
 *   <li><b>累计裁出</b> = 该批次料耗类净扣减（派工扣减 + 报工纠偏 − 作废回补），
 *       <b>不含</b>盘点/修正分录 ⇒ 之前做过的盘盈盘亏自然落进最终差额，不重复统计；</li>
 *   <li><b>结清时点</b> = 库存修正/盘点把实盘填 0（用尽 / 报废）那一刻；
 *       <b>不按账面余量扣到 0 静默自动结清</b> —— 账面扣到 0/变负只在界面提示；</li>
 *   <li><b>结清是终态</b>：一批次一条（唯一索引），记录不可变，同一 run 的重放幂等回放。</li>
 * </ol>
 *
 * <p>本类只写 {@code stock_batch_closures}（批次结清台账），不写批次消耗台账的写入点
 * （全仓唯一写入点仍是 {@link StockBatchConsumptionService}）；累计裁出通过
 * {@link StockBatchConsumptionService#netCutMeters} 读（批次消耗聚合的唯一入口）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class StockBatchClosureService {

    /** 批次已结清（终态）：再次库存修正/裁剪需要显式拒绝（同一 runId 的重放除外）。 */
    public static final String ERR_BATCH_CLOSED = "BATCH_CLOSED";

    private final StockBatchClosureMapper closureMapper;
    private final StockBatchConsumptionMapper consumptionMapper;

    /** 单批次结清记录（不存在 ⇒ null）。 */
    public StockBatchClosure findByBatch(Long tenantId, Long batchId) {
        if (batchId == null) {
            return null;
        }
        return closureMapper.selectOne(new LambdaQueryWrapper<StockBatchClosure>()
                .eq(StockBatchClosure::getTenantId, tenantId)
                .eq(StockBatchClosure::getBatchId, batchId));
    }

    /** 批量查结清记录（batchId → closure；未结清的不在表内）。 */
    public Map<Long, StockBatchClosure> findByBatchIds(Long tenantId, Collection<Long> batchIds) {
        Map<Long, StockBatchClosure> out = new LinkedHashMap<>();
        if (batchIds == null || batchIds.isEmpty()) {
            return out;
        }
        for (StockBatchClosure c : closureMapper.selectByBatchIds(tenantId, batchIds)) {
            out.put(c.getBatchId(), c);
        }
        return out;
    }

    public boolean isClosed(Long tenantId, Long batchId) {
        return findByBatch(tenantId, batchId) != null;
    }

    /** 已结清批次不可再裁剪/报工：按批次号拒绝（fail-closed，409 BATCH_CLOSED）。 */
    public void rejectIfClosed(Long tenantId, String batchNo) {
        if (!StringUtils.hasText(batchNo)) {
            return;
        }
        Long count = closureMapper.selectCount(new LambdaQueryWrapper<StockBatchClosure>()
                .eq(StockBatchClosure::getTenantId, tenantId)
                .eq(StockBatchClosure::getBatchNo, batchNo.trim()));
        if (count != null && count > 0) {
            throw new BusinessException(ERR_BATCH_CLOSED,
                    String.format("批次 %s 已结清（用尽 / 报废），不能再裁剪记账（本次未记账）", batchNo.trim()),
                    409, "请改选还有余量的批次；若这批其实还有布，请联系管理员核对结清记录");
        }
    }

    /**
     * 结清一个批次（幂等：已结清 ⇒ 直接返回既有记录，不覆盖）。
     *
     * <p><b>调用方必须在「实际库存 = 0」的确认路径上调用</b>（库存修正/盘点实盘填 0）：
     * 本方法不判断实物是否耗尽，只负责把用户确认的「这批没了」落成不可变快照。</p>
     *
     * @param batch       盘前批次读面（入库米数 / 商品 / SKU / 均价快照都取自它）
     * @param stocktakeRunId 触发结清的那次库存修正/盘点幂等 run id
     * @param closeReason exhausted / scrapped（未知 ⇒ 按 exhausted，不让文案值写坏台账）
     */
    @Transactional(rollbackFor = Exception.class)
    public StockBatchClosure closeIfAbsent(Long tenantId, BatchStockViews.BatchRemaining batch,
                                           String stocktakeRunId, String closeReason,
                                           String closedBy, String note) {
        StockBatchClosure existing = findByBatch(tenantId, batch.batchId());
        if (existing != null) {
            return existing;
        }
        String reason = StockBatchClosure.REASON_SCRAPPED.equals(closeReason)
                ? StockBatchClosure.REASON_SCRAPPED : StockBatchClosure.REASON_EXHAUSTED;
        BigDecimal inbound = StockQuantity.orZero(batch.inboundMeters());
        BigDecimal cut = StockQuantity.orZero(consumptionMapper.sumMaterialCutByBatch(tenantId, batch.batchId()));
        BigDecimal loss = inbound.subtract(cut);
        StockBatchClosure row = StockBatchClosure.builder()
                .tenantId(tenantId)
                .batchId(batch.batchId())
                .batchNo(batch.batchNo())
                .productId(batch.productId())
                .skuId(batch.skuId())
                .skuCode(batch.skuCode())
                .inboundMeters(inbound)
                .cutMeters(cut)
                .lossMeters(loss)
                .unitCost(batch.unitCost())
                .closeReason(reason)
                .stocktakeRunId(stocktakeRunId)
                .closedBy(closedBy)
                .note(truncate(note))
                .closedAt(OffsetDateTime.now())
                .build();
        if (closureMapper.insertIgnoreConflict(row) > 0) {
            log.info("批次结清: tenant={}, batch={}, inbound={}, cut={}, loss={}, reason={}, runId={}",
                    tenantId, batch.batchNo(), inbound, cut, loss, reason, stocktakeRunId);
            return row;
        }
        // 并发/重放：另一个请求已结清同批次 ⇒ 返回库内那一条（不返回本次未落库的候选值）
        StockBatchClosure persisted = findByBatch(tenantId, batch.batchId());
        if (persisted == null) {
            throw new BusinessException(ERR_BATCH_CLOSED,
                    "批次结清记录写入冲突且读不到既有记录，本次操作未完成", 409,
                    "请刷新批次页后核对批次状态，必要时联系管理员");
        }
        return persisted;
    }

    /** 结清记录列表（按结清时间倒序），可按商品 / SKU 过滤。 */
    public List<StockBatchClosure> listClosures(Long tenantId, String productId, Long skuId) {
        return closureMapper.selectList(new LambdaQueryWrapper<StockBatchClosure>()
                .eq(StockBatchClosure::getTenantId, tenantId)
                .eq(StringUtils.hasText(productId), StockBatchClosure::getProductId, productId)
                .eq(skuId != null, StockBatchClosure::getSkuId, skuId)
                .orderByDesc(StockBatchClosure::getClosedAt)
                .orderByDesc(StockBatchClosure::getId));
    }

    /**
     * 损耗统计读面：汇总（入库 / 裁出 / 损耗 / 损耗率 / 损耗金额）+ 逐批次行。
     *
     * <p>无数据不冒充 0：{@code closedCount == 0} ⇒ 合计与比率全为 {@code null}；
     * 金额只聚合均价已知的行，未知行数由 {@code unknownCostCount} 显式给出。</p>
     */
    public BatchLossViews.LossStats lossStats(Long tenantId, String productId, Long skuId) {
        List<StockBatchClosure> closures = listClosures(tenantId, productId, skuId);
        List<BatchLossViews.LossRow> rows = new ArrayList<>(closures.size());
        BigDecimal inbound = BigDecimal.ZERO;
        BigDecimal cut = BigDecimal.ZERO;
        BigDecimal loss = BigDecimal.ZERO;
        BigDecimal amount = null;
        int unknownCost = 0;
        for (StockBatchClosure c : closures) {
            BigDecimal in = StockQuantity.orZero(c.getInboundMeters());
            BigDecimal cu = StockQuantity.orZero(c.getCutMeters());
            BigDecimal lo = StockQuantity.orZero(c.getLossMeters());
            inbound = inbound.add(in);
            cut = cut.add(cu);
            loss = loss.add(lo);
            BigDecimal lineAmount = c.getLossAmount();
            if (lineAmount == null) {
                unknownCost++;
            } else {
                amount = amount == null ? lineAmount : amount.add(lineAmount);
            }
            rows.add(new BatchLossViews.LossRow(c.getBatchId(), c.getBatchNo(), c.getProductId(),
                    c.getSkuId(), c.getSkuCode(), plain(in), plain(cu), plain(lo), plain(c.getLossRate()),
                    c.getUnitCost(), lineAmount, c.getCloseReason(), c.getClosedBy(), c.getClosedAt(),
                    c.getNote()));
        }
        if (closures.isEmpty()) {
            return new BatchLossViews.LossStats(0, null, null, null, null, null, 0, rows);
        }
        BigDecimal rate = inbound.signum() > 0
                ? loss.divide(inbound, 4, java.math.RoundingMode.HALF_UP) : null;
        return new BatchLossViews.LossStats(closures.size(), plain(inbound), plain(cut), plain(loss),
                plain(rate), amount, unknownCost, rows);
    }

    private static BigDecimal plain(BigDecimal v) {
        return v == null ? null : StockQuantity.stripTrailingZerosPlain(v);
    }

    private static String truncate(String note) {
        if (!StringUtils.hasText(note)) {
            return null;
        }
        String trimmed = note.trim();
        return trimmed.length() <= 255 ? trimmed : trimmed.substring(0, 255);
    }
}
