// case_ids: OR-001
//
// 「AI 下单漏斗」卡的渲染判据（issue #9697）：
// ① 正常读数 ⇒ 三段漏斗 + 比率，三条门槛全满足时标「达到开闸条件」；
// ② 比率 null ⇒ 画 `—`（不画 0%），未达标；
// ③ 取数失败 ⇒ 「加载失败」+ 重试按钮，不渲染假的 0。
import React, { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import OrderFunnelCard from '@/components/dashboard/OrderFunnelCard'

vi.mock('@/lib/order-funnel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/order-funnel')>()
  return {
    ...actual,
    orderFunnelApi: { get: vi.fn(), updateGates: vi.fn(), updateEnabled: vi.fn() },
  }
})

import { orderFunnelApi } from '@/lib/order-funnel'

const getMock = orderFunnelApi.get as unknown as ReturnType<typeof vi.fn>
const updateMock = orderFunnelApi.updateGates as unknown as ReturnType<typeof vi.fn>
const enableMock = orderFunnelApi.updateEnabled as unknown as ReturnType<typeof vi.fn>

function payload(data: Record<string, unknown>) {
  return { data: { success: true, data } }
}

const THRESHOLDS = { sessions: 100, aiOrderRate: 0.2, aiPaidRate: 0.4, enabled: false }

const READY = {
  days: 7,
  sessions: 120,
  aiOrders: 30,
  aiPaidOrders: 15,
  humanSessions: 8,
  unattributedOrders: 40,
  aiOrderRate: 0.25,
  aiPaidRate: 0.5,
  thresholds: THRESHOLDS,
}

describe('OrderFunnelCard', () => {
  beforeEach(() => {
    getMock.mockReset()
    updateMock.mockReset()
    enableMock.mockReset()
  })

  it('传入 AI 摘要 ⇒ 头部紧凑显示接待占比 / 活跃会话；读不到画 —', async () => {
    getMock.mockResolvedValue(payload(READY))
    const { rerender } = render(
      createElement(OrderFunnelCard, {
        aiSummary: { title: 'AI 接待占比', rate: 66.7, activeSessions: 9 },
      }),
    )
    await waitFor(() => expect(screen.getByTestId('dashboard-card-ai-service-rate')).toBeTruthy())
    const chip = screen.getByTestId('dashboard-card-ai-service-rate')
    expect(chip.textContent).toContain('AI 接待占比')
    expect(chip.textContent).toContain('66.7%')
    expect(chip.textContent).toContain('9')

    rerender(
      createElement(OrderFunnelCard, {
        aiSummary: { title: 'AI 接待占比', rate: null, activeSessions: null },
      }),
    )
    expect(screen.getByTestId('dashboard-card-ai-service-rate').textContent).toContain('—')
  })

  it('读数为正且三条门槛满足 ⇒ 显示漏斗 + 「条件已满足」', async () => {
    getMock.mockResolvedValue(payload(READY))
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-ready')).toBeTruthy())
    expect(screen.getByTestId('funnel-ready').textContent).toBe('条件已满足')
    expect(screen.getByTestId('funnel-row-aiOrders').textContent).toContain('30')
    expect(screen.getByTestId('funnel-row-aiOrders').textContent).toContain('25.0%')
    expect(screen.getByTestId('funnel-gate-aiPaidRate').textContent).toContain('50.0% / 40.0%')
  })

  it('「AI 自动下单条件」旁的 ? 可点开/收起白话说明', async () => {
    getMock.mockResolvedValue(payload(READY))
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-help-toggle')).toBeTruthy())
    expect(screen.getByText('AI 自动下单条件')).toBeInTheDocument()
    expect(screen.queryByTestId('funnel-help')).toBeNull()
    fireEvent.click(screen.getByTestId('funnel-help-toggle'))
    expect(screen.getByTestId('funnel-help').textContent).toContain('开启后，AI 可以先接待客户')
    expect(screen.getByTestId('funnel-help').textContent).toContain('建单率 ≥ 20.0%')
    fireEvent.click(screen.getByTestId('funnel-help-toggle'))
    expect(screen.queryByTestId('funnel-help')).toBeNull()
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

  it('调整门槛：百分数 → 0..1 保存，并用服务端返回的 thresholds 即时重算', async () => {
    getMock.mockResolvedValue(payload(READY))
    updateMock.mockResolvedValue(
      payload({ sessions: 150, aiOrderRate: 0.3, aiPaidRate: 0.5, enabled: false }),
    )
    render(createElement(OrderFunnelCard))
    await waitFor(() => expect(screen.getByTestId('funnel-edit-gates')).toBeTruthy())

    fireEvent.click(screen.getByTestId('funnel-edit-gates'))
    fireEvent.change(screen.getByTestId('gate-input-sessions'), { target: { value: '150' } })
    fireEvent.change(screen.getByTestId('gate-input-aiOrderRate'), { target: { value: '30' } })
    fireEvent.change(screen.getByTestId('gate-input-aiPaidRate'), { target: { value: '50' } })
    fireEvent.click(screen.getByTestId('funnel-gates-save'))

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1))
    expect(updateMock.mock.calls[0][0]).toEqual({
      sessions: 150,
      aiOrderRate: 0.3,
      aiPaidRate: 0.5,
    })
    // 进度条按新门槛重算：120 会话 / 150 门槛
    await waitFor(() =>
      expect(screen.getByTestId('funnel-gate-sessions').textContent).toContain('120 / 150'),
    )
  })

  it('达标且未开启 ⇒ 显示开启按钮；开启后显示「已开启」+ 关闭', async () => {
    getMock.mockResolvedValue(payload(READY))
    enableMock.mockResolvedValue(payload({ ...THRESHOLDS, enabled: true }))
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-enable')).toBeTruthy())
    fireEvent.click(screen.getByTestId('funnel-enable'))

    await waitFor(() => expect(enableMock).toHaveBeenCalledWith(true))
    await waitFor(() => expect(screen.getByTestId('funnel-enabled').textContent).toBe('已开启'))
    expect(screen.getByTestId('funnel-disable')).toBeTruthy()
  })

  it('未达标 ⇒ 不显示开启按钮', async () => {
    getMock.mockResolvedValue(
      payload({ ...READY, sessions: 50, aiOrderRate: 0.1, aiPaidRate: 0.2 }),
    )
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-ready')).toBeTruthy())
    expect(screen.getByTestId('funnel-ready').textContent).toBe('未达标')
    expect(screen.queryByTestId('funnel-enable')).toBeNull()
  })

  it('已开启 ⇒ 显示「已开启」+ 关闭；关闭调 updateEnabled(false)', async () => {
    getMock.mockResolvedValue(
      payload({ ...READY, thresholds: { ...THRESHOLDS, enabled: true } }),
    )
    enableMock.mockResolvedValue(payload({ ...THRESHOLDS, enabled: false }))
    render(createElement(OrderFunnelCard))

    await waitFor(() => expect(screen.getByTestId('funnel-enabled')).toBeTruthy())
    fireEvent.click(screen.getByTestId('funnel-disable'))

    await waitFor(() => expect(enableMock).toHaveBeenCalledWith(false))
    await waitFor(() => expect(screen.getByTestId('funnel-ready')).toBeTruthy())
  })
})
