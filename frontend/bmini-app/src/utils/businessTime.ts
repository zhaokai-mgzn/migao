/**
 * 业务时区时间展示的单一真值（issue #10439）。
 *
 * 服务端时间戳带偏移返回，数据库读出常是 UTC（`…Z`）；直接截字符串会把本地
 * 13:09 显示成 05:09。此前面上各修一处（#10337 H5 recordTime / #10345 Taro reportOverview），
 * 其余工人端时间面仍各自 slice ⇒ 收敛到这里，新面不再另写一份。
 *
 * 口径：
 * - 带时区（`Z` / `±HH:MM`）⇒ 换算到业务时区 Asia/Shanghai（UTC+8，无夏令时）；
 * - 不带时区（老形态 / 本地日期时间）⇒ 保持「只切不改」；
 * - 缺值 / 太短 / 解析失败 ⇒ 空串（不编时间）。
 */
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const TZ_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2})$/i

/** 业务时区 `YYYY-MM-DD HH:mm`。 */
export function businessDateTimeText(value: unknown): string {
  const raw = value == null ? '' : String(value).trim()
  if (raw.length < 16) return ''
  if (TZ_SUFFIX.test(raw)) {
    const ms = Date.parse(raw)
    if (Number.isNaN(ms)) return ''
    return new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
  }
  return raw.slice(0, 16).replace('T', ' ')
}

/** 业务时区 `HH:mm`（从同一份换算结果截出）。 */
export function businessClockText(value: unknown): string {
  const text = businessDateTimeText(value)
  return text === '' ? '' : text.slice(11, 16)
}
