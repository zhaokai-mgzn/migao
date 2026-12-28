// 系统业务时区（issue #10777）—— 工人端 bmini / H5 共用的时间展示单一真值。
//
// 口径：
//   · 带时区（`Z` / `±HH:MM`）⇒ 按当前系统业务时区（缺省 Asia/Shanghai）换算；
//   · 不带时区（服务端 LocalDateTime / 本地日期时间）⇒ 视为业务时区墙上时间，只切不改；
//   · 缺值 / 太短 / 解析失败 ⇒ 空串（不编时间）。
// 系统业务时区由各自的启动器从 `/api/version/timezone` 读取后调用 setBusinessTimeZone。

export const DEFAULT_BUSINESS_TIME_ZONE = 'Asia/Shanghai'

let businessTimeZone = DEFAULT_BUSINESS_TIME_ZONE

export function isValidBusinessTimeZone(timeZone) {
  if (!timeZone || !String(timeZone).trim()) return false
  if (typeof Intl === 'undefined' || typeof Intl.DateTimeFormat === 'undefined') {
    return String(timeZone).trim() === DEFAULT_BUSINESS_TIME_ZONE
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: String(timeZone).trim() })
    return true
  } catch {
    return false
  }
}

export function getBusinessTimeZone() {
  return businessTimeZone
}

export function setBusinessTimeZone(timeZone) {
  if (!timeZone) return
  const trimmed = String(timeZone).trim()
  if (!isValidBusinessTimeZone(trimmed)) return
  businessTimeZone = trimmed
}

const OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2})$/i
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/

function validParts(year, month, day, hour, minute, second) {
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

function partsInBusinessZone(date) {
  if (Number.isNaN(date.getTime())) return null
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat !== 'undefined') {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: businessTimeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(date)
      const get = (type) => {
        const found = parts.find((p) => p.type === type)
        return found ? found.value : ''
      }
      return validParts(get('year'), get('month'), get('day'), get('hour'), get('minute'), get('second'))
    } catch {
      // fall through
    }
  }
  // 无 Intl 兜底：仅缺省时区（Asia/Shanghai 固定 +8）可精确换算
  if (businessTimeZone === DEFAULT_BUSINESS_TIME_ZONE) {
    const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
    return validParts(
      String(shifted.getUTCFullYear()),
      String(shifted.getUTCMonth() + 1).padStart(2, '0'),
      String(shifted.getUTCDate()).padStart(2, '0'),
      String(shifted.getUTCHours()).padStart(2, '0'),
      String(shifted.getUTCMinutes()).padStart(2, '0'),
      String(shifted.getUTCSeconds()).padStart(2, '0'),
    )
  }
  return null
}

function parseParts(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) return partsInBusinessZone(value)
  if (typeof value === 'number') return partsInBusinessZone(new Date(value))
  const raw = String(value).trim()
  if (!raw) return null
  if (!OFFSET_SUFFIX.test(raw)) {
    const m = LOCAL_TIME.exec(raw)
    if (m) return validParts(m[1], m[2], m[3], m[4] || '00', m[5] || '00', m[6] || '00')
    const date = new Date(raw)
    if (Number.isNaN(date.getTime())) return null
    return partsInBusinessZone(date)
  }
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  return partsInBusinessZone(date)
}

function dateKeyOf(p) {
  return `${p.year}-${p.month}-${p.day}`
}

function dayNumber(p) {
  return Math.floor(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86400000)
}

export function businessNowParts() {
  return partsInBusinessZone(new Date())
}

export function businessTodayDateString() {
  const parts = businessNowParts()
  return parts ? dateKeyOf(parts) : ''
}

export function formatBusinessDate(value) {
  const p = parseParts(value)
  return p ? dateKeyOf(p) : ''
}

export function formatBusinessClock(value) {
  const p = parseParts(value)
  return p ? `${p.hour}:${p.minute}` : ''
}

export function formatBusinessDateTime(value) {
  const p = parseParts(value)
  return p ? `${dateKeyOf(p)} ${p.hour}:${p.minute}` : ''
}

/** 业务时区 `YYYY-MM-DD HH:mm`（旧入口名；缺值 / 太短 ⇒ 空串）。 */
export function businessDateTimeText(value) {
  if (value == null) return ''
  if (typeof value === 'string' || !(value instanceof Date) && typeof value !== 'number') {
    const raw = String(value).trim()
    if (raw.length < 16) return ''
  }
  return formatBusinessDateTime(value)
}

/** 业务时区 `HH:mm`（旧入口名）。 */
export function businessClockText(value) {
  const text = businessDateTimeText(value)
  return text === '' ? '' : text.slice(11, 16)
}

export function formatBusinessMessageTime(value) {
  const p = parseParts(value)
  if (!p) return ''
  const now = businessNowParts()
  if (!now) return ''
  const time = `${p.hour}:${p.minute}`
  if (dateKeyOf(p) === dateKeyOf(now)) return time
  return `${p.month}-${p.day} ${time}`
}

export function formatBusinessLocale(value, options = {}) {
  const p = parseParts(value)
  if (!p) return '—'
  const wall = new Date(Date.UTC(
    Number(p.year), Number(p.month) - 1, Number(p.day),
    Number(p.hour), Number(p.minute), Number(p.second),
  ))
  return wall.toLocaleString('zh-CN', Object.assign({}, options, { timeZone: 'UTC' }))
}

export function isSameBusinessDay(a, b) {
  const pa = parseParts(a)
  const pb = parseParts(b)
  return !!pa && !!pb && dateKeyOf(pa) === dateKeyOf(pb)
}

export function businessDayDiff(later, earlier) {
  const a = parseParts(later)
  const b = parseParts(earlier)
  if (!a || !b) return null
  return dayNumber(a) - dayNumber(b)
}

export function businessTodayDate() {
  const p = businessNowParts()
  if (!p) return new Date()
  return new Date(Number(p.year), Number(p.month) - 1, Number(p.day))
}
