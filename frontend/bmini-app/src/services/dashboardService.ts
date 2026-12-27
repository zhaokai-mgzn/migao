/**
 * B 端数据一屏服务（黄金策商家端，issue #2977）
 *
 * 复用 admin-api DashboardController 现成端点：
 * - GET /api/admin/dashboard/stats — 核心经营数字（今日订单/销售额/活跃会话/AI 接管率…）
 * - GET /api/admin/dashboard/pending-tasks — 待办（待支付订单/待处理售后）
 * - GET /api/admin/dashboard/active-sessions — 活跃会话
 */

import { get } from '../utils/request'
import { API_BASE_URL } from '../utils/constants'
import type { ApiResponse } from '../types'

/** /api/admin/dashboard/stats 响应 */
export interface DashboardStats {
  todayOrders: number
  todayOrdersChange: number
  todaySales: number
  todaySalesChange: number
  totalCustomers: number
  newCustomersToday: number
  activeSessions: number
  aiSessionRate: number
  monthRevenue: number
  monthRevenueChange: number
  totalProducts: number
  totalOrders: number
  totalTickets: number
  pendingShipOrders: number
  processingPendingOrders: number
  lowStockItems: number
}

/** /api/admin/dashboard/pending-tasks 单项 */
export interface PendingTask {
  id: string
  type: string // "order" | "after_sales"
  title: string
  priority: string // "high" | "medium" | "low"
  createdAt: string | null
  link: string | null
}

/** /api/admin/dashboard/active-sessions 会话项 */
export interface ActiveSession {
  id: string
  customerName?: string
  customerPhone?: string
  status?: string
  startedAt?: string
  lastActiveAt?: string
  messageCount?: number
}

/**
 * 获取核心经营数据一屏
 */
/**
 * 拉取结果：**「无权限 / 失败」必须与「空」可区分**（issue #6666 判据 6）。
 *
 * 🔴 旧形态返回 `null` / `[]` ⇒ 页面把「拉不到」渲染成「五张卡全是 `--`」与
 * 「暂无待办，AI 正在处理中」= 把「看不到」说成「没有」。与同页
 * `getProductionTodoOverview` 的 `ProductionTodoResult` 同款三态（单一范式，不新造第二套）。
 */
export type DashboardStatsResult =
  | { status: 'ok'; data: DashboardStats }
  | { status: 'forbidden' }
  | { status: 'error' }

export async function getDashboardStats(): Promise<DashboardStatsResult> {
  try {
    const res = await get<ApiResponse<DashboardStats>>('/api/admin/dashboard/stats', {
      baseURL: API_BASE_URL,
    })
    if (!res.success || !res.data) return { status: 'error' }
    return { status: 'ok', data: res.data }
  } catch (e: any) {
    if (e?.statusCode === 403) return { status: 'forbidden' }
    console.error('获取经营数据失败:', e)
    return { status: 'error' }
  }
}

/** 待办拉取结果（三态口径同上） */
export type PendingTasksResult =
  | { status: 'ok'; data: PendingTask[] }
  | { status: 'forbidden' }
  | { status: 'error' }

/**
 * 获取待办任务（待支付订单 / 待处理售后）
 */
export async function getPendingTasks(): Promise<PendingTasksResult> {
  try {
    const res = await get<ApiResponse<PendingTask[]>>('/api/admin/dashboard/pending-tasks', {
      baseURL: API_BASE_URL,
    })
    if (!res.success || !res.data) return { status: 'error' }
    return { status: 'ok', data: res.data }
  } catch (e: any) {
    if (e?.statusCode === 403) return { status: 'forbidden' }
    console.error('获取待办失败:', e)
    return { status: 'error' }
  }
}

/**
 * 获取活跃会话
 */
export async function getActiveSessions(limit = 5): Promise<ActiveSession[]> {
  try {
    const res = await get<ApiResponse<ActiveSession[]>>('/api/admin/dashboard/active-sessions', {
      baseURL: API_BASE_URL,
      params: { limit },
    })
    if (!res.success || !res.data) return []
    return res.data
  } catch (e) {
    console.error('获取活跃会话失败:', e)
    return []
  }
}

/**
 * 「没有这个数」的**唯一**占位（涉钱面，issue #6685）。
 *
 * 🔴 与服务端 `200 + 空 data`（`{}` / 缺键）同口径：**不得**把 `undefined` 送进算钱/格式化路径
 * —— 那会在商家屏上印出 `NaN元`，读起来是「系统坏了」，且**这是钱**。
 * `--` = 「没有这个数」；真给 `0` ⇒ 印 `0.00`（「没有数」≠「数是 0」，两者不许混成一个样子）。
 */
export const DASHBOARD_EMPTY_VALUE = '--'

