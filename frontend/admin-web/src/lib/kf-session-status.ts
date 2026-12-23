/**
 * 微信客服会话的附加状态位与展示规则（issue #9202 / 母单 #9194 子项 2 前端面）。
 *
 * 单独成文件而不是塞进 `lib/api.ts`：后者是 LOC 棘轮冻结文件（只许向下），
 * 新字段通过 `AgentSession extends KfSessionStatus` 合并，故 `api.ts` 一行不涨。
 *
 * 展示规则（徽标是否出现 / 状态人话 / 额度是否用尽）放在这里而不是页面组件里：
 * 它们是**纯函数**，可以逐条判红（`tests/unit/lib/kf-session-status.test.ts`），
 * 页面只负责把它们画出来。
 *
 * 非微信客服会话：这四项全部为 `null`/`undefined`（服务端不会兜底给默认渠道）。
 */
export interface KfSessionStatus {
  /** 渠道标识：微信客服来源为 `wechat_kf`。 */
  channel?: 'wechat_kf' | string | null
  /** 该会话最新一条微信客服发送状态。 */
  sendStatus?: 'pending' | 'sending' | 'accepted' | 'failed' | 'unknown' | string | null
  /** 48h 窗口内已用条数（窗口过期或无记录 ⇒ 0）。 */
  budgetUsed?: number | null
  /** 48h 窗口上限（恒 5）。 */
  budgetLimit?: number | null
  /**
   * 48h 窗口截止时间（ISO 8601，= `window_start + 48h`，issue #9375）。
   * 无预算行 ⇒ `null`（**不编造**默认时间：前端显示「窗口未知」）。
   */
  budgetWindowExpiresAt?: string | null
  /**
   * 最新一条出站的**企微错码**（issue #9422）：只在 `sendStatus === 'failed'` 时下发。
   * 没有它，屏上只有一句「发送失败」—— 坐席不知道该改内容、该等窗口、还是该找人。
   */
  sendFailType?: number | null
  /**
   * 企微客服会话状态（issue #9457）：0 未处理 / 1 由智能助手接待 / 2 待接入池 / 3 由人工接待 / 4 已结束。
   *
   * <p>🔴 决定**能不能发消息**：企微只在 0/1 允许 `kf/send_msg`，2/3/4 一律 95018。
   * 界面必须据此**事前**禁用输入框并说明原因 —— 让坐席点了发送再看「发送失败」，
   * 等于把平台限制伪装成产品 bug。</p>
   */
  kfState?: number | null
}

/** 服务端只在**真有镜像行**时下发；前端**不得**兜底成默认渠道（伪造渠道会让坐席等错地方）。 */
export const KF_CHANNEL = 'wechat_kf'
/** 48h 发送预算上限（与服务端 `kf_send_budget` 的 CHECK 同源，仅作缺失兜底展示）。 */
export const KF_BUDGET_LIMIT_FALLBACK = 5

const KF_SEND_STATUS_LABEL: Record<string, string> = {
  pending: '待发送',
  sending: '发送中',
  accepted: '已接收',
  failed: '发送失败',
  unknown: '状态未知',
}

/**
 * 失败原因（issue #9422）：把企微错码原样带上，**不猜语义**。
 *
 * <p>为什么不做「45015 ⇒ 超过 48 小时」这类码表：错码语义以企微文档为准，我们编一份
 * 码表就等于在商家屏上印刷未经验证的结论；错码本身是**可行动**的（拿去查文档 / 找支持），
 * 而一句含糊的「发送失败」不可行动。</p>
 */
export function kfSendFailReason(failType?: number | null): string | null {
  if (failType == null || !Number.isFinite(failType)) return null
  return `企微错误码 ${failType}`
}

/** 发送状态未知时不留空白（空白会被读成「没问题」）；失败时把错码一并带上。 */
export function kfSendStatusLabel(status?: string | null, failType?: number | null): string {
  const label = KF_SEND_STATUS_LABEL[status ?? ''] ?? '状态未知'
  if (status !== 'failed') return label
  const reason = kfSendFailReason(failType)
  return reason ? `${label}（${reason}）` : label
}

/** 48h 额度读数（缺失字段按 0 / 5 兜底展示，不改服务端真值）。 */
export function kfBudget(session?: KfSessionStatus | null): { used: number; limit: number } {
  return {
    used: session?.budgetUsed ?? 0,
    limit: session?.budgetLimit ?? KF_BUDGET_LIMIT_FALLBACK,
  }
}

/** 列表里的「额度 2/5」。 */
export function kfBudgetLabel(session?: KfSessionStatus | null): string {
  const { used, limit } = kfBudget(session)
  return `${used}/${limit}`
}

/**
 * 额度用尽 ⇒ 输入区禁用。**只对微信客服成立**：普通人工会话没有 48h 预算，
 * 绝不能因为服务端漏字段就把坐席锁死。
 */
export function isKfBudgetExhausted(session?: KfSessionStatus | null): boolean {
  if (session?.channel !== KF_CHANNEL) return false
  const { used, limit } = kfBudget(session)
  return used >= limit
}

/** 本会话**剩余可发**条数 = 上限 − 已用（不足 0 按 0：超额只可能是历史数据，不显示负数）。 */
export function kfBudgetRemaining(session?: KfSessionStatus | null): number {
  const { used, limit } = kfBudget(session)
  return Math.max(0, limit - used)
}

/**
 * 48h 窗口倒计时（issue #9375）。**纯函数**：`now` 由调用方传入（页面用一次 `Date.now()`），
 * 这样既能在渲染期算出一行读数，又不会挂定时器让页面快照随秒抖动。
 *
 * 无数据 / 不可解析 ⇒「窗口未知」—— 绝不返回空字符串（空白会被读成「窗口没问题」）。
 */
export function kfWindowCountdown(
  expiresAt?: string | null,
  now: number = Date.now(),
): string {
  if (!expiresAt) return '窗口未知'
  const expires = Date.parse(expiresAt)
  if (Number.isNaN(expires)) return '窗口未知'
  const remainingMs = expires - now
  if (remainingMs <= 0) return '窗口已过期'
  const hours = Math.floor(remainingMs / 3_600_000)
  const minutes = Math.floor((remainingMs % 3_600_000) / 60_000)
  if (hours > 0) {
    return minutes > 0 ? `窗口还剩 ${hours} 小时 ${minutes} 分` : `窗口还剩 ${hours} 小时`
  }
  // 不足 1 分钟也按「1 分」显示：显示「0 分」会被读成已过期
  return `窗口还剩 ${Math.max(1, minutes)} 分`
}

/** 企微会话状态在「我们发不出消息」的三档（2 待接入池 / 3 由企微侧人工接待 / 4 已结束）。 */
export const KF_STATE_UNREACHABLE = [2, 3, 4] as const

/**
 * 本平台现在能不能给这个会话发消息（issue #9457）。
 *
 * - `undefined/null`（非微信客服 / 未下发）⇒ `true`：不拦非 KF 会话，也不编造状态；
 * - `2`/`3`/`4` ⇒ `false`：企微只允许在 0/1 调 `kf/send_msg`，发送必然 95018。
 */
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
  // ⚠️ 文案纪律（issue #5576 / R7）：**不许**出现「池」这个实现隐喻 ——
  //    商家读不懂"待接入池/进池"；这里只说「排队等人工」「企微那边」。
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
