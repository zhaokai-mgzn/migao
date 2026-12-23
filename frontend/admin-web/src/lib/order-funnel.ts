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
  /** 开闸门槛（服务端下发，issue #9700）：企业可配；缺省时用 DEFAULT_FUNNEL_THRESHOLDS。 */
  thresholds?: FunnelThresholds
}

/** 开闸门槛（与服务端 `OrderFunnelThresholds` 逐字段同构）。 */
export interface FunnelThresholds {
  sessions: number
  aiOrderRate: number
  aiPaidRate: number
  enabled: boolean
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

/** 缺省门槛（服务端未下发时的兜底；与服务端 `OrderFunnelService` 默认值同源）。 */
export const DEFAULT_FUNNEL_THRESHOLDS: FunnelThresholds = {
  ...FUNNEL_GATE_THRESHOLDS,
  enabled: false,
}

/** 服务端下发优先；没有就用默认（绝不在端侧另写第三份数值）。 */
export function resolveThresholds(funnel?: OrderFunnel | null): FunnelThresholds {
  return funnel?.thresholds ?? DEFAULT_FUNNEL_THRESHOLDS
}

export const orderFunnelApi = {
  /** `?days=` 只传 1/7/30；不传 = 服务端默认 7 天。 */
  get: (days = 7) =>
    request.get<ApiResponse<OrderFunnel>>('/api/admin/agent/orders/funnel', { params: { days } }),
  /** 保存企业门槛（`system:manage`）；比率是 0..1 小数，不是百分数。 */
  updateGates: (payload: { sessions: number; aiOrderRate: number; aiPaidRate: number; enabled?: boolean }) =>
    request.put<ApiResponse<FunnelThresholds>>('/api/admin/agent/orders/funnel/gates', payload),
  /**
   * 开闸 / 关闸（issue #9702）：开启需服务端重算门槛，未达标会 422（message 带差在哪）；
   * 关闭随时可。本轮只记录决策状态，不改变 `order_create` 行为。
   */
  updateEnabled: (enabled: boolean) =>
    request.put<ApiResponse<FunnelThresholds>>('/api/admin/agent/orders/funnel/enabled', { enabled }),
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
export function funnelGates(funnel?: OrderFunnel | null, thresholds?: FunnelThresholds): FunnelGate[] {
  const t = thresholds ?? resolveThresholds(funnel)
  const sessions = funnel?.sessions ?? null
  const orderRate = funnel?.aiOrderRate ?? null
  const paidRate = funnel?.aiPaidRate ?? null
  return [
    {
      key: 'sessions',
      label: '样本量（会话）',
      current: sessions,
      target: t.sessions,
      progress: gateProgress(sessions, t.sessions),
      met: sessions != null && sessions >= t.sessions,
    },
    {
      key: 'aiOrderRate',
      label: 'AI 建单率',
      current: orderRate,
      target: t.aiOrderRate,
      progress: gateProgress(orderRate, t.aiOrderRate),
      met: orderRate != null && orderRate >= t.aiOrderRate,
    },
    {
      key: 'aiPaidRate',
      label: 'AI 支付率',
      current: paidRate,
      target: t.aiPaidRate,
      progress: gateProgress(paidRate, t.aiPaidRate),
      met: paidRate != null && paidRate >= t.aiPaidRate,
    },
  ]
}

/** 三条全满足 ⇒ 达到开闸条件（读不到 = 未达标，不猜）。 */
export function funnelReady(funnel?: OrderFunnel | null, thresholds?: FunnelThresholds): boolean {
  return funnelGates(funnel, thresholds).every((gate) => gate.met)
}

/**
 * 每会话阶段（issue #9708 的读面 + V230 显式事件，父单 #9682）。
 *
 * 口径的唯一真值在服务端（`OrderFunnelService.sessions`）：`stage` 取**最远到达**，
 * 优先级 `paid > cancelled > created > human > ai_replied > arrived`；`latestEventStage/At`
 * 是该会话**最新一条显式事件**（`created` / `cancelled`），无事件 ⇒ `null`。
 * 端侧只做展示，**不重算阶段**。
 */
export type OrderSessionStageName =
  | 'paid'
  | 'cancelled'
  | 'created'
  | 'human'
  | 'ai_replied'
  | 'arrived'

export interface OrderSessionStage {
  sessionId: string
  stage: OrderSessionStageName
  orderNo: string | null
  orderStatus: string | null
  paidAt: string | null
  lastUserAt: string | null
  lastAiAt: string | null
  createdAt: string | null
  humanHandoff: boolean
  /** V230 显式事件：created / cancelled（无事件 ⇒ null）。 */
  latestEventStage: 'created' | 'cancelled' | null
  latestEventAt: string | null
}

const SESSION_STAGE_LABELS: Record<OrderSessionStageName, string> = {
  paid: '已支付',
  cancelled: '已取消',
  created: '已建单',
  human: '转人工',
  ai_replied: 'AI 已回复',
  arrived: '已进线',
}

const SESSION_EVENT_LABELS: Record<string, string> = {
  created: '建单',
  cancelled: '取消',
}

/** 阶段 ⇒ 中文；未登记的取值给「其他」（不把机器值摆到界面上，issue #6668 出口安全）。 */
export function sessionStageLabel(stage?: string | null): string {
  if (!stage) return FUNNEL_EMPTY
  return SESSION_STAGE_LABELS[stage as OrderSessionStageName] ?? '其他'
}

/** 最新事件 ⇒ 中文；无事件画 `—`。 */
export function sessionEventLabel(event?: string | null): string {
  if (!event) return FUNNEL_EMPTY
  return SESSION_EVENT_LABELS[event] ?? '其他'
}

/** 会话 id 是内部标识：界面上只露末 6 位，全量放 `title`（排查用）。 */
export function shortSessionId(sessionId?: string | null): string {
  if (!sessionId) return FUNNEL_EMPTY
  return sessionId.length <= 6 ? sessionId : `…${sessionId.slice(-6)}`
}

export const orderSessionApi = {
  /** `days` 只传 1/7/30；`limit` 服务端收敛到 1..200（默认 50）。 */
  list: (days = 7, limit = 8) =>
    request.get<ApiResponse<OrderSessionStage[]>>('/api/admin/agent/orders/funnel/sessions', {
      params: { days, limit },
    }),
}
