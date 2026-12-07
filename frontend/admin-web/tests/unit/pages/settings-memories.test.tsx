// case_ids: MC-015
import type { ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import MemoriesPage from '@/app/(dashboard)/settings/memories/page'

const { mockList, mockRemove, mockCanSee, mockGetAiConfig, mockUpdateAiConfig, mockStats } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockRemove: vi.fn(),
  mockCanSee: vi.fn(),
  mockGetAiConfig: vi.fn(),
  mockUpdateAiConfig: vi.fn(),
  mockStats: vi.fn(),
}))

vi.mock('@/lib/memory-api', () => ({
  memoryApi: {
    list: (...args: unknown[]) => mockList(...args),
    remove: (...args: unknown[]) => mockRemove(...args),
    stats: (...args: unknown[]) => mockStats(...args),
  },
}))

vi.mock('@/lib/api', () => ({
  settingsApi: {
    getAiConfig: (...args: unknown[]) => mockGetAiConfig(...args),
    updateAiConfig: (...args: unknown[]) => mockUpdateAiConfig(...args),
  },
}))

vi.mock('@/lib/permission', () => ({
  usePermission: () => ({ has: (code?: string) => mockCanSee(code) }),
}))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))

const ROW = {
  id: 'm1',
  userId: 'u1',
  agentType: 'xiaobu',
  type: 'preference',
  key: 'curtain_style',
  value: '奶油风',
  importance: 0.8,
  createdAt: '2026-12-01 10:00:00',
  updatedAt: '2026-12-02 11:00:00',
}

beforeEach(() => {
  mockList.mockReset()
  mockRemove.mockReset()
  mockCanSee.mockReset()
  mockCanSee.mockImplementation(() => true)
  mockStats.mockReset()
  mockStats.mockResolvedValue({
    data: { data: { total: 7, byAgentType: [{ agentType: 'xiaobu', count: 5 }, { agentType: 'mibao', count: 2 }], topKeys: [] } },
  })
  mockGetAiConfig.mockReset()
  mockGetAiConfig.mockResolvedValue({ data: { data: { memoryEnabled: true } } })
  mockUpdateAiConfig.mockReset()
  mockUpdateAiConfig.mockResolvedValue({ data: { data: { memoryEnabled: false } } })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

describe('AI 记忆管理页（issue #9725）', () => {
  it('无 system:manage ⇒ 只显示无权限态，且不调用接口', () => {
    mockCanSee.mockImplementation(() => false)
    render(<MemoriesPage />)
    expect(screen.getByTestId('memories-forbidden')).toBeInTheDocument()
    expect(mockList).not.toHaveBeenCalled()
    expect(mockGetAiConfig).not.toHaveBeenCalled()
  })

  it('企业开关：按配置展示，关闭状态为未勾选', async () => {
    mockGetAiConfig.mockResolvedValue({ data: { data: { memoryEnabled: false } } })
    render(<MemoriesPage />)
    await waitFor(() => expect(screen.getByTestId('memory-switch')).not.toBeChecked())
  })

  it('企业开关：切换后调用配置接口并更新状态', async () => {
    render(<MemoriesPage />)
    await waitFor(() => expect(screen.getByTestId('memory-switch')).toBeChecked())
    fireEvent.click(screen.getByTestId('memory-switch'))
    await waitFor(() => expect(mockUpdateAiConfig).toHaveBeenCalledWith({ memoryEnabled: false }))
    await waitFor(() => expect(screen.getByTestId('memory-switch')).not.toBeChecked())
  })

  it('企业开关：保存失败保持原状态并报错', async () => {
    mockUpdateAiConfig.mockRejectedValue(new Error('boom'))
    render(<MemoriesPage />)
    await waitFor(() => expect(screen.getByTestId('memory-switch')).toBeChecked())
    fireEvent.click(screen.getByTestId('memory-switch'))
    expect(await screen.findByTestId('memory-switch-error')).toBeInTheDocument()
    expect(screen.getByTestId('memory-switch')).toBeChecked()
  })

  it('查询：按用户 + 维度调接口并展示行', async () => {
    mockList.mockResolvedValue({ data: { data: [ROW] } })
    render(<MemoriesPage />)
    fireEvent.change(screen.getByTestId('memories-user-id'), { target: { value: 'u1' } })
    fireEvent.click(screen.getByTestId('memories-search'))
    await waitFor(() => expect(mockList).toHaveBeenCalledWith('u1', undefined))
    expect(await screen.findByTestId('memory-row-m1')).toBeInTheDocument()
    expect(screen.getByText('奶油风')).toBeInTheDocument()
  })

  it('删除成功：确认后调用接口并从列表移除', async () => {
    mockList.mockResolvedValue({ data: { data: [ROW] } })
    mockRemove.mockResolvedValue({ data: { data: { deleted: true } } })
    render(<MemoriesPage />)
    fireEvent.change(screen.getByTestId('memories-user-id'), { target: { value: 'u1' } })
    fireEvent.click(screen.getByTestId('memories-search'))
    await screen.findByTestId('memory-row-m1')
    fireEvent.click(screen.getByTestId('memory-delete-m1'))
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('m1'))
    await waitFor(() => expect(screen.queryByTestId('memory-row-m1')).toBeNull())
  })

  it('删除失败：保留行并显示错误（不假装删掉了）', async () => {
    mockList.mockResolvedValue({ data: { data: [ROW] } })
    mockRemove.mockRejectedValue(new Error('boom'))
    render(<MemoriesPage />)
    fireEvent.change(screen.getByTestId('memories-user-id'), { target: { value: 'u1' } })
    fireEvent.click(screen.getByTestId('memories-search'))
    await screen.findByTestId('memory-row-m1')
    fireEvent.click(screen.getByTestId('memory-delete-m1'))
    expect(await screen.findByTestId('memories-load-error')).toBeInTheDocument()
    expect(screen.getByTestId('memory-row-m1')).toBeInTheDocument()
  })

  it('读失败：错误态常驻，不显示空态', async () => {
    mockList.mockRejectedValue(new Error('boom'))
    render(<MemoriesPage />)
    fireEvent.change(screen.getByTestId('memories-user-id'), { target: { value: 'u1' } })
    fireEvent.click(screen.getByTestId('memories-search'))
    expect(await screen.findByTestId('memories-load-error')).toBeInTheDocument()
    expect(screen.queryByTestId('memories-empty')).toBeNull()
  })

  it('空结果：显示空态（查询后）', async () => {
    mockList.mockResolvedValue({ data: { data: [] } })
    render(<MemoriesPage />)
    fireEvent.change(screen.getByTestId('memories-user-id'), { target: { value: 'u1' } })
    fireEvent.click(screen.getByTestId('memories-search'))
    expect(await screen.findByTestId('memories-empty')).toBeInTheDocument()
  })
})

describe('AI 记忆页 F4 读数（issue #9725）', () => {
  it('展示总量与按维度分布', async () => {
    mockCanSee.mockImplementation(() => true)
    render(<MemoriesPage />)
    const card = await screen.findByTestId('memories-readout')
    expect(card.textContent).toContain('7')
    expect(card.textContent).toContain('5')
    expect(card.textContent).toContain('2')
  })

  it('读数失败 ⇒ 显式「暂不可用」，不画 0', async () => {
    mockCanSee.mockImplementation(() => true)
    mockStats.mockRejectedValue(new Error('boom'))
    render(<MemoriesPage />)
    expect(await screen.findByTestId('memories-readout-unavailable')).toBeInTheDocument()
    expect(screen.queryByTestId('memories-readout')).toBeNull()
  })
})
