/**
 * 工人扫码报工页的交付提示视图（#10465）。
 *
 * 状态由服务端按业务日（Asia/Shanghai）算好（`delivery_state` / `delivery_date` /
 * `delivery_days_left`），本函数只做「状态 → 文案」映射；不在端上取今天自己算天数
 * （设备时钟不准会让超期判断失真）。旧后端不下发这些键 ⇒ `none`，页面不显示。
 */
export type ReportDeliveryTone = 'none' | 'unset' | 'normal' | 'near' | 'today' | 'overdue'

export interface ReportDeliveryView {
  tone: ReportDeliveryTone
  title: string
  detail: string
}

export interface DeliverySource {
  delivery_state?: string | null
  delivery_date?: string | null
  delivery_days_left?: number | null
}

function daysText(days: number | null): string | null {
  return days == null || !Number.isFinite(days) ? null : String(Math.abs(days))
}

export function reportDeliveryView(view: DeliverySource | null | undefined): ReportDeliveryView {
  const state = String(view?.delivery_state ?? '')
  const date = String(view?.delivery_date ?? '').trim()
  const rawDays = view?.delivery_days_left
  const days = typeof rawDays === 'number' && Number.isFinite(rawDays) ? rawDays : null
  const dateDetail = date ? `交付日期 ${date}` : ''

  if (state === 'closed' || state === '') {
    return { tone: 'none', title: '', detail: '' }
  }
  if (state === 'unset') {
    return { tone: 'unset', title: '交付日期：未设置', detail: '' }
  }
  if (state === 'overdue') {
    const n = daysText(days)
    return {
      tone: 'overdue',
      title: n == null ? '已超期' : `已超期 ${n} 天`,
      detail: dateDetail ? `${dateDetail} · 请优先处理` : '请优先处理',
    }
  }
  if (state === 'today') {
    return { tone: 'today', title: '今天交付', detail: dateDetail }
  }
  if (state === 'near') {
    const n = daysText(days)
    return {
      tone: 'near',
      title: n == null ? '临近交付' : `还剩 ${n} 天交付`,
      detail: dateDetail,
    }
  }
  // normal 及未知状态：只给普通行，不制造紧张感
  const n = daysText(days)
  return {
    tone: 'normal',
    title: date
      ? `交付日期 ${date}${n == null ? '' : ` · 还有 ${n} 天`}`
      : n == null ? '交付日期：未设置' : `交付日期：还有 ${n} 天`,
    detail: '',
  }
}
