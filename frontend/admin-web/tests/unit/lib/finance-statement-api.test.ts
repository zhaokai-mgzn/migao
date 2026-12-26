// case_ids: FN-008
/** 账单流水对账接口面（issue #10479）：识别、导入、匹配、最终确认。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()
const mockPost = vi.fn()
vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}))

import { financeStatementApi } from '@/lib/finance-statement-api'
import { customerPaymentIdentityApi } from '@/lib/customer-payment-identity-api'

describe('financeStatementApi（issue #10479）', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockPost.mockReset()
  })

  it('识别只发图片 URL 与渠道，不直接调用订单写入', async () => {
    mockPost.mockResolvedValue({ data: { data: { degraded: false, rows: [] } } })
    await financeStatementApi.recognize('wechat', ['/api/files/a.png'])
    expect(mockPost).toHaveBeenCalledWith(
      '/api/admin/finance/statement-imports/recognize',
      { channel: 'wechat', imageUrls: ['/api/files/a.png'] },
    )
  })

  it('最终确认传 items（逐条确认收款）与保存付款身份开关', async () => {
    mockPost.mockResolvedValue({ data: { data: { confirmedCount: 1, paymentConfirmedCount: 1, identitySavedCount: 0, warnings: [] } } })
    await financeStatementApi.finalize([{ lineId: 'l1', confirmPayment: true }], true)
    expect(mockPost).toHaveBeenCalledWith('/api/admin/finance/statement-lines/finalize', {
      items: [{ lineId: 'l1', confirmPayment: true }],
      savePaymentIdentities: true,
    })
  })

  it('人工搜索订单不走默认窗口参数，只传关键词', async () => {
    mockGet.mockResolvedValue({ data: { data: [] } })
    await financeStatementApi.searchOrders('ORD-1')
    expect(mockGet).toHaveBeenCalledWith('/api/admin/finance/statement-lines/order-search', {
      params: { keyword: 'ORD-1' },
    })
  })
})

describe('customerPaymentIdentityApi（issue #10479）', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockPost.mockReset()
  })

  it('新增付款身份只提交账号原文，读面只回尾号', async () => {
    mockPost.mockResolvedValue({ data: { data: { id: 'i1', accountTail: '1234' } } })
    await customerPaymentIdentityApi.add('c1', {
      channel: 'bank', payerName: '王老板', payerAccount: '6222020200001234',
    })
    expect(mockPost).toHaveBeenCalledWith('/api/admin/customers/c1/payment-identities', {
      channel: 'bank', payerName: '王老板', payerAccount: '6222020200001234',
    })
  })
})
