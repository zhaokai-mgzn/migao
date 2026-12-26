// case_ids: DA-005, UI-003, UI-004
import { describe, it, expect } from 'vitest'
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import TrendChart from '@/components/dashboard/TrendChart'

/**
 * 数据点数值故意避开 Y 轴刻度（chartMax = 20 ⇒ 刻度 0/5/10/15/20），
 * 这样「hover 提示里的值」与轴刻度文本不会撞车，断言可唯一取到。
 */
const data = [
  { date: '2026-06-10', orders: 7, amount: 100 },
  { date: '2026-06-11', orders: 13, amount: 200 },
]
const series = [{ key: 'orders', name: '订单数', color: '#48618f', dots: true }]

describe('TrendChart（经营看板趋势图）', () => {
  it('基本渲染与无障碍：svg 有 role=img、回退宽度 viewBox，折线/数据点按入参渲染', () => {
    const { container } = render(React.createElement(TrendChart, { data, series }))

    const svg = screen.getByRole('img')
    expect(svg.tagName.toLowerCase()).toBe('svg')
    // jsdom 量不到容器宽度 ⇒ 走 FALLBACK_WIDTH = 560，高 240（viewBox 与像素坐标同源）
    expect(svg.getAttribute('viewBox')).toBe('0 0 560 240')
    expect(svg.getAttribute('height')).toBe('240')

    const lines = container.querySelectorAll('polyline')
    expect(lines).toHaveLength(1)
    expect(lines[0].getAttribute('stroke')).toBe('#48618f')
    expect(lines[0].getAttribute('stroke-width')).toBe('2')
    expect(lines[0].getAttribute('points')).toContain('46,')

    // dots: true 且 2 个数据点 ⇒ 2 个圆点
    expect(container.querySelectorAll('circle')).toHaveLength(2)
    // 未声明 area ⇒ 不渲染渐变面积
    expect(container.querySelectorAll('linearGradient')).toHaveLength(0)

    // X 轴日期标签（MM-DD）都在（降采样对 2 个点不丢点）
    expect(screen.getByText('06-10')).toBeInTheDocument()
    expect(screen.getByText('06-11')).toBeInTheDocument()
  })

  it('F9 对比度：hover 提示的日期与序列名用 neutral-600（不再用 low-contrast neutral-500）', () => {
    const { container } = render(React.createElement(TrendChart, { data, series }))

    // 悬停最左侧 ⇒ 命中最左数据点（data[0]）
    fireEvent.mouseMove(screen.getByRole('img'), { clientX: 0, clientY: 10 })

    const dateEl = screen.getByText('2026-06-10')
    expect(dateEl.className).toContain('text-neutral-600')
    expect(dateEl.className).not.toContain('text-neutral-500')
    expect(dateEl.className).not.toContain('text-neutral-400')

    const nameEl = screen.getByText('订单数')
    expect(nameEl.className).toContain('text-neutral-600')
    expect(nameEl.className).not.toContain('text-neutral-500')
    expect(nameEl.className).not.toContain('text-neutral-400')

    // 数值仍用深色（neutral-800），且提示是可见 HTML 浮层（不是 sr-only）
    const valueEl = screen.getByText('7')
    expect(valueEl.className).toContain('text-neutral-800')
    expect(dateEl.closest('.sr-only')).toBeNull()

    // 类级负控：整张图不再出现 low-contrast 中性文字类
    expect(container.innerHTML).not.toMatch(/text-neutral-(400|500)/)

    // 移开后提示消失（不留残影）
    fireEvent.mouseLeave(screen.getByRole('img'))
    expect(screen.queryByText('2026-06-10')).toBeNull()
    expect(screen.queryByText('订单数')).toBeNull()
  })

  it('面积序列：area: true 时渲染渐变定义 + 面积路径，且图例名/格式器可走通', () => {
    const areaSeries = [
      { key: 'amount', name: '销售额', color: '#c06a3e', area: true, dots: true },
    ]
    const { container } = render(
      React.createElement(TrendChart, {
        data,
        series: areaSeries,
        formatValue: (v: number) => `¥${Math.round(v)}`,
      }),
    )

    const gradients = container.querySelectorAll('linearGradient')
    expect(gradients).toHaveLength(1)
    const gradientId = gradients[0].getAttribute('id')
    expect(gradientId).toBeTruthy()
    const stops = gradients[0].querySelectorAll('stop')
    expect(stops).toHaveLength(2)
    expect(stops[0].getAttribute('stop-color')).toBe('#c06a3e')

    const areaPaths = Array.from(container.querySelectorAll('path')).filter((p) =>
      (p.getAttribute('fill') ?? '').startsWith('url(#'),
    )
    expect(areaPaths).toHaveLength(1)
    expect(areaPaths[0].getAttribute('d')).toContain('M ')

    // Y 轴刻度走 formatValue（金额口径），并有 5 条水平网格线
    expect(screen.getByText('¥0')).toBeInTheDocument()
    expect(container.querySelectorAll('line')).toHaveLength(5)
  })

  it('负控：空数据不崩、不画折线/圆点，仍给出 svg 容器', () => {
    const { container } = render(React.createElement(TrendChart, { data: [], series }))

    expect(screen.getByRole('img').tagName.toLowerCase()).toBe('svg')
    expect(container.querySelectorAll('polyline')).toHaveLength(0)
    expect(container.querySelectorAll('circle')).toHaveLength(0)
    // 空数据时也不该出现 hover 提示
    fireEvent.mouseMove(screen.getByRole('img'), { clientX: 0 })
    expect(screen.queryByText('订单数')).toBeNull()
  })
})
