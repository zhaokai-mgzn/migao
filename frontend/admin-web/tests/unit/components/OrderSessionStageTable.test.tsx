// case_ids: OR-001
//
// 「最近会话阶段」卡（issue #9712，父单 #9682）的渲染判据：
// ① 默认折叠 ⇒ 只渲染一行摘要，逐条 DOM **不渲染**（常驻面克制 P1 的机器读数，不是 CSS 隐藏）；
// ② 展开 ⇒ 展示 cancelled（已取消）与最新事件（取消 / 建单）；
// ③ 读取失败 ⇒ 具名错误 + 重试，**不画成空态**；重试成功后恢复读数；
// ④ 真空 ⇒ 「近 7 天没有会话」，不出现展开入口。
import React, { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import OrderSessionStageTable from '@/components/dashboard/OrderSessionStageTable'

vi.mock('@/lib/order-funnel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/order-funnel')>()
  return {
    ...actual,
    orderSessionApi: { list: vi.fn() },
  }
})

import { orderSessionApi } from '@/lib/order-funnel'

const listMock = orderSessionApi.list as unknown as ReturnType<typeof vi.fn>

function payload(data: unknown) {
  return { data: { success: true, data } }
}

const CANCELLED_ROW = {
  sessionId: 'kf-session-000001',
  stage: 'cancelled',
  orderNo: 'ORD-1',
  orderStatus: 'cancelled',
  paidAt: null,
  lastUserAt: null,
  lastAiAt: '2026-12-06T10:00:00+08:00',
  createdAt: '2026-12-06T09:00:00+08:00',
  humanHandoff: false,
  latestEventStage: 'cancelled',
  latestEventAt: '2026-12-06T10:05:00+08:00',
}

const CREATED_ROW = {
  sessionId: 'kf-session-000002',
  stage: 'created',
  orderNo: 'ORD-2',
  orderStatus: 'pending',
  paidAt: null,
  lastUserAt: null,
  lastAiAt: '2026-12-06T11:00:00+08:00',
  createdAt: '2026-12-06T10:30:00+08:00',
  humanHandoff: false,
  latestEventStage: 'created',
  latestEventAt: '2026-12-06T11:00:00+08:00',
}

describe('OrderSessionStageTable', () => {
  beforeEach(() => {
    listMock.mockReset()
  })

  it('默认折叠：只渲染一行摘要，逐条表行不渲染', async () => {
    listMock.mockResolvedValue(payload([CANCELLED_ROW, CREATED_ROW]))
    render(createElement(OrderSessionStageTable))

    await waitFor(() =>
      expect(screen.getByTestId('order-session-stage-summary').textContent).toContain('最近 2 个会话'),
    )
    expect(screen.getByTestId('order-session-stage-summary').textContent).toContain('已取消 1')
    expect(screen.queryByTestId(`session-stage-row-${CANCELLED_ROW.sessionId}`)).toBeNull()
    expect(screen.queryByTestId('order-session-stage-list')).toBeNull()
    expect(screen.getByTestId('order-session-stage-toggle').getAttribute('aria-expanded')).toBe('false')
  })

  it('展开后展示 cancelled 阶段与最新事件（取消 / 建单）', async () => {
    listMock.mockResolvedValue(payload([CANCELLED_ROW, CREATED_ROW]))
    render(createElement(OrderSessionStageTable))

    await waitFor(() => expect(screen.getByTestId('order-session-stage-toggle')).toBeTruthy())
    fireEvent.click(screen.getByTestId('order-session-stage-toggle'))

    await waitFor(() =>
      expect(screen.getByTestId(`session-stage-row-${CANCELLED_ROW.sessionId}`)).toBeTruthy(),
    )
    const cancelledRow = screen.getByTestId(`session-stage-row-${CANCELLED_ROW.sessionId}`)
    expect(cancelledRow.textContent).toContain('已取消')
    expect(cancelledRow.textContent).toContain('取消')
    expect(cancelledRow.textContent).toContain('ORD-1')

    const createdRow = screen.getByTestId(`session-stage-row-${CREATED_ROW.sessionId}`)
    expect(createdRow.textContent).toContain('已建单')
    expect(createdRow.textContent).toContain('建单')
  })

  it('读取失败 ⇒ 具名错误 + 重试，不画成空态；重试成功后恢复读数', async () => {
    listMock.mockRejectedValueOnce(new Error('boom'))
    render(createElement(OrderSessionStageTable))

    await waitFor(() => expect(screen.getByTestId('order-session-stage-error')).toBeTruthy())
    expect(screen.getByTestId('order-session-stage-error').textContent).toContain('不是「没有会话」')
    expect(screen.getByTestId('order-session-stage-summary').textContent).toBe('读取失败')
    expect(screen.queryByTestId('order-session-stage-toggle')).toBeNull()

    listMock.mockResolvedValueOnce(payload([CANCELLED_ROW]))
    fireEvent.click(screen.getByTestId('order-session-stage-retry'))

    await waitFor(() =>
      expect(screen.getByTestId('order-session-stage-summary').textContent).toContain('最近 1 个会话'),
    )
    expect(screen.queryByTestId('order-session-stage-error')).toBeNull()
  })

  it('真空 ⇒ 「近 7 天没有会话」，不出现展开入口', async () => {
    listMock.mockResolvedValue(payload([]))
    render(createElement(OrderSessionStageTable))

    await waitFor(() =>
      expect(screen.getByTestId('order-session-stage-summary').textContent).toContain('近 7 天没有会话'),
    )
    expect(screen.queryByTestId('order-session-stage-toggle')).toBeNull()
    expect(screen.queryByTestId('order-session-stage-error')).toBeNull()
  })
})
