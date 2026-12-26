// case_ids: DA-005, UI-003, UI-004
import { describe, it, expect } from 'vitest'
import React from 'react'
import { render, screen } from '@testing-library/react'
import StatCard from '@/components/dashboard/StatCard'

/** 图标用最小替身（本卡只负责摆放传入的 icon，不关心它是什么） */
const icon = React.createElement('span', { 'data-testid': 'stat-card-icon' }, 'icon')

describe('StatCard（经营看板指标卡）', () => {
  it('基本渲染：标题 / 数值 / 变化 / 描述 / 图标都上屏，数值用 h3 语义', () => {
    render(
      React.createElement(StatCard, {
        title: '今日订单数',
        value: 12,
        change: { value: '较昨日 +25.5%', isPositive: true },
        description: '统计口径：近 7 天',
        icon,
        iconBgColor: 'bg-primary-50',
      }),
    )

    expect(screen.getByText('今日订单数').tagName).toBe('P')
    expect(screen.getByRole('heading', { level: 3, name: '12' })).toBeInTheDocument()
    expect(screen.getByText('较昨日 +25.5%')).toBeInTheDocument()
    expect(screen.getByText('统计口径：近 7 天')).toBeInTheDocument()
    expect(screen.getByTestId('stat-card-icon')).toBeInTheDocument()
    // 图标底色的类名由调用方传入（本卡只透传，不写死）
    expect(screen.getByTestId('stat-card-icon').parentElement?.className).toContain('bg-primary-50')
  })

  it('F9 对比度：标题与描述用 neutral-600，整卡不再出现 neutral-400 / neutral-500 文字类', () => {
    const { container } = render(
      React.createElement(StatCard, {
        title: '本月销售额',
        value: '¥5万',
        change: { value: '较上月 +15.8%', isPositive: true },
        description: '含税金额',
        icon,
        iconBgColor: 'bg-accent-50',
      }),
    )

    const title = screen.getByText('本月销售额')
    expect(title.className).toContain('text-neutral-600')
    expect(title.className).not.toContain('text-neutral-500')
    expect(title.className).not.toContain('text-neutral-400')

    const description = screen.getByText('含税金额')
    expect(description.className).toContain('text-neutral-600')
    expect(description.className).not.toContain('text-neutral-400')
    expect(description.className).not.toContain('text-neutral-500')

    // 类级负控：这张卡里任何一处都不许再落回 low-contrast 中性色
    expect(container.innerHTML).not.toMatch(/text-neutral-(400|500)/)
  })

  it('涨跌语义色：上涨 = 绿色值 + 上升图标；下跌 = 红色值 + 下降图标（图标保留装饰色）', () => {
    const { rerender } = render(
      React.createElement(StatCard, {
        title: '今日销售额',
        value: '¥3.98万',
        change: { value: '较昨日 +25.5%', isPositive: true },
        icon,
        iconBgColor: 'bg-accent-50',
      }),
    )
    expect(screen.getByTestId('icon-trending-up').className).toContain('text-green-500')
    expect(screen.getByText('较昨日 +25.5%').className).toContain('text-green-600')

    rerender(
      React.createElement(StatCard, {
        title: '今日销售额',
        value: '¥3.98万',
        change: { value: '较昨日 -12.3%', isPositive: false },
        icon,
        iconBgColor: 'bg-accent-50',
      }),
    )
    expect(screen.getByTestId('icon-trending-down').className).toContain('text-red-500')
    expect(screen.getByText('较昨日 -12.3%').className).toContain('text-red-600')
    expect(screen.getByText('较昨日 -12.3%').className).not.toContain('text-red-500')
  })

  it('负控：不传 change / description 时不渲染对应节点（不印空占位）', () => {
    render(
      React.createElement(StatCard, {
        title: '今日订单数',
        value: 0,
        icon,
        iconBgColor: 'bg-primary-50',
      }),
    )

    expect(screen.queryByTestId('icon-trending-up')).toBeNull()
    expect(screen.queryByTestId('icon-trending-down')).toBeNull()
    // 真 0 照常显示，不是空态/占位（读数的真值由调用方给）
    expect(screen.getByRole('heading', { level: 3, name: '0' })).toBeInTheDocument()
    // 无 description 时不出现额外的说明段落 — 卡片里只有标题一个 P
    expect(screen.getByText('今日订单数').parentElement?.querySelectorAll('p')).toHaveLength(1)
  })
})
