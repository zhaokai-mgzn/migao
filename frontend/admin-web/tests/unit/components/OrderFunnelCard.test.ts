// case_ids: OR-001
//
// 「AI 下单漏斗」卡的渲染判据（issue #9697）：
// ① 正常读数 ⇒ 三段漏斗 + 比率，三条门槛全满足时标「达到开闸条件」；
// ② 比率 null ⇒ 画 `—`（不画 0%），未达标；
// ③ 取数失败 ⇒ 「加载失败」+ 重试按钮，不渲染假的 0。
import React, { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import OrderFunnelCard from '@/components/dashboard/OrderFunnelCard'

vi.mock('@/lib/order-funnel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/order-funnel')>()
  return {
    ...actual,
    orderFunnelApi: { get: vi.fn() },
  }
})

import { orderFunnelApi } from '@/lib/order-funnel'

const getMock = orderFunnelApi.get as unknown as ReturnType<typeof vi.fn>

function payload(data: Record<string, unknown>) {
  return { data: { success: true, data } }
}

const READY = {
  days: 7,
  sessions: 120,
  aiOrders: 30,
  aiPaidOrders: 15,
  humanSessions: 8,
  unattributedOrders: 40,
  aiOrderRate: 0.25,
  aiPaidRate: 0.5,
}

describe('OrderFunnelCard', () => {
  beforeEach(() => {
    getMock.mockReset()
  })

  it('读数为正且三条门槛满足 ⇒ 显示漏斗 + 「达到开闸条件」', async () => {
    getMock.mockResolvedValue(payload(READY))
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-ready')).toBeTruthy())
    expect(screen.getByTestId('funnel-ready').textContent).toBe('达到开闸条件')
    expect(screen.getByTestId('funnel-row-aiOrders').textContent).toContain('30')
    expect(screen.getByTestId('funnel-row-aiOrders').textContent).toContain('25.0%')
    expect(screen.getByTestId('funnel-gate-aiPaidRate').textContent).toContain('50.0% / 40.0%')
  })

  it('比率读不到（null）⇒ 画 —，且未达标（不显示 0%）', async () => {
    getMock.mockResolvedValue(
      payload({
        ...READY,
        sessions: 50,
        aiOrders: 0,
        aiPaidOrders: 0,
        aiOrderRate: null,
        aiPaidRate: null,
      }),
    )
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-ready')).toBeTruthy())
    expect(screen.getByTestId('funnel-ready').textContent).toBe('未达标')
    expect(screen.getByTestId('funnel-gate-aiOrderRate').textContent).toContain('— / 20.0%')
    expect(screen.getByTestId('funnel-gate-aiOrderRate').textContent).not.toContain('0.0% /')
  })

  it('取数失败 ⇒ 加载失败 + 重试（不渲染假 0）', async () => {
    getMock.mockRejectedValue(new Error('network down'))
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('order-funnel-error')).toBeTruthy())
    expect(screen.getByTestId('order-funnel-error').textContent).toContain('加载失败')
    expect(screen.queryByTestId('funnel-ready')).toBeNull()
  })
})
