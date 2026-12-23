// case_ids: AU-009
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import AuditLogsPage from '@/app/(dashboard)/settings/audit-logs/page'

/**
 * 审计读数条（F4，issue #9723）。
 *
 * 为什么要有这条判据：读数的两种假绿——
 * ① 读不到时画成 0（「没有失败」比「读不到」更危险）；② 把筛选后的数字当成租户累计。
 * 这里同时钉：总/失败/失败率来自**两次不带筛选的 size=1 聚合查询**，且 `total=0` 时显示「—」而不是 0.0%。
 */
const mockGetAuditLogs = vi.fn()

vi.mock('@/lib/audit-api', () => ({
  auditApi: { getAuditLogs: (...args: unknown[]) => mockGetAuditLogs(...args) },
}))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))

const page = (total: number) => ({ data: { success: true, data: { items: [], total, page: 1, size: 1 } } })

beforeEach(() => {
  mockGetAuditLogs.mockReset()
})

describe('审计读数条（issue #9723 F4）', () => {
  it('① 展示累计与失败数，并按两次无筛选查询取真值', async () => {
    mockGetAuditLogs.mockImplementation(async (params: { failedOnly?: boolean }) =>
      params?.failedOnly ? page(3) : page(120),
    )
    render(<AuditLogsPage />)

    await waitFor(() => expect(screen.getByTestId('audit-readout')).toBeInTheDocument())
    expect(screen.getByTestId('audit-readout').textContent).toContain('120')
    expect(screen.getByTestId('audit-readout').textContent).toContain('3')
    expect(screen.getByTestId('audit-readout').textContent).toContain('2.5%')
    // 两次读数查询都必须是 size=1 且不带筛选（failedOnly 只用于取失败总数）
    const calls = mockGetAuditLogs.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(calls.filter((c) => c.size === 1 && !c.failedOnly && !c.action && !c.resourceType)).toHaveLength(1)
    expect(calls.filter((c) => c.size === 1 && c.failedOnly === true)).toHaveLength(1)
  })

  it('② 读不到时说「暂不可用」而不是画 0', async () => {
    mockGetAuditLogs.mockRejectedValue(new Error('boom'))
    render(<AuditLogsPage />)

    expect(await screen.findByTestId('audit-readout-unavailable')).toBeInTheDocument()
    expect(screen.queryByTestId('audit-readout')).toBeNull()
  })

  it('③ total=0 ⇒ 失败率显示「—」而不是 0.0%', async () => {
    mockGetAuditLogs.mockImplementation(async () => page(0))
    render(<AuditLogsPage />)

    await waitFor(() => expect(screen.getByTestId('audit-readout')).toBeInTheDocument())
    expect(screen.getByTestId('audit-readout').textContent).toContain('—')
    expect(screen.getByTestId('audit-readout').textContent).not.toContain('0.0%')
  })
})