/** 金额展示：元（后端分 → 元）；空 / 缺值 / 非有限数 ⇒ `--`（绝不出 `NaN` / `Infinity`） */
export function formatYuan(cents: number | null | undefined): string {
  const n = Number(cents)
  if (cents === null || cents === undefined || !Number.isFinite(n)) return DASHBOARD_EMPTY_VALUE
  return (n / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/**
 * 百分比展示（后端已算好百分数值，如 12.5 = 12.5%）。
 *
 * 空 / 缺值 / 非有限数 ⇒ `--`（同 {@link formatYuan} 口径：不把坏值当读数印出来）。
 */
export function formatPercent(value: number | null | undefined): string {
  const n = Number(value)
  if (value === null || value === undefined || !Number.isFinite(n)) return DASHBOARD_EMPTY_VALUE
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`
}

// ══════════════════════════════════════════════════════════════════
// 生产概览（待办优先，issue #5641）
//
// 端点：GET /api/admin/production/todo-overview（服务端规则引擎聚合，前端只渲染）
// 口径：每一条待办都带 criterion（判据 id）+ evidence（判据数据）⇒「为什么是它」可追溯；
//       **没有任何一条来自 LLM**（不做生成式归因）。前端**不重算**任何数（重算 = 第二份口径）。
// ══════════════════════════════════════════════════════════════════

/** /api/admin/production/todo-overview 的一条待办 */
export interface ProductionTodo {
  id: string
  /** "to_schedule" 待排产 | "stuck" 卡在哪 | "to_ship" 待发货 */
  type: string
  type_label: string
  /** "high" | "medium" */
  priority: string
  title: string
  reason: string
  /** 判据 id（确定性规则名，服务端下发；前端只展示不判断） */
  criterion: string
  /** 可点即办的落脚页（服务端拼好；前端不猜对象路由） */
  link: string
  target?: Record<string, any>
  evidence?: Record<string, any>
}

/** /api/admin/production/todo-overview 响应 */
export interface ProductionTodoOverview {
  generated_at: string
  /** 第一屏的 N（= todos.length，服务端同源） */
  todo_total: number
  todos: ProductionTodo[]
  stats: {
    /** 第二屏计数（与第一屏**同一份 list**） */
    todo_total: number
    by_type: Record<string, number>
    /** 三态进度（没开工 / 做了一半 / 已完成） */
    operations: Record<string, number>
    stuck_threshold_hours: number
    threshold_source: string
    scan: { order_scan_limit: number; truncated: boolean }
  }
}

/**
 * 拉取结果：**「无权限 / 失败」必须与「空」可区分**。
 *
 * 🔴 403 静默当空 = 把「看不到」渲染成「没有待处理」—— 那正是本单要防的假数据形态
 * （同族反面教材：缺值渲染出 `undefined 米 / ¥NaN`）。
 */
export type ProductionTodoResult =
  | { status: 'ok'; data: ProductionTodoOverview }
  | { status: 'forbidden' }
  | { status: 'error' }

/** 生产待办总览（待办优先的一屏；端点权限 = 生产域读码 production:view） */
export async function getProductionTodoOverview(): Promise<ProductionTodoResult> {
  try {
    const res = await get<ApiResponse<ProductionTodoOverview>>(
      '/api/admin/production/todo-overview',
      { baseURL: API_BASE_URL },
    )
    if (!res.success || !res.data) return { status: 'error' }
    return { status: 'ok', data: res.data }
  } catch (e: any) {
    if (e?.statusCode === 403) return { status: 'forbidden' }
    console.error('获取生产待办失败:', e)
    return { status: 'error' }
  }
}

/**
 * 待办的落脚 URL（**由服务端给**，前端不猜对象路由）。
 *
 * 拿不到合法路由（缺 link / 不是页面路由）⇒ 返回 `null` ⇒ 该条**不可点**：
 * 宁可不给入口，也不给一个点进去是空白的死链。
 */
export function productionTodoTargetUrl(todo: ProductionTodo): string | null {
  const link = todo?.link
  return typeof link === 'string' && link.startsWith('/pages/') ? link : null
}

/** 三态进度的展示名（服务端口径；未知键不编名字） */
export const OPERATION_STATE_LABELS: Record<string, string> = {
  not_started: '没开工',
  in_progress: '做了一半',
  completed: '已完成',
}

/**
 * 阈值来源展示（issue #10605 M6：用户向，不摆内部「兜底」概念）
 * history ⇒ 按历史用时判断；default ⇒ 按系统默认 4 小时判断（默认阈值 = 4 小时）。
 */
export function thresholdSourceLabel(source?: string): string {
  return source === 'history' ? '按历史用时判断' : '按系统默认 4 小时判断'
}

/**
 * 服务端待办 reason 里可能内嵌「来源：系统兜底默认值 / 历史中位数」——展示层统一换成
 * 用户向表述（M6），不把内部兜底概念摆给商家（后端文案尚未改，前端只做展示转换）。
 */
export function userFacingTodoReason(reason?: string | null): string {
  return String(reason ?? '')
    .replace(/来源：系统兜底默认值/g, '按系统默认 4 小时判断')
    .replace(/来源：历史中位数/g, '按历史用时判断')
}

export default {
  getDashboardStats,
  getPendingTasks,
  getActiveSessions,
  getProductionTodoOverview,
}