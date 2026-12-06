import request from './request'
import type { ApiResponse } from '@/types'

/**
 * AI 下单漏斗 + 开闸进度（issue #9697，父单 #9682）。
 *
 * **口径的唯一真值在服务端**（`OrderFunnelService`）：这里只做展示与门槛换算，
 * 不重新定义「会话 / 建单 / 支付」—— 端侧再算一份就是第二份会漂移的分母。
 *
 * 两条与后端一致的展示纪律：
 * ① 比率分母为 0 ⇒ 后端给 `null` ⇒ 这里画 `—`，**绝不画 0%**（0% 会被读成「AI 一单没成」）；
 * ② 计数读不到（`null`）同样画 `—`，不画 0。
 */
export interface OrderFunnel {
  /** 实际生效的时间窗（天）：1 / 7 / 30。 */
  days: number
  /** 进线 KF 会话数。 */
  sessions: number
  /** AI 建单数（orders.source='ai'）。 */
  aiOrders: number
  /** AI 建单里已确认收款/已支付的数量（paid_at 非空）。 */
  aiPaidOrders: number
  /** 人工介入过的去重会话数。 */
  humanSessions: number
  /** 未归因订单数（source IS NULL，存量 / 表单路径）。 */
  unattributedOrders: number
  /** AI 建单率 = aiOrders / sessions；无会话时 null。 */
  aiOrderRate: number | null
  /** AI 订单支付率 = aiPaidOrders / aiOrders；无 AI 单时 null。 */
  aiPaidRate: number | null
}

/** 无数据：加载中 / 失败 / 分母为 0 共用同一个出口（`—`）。 */
export const FUNNEL_EMPTY = '—'

/**
 * 开闸**默认**门槛（只展示，不改后端开关）。
 *
 * 三个门槛对应「能不能让 AI 自主下单」的三件事：有没有足够样本、AI 建单率是否够高、
 * 建出来的单是否真的付了款。企业后续可在设置里改（下一包）；改之前以这里为唯一默认值。
 */
export const FUNNEL_GATE_THRESHOLDS = {
  /** 近 7 天进线会话数下限。 */
  sessions: 100,
  /** AI 建单率下限。 */
  aiOrderRate: 0.2,
  /** AI 订单支付率下限。 */
  aiPaidRate: 0.4,
} as const

export const orderFunnelApi = {
  /** `?days=` 只传 1/7/30；不传 = 服务端默认 7 天。 */
  get: (days = 7) =>
    request.get<ApiResponse<OrderFunnel>>('/api/admin/agent/orders/funnel', { params: { days } }),
}

/** 比率 ⇒ `20.0%`；null/NaN ⇒ `—`（无数据不得显示 0%）。 */
export function formatFunnelRate(rate?: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return FUNNEL_EMPTY
  return `${(rate * 100).toFixed(1)}%`
}

/** 计数 ⇒ 原样；null/NaN ⇒ `—`（装载中不得显示 0）。 */
export function formatFunnelCount(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return FUNNEL_EMPTY
  return String(value)
}

export interface FunnelGate {
  key: 'sessions' | 'aiOrderRate' | 'aiPaidRate'
  label: string
  /** 当前读数；null = 读不到（不是 0）。 */
  current: number | null
  target: number
  /** 0..1；null = 读数缺失（画「—」，不是 0%） */
  progress: number | null
  met: boolean
}

/** 当前值 / 门槛 ⇒ 0..1（封顶 1）；读不到或门槛非法 ⇒ null。 */
export function gateProgress(current: number | null, target: number): number | null {
  if (current == null || !Number.isFinite(current) || target <= 0) return null
  return Math.max(0, Math.min(1, current / target))
}

/** 三条开闸门槛的当前状态（纯函数，调用方不重复算）。 */
export function funnelGates(funnel?: OrderFunnel | null): FunnelGate[] {
  const sessions = funnel?.sessions ?? null
  const orderRate = funnel?.aiOrderRate ?? null
  const paidRate = funnel?.aiPaidRate ?? null
  return [
    {
      key: 'sessions',
      label: '样本量（会话）',
      current: sessions,
      target: FUNNEL_GATE_THRESHOLDS.sessions,
      progress: gateProgress(sessions, FUNNEL_GATE_THRESHOLDS.sessions),
      met: sessions != null && sessions >= FUNNEL_GATE_THRESHOLDS.sessions,
    },
    {
      key: 'aiOrderRate',
      label: 'AI 建单率',
      current: orderRate,
      target: FUNNEL_GATE_THRESHOLDS.aiOrderRate,
      progress: gateProgress(orderRate, FUNNEL_GATE_THRESHOLDS.aiOrderRate),
      met: orderRate != null && orderRate >= FUNNEL_GATE_THRESHOLDS.aiOrderRate,
    },
    {
      key: 'aiPaidRate',
      label: 'AI 支付率',
      current: paidRate,
      target: FUNNEL_GATE_THRESHOLDS.aiPaidRate,
      progress: gateProgress(paidRate, FUNNEL_GATE_THRESHOLDS.aiPaidRate),
      met: paidRate != null && paidRate >= FUNNEL_GATE_THRESHOLDS.aiPaidRate,
    },
  ]
}

/** 三条全满足 ⇒ 达到开闸条件（读不到 = 未达标，不猜）。 */
export function funnelReady(funnel?: OrderFunnel | null): boolean {
  return funnelGates(funnel).every((gate) => gate.met)
}
