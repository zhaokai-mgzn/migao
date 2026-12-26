// case_ids: FN-008
/** 账单流水对账面板（issue #10479）：图片识别 → 草稿 → 自动/人工匹配 → 最终确认门。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockUploadImage = vi.fn()
const mockRecognize = vi.fn()
const mockImportRows = vi.fn()
const mockList = vi.fn()
const mockAutoMatch = vi.fn()
const mockManualMatch = vi.fn()
const mockUnmatch = vi.fn()
const mockIgnore = vi.fn()
const mockSearchOrders = vi.fn()
const mockFinalize = vi.fn()

vi.mock('@/lib/api', () => ({
  uploadApi: { uploadImage: (...a: unknown[]) => mockUploadImage(...a) },
}))
vi.mock('@/lib/finance-statement-api', () => ({
  financeStatementApi: {
    recognize: (...a: unknown[]) => mockRecognize(...a),
    importRows: (...a: unknown[]) => mockImportRows(...a),
    list: (...a: unknown[]) => mockList(...a),
    autoMatch: (...a: unknown[]) => mockAutoMatch(...a),
    manualMatch: (...a: unknown[]) => mockManualMatch(...a),
    unmatch: (...a: unknown[]) => mockUnmatch(...a),
    ignore: (...a: unknown[]) => mockIgnore(...a),
    searchOrders: (...a: unknown[]) => mockSearchOrders(...a),
    finalize: (...a: unknown[]) => mockFinalize(...a),
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import StatementReconciliationPanel from '@/components/finance/StatementReconciliationPanel'

const line = {
  id: 'l1', importId: 'imp1', channel: 'wechat' as const, transactionNo: 'TX-1',
  transactionTime: '2026-12-24T02:30:00Z', amount: 100, direction: 'income',
  payerName: '王老板', payerAccount: '****1234', summary: '订单 ORD-1',
  status: 'draft' as const, matchStatus: 'proposed' as const,
  matchedOrderId: 'o1', matchedOrderNo: 'ORD-1', matchedCustomerName: '王老板',
  matchMode: 'auto' as const, matchScore: 130, matchReason: '金额一致、付款身份账号命中',
  candidates: [],
}

describe('StatementReconciliationPanel（issue #10479）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockList.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
    mockFinalize.mockResolvedValue({ data: { data: { confirmedCount: 1, paymentConfirmedCount: 1, identitySavedCount: 0, warnings: [] } } })
  })

  it('选图 → 识别 → 识别结果确认表 → 确认导入生成草稿（不调最终确认）', async () => {
    mockUploadImage.mockResolvedValue({ data: { data: { url: '/api/files/a.png' } } })
    mockRecognize.mockResolvedValue({
      data: { data: { degraded: false, rows: [{ transactionTime: '2026-12-24 10:30:00', transactionNo: 'TX-1', amount: 100, payerName: '王老板', confidence: 0.95 }] } },
    })
    mockImportRows.mockResolvedValue({ data: { data: { importId: 'imp1', recognizedCount: 1, insertedCount: 1, duplicateCount: 0, skippedCount: 0 } } })

    render(<StatementReconciliationPanel />)
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    fireEvent.change(screen.getByTestId('statement-image-input'), { target: { files: [file] } })
    fireEvent.click(screen.getByTestId('statement-recognize'))

    expect(await screen.findByText('识别结果确认')).toBeTruthy()
    expect(screen.getByDisplayValue('TX-1')).toBeTruthy()
    fireEvent.click(screen.getByTestId('statement-import'))

    await waitFor(() => expect(mockImportRows).toHaveBeenCalled())
    expect(mockImportRows.mock.calls[0][0].channel).toBe('wechat')
    expect(mockImportRows.mock.calls[0][0].rows[0].amount).toBe(100)
    expect(mockFinalize).not.toHaveBeenCalled()
    expect(screen.getByText(/已生成草稿 1 条/)).toBeTruthy()
  })

  it('自动建议只有经过最终核对 + 确认按钮才调用 finalize；默认确认收款可取消', async () => {
    mockList.mockResolvedValue({ data: { data: { items: [line], total: 1 } } })
    render(<StatementReconciliationPanel />)

    const checkbox = await screen.findByLabelText('选择流水 l1')
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByTestId('statement-open-final'))

    expect(await screen.findByText(/自动匹配\/人工匹配目前只是建议/)).toBeTruthy()
    const payCheckbox = screen.getByRole('checkbox', { name: '确认收款' })
    fireEvent.click(payCheckbox)
    fireEvent.click(screen.getByTestId('statement-finalize'))

    await waitFor(() => expect(mockFinalize).toHaveBeenCalledWith(
      [{ lineId: 'l1', confirmPayment: false }], true,
    ))
    expect(mockManualMatch).not.toHaveBeenCalled()
  })

  it('最终核对前勾选行仍是建议状态（未调用 finalize）', async () => {
    mockList.mockResolvedValue({ data: { data: { items: [line], total: 1 } } })
    render(<StatementReconciliationPanel />)
    const checkbox = await screen.findByLabelText('选择流水 l1')
    fireEvent.click(checkbox)
    expect(mockFinalize).not.toHaveBeenCalled()
    expect(screen.getByTestId('statement-open-final').textContent).toContain('1')
  })
})
