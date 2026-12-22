// 业务时区时间展示的单一真值（issue #10439）。
//
// 与 bmini Taro 侧 `src/utils/businessTime.ts` 同口径（两份运行时各自一份，行为由测试钉成一致）：
//   · 带时区（`Z` / `±HH:MM`）⇒ 换算到业务时区 Asia/Shanghai（UTC+8，无夏令时）；
//   · 不带时区（老形态 / 本地日期时间）⇒ 保持「只切不改」；
//   · 缺值 / 太短 / 解析失败 ⇒ 空串（不编时间）。
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const TZ_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2})$/i

/** 业务时区 `YYYY-MM-DD HH:mm`。 */
export function businessDateTimeText(value) {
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
export function businessClockText(value) {
  const text = businessDateTimeText(value)
  return text === '' ? '' : text.slice(11, 16)
}
