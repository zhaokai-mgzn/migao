import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 在线接待工作台里的「AI 接待中」会话（issue #9414）。
 *
 * <p>口径：**只微信客服来源**、当前段未结束、且没有等待/进行中的人工会话（判定在服务端
 * `KfSessionRemoteMapper.selectAiHandled`）。坐席在这里**只读**看 AI 怎么答，必要时一键接管。</p>
 */

/** 一条 AI 接待中的会话（服务端字段名与 `KfAiSessionRow` 一致）。 */
export interface KfAiSession {
  sessionId: string
  openKfid: string
  externalUserid: string
  state: number | null
  lastMsgAt: string | null
}

/** 只读对话的一行（role = user / assistant / system / tool）。 */
export interface KfAiMessage {
  role: string
  content: string
  createdAt: string | null
}

export const kfAiSessionApi = {
  list: (limit = 50) =>
    request.get<ApiResponse<KfAiSession[]>>('/api/admin/kf/sessions/ai', { params: { limit } }),
  messages: (sessionId: string, limit = 100) =>
    request.get<ApiResponse<KfAiMessage[]>>(
      `/api/admin/kf/sessions/${encodeURIComponent(sessionId)}/messages`,
      { params: { limit } },
    ),
  /** 接管转人工：与顾客自己点「转人工」同一条链路 */
  takeover: (sessionId: string) =>
    request.post<ApiResponse<{ agentSessionId: string }>>(
      `/api/admin/kf/sessions/${encodeURIComponent(sessionId)}/takeover`,
    ),
}

/** 列表里的 AI 行标记（**明显区分**的文案唯一真值源：列表用它，详情头也用它）。 */
export const KF_AI_BADGE = 'AI 接待中'

export interface KfAiRow {
  kind: 'ai'
  id: string
  /** 顾客显示名：KF 侧不存昵称 ⇒ 用 external_userid 尾号，避免十几行都叫「顾客」 */
  title: string
  /** 副行说明：让人知道这行**为什么**在 AI 分组里、以及能做什么 */
  hint: string
  at: string | null
  badge: string
}

/** 服务端列表 → 左侧列表行（新的在前；`lastMsgAt` 缺失的排最后）。 */
export function toAiRows(list: KfAiSession[]): KfAiRow[] {
  return [...list]
    .sort((a, b) => (b.lastMsgAt ?? '').localeCompare(a.lastMsgAt ?? ''))
    .map((s) => ({
      kind: 'ai' as const,
      id: s.sessionId,
      title: `顾客 ${s.externalUserid ? s.externalUserid.slice(-4) : '—'}`,
      hint: 'AI 正在接待，可随时接管',
      at: s.lastMsgAt,
      badge: KF_AI_BADGE,
    }))
}
