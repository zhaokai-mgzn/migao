package com.migao.admin.dto;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 批次损耗统计读面（V277 / issue #10745）。
 *
 * <p>口径（单一真值 = {@code StockBatchClosureService} 的 javadoc）：<b>损耗 = 入库米数 − 累计裁出米数</b>，
 * 在用尽/报废时结清定稿；不拆分裁剪超耗与来料短米。负数损耗（溢余）如实返回，不 clamp。</p>
 *
 * <p>无数据不冒充 0（同 {@code SavingMetricViews} 判据 4）：已结清批次为 0 时，合计与比率字段一律
 * {@code null}，计数类字段保留 0；某批次入库为 0/未知 ⇒ 该行损耗率 {@code null}。</p>
 */
public final class BatchLossViews {

    private BatchLossViews() {
    }

    /** 一行 = 一个已结清批次的损耗快照。 */
    public record LossRow(
            Long batchId,
            String batchNo,
            String productId,
            Long skuId,
            String skuCode,
            BigDecimal inboundMeters,
            BigDecimal cutMeters,
            BigDecimal lossMeters,
            /** 小数（4 位）：loss / inbound；入库为 0 或未知 ⇒ null */
            BigDecimal lossRate,
            BigDecimal unitCost,
            /** 损耗金额：loss × 当时均价（分）；均价未知 ⇒ null */
            BigDecimal lossAmount,
            /** exhausted = 用尽；scrapped = 报废 */
            String closeReason,
            String closedBy,
            OffsetDateTime closedAt,
            String note) {
    }

    /** 汇总 + 逐批次行；{@code rows} 按结清时间倒序（最新在前）。 */
    public record LossStats(
            int closedCount,
            /** 无已结清批次 ⇒ null（不是 0） */
            BigDecimal totalInboundMeters,
            BigDecimal totalCutMeters,
            BigDecimal totalLossMeters,
            /** Σ损耗 ÷ Σ入库（4 位小数）；无数据或入库 ≤ 0 ⇒ null */
            BigDecimal lossRate,
            /** 只含均价已知的行；全未知 ⇒ null */
            BigDecimal totalLossAmount,
            /** 均价未知的已结清批次数（读的人不会把「部分行没均价」误读成「只损耗了这么点钱」） */
            int unknownCostCount,
            List<LossRow> rows) {
    }
}
