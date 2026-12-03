// case_ids: UI-159, UI-160
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import KnowledgeGapPanel from '@/app/(dashboard)/knowledge/KnowledgeGapPanel'
import { knowledgeGapApi } from '@/lib/knowledge-gap-api'

vi.mock('@/lib/knowledge-gap-api', () => ({
  knowledgeGapApi: { list: vi.fn(), ignore: vi.fn() },
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const listMock = vi.mocked(knowledgeGapApi.list)
const ignoreMock = vi.mocked(knowledgeGapApi.ignore)

function gap(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    queryText: '雪尼尔面料会起球吗',
    category: 'faq',
    hitCount: 6,
    status: 'open',
    firstSeenAt: '2026-12-01T02:00:00Z',
    lastSeenAt: '2026-12-03T02:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  listMock.mockResolvedValue({
    data: { success: true, data: [gap(), gap({ id: 2, queryText: '你们包安装吗', hitCount: 2, category: null })] },
  } as never)
  ignoreMock.mockResolvedValue({ data: { success: true, data: gap({ status: 'ignored' }) } } as never)
})

describe('知识缺口清单（issue #9523）', () => {
  it('按服务端顺序渲染问题与被问次数', async () => {
    render(<KnowledgeGapPanel canWrite />)

    expect(await screen.findByText('雪尼尔面料会起球吗')).toBeTruthy()
    expect(screen.getByText('你们包安装吗')).toBeTruthy()
    expect(screen.getByText('6')).toBeTruthy()
    expect(screen.getByText('2')).toBeTruthy()
    expect(listMock).toHaveBeenCalledWith({ days: 30, limit: 50 })
  })

  it('空态说清「怎么才会有 / 可以主动补」，与失败态互斥', async () => {
    listMock.mockResolvedValue({ data: { success: true, data: [] } } as never)
    render(<KnowledgeGapPanel canWrite />)

    const empty = await screen.findByTestId('knowledge-gap-empty')
    expect(empty.textContent).toContain('还没有知识缺口')
    expect(screen.queryByTestId('knowledge-gap-load-error')).toBeNull()
  })

  it('读面失败：显示失败态，不得画成空态', async () => {
    listMock.mockRejectedValue(new Error('network down'))
    render(<KnowledgeGapPanel canWrite />)

    expect(await screen.findByTestId('knowledge-gap-load-error')).toBeTruthy()
    expect(screen.queryByTestId('knowledge-gap-empty')).toBeNull()
  })

  it('忽略需二次确认：未确认不调用，确认后调用端点并刷新', async () => {
    render(<KnowledgeGapPanel canWrite />)
    await screen.findByText('雪尼尔面料会起球吗')

    await userEvent.click(screen.getByTestId('gap-ignore-1'))
    expect(ignoreMock).not.toHaveBeenCalled()

    await userEvent.click(screen.getByTestId('knowledge-gap-confirm-ignore'))
    await waitFor(() => expect(ignoreMock).toHaveBeenCalledWith(1))
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2))
  })

  it('缺口 → 补知识卡：点击回调带整条 gap（issue #9526）', async () => {
    const onCreateCard = vi.fn()
    render(<KnowledgeGapPanel canWrite onCreateCard={onCreateCard} />)
    await screen.findByText('雪尼尔面料会起球吗')

    await userEvent.click(screen.getByTestId('gap-create-card-1'))

    expect(onCreateCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, queryText: '雪尼尔面料会起球吗' }),
    )
  })

  it('无写码只读：不渲染忽略 / 补知识卡按钮', async () => {
    render(<KnowledgeGapPanel canWrite={false} />)
    await screen.findByText('雪尼尔面料会起球吗')

    expect(screen.queryByTestId('gap-ignore-1')).toBeNull()
    expect(screen.queryByTestId('gap-create-card-1')).toBeNull()
    expect(screen.getAllByText('仅查看').length).toBeGreaterThan(0)
  })
})
