/**
 * 微信客服会话的可发/额度口径（端侧投影，issue #9759）
 *
 * ## 为什么手机端要有一份
 *
 * 服务端（`KfSessionStatusProvider`）早就在人工会话的列表/详情里下发了
 * `channel / kfState / budgetUsed / budgetLimit / externalUserid`，PC 在线接待工作台据此
 * **事前**判断「这条会话现在发不出去」（`frontend/admin-web/src/lib/kf-session-status.ts` 的
 * `kfCanReply` / `kfBlockedReason` / `isKfBudgetExhausted`）。
 * 商家小程序的坐席页此前完全不读这些字段 ⇒ 坐席点了发送才被企微 95018 拒，
 * 页面上只剩一句「发送失败，请重试」——**把平台限制伪装成产品 bug**。
 *
 * ## 口径
 *
 * - 文案与 PC **逐字同源**（`kfBlockedReason`）：顾客读得懂，客服也读得懂；不出现「池」这类实现隐喻。
 * - 非微信客服会话（`channel != wechat_kf` / 字段缺失）⇒ **不拦**：不能因为服务端漏字段就把坐席锁死。
 * - 这里是**纯函数**：页面只负责画，判据在 `tests/seat-kf-integration.test.tsx` 逐条变红。
 */

/** 服务端下发给人工会话的微信客服附加字段（非 KF 会话恒为 null）。 */
export interface KfSessionStatus {
  /** 渠道标识：微信客服来源时为 `wechat_kf`，否则 null。 */
  channel?: string | null
  /** 最新一条出站发送状态：pending / sending / accepted / failed / unknown。 */
  sendStatus?: string | null
  /** 最新一条出站的企微错码（只在 sendStatus=failed 时有值）。 */
  sendFailType?: number | null
  /** 企微客服会话状态：0 未处理 / 1 由智能助手接待 / 2 待接入池 / 3 由人工接待 / 4 已结束。 */
  kfState?: number | null
  /** 48h 窗口内已用条数（窗口过期或无记录 ⇒ 0）。 */
  budgetUsed?: number | null
  /** 48h 窗口上限（恒 5）。 */
  budgetLimit?: number | null
  /** 微信客服外部联系人 id（界面只展示尾号）。 */
  externalUserid?: string | null
}

/** 渠道标识（与服务端 `KfSessionStatusProvider.CHANNEL` 同值）。 */
export const KF_CHANNEL = 'wechat_kf'
/** 48h 发送预算上限（与服务端 `kf_send_budget` 的 CHECK 同源，仅作缺失兜底展示）。 */
export const KF_BUDGET_LIMIT_FALLBACK = 5
/** 企微只允许在 0/1 调 `kf/send_msg`；这三态发送必然失败（95018）。 */
export const KF_STATE_UNREACHABLE = [2, 3, 4] as const

/** 会话分档（issue #9760，与 PC `kfStateBand` 同口径）：AI 接待中 / 企微待接入 / 企微人工。 */
export type KfStateBand = 'ai' | 'pool' | 'wecom-human'
/** 列表徽标（与 PC `KF_AI_BADGE` / `KF_POOL_BADGE` / `KF_WECOM_HUMAN_BADGE` **逐字同源**）。 */
export const KF_AI_BADGE = 'AI 接待中'
export const KF_POOL_BADGE = '企微待接入'
export const KF_WECOM_HUMAN_BADGE = '企微人工'

/** state → 档（2 = 待接入池，3 = 企微人工，其余 = AI 接待中）。 */
export function kfStateBand(state?: number | null): KfStateBand {
  if (state === 2) return 'pool'
  if (state === 3) return 'wecom-human'
  return 'ai'
}

/** 档 → 列表徽标文案。 */
export function kfBandBadge(band: KfStateBand): string {
  if (band === 'pool') return KF_POOL_BADGE
  if (band === 'wecom-human') return KF_WECOM_HUMAN_BADGE
  return KF_AI_BADGE
}

/** 本平台现在能不能给这个会话发消息（`null/undefined` = 未下发 ⇒ 不拦）。 */
export function kfCanReply(session?: KfSessionStatus | null): boolean {
  const state = session?.kfState
  if (state == null) return true
  return !(KF_STATE_UNREACHABLE as readonly number[]).includes(state)
}

/**
 * 发不出去时的**原因**（事前说明，不是失败后的解释）。
 * 返回 `null` ⇒ 可以发，界面不该出现任何提示。
 */
export function kfBlockedReason(session?: KfSessionStatus | null): string | null {
  if (kfCanReply(session)) return null
  const state = session?.kfState
  if (state === 2) {
    return '顾客正在企微那边排队等待人工接入，此状态下本平台发不出消息。'
      + '如需在这里回复，请先结束本段 —— 顾客下一条消息会重新回到智能客服接待。'
  }
  if (state === 4) {
    return '本段会话已结束，本平台发不出消息；等顾客下一条消息会开新段。'
  }
  return '这条会话此刻由企微那边的人工客服接待，本平台发不出消息。'
    + '如需在这里回复，请先结束本段 —— 顾客下一条消息会重新回到智能客服接待。'
}

/** 48h 额度读数（缺失字段按 0 / 5 兜底展示，不改服务端真值）。 */
export function kfBudget(session?: KfSessionStatus | null): { used: number; limit: number } {
  return {
    used: session?.budgetUsed ?? 0,
    limit: session?.budgetLimit ?? KF_BUDGET_LIMIT_FALLBACK,
  }
}

/** 输入区上的「额度 2/5」。 */
export function kfBudgetLabel(session?: KfSessionStatus | null): string {
  const { used, limit } = kfBudget(session)
  return `${used}/${limit}`
}

/** 额度用尽 ⇒ 禁用输入。**只对微信客服成立**（普通人工会话没有 48h 预算）。 */
export function isKfBudgetExhausted(session?: KfSessionStatus | null): boolean {
  if (session?.channel !== KF_CHANNEL) return false
  const { used, limit } = kfBudget(session)
  return used >= limit
}

/**
 * 会话标题：真名优先 → 「微信顾客 · 尾号」→「匿名客户」。
 *
 * 微信客服不提供昵称/手机号时（平台侧 `customer_id` 为空），`external_userid` 尾号是唯一稳定标识；
 * 直接显示「匿名客户」会让同一顾客的几条会话看起来毫无关系（与 PC `customerLabel` 同口径）。
 */
export function customerDisplayName(session?: {
  customerName?: string | null
  externalUserid?: string | null
} | null): string {
  const name = (session?.customerName ?? '').trim()
  if (name) return name
  const raw = (session?.externalUserid ?? '').trim()
  if (!raw) return '匿名客户'
  const ref = raw.length <= 4 ? raw : raw.slice(-4)
  return `微信顾客 · ${ref}`
}

/**
 * 图片消息：`contentType=image` 且 content 是媒体 key（`in/<企微 media_id>` / `out/<文件名>`）。
 * 其余一律按文本渲染 —— 不猜、不把内部 key 展示给坐席。
 */
export function isKfImageMessage(msg?: {
  contentType?: string | null
  content?: string | null
} | null): boolean {
  if (msg?.contentType !== 'image') return false
  const content = (msg?.content ?? '').trim()
  return content.startsWith('in/') || content.startsWith('out/')
}
