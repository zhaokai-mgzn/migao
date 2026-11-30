import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 微信客服运营指标 + 展示格式化（issue #9376）。
 *
 * 单独成文件而不是塞进 `lib/api.ts`：后者是 LOC 棘轮冻结文件（只许向下）。
 *
 * **口径**（分母是什么、哪些算「无人工介入」）的唯一真值 = 服务端
 * `KfStatsService` + 设计文档「指标口径与分母」；这里**只做展示**：
 * 把 `null`（无数据）画成 `—`，绝不画成 0 —— 页面上的 0 会被当成经营事实。
 */
export interface KfHandoffReason {
  reason: string
  count: number
}

export interface KfStats {
  /** 实际生效的时间窗（天）：1 / 7 / 30。 */
  days: number
  /** 窗口内微信客服会话数。 */
  sessions: number
  /** 其中有对应人工会话行的去重会话数（= 人工介入过的会话数）。 */
  humanSessions: number
  /** AI 解决率 = 1 - humanSessions/sessions；**无会话时 null**。 */
  aiResolvedRate: number | null
  /** 平均首响秒数；无样本时 null。 */
  avgFirstResponseSeconds: number | null
  /** 平均轮次；无会话时 null。 */
  avgTurns: number | null
  /** 窗口内发送失败条数。 */
  sendFailures: number
  /** 转人工原因 Top5。 */
  handoffReasons: KfHandoffReason[]
}

/** 无数据：加载中 / 失败 / 分母为 0 共用同一个出口（`—`）。 */
export const KF_STATS_EMPTY = '—'

export const kfStatsApi = {
  /** `?days=` 只传 1/7/30；不传 = 服务端默认 7 天。 */
  getStats: (days?: number) =>
    request.get<ApiResponse<KfStats>>(
      '/api/admin/kf/stats',
      days ? { params: { days } } : undefined,
    ),
}

/** 比率 ⇒ `70.0%`；null/NaN ⇒ `—`（无数据不得显示 0%）。 */
export function formatRate(rate?: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return KF_STATS_EMPTY
  return `${(rate * 100).toFixed(1)}%`
}

/** 秒 ⇒ `36 秒` / `1 分 35 秒`；null/NaN ⇒ `—`。 */
export function formatSeconds(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return KF_STATS_EMPTY
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total} 秒`
  return `${Math.floor(total / 60)} 分 ${total % 60} 秒`
}

/** 计数 ⇒ 原样；null/NaN ⇒ `—`（装载中不得显示 0）。 */
export function formatCount(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return KF_STATS_EMPTY
  return String(value)
}

/**
 * 转人工率 = humanSessions / sessions；**无会话 ⇒ null**（由 `formatRate` 画成 `—`）。
 *
 * 由前端复算而不是让服务端再发一个字段：分子分母都已在下发契约里，
 * 多一个派生字段就多一处可能与分子分母不一致的真值。
 */
export function handoffRate(stats?: KfStats | null): number | null {
  if (!stats || !stats.sessions) return null
  return stats.humanSessions / stats.sessions
}