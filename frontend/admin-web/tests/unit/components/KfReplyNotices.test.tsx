// case_ids: KF-043
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

import KfReplyNotices from '@/components/kf/KfReplyNotices'

const baseProps = {
  failedContent: null as string | null,
  onRetry: vi.fn(),
  loading: false,
  blockedReason: null as string | null,
  returning: false,
  onReturnToAi: vi.fn(),
  returnError: null as string | null,
  budgetExhausted: false,
  budgetLabel: '5/5',
}

describe('KfReplyNotices — 回复提示层（issue #9494）', () => {
  beforeEach(() => {
    baseProps.onRetry.mockReset()
    baseProps.onReturnToAi.mockReset()
  })

  it('① 企微 2/3 态 ⇒ 事前说明原因 + 「结束本段」可点（不是写完才报失败）', () => {
    const reason = '这条会话此刻由企微那边的人工客服接待，本平台发不出消息'
    render(<KfReplyNotices {...baseProps} blockedReason={reason} />)

    expect(screen.getByTestId('kf-state-blocked').textContent).toContain(reason)
    fireEvent.click(screen.getByTestId('kf-return-to-ai'))
    expect(baseProps.onReturnToAi).toHaveBeenCalledTimes(1)
  })

  it('② 结束本段失败 ⇒ 服务端给的可行动原因原样上屏（不吞成「请重试」）', () => {
    render(
      <KfReplyNotices
        {...baseProps}
        blockedReason="企微侧接待中，发不出去"
        returnError="该客服账号在企微侧没有接待人员（open_kfid=wk-1）"
      />,
    )

    expect(screen.getByTestId('kf-return-to-ai-failed').textContent).toContain('没有接待人员')
  })

  it('③ 额度用尽 ⇒ 显示读数与下一步（等顾客再发一条）', () => {
    render(<KfReplyNotices {...baseProps} budgetExhausted budgetLabel="5/5" />)

    const banner = screen.getByTestId('kf-budget-exhausted')
    expect(banner.textContent).toContain('5/5')
    expect(banner.textContent).toContain('让顾客先发一条消息')
  })

  it('④ 发送失败 ⇒ 说清哪条没发出去 + 重试回调（输入不丢由页面侧保证）', () => {
    render(<KfReplyNotices {...baseProps} failedContent="这条没发出去" />)

    expect(screen.getByRole('alert').textContent).toContain('这条没发出去')
    fireEvent.click(screen.getByRole('button', { name: /重试/ }))
    expect(baseProps.onRetry).toHaveBeenCalledTimes(1)
  })

  it('⑤ 一切正常 ⇒ 什么都不画（不编造提示、不占位）', () => {
    const { container } = render(<KfReplyNotices {...baseProps} />)
    expect(container.textContent).toBe('')
  })
})
