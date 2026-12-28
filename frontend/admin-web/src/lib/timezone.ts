/**
 * 系统业务时区（issue #10777）。
 *
 * 唯一口径：页面展示/日期判断一律按系统配置的业务时区计算，不依赖浏览器本地时区。
 * - 服务端：app/layout.tsx 启动时按 `MIGAO_TIMEZONE`（缺省 Asia/Shanghai）调用
 *   `setBusinessTimeZone`，并把值注入 `window.__MIGAO_TIMEZONE__` 供客户端首帧使用。
 * - 带时区偏移的时间戳（Z / ±HH:MM）⇒ 换算到业务时区；
 * - 不带时区的服务端本地时间（LocalDateTime，已由后端按业务时区序列化）⇒ 视为业务时区墙上时间；
 * - 无法解析 ⇒ 返回空串（由调用方决定兜底文案，不编时间）。
 */

export const DEFAULT_BUSINESS_TIME_ZONE = 'Asia/Shanghai'

declare global {
  interface Window {
    __MIGAO_TIMEZONE__?: string
  }
}

let serverBusinessTimeZone = DEFAULT_BUSINESS_TIME_ZONE

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || !timeZone.trim()) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timeZone })
    return true
  } catch {
    return false
  }
}

/** 设置当前业务时区（服务端布局 / 测试使用）；非法值忽略，保持原口径。 */
export function setBusinessTimeZone(timeZone: string | undefined | null): void {
  if (!timeZone) return
  const trimmed = timeZone.trim()
  if (!isValidTimeZone(trimmed)) return
  serverBusinessTimeZone = trimmed
  if (typeof window !== 'undefined') {
    window.__MIGAO_TIMEZONE__ = trimmed
  }
}

export function getBusinessTimeZone(): string {
  if (typeof window !== 'undefined') {
    const injected = window.__MIGAO_TIMEZONE__
    if (injected && isValidTimeZone(injected)) return injected
  }
  return serverBusinessTimeZone
}

/** 服务端渲染用：从部署环境读取业务时区（非法/缺省 ⇒ Asia/Shanghai）。 */
export function resolveServerBusinessTimeZone(): string {
  const raw = (process.env.MIGAO_TIMEZONE || '').trim()
  return isValidTimeZone(raw) ? raw : DEFAULT_BUSINESS_TIME_ZONE
}

interface TimeParts {
  year: string
  month: string
  day: string
  hour: string
  minute: string
  second: string
}

const OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2})$/i
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/

const pad2 = (n: number) => String(n).padStart(2, '0')

function validParts(year: string, month: string, day: string, hour: string, minute: string, second: string): TimeParts | null {
  const y = Number(year)
  const m = Number(month)
  const d = Number(day)
  const h = Number(hour)
  const mi = Number(minute)
  const s = Number(second)
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null
  if (m < 1 || m > 12 || d < 1 || d > 31 || h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) return null
  return { year, month, day, hour, minute, second }
}

function partsInBusinessZone(date: Date): TimeParts | null {
  if (Number.isNaN(date.getTime())) return null
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: getBusinessTimeZone(),
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date)
    const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
    return validParts(get('year'), get('month'), get('day'), get('hour'), get('minute'), get('second'))
  } catch {
    return null
  }
}

function parseParts(value: string | number | Date | null | undefined): TimeParts | null {
  if (value == null || value === '') return null
  if (value instanceof Date) return partsInBusinessZone(value)
  if (typeof value === 'number') return partsInBusinessZone(new Date(value))
  const raw = String(value).trim()
  if (!raw) return null

  // 不带偏移量：服务端按业务时区序列化的墙上时间，原样保留数字（不按浏览器时区再转一次）
  if (!OFFSET_SUFFIX.test(raw)) {
    const m = LOCAL_TIME.exec(raw)
    if (m) {
      return validParts(m[1], m[2], m[3], m[4] || '00', m[5] || '00', m[6] || '00')
    }
    const date = new Date(raw)
    if (Number.isNaN(date.getTime())) return null
    return partsInBusinessZone(date)
  }

  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  return partsInBusinessZone(date)
}

