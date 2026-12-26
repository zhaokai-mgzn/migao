// case_ids: FN-007
/**
 * 应收对账接口面（issue #10465）：列表筛选 / Excel 导出（blob）/ 批量确认收款。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()
const mockPost = vi.fn()
vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}))

import { financeReconciliationApi } from '@/lib/finance-reconciliation-api'

describe('financeReconciliationApi（issue #10465）', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockPost.mockReset()
  })

  it('列表：GET /api/admin/finance/reconciliation，制单人 / 收款方式随参数透传', async () => {
    mockGet.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
    await financeReconciliationApi.getReconciliation({
      page: 2, size: 20, startDate: '2026-12-01', endDate: '2026-12-31',
      keyword: '张', creator: '蒋雪云', paymentMethod: 'wechat',
    })
    expect(mockGet).toHaveBeenCalledWith('/api/admin/finance/reconciliation', {
      params: {
        page: 2, size: 20, startDate: '2026-12-01', endDate: '2026-12-31',
        keyword: '张', creator: '蒋雪云', paymentMethod: 'wechat',
      },
    })
  })

  it('导出：GET /reconciliation/export，带 responseType=blob 且与列表同筛选', async () => {
    mockGet.mockResolvedValue({ data: new Blob(['x']) })
    await financeReconciliationApi.exportReconciliation({
      startDate: '2026-12-01', endDate: '2026-12-31', creator: '蒋雪云', paymentMethod: 'bank_transfer',
    })
    expect(mockGet).toHaveBeenCalledWith('/api/admin/finance/reconciliation/export', {
      params: {
        startDate: '2026-12-01', endDate: '2026-12-31', creator: '蒋雪云', paymentMethod: 'bank_transfer',
      },
      responseType: 'blob',
    })
  })

  it('批量确认：POST /reconciliation/confirm-payments，body 为 orderIds 数组', async () => {
    mockPost.mockResolvedValue({ data: { data: { successCount: 1, failedCount: 1, failures: [] } } })
    await financeReconciliationApi.confirmReconciliationPayments(['o1', 'o2'])
    expect(mockPost).toHaveBeenCalledWith('/api/admin/finance/reconciliation/confirm-payments', {
      orderIds: ['o1', 'o2'],
    })
  })
})
