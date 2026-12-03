// case_ids: UI-157, UI-158
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import PlaybookPanel from '@/app/(dashboard)/knowledge/PlaybookPanel'
import { playbookApi } from '@/lib/playbook-api'

vi.mock('@/lib/playbook-api', () => ({
  playbookApi: {
    list: vi.fn(),
    activate: vi.fn(),
    retire: vi.fn(),
    stats: vi.fn(),
  },
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const listMock = vi.mocked(playbookApi.list)
const activateMock = vi.mocked(playbookApi.activate)
const retireMock = vi.mocked(playbookApi.retire)
const statsMock = vi.mocked(playbookApi.stats)

function pageOf(items: unknown[], total = items.length) {
  return { data: { success: true, data: { items, total, page: 1, size: 20 } } } as never
}

function draft(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pb1',
    tenantId: 1,
    scope: 'tenant',
    triggerJson: JSON.stringify({ field: 'user_text', op: 'contains', value: '整卷' }),
    correctText: '按整卷算',
    state: 'draft',
    sourceSessionId: 'sess-12345678',
    sourceTurn: 3,
    hits: 0,
    conflictKey: null,
    createdAt: '2026-12-03T08:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  listMock.mockResolvedValue(pageOf([draft()]))
  activateMock.mockResolvedValue({ data: { success: true, data: draft({ state: 'active' }) } } as never)
  retireMock.mockResolvedValue({ data: { success: true, data: draft({ state: 'retired' }) } } as never)
  statsMock.mockResolvedValue({
    data: {
      success: true,
      data: {
        days: 30, created: 4, activated: 1, adoptionRate: 0.25,
        active: 3, retired: 1, draft: 2, hits: 41, conflicts: 1, oldestDraftDays: 5,
      },
    },
  } as never)
})

describe('口径审核面（issue #9517）', () => {
  it('待审草稿：触发条件译成人话、来源可见，通过后调用 activate', async () => {
    render(<PlaybookPanel canWrite />)

    expect(await screen.findByText('顾客提到「整卷」时')).toBeTruthy()
    expect(screen.getByText('按整卷算')).toBeTruthy()
    expect(screen.getByText('来自会话 · 第 3 轮')).toBeTruthy()

    await userEvent.click(screen.getByTestId('playbook-activate-pb1'))

    await waitFor(() => expect(activateMock).toHaveBeenCalledWith('pb1', undefined))
  })

  it('空态说清「怎么才会有口径」，且与失败态互斥', async () => {
    listMock.mockResolvedValue(pageOf([]))
    render(<PlaybookPanel canWrite />)

    const empty = await screen.findByTestId('playbook-empty')
    expect(empty.textContent).toContain('还没有学到口径')
    expect(empty.textContent).toContain('纠正它一次')
    expect(screen.queryByTestId('playbook-load-error')).toBeNull()
  })

  it('读面失败显示失败态，不得画成空态', async () => {
    listMock.mockRejectedValue(new Error('network down'))
    render(<PlaybookPanel canWrite />)

    expect(await screen.findByTestId('playbook-load-error')).toBeTruthy()
    expect(screen.queryByTestId('playbook-empty')).toBeNull()
  })

  it('同组已有生效卡：409 后弹替换确认，确认时带 supersedes', async () => {
    const card = draft({ conflictKey: 'k1' })
    const sibling = draft({ id: 'pb2', state: 'active', correctText: '按米算', conflictKey: 'k1' })
    listMock.mockImplementation((params) =>
      Promise.resolve(params?.state === 'active' ? pageOf([sibling]) : pageOf([card])),
    )
    activateMock
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ data: { success: true, data: { ...card, state: 'active' } } } as never)

    render(<PlaybookPanel canWrite />)

    await screen.findByText('顾客提到「整卷」时')
    await userEvent.click(screen.getByTestId('playbook-activate-pb1'))

    expect(await screen.findByText('同一口径已有生效卡')).toBeTruthy()
    expect(screen.getByText(/按米算/)).toBeTruthy()

    await userEvent.click(screen.getByTestId('playbook-confirm-replace'))
    await waitFor(() => expect(activateMock).toHaveBeenLastCalledWith('pb1', 'pb2'))
  })

  it('已生效口径可退役（二次确认后才调用）', async () => {
    listMock.mockResolvedValue(pageOf([draft({ id: 'pb2', state: 'active', hits: 7 })]))
    render(<PlaybookPanel canWrite />)
    await userEvent.selectOptions(screen.getByLabelText('口径状态'), 'active')

    expect(await screen.findByText('7')).toBeTruthy()
    await userEvent.click(screen.getByTestId('playbook-retire-pb2'))
    expect(retireMock).not.toHaveBeenCalled()

    await userEvent.click(screen.getByTestId('playbook-confirm-retire'))
    await waitFor(() => expect(retireMock).toHaveBeenCalledWith('pb2'))
  })

  it('学习面读数：采纳率、命中、积压按口径渲染', async () => {
    render(<PlaybookPanel canWrite />)

    const stats = await screen.findByTestId('playbook-stats')
    expect(stats.textContent).toContain('近 30 天：学到 4 条')
    expect(stats.textContent).toContain('采纳 1 条（25%）')
    expect(stats.textContent).toContain('生效中 3 条')
    expect(stats.textContent).toContain('命中 41 次')
    expect(stats.textContent).toContain('待审 2 条（最久 5 天）')
    expect(stats.textContent).toContain('冲突 1 组')
  })

  it('没学到任何东西时采纳率显示「—」，不得画成 0%', async () => {
    statsMock.mockResolvedValue({
      data: {
        success: true,
        data: {
          days: 30, created: 0, activated: 0, adoptionRate: null,
          active: 0, retired: 0, draft: 0, hits: 0, conflicts: 0, oldestDraftDays: null,
        },
      },
    } as never)
    render(<PlaybookPanel canWrite />)

    const stats = await screen.findByTestId('playbook-stats')
    expect(stats.textContent).toContain('采纳 0 条（—）')
    expect(stats.textContent).not.toContain('0%')
    expect(stats.textContent).not.toContain('最久')
  })

  it('统计读失败：显式「统计没读到」，不得画成 0', async () => {
    statsMock.mockRejectedValue(new Error('stats down'))
    render(<PlaybookPanel canWrite />)

    const stats = await screen.findByTestId('playbook-stats')
    expect(stats.textContent).toContain('统计没读到')
    expect(stats.textContent).not.toContain('学到 0 条')
  })

  it('无写权限只读：不渲染通过 / 退役按钮', async () => {
    render(<PlaybookPanel canWrite={false} />)

    await screen.findByText('顾客提到「整卷」时')
    expect(screen.queryByTestId('playbook-activate-pb1')).toBeNull()
    expect(screen.getByText('仅查看')).toBeTruthy()
  })
})
