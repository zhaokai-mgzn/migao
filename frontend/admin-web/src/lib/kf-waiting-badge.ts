/**
 * 「待接待」未读角标 —— 侧边栏「客户服务」组标题与「在线接待」叶子项右侧的红色数字。
 *
 * 用户 2026-12-09 要求：
 *   ① 有「待接待」消息 ⇒ 除了顶部新消息红点，左侧菜单「客户服务 / 在线接待」右侧也要红色数字；
 *   ② 用户点击待接待列表查看后，数字消失；
 *   ③ 之后再来的待接待消息，数字重新出现。
 *
 * 真值 = **没查看过的 waiting 会话 id 集合**（不是裸条数）：
 *   · 看过的那几条不再计数；
 *   · 新来的（id 不在已见集合里）才点亮角标 —— 否则「在场的人看着列表，角标却永远挂着」。
 *
 * 已见集合落 `localStorage`（刷新后仍算看过，与「侧栏展开状态记忆」同口径），
 * 上限 {@link KF_WAITING_SEEN_LIMIT} 条：只留最近看过的，避免无限增长。
 *
 * 接线（两处共用这一份内存态，避免两边各轮询一次）：
 *   · 侧边栏：不在在线接待页时按 `status=waiting` 轮询 ⇒ `publishWaiting(ids)`；
 *   · 在线接待页：每轮 `status=open` 拉取成功后 ⇒ `publishWaiting(waitingIds)`；
 *   · 在线接待页展示「待接待」段（或用户点开某条待接待会话）⇒ `markWaitingSeen(ids)`。
 */

/** localStorage 键：已查看过的 waiting 会话 id（JSON 字符串数组） */
export const KF_WAITING_SEEN_STORAGE_KEY = 'kf_waiting_seen_ids'

/** 已见集合上限（只留最近看过的；超出丢最旧的） */
export const KF_WAITING_SEEN_LIMIT = 500

type Listener = (unread: number) => void

const listeners = new Set<Listener>()
/** 最近一次发布的全量 waiting 会话 id */
let waitingIds: string[] = []
/** 未读数（= waitingIds 中不在已见集合里的条数） */
let unread = 0

function readSeen(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(KF_WAITING_SEEN_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0) : []
  } catch {
    // 存储被禁 / 内容损坏：当作「一条都没看过」（角标宁可多亮，不可漏提醒）
    return []
  }
}

function writeSeen(ids: string[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(KF_WAITING_SEEN_STORAGE_KEY, JSON.stringify(ids.slice(-KF_WAITING_SEEN_LIMIT)))
  } catch {
    // 存不下就退化为「本页会话内有效」，不打断接待
  }
}

function emit(): void {
  for (const listener of listeners) listener(unread)
}

/** 订阅未读数（订阅时立即回调一次当前值）；返回退订函数。 */
export function subscribeWaitingBadge(listener: Listener): () => void {
  listeners.add(listener)
  listener(unread)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 发布当前全部 waiting 会话 id（侧边栏轮询 / 工作台列表都调这里）。
 * 只更新「哪些会话还在等待」，**不改已见集合**；未读数据此重算。
 */
export function publishWaiting(ids: string[]): void {
  const next = Array.from(new Set(ids.filter(id => typeof id === 'string' && id.length > 0)))
  // 15s / 5s 轮询里绝大多数轮次「等待集没变」⇒ 不通知订阅者（省掉无意义的重渲染）
  const sameIds = next.length === waitingIds.length && next.every(id => waitingIds.includes(id))
  const nextUnread = countUnread(next)
  waitingIds = next
  if (sameIds && nextUnread === unread) return
  unread = nextUnread
  emit()
}

/**
 * 标记这些 waiting 会话为「已查看」——角标随之消失；之后再来的新会话仍会点亮。
 * 空数组是合法调用（幂等，不写盘）。
 */
export function markWaitingSeen(ids: string[]): void {
  const toMark = Array.from(new Set(ids.filter(id => typeof id === 'string' && id.length > 0)))
  if (toMark.length > 0) {
    const seen = new Set(readSeen())
    const added = toMark.filter(id => !seen.has(id))
    if (added.length > 0) writeSeen([...seen, ...added])
  }
  const nextUnread = countUnread(waitingIds)
  if (nextUnread === unread) return
  unread = nextUnread
  emit()
}

/** 当前未读数（非 React 环境 / 判据用；侧边栏走 {@link subscribeWaitingBadge}）。 */
export function currentWaitingUnread(): number {
  return unread
}

function countUnread(ids: string[]): number {
  const seen = new Set(readSeen())
  return ids.reduce((n, id) => (seen.has(id) ? n : n + 1), 0)
}
