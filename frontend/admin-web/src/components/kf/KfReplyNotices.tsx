'use client'

import Button from '@/components/ui/Button'

export interface KfReplyNoticesProps {
  /** 发送失败时保留的原文案（有值 ⇒ 显示「哪条没发出去 + 重试」） */
  failedContent: string | null
  onRetry: () => void
  loading: boolean
  /** 企微侧接管（2/3）⇒ 发不出去的事前说明；null = 可发 */
  blockedReason: string | null
  returning: boolean
  onReturnToAi: () => void
  returnError: string | null
  budgetExhausted: boolean
  budgetLabel: string
}

/**
 * 在线接待工作台输入区上方的**提示层**（issue #9494 收口 / #6664 第 1 条 / #9202）。
 *
 * <p>四件事按顺序说清：① 哪条没发出去（可重试）；② 为什么现在**发不出去**（企微 2/3 态）+ 一键结束本段；
 * ③ 结束本段失败的可行动原因；④ 48h 额度用尽。**纯展示**：判定与动作都在页面侧，
 * 抽出本文件既让页面留在 LOC 棘轮阈值内，也让这几条文案可以被逐条判红。</p>
 */
export default function KfReplyNotices({
  failedContent,
  onRetry,
  loading,
  blockedReason,
  returning,
  onReturnToAi,
  returnError,
  budgetExhausted,
  budgetLabel,
}: KfReplyNoticesProps) {
  return (
    <>
      {failedContent && (
        <div
          role="alert"
          className="mb-2 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          <span className="min-w-0 flex-1 truncate">
            「{failedContent}」发送失败，内容已保留，可重试
          </span>
          <Button variant="secondary" size="sm" disabled={loading} onClick={onRetry}>
            重试
          </Button>
        </div>
      )}
      {blockedReason && (
        <div
          role="alert"
          data-testid="kf-state-blocked"
          className="mb-2 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700"
        >
          <span className="min-w-0 flex-1">{blockedReason}</span>
          <Button
            variant="secondary"
            size="sm"
            data-testid="kf-return-to-ai"
            disabled={returning}
            onClick={onReturnToAi}
          >
            {returning ? '结束中…' : '结束本段'}
          </Button>
        </div>
      )}
      {blockedReason && returnError && (
        <div
          role="alert"
          data-testid="kf-return-to-ai-failed"
          className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {returnError}
        </div>
      )}
      {budgetExhausted && (
        <div
          role="status"
          data-testid="kf-budget-exhausted"
          className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700"
        >
          微信客服 48 小时额度已用完（{budgetLabel}），
          让顾客先发一条消息即可重新计算额度；如需马上回复，请改用其他方式联系客户。
        </div>
      )}
    </>
  )
}
