// case_ids: AU-009
/**
 * 操作日志页业务化改版（issue #10561）：
 * 字段固定六列（时间 / 操作人 / 动作 / 结果 / 操作详情 / IP），操作详情是中文业务句子，
 * 不再展示「资源 / 资源ID / JSON 详情 / 方法签名」。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import AuditLogsPage from '@/app/(dashboard)/settings/audit-logs/page'

const mockGetAuditLogs = vi.fn()

vi.mock('@/lib/audit-api', () => ({
  auditApi: { getAuditLogs: (...args: unknown[]) => mockGetAuditLogs(...args) },
}))

const entry = {
  id: 'a-1',
  userId: 'u-1',
  userName: '张三',
  action: 'confirm_payment',
  resourceType: 'order',
  resourceId: 'order-1001',
  resourceName: 'OrderController.confirmPayment(..)',
  actionDetails: { success: true, args: ['order-1001'] },
  ipAddress: '10.0.0.8',
  createdAt: '2026-12-26T10:00:00+08:00',
}

beforeEach(() => {
  mockGetAuditLogs.mockReset()
  mockGetAuditLogs.mockImplementation(async (params: { size?: number }) => ({
    data: {
      success: true,
      data: {
        items: params?.size === 1 ? [] : [entry],
        total: 1,
        page: 1,
        size: params?.size ?? 20,
      },
    },
  }))
})

describe('操作日志页（issue #10561 业务化）', () => {
  it('只展示六个业务字段，且操作详情是可读的中文句子', async () => {
    render(<AuditLogsPage />)
    await waitFor(() => expect(screen.getByTestId('audit-detail-a-1')).toBeInTheDocument())

    const headers = screen.getAllByRole('columnheader').map((th) => (th.textContent || '').trim())
    expect(headers).toEqual(['时间', '操作人', '动作', '结果', '操作详情', 'IP'])
    expect(screen.queryByRole('columnheader', { name: '资源' })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: '资源 ID' })).toBeNull()

    const detail = screen.getByTestId('audit-detail-a-1').textContent || ''
    expect(detail).toContain('张三')
    expect(detail).toContain('订单/商品')
    expect(detail).toContain('销售订单')
    expect(detail).toContain('确认收款')
    expect(detail).not.toContain('OrderController')
    expect(detail).not.toContain('confirm_payment')
    expect(detail).not.toContain('{')
    // 资源 ID / 方法签名不上屏
    expect(screen.queryByText('order-1001')).toBeNull()
    expect(screen.queryByText(/OrderController/)).toBeNull()
  })

  it('筛选器用「功能模块」业务下拉，不再让人输入 order / employee 这类机器值', async () => {
    render(<AuditLogsPage />)
    await waitFor(() => expect(screen.getByTestId('audit-detail-a-1')).toBeInTheDocument())
    expect(screen.getByText('功能模块')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('如 order / employee')).toBeNull()
    expect(screen.getByRole('option', { name: '订单/商品 · 销售订单' })).toBeInTheDocument()
  })
})
