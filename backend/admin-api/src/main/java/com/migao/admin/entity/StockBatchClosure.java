package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;

/**
 * 批次损耗结清台账（V277 / issue #10745）—— 一行 = 一个批次**只结清一次**。
 *
 * <p>口径（用户 2026-12-28 会话裁定）：<b>损耗 = 入库米数 − 累计裁出米数</b>，
 * 不区分裁剪超耗与来料短米（现场无法精确区分），统一按差额算；
 * 在用尽/报废时（库存修正实盘填 0）一次结算，记录不可变。</p>
 *
 * <p>{@code cutMeters} 只含料耗类净扣减（派工扣减 + 报工纠偏 − 作废回补），
 * <b>不含</b>盘点/修正分录 —— 之前做过的盘盈盘亏由此自然落进最终差额，不重复统计。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("stock_batch_closures")
public class StockBatchClosure {

    /** 结清原因：用尽 */
    public static final String REASON_EXHAUSTED = "exhausted";
    /** 结清原因：报废 */
    public static final String REASON_SCRAPPED = "scrapped";

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    private Long batchId;

    private String batchNo;

    private String productId;

    private Long skuId;

    private String skuCode;

    /** 入库米数（批次行原始数量快照） */
    private BigDecimal inboundMeters;

    /** 累计裁出米数（料耗类净扣减，不含盘点/修正） */
    private BigDecimal cutMeters;

    /** 损耗米数 = 入库米数 − 累计裁出米数（负数 = 溢余） */
    private BigDecimal lossMeters;

    /** 结清时该批次均价快照（NULL = 未知，不回填、不猜） */
    private BigDecimal unitCost;

    /** 结清原因：{@link #REASON_EXHAUSTED} / {@link #REASON_SCRAPPED} */
    private String closeReason;

    /** 触发结清的那次库存修正/盘点 run id */
    private String stocktakeRunId;

    private String closedBy;

    private String note;

    private OffsetDateTime closedAt;

    /** 损耗率（小数，4 位）：{@code lossMeters / inboundMeters}；入库未知/为 0 ⇒ {@code null}（不冒充 0） */
    public BigDecimal getLossRate() {
        if (lossMeters == null || inboundMeters == null || inboundMeters.signum() <= 0) {
            return null;
        }
        return lossMeters.divide(inboundMeters, 4, RoundingMode.HALF_UP);
    }

    /** 损耗金额 = 损耗米数 × 当时均价（按分取整）；均价未知 ⇒ {@code null}（不按 0 或现价折算） */
    public BigDecimal getLossAmount() {
        if (lossMeters == null || unitCost == null) {
            return null;
        }
        return lossMeters.multiply(unitCost).setScale(2, RoundingMode.HALF_UP);
    }
}
