// case_ids: KF-044
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import KfHistoryBlock from '@/components/kf/KfHistoryBlock'

describe('KfHistoryBlock — 转人工前的对话（issue #9429）', () => {
  it('① 有历史 ⇒ 标题 + 顾客与智能客服两侧都渲染（坐席不用让顾客复述）', () => {
    render(
      <KfHistoryBlock
        messages={[
          { role: 'user', content: '窗帘有色差吗？', createdAt: '2026-11-30T10:00:00Z' },
          { role: 'assistant', content: '正在为您核实，请稍候。', createdAt: '2026-11-30T10:00:30Z' },
        ]}
      />,
    )

    expect(screen.getByTestId('kf-history').textContent).toContain('转人工前的对话')
    expect(screen.getByText('窗帘有色差吗？')).toBeInTheDocument()
    expect(screen.getByText('正在为您核实，请稍候。')).toBeInTheDocument()
  })

  it('② 取不到历史 ⇒ 什么都不画（不显示空壳，也不编造内容）', () => {
    const { container } = render(<KfHistoryBlock messages={[]} />)
    expect(container.textContent).toBe('')
  })
})
