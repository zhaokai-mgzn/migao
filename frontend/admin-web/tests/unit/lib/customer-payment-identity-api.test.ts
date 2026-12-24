// case_ids: FN-008
/** 客户付款身份接口面（issue #10479）：读取只回尾号；新增/删除。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()
const mockPost = vi.fn()
const mockDelete = vi.fn()
vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}))

import { customerPaymentIdentityApi } from '@/lib/customer-payment-identity-api'

describe('customerPaymentIdentityApi（issue #10479）', () => {
  beforeEach(() => {
    mockGet.mockReset(); mockPost.mockReset(); mockDelete.mockReset()
  })

  it('列表只读尾号字段（服务端脱敏）', async () => {
    mockGet.mockResolvedValue({ data: { data: [{ id: 'i1', accountTail: '1234' }] } })
    const res = await customerPaymentIdentityApi.list('c1')
    expect(mockGet).toHaveBeenCalledWith('/api/admin/customers/c1/payment-identities')
    expect(res.data.data[0].accountTail).toBe('1234')
  })

  it('新增提交渠道 + 付款名 + 账号原文；删除按身份 id', async () => {
    mockPost.mockResolvedValue({ data: { data: { id: 'i1' } } })
    await customerPaymentIdentityApi.add('c1', {
      channel: 'bank', payerName: '王老板', payerAccount: '6222020200001234', note: '老板本人',
    })
    expect(mockPost).toHaveBeenCalledWith('/api/admin/customers/c1/payment-identities', {
      channel: 'bank', payerName: '王老板', payerAccount: '6222020200001234', note: '老板本人',
    })
    mockDelete.mockResolvedValue({ data: { data: null } })
    await customerPaymentIdentityApi.remove('c1', 'i1')
    expect(mockDelete).toHaveBeenCalledWith('/api/admin/customers/c1/payment-identities/i1')
  })
})
