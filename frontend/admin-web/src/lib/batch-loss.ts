/**
 * 批次损耗的**展示口径**（V277 / issue #10745；库存明细页接入 = issue #10979）。
 *
 * 单一真值在服务端 `StockBatchClosureService`：损耗 = 入库米数 − 累计裁出米数，
 * 用尽/报废（实盘填 0）时结清定稿。本文件只做「怎么显示」与「多高算偏高」的**展示判定**，
 * 不重算任何账（损耗米数 / 损耗率 / 汇总一律原样渲染服务端值）。
 */

/** 损耗率**超过**该值视为偏高（10%）；恰好 10% 不算（口径是「超过」）。 */
export const HIGH_LOSS_RATE_THRESHOLD = 0.1

/** 阈值上屏文案（10%） */
export const HIGH_LOSS_RATE_LABEL = `${HIGH_LOSS_RATE_THRESHOLD * 100}%`

/** 损耗率：服务端给小数（4 位，如 0.0833 ⇒ 8.33%）；缺值 ⇒ `—`（不冒充 0） */
export function formatLossRate(value?: string | number | null): string {
  if (value == null || value === '') return '—'
  const n = Number(value)
  return Number.isFinite(n) ? `${(n * 100).toFixed(2)}%` : '—'
}

/** 是否偏高：只认「有值且超过阈值」；缺值不算偏高（读不出 ≠ 过高） */
export function isHighLossRate(value?: string | number | null): boolean {
  if (value == null || value === '') return false
  const n = Number(value)
  return Number.isFinite(n) && n > HIGH_LOSS_RATE_THRESHOLD
}
