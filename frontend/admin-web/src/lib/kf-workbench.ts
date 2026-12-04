import type { AgentSession } from '@/lib/api'

/**
 * 在线接待工作台 v2 的纯函数（issue #9567）。
 *
 * 抽出来的理由：分诊规则（落在哪一段、按什么排、身份怎么显示）是**产品口径**，
 * 必须能逐条判红；页面只负责渲染。所有函数无副作用、不读时钟（`now` 由调用方传入）。
 */

export type WorkbenchLane = 'waiting' | 'active' | 'ai' | 'ended'

export const LANE_LABEL: Record<WorkbenchLane, string> = {
  waiting: '待接待',
  active: '接待中',
  ai: 'AI 接待',
  ended: '已结束',
}

/** 会话状态 → 人工接待段（AI 段由另一条数据源决定，不在此映射）。 */
export function laneOf(status: string): WorkbenchLane | null {
  if (status === 'waiting') return 'waiting'
  if (status === 'active') return 'active'
  if (status === 'ended' || status === 'transferred') return 'ended'
  return null
}

/**
 * 默认视图：**注意力优先** —— 有人等就看「待接待」，否则看「接待中」，再否则看 AI。
 * 一条都没有时停在「待接待」（空态会解释会话从哪来）。
 */
export function defaultLane(counts: {
  waiting: number
  active: number
  ai: number
}): WorkbenchLane {
  if (counts.waiting > 0) return 'waiting'
  if (counts.active > 0) return 'active'
  if (counts.ai > 0) return 'ai'
  return 'waiting'
}

/** 外部联系人标识的尾号（微信客服只给 external_userid，界面不展示全串）。 */
export function externalRef(externalUserid?: string | null): string | null {
  const raw = (externalUserid ?? '').trim()
  if (!raw) return null
  return raw.length <= 4 ? raw : raw.slice(-4)
}

/**
 * 顾客显示名：真名优先 → 微信顾客·尾号 → 「顾客」。
 * 微信客服不提供昵称/手机号（平台侧 `customer_id` 为空），尾号是当前唯一稳定标识。
 */
export function customerLabel(session: {
  customerName?: string | null
  externalUserid?: string | null
}): string {
  const name = (session.customerName ?? '').trim()
  if (name) return name
  const ref = externalRef(session.externalUserid)
  return ref ? `微信顾客 · ${ref}` : '顾客'
}

/** 接待人：没分配就明说，不画空。 */
export function ownerLabel(employeeName?: string | null): string {
  const name = (employeeName ?? '').trim()
  return name || '未分配'
}

/**
 * 列表头像文字（两字符以内）：**有昵称用昵称首字**（issue #9574：昵称回填后
 * 还拿尾号「1A」当头像，会和名字对不上）；没有昵称才用尾号前 2 位。
 * **不把整串 id / 姓名塞进 7px 圆圈**。
 */
export function avatarText(session: {
  customerName?: string | null
  externalUserid?: string | null
}): string {
  const name = (session.customerName ?? '').trim()
  if (name) return name.slice(0, 1)
  const ref = externalRef(session.externalUserid)
  return ref ? ref.slice(0, 2).toUpperCase() : '客'
}

/** 手机号脱敏（产品口径：确认卡/工作台都不展示全量）。 */
export function maskPhone(phone?: string | null): string | null {
  const raw = (phone ?? '').trim()
  if (!raw) return null
  if (raw.length >= 11) return `${raw.slice(0, 3)}****${raw.slice(-4)}`
  if (raw.length > 4) return `****${raw.slice(-4)}`
  return raw
}

/** 等待时长（秒 → 人话）。 */
export function formatWait(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时 ${minutes % 60} 分`
  const days = Math.floor(hours / 24)
  return `${days} 天 ${hours % 24} 小时`
}

/** 从某个时刻到 `now` 的秒数（解析失败按 0，不抛错）。 */
export function secondsSince(iso?: string | null, now = Date.now()): number {
  if (!iso) return 0
  const started = new Date(iso).getTime()
  if (Number.isNaN(started)) return 0
  return Math.max(0, Math.round((now - started) / 1000))
}

/** 超时阈值：待接待超过 5 分钟标红（SLA 第一版；阈值先写死，避免过早配置化）。 */
export const WAIT_WARN_SECONDS = 5 * 60

/** 列表排序：待接待最久的在前；接待中最近的在前；已结束最近结束的在前。 */
export function sortSessions<T extends Pick<AgentSession, 'status' | 'createdAt' | 'startedAt' | 'endedAt'>>(
  list: T[],
): T[] {
  return [...list].sort((a, b) => {
    if (a.status === 'waiting' && b.status === 'waiting') {
      return (a.createdAt ?? '').localeCompare(b.createdAt ?? '')
    }
    if (a.status === 'active' && b.status === 'active') {
      return (b.startedAt ?? b.createdAt ?? '').localeCompare(a.startedAt ?? a.createdAt ?? '')
    }
    return (b.endedAt ?? b.createdAt ?? '').localeCompare(a.endedAt ?? a.createdAt ?? '')
  })
}

/** 搜索：顾客名 / 外部标识 / 诉求 / 接待人（不搜消息正文——那需要服务端能力）。 */
export function matchesQuery(
  session: Pick<AgentSession, 'customerName' | 'externalUserid' | 'reason' | 'employeeName'>,
  query: string,
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [session.customerName, session.externalUserid, session.reason, session.employeeName]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(q))
}

/** 分段计数（只统计已加载的行；调用方可结合 total 判断是否被截断）。 */
export function laneCounts<T extends { status: string }>(list: T[]): {
  waiting: number
  active: number
  ended: number
} {
  return {
    waiting: list.filter((s) => s.status === 'waiting').length,
    active: list.filter((s) => s.status === 'active').length,
    ended: list.filter((s) => s.status === 'ended' || s.status === 'transferred').length,
  }
}