/**
 * 价格展示文本（issue #10605 M26，涉钱面）：**缺失 ≠ ¥0.00**。
 *
 * - 数字 / 数字字符串且有限 ⇒ 格式化后的文本（数字补两位小数、字符串原样 trim）；
 * - `null` / `undefined` / 空串 / 非数 ⇒ `null`（调用方渲染「未定价」，**不**回落 0.00）；
 * - 真 `0` ⇒ `'0.00'`（零元是真实读数，必须与缺失区分）。
 *
 * 命名不用 `format*`（`money-format-guard` 的 numeric 格式化函数另有台账），
 * 这里只做「在场性」判别，不做金额单位换算。
 */
export function priceText(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value.toFixed(2) : null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return null
    return Number.isFinite(Number(trimmed)) ? trimmed : null
  }
  return null
}

export default priceText
