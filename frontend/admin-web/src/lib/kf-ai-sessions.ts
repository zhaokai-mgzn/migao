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
  /** 企微昵称（issue #9574）；企微不返回时缺省/null ⇒ 回落 external_userid 尾号 */
  externalName?: string | null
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
  /**
   * 交还智能客服（issue #9436，工作台入口 issue #9567）：结束在接待中的人工会话 + 切回 AI。
   *
   * <p>服务端把失败**做成 200 + ok=false + error**（企微错码原样带回），所以这里必须读
   * `ok` 而不是只看 HTTP 状态 —— 只看状态会把「没交还成功」画成成功。</p>
   */
  returnToAi: (sessionId: string) =>
    request.post<ApiResponse<{ ok: boolean; error?: string; endedHumanSessions?: number }>>(
      `/api/admin/kf/sessions/${encodeURIComponent(sessionId)}/return-to-ai`,
    ),
}

/** 列表里的 AI 行标记（**明显区分**的文案唯一真值源：列表用它，详情头也用它）。 */
export const KF_AI_BADGE = 'AI 接待中'
/** 企微待接入池（state=2）：本平台发不出消息，顾客还卡着 —— 必须可见 + 有「结束本段」出口。 */
export const KF_POOL_BADGE = '企微待接入'
/** 企微侧人工接待（state=3）：同样发不出消息，但顾客已由企微那边的人接。 */
export const KF_WECOM_HUMAN_BADGE = '企微人工'

export interface KfAiRow {
  kind: 'ai'
  id: string
  /** 顾客显示名：KF 侧不存昵称 ⇒ 用 external_userid 尾号，避免十几行都叫「顾客」 */
  title: string
  /** 顾客标识尾号（issue #9567）：列表/详情要能对上同一个顾客，不靠会话 id */
  ref: string | null
  /** 企微 state（0/1 AI、2 待接入、3 企微人工）；`null` = 服务端没给（按 AI 处理） */
  state: number | null
  /** 副行说明：让人知道这行**为什么**在这一档、以及能做什么 */
  hint: string
  at: string | null
  badge: string
}

/**
 * 企微 state → 展示分档（issue #9541）。
 *
 * <p>**不许把 2/3 画成「AI 接待中」**：那会让商家以为 AI 在发呆，而顾客永远收不到回复。
 * 也不许把它们过滤掉：顾客会从工作台消失。正确形态 = 仍然可见，文案说清「发不出去」并给出口。</p>
 */
export function kfStateBand(state: number | null): 'ai' | 'pool' | 'wecom-human' {
  if (state === 2) return 'pool'
  if (state === 3) return 'wecom-human'
  return 'ai'
}

/** 服务端列表 → 左侧列表行（按 state 分档；新的在前，`lastMsgAt` 缺失的排最后）。 */
export function toAiRows(list: KfAiSession[]): KfAiRow[] {
  return [...list]
    .sort((a, b) => (b.lastMsgAt ?? '').localeCompare(a.lastMsgAt ?? ''))
    .map((s) => {
      const state = typeof s.state === 'number' ? s.state : null
      const band = kfStateBand(state)
      const badge =
        band === 'pool' ? KF_POOL_BADGE : band === 'wecom-human' ? KF_WECOM_HUMAN_BADGE : KF_AI_BADGE
      const hint =
        band === 'pool'
          ? '顾客在企微那边排队等人工接入：本平台发不出消息，需结束本段'
          : band === 'wecom-human'
            ? '企微侧人工接待中：本平台发不出消息'
            : 'AI 正在接待，可随时接管'
      const ref = s.externalUserid ? s.externalUserid.slice(-4) : null
      const name = (s.externalName ?? '').trim()
      return {
        kind: 'ai' as const,
        id: s.sessionId,
        title: name || (ref ? `微信顾客 · ${ref}` : '顾客'),
        ref,
        state,
        hint,
        at: s.lastMsgAt,
        badge,
      }
    })
}
