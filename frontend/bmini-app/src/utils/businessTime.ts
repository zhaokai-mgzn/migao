/**
 * 业务时区时间展示的单一真值（issue #10439；issue #10777 起时区读取系统配置，不再硬编码 +8）。
 *
 * 服务端时间戳带偏移返回，数据库读出常是 UTC（`…Z`）；直接截字符串会把本地
 * 13:09 显示成 05:09。此前面上各修一处（#10337 H5 recordTime / #10345 Taro reportOverview），
 * 其余工人端时间面仍各自 slice ⇒ 收敛到这里，新面不再另写一份。
 *
 * 口径：
 * - 带时区（`Z` / `±HH:MM`）⇒ 换算到系统配置的业务时区（缺省 Asia/Shanghai）；
 * - 不带时区（老形态 / 本地日期时间）⇒ 保持「只切不改」；
 * - 缺值 / 太短 / 解析失败 ⇒ 空串（不编时间）。
 */
import { formatBusinessDateTime } from './timezone'

const TZ_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2})$/i

/** 业务时区 `YYYY-MM-DD HH:mm`。 */
export function businessDateTimeText(value: unknown): string {
  const raw = value == null ? '' : String(value).trim()
  if (raw.length < 16) return ''
  return formatBusinessDateTime(raw)
}

/** 业务时区 `HH:mm`（从同一份换算结果截出）。 */
export function businessClockText(value: unknown): string {
  const text = businessDateTimeText(value)
  return text === '' ? '' : text.slice(11, 16)
}

/** 该值是否携带显式时区偏移（供测试/排查用）。 */
export function hasExplicitTimeZone(value: unknown): boolean {
  return TZ_SUFFIX.test(value == null ? '' : String(value).trim())
}