function dateKeyOf(p: TimeParts): string {
  return `${p.year}-${p.month}-${p.day}`
}

function dayNumber(p: TimeParts): number {
  return Math.floor(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86400000)
}

/** 业务时区下的当前日期部分（用于「今天 / 本月」等默认值）。 */
export function businessNowParts(): TimeParts | null {
  return partsInBusinessZone(new Date())
}

export function businessTodayDateString(): string {
  const parts = businessNowParts()
  return parts ? dateKeyOf(parts) : ''
}

/** 业务时区的「今天」日历对象（本地 00:00，仅供日期区间的日历运算，不代表时刻）。 */
export function businessTodayDate(): Date {
  return businessDateFromParts(businessNowParts() || { year: '1970', month: '01', day: '01', hour: '00', minute: '00', second: '00' })
}

/** 业务时区 `YYYY-MM-DD`。 */
export function formatBusinessDate(value: string | number | Date | null | undefined): string {
  const p = parseParts(value)
  return p ? dateKeyOf(p) : ''
}

/** 业务时区 `HH:mm`。 */
export function formatBusinessClock(value: string | number | Date | null | undefined): string {
  const p = parseParts(value)
  return p ? `${p.hour}:${p.minute}` : ''
}

/** 业务时区 `YYYY-MM-DD HH:mm`。 */
export function formatBusinessDateTime(value: string | number | Date | null | undefined): string {
  const p = parseParts(value)
  return p ? `${dateKeyOf(p)} ${p.hour}:${p.minute}` : ''
}

/** 业务时区 `YYYY年M月D日 HH:mm`。 */
export function formatBusinessFullDateTime(value: string | number | Date | null | undefined): string {
  const p = parseParts(value)
  if (!p) return ''
  return `${p.year}年${Number(p.month)}月${Number(p.day)}日 ${p.hour}:${p.minute}`
}

/** 业务时区本地化串（如 `toLocaleString('zh-CN')`）；缺值/非法 ⇒ `—`。 */
export function formatBusinessLocale(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = {},
): string {
  const p = parseParts(value)
  if (!p) return '—'
  const wall = new Date(Date.UTC(
    Number(p.year), Number(p.month) - 1, Number(p.day),
    Number(p.hour), Number(p.minute), Number(p.second),
  ))
  return wall.toLocaleString('zh-CN', { ...options, timeZone: 'UTC' })
}

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 业务时区下的会话时间格式化（今天 HH:mm / 昨天 / 7天内 / 今年 / 跨年）。 */
export function formatBusinessChatTime(value: string | number | Date | null | undefined): string {
  const p = parseParts(value)
  if (!p) return '暂无'
  const now = businessNowParts()
  if (!now) return '暂无'
  const time = `${p.hour}:${p.minute}`
  const diffDays = dayNumber(now) - dayNumber(p)
  if (diffDays === 0) return time
  if (diffDays === 1) return `昨天 ${time}`
  if (diffDays > 1 && diffDays < 7) {
    const weekday = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay()
    return `${WEEKDAY_NAMES[weekday]} ${time}`
  }
  if (p.year === now.year) return `${Number(p.month)}月${Number(p.day)}日 ${time}`
  return `${p.year}年${Number(p.month)}月${Number(p.day)}日 ${time}`
}

export function isSameBusinessDay(
  a: string | number | Date | null | undefined,
  b: string | number | Date | null | undefined,
): boolean {
  const pa = parseParts(a)
  const pb = parseParts(b)
  return !!pa && !!pb && dateKeyOf(pa) === dateKeyOf(pb)
}

export function businessDayDiff(
  later: string | number | Date | null | undefined,
  earlier: string | number | Date | null | undefined,
): number | null {
  const a = parseParts(later)
  const b = parseParts(earlier)
  if (!a || !b) return null
  return dayNumber(a) - dayNumber(b)
}

export function businessDateFromParts(p: TimeParts): Date {
  return new Date(Number(p.year), Number(p.month) - 1, Number(p.day))
}

export { pad2 }
