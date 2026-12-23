package com.migao.admin.dto;

import java.math.BigDecimal;
import java.util.List;

/**
 * 下单时的库存预览读数（issue #10422）。
 *
 * <p>{@code items} 与请求里的 {@code items} **同序同长**（按 {@code index} 对齐）——
 * 页面把「即将提交的那一份」原样送来，再按同一套下标逐行渲染提醒。</p>
 *
 * @param items 逐行结果
 */
public record OrderStockPreviewView(List<Line> items) {

    /**
     * 单行库存预览。
     *
     * @param index             请求 items 的下标（对齐用；不跳过任何一行）
     * @param productName       商品名（提醒文案点名用）
     * @param needsBatch        这一行是否需要分配布料批次（= 会进入加工单快照的行；
     *                          整卷面料 / 无加工项的非卖布行不需要）
     * @param requiredMeters    需要米数（与派工扣减同口径：向上进位到 0.1 米）
     * @param maxBatchRemaining 该物料单个批次的最大可用余量（无批次 ⇒ 0）
     * @param batchSufficient   {@code maxBatchRemaining >= requiredMeters}
     * @param message           不足时的可行动文案；足够 / 不需要批次 ⇒ null
     */
    public record Line(int index, String productName, boolean needsBatch, BigDecimal requiredMeters,
                       BigDecimal maxBatchRemaining, boolean batchSufficient, String message) {
    }
}
