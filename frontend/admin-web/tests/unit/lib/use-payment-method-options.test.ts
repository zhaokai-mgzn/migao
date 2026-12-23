// case_ids: OR-079
/**
 * 历史收款方式候选 hook（issue #10357）：
 * 从 GET /api/admin/orders/payment-method-options 取回（方式 + 备注）列表；
 * 取不到时 fail-soft（返回空数组，不影响手动输入）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

const mockGetPaymentMethodOptions = vi.fn()
vi.mock('@/lib/api', () => ({
  orderApi: {
    getPaymentMethodOptions: (...args: unknown[]) => mockGetPaymentMethodOptions(...args),
  },
}))

import { useOrderPaymentMethodOptions } from '@/lib/use-payment-method-options'

describe('useOrderPaymentMethodOptions（issue #10357）', () => {
  beforeEach(() => {
    mockGetPaymentMethodOptions.mockReset()
  })
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('取回历史候选（银行转账 - 郑州银行）', async () => {
    mockGetPaymentMethodOptions.mockResolvedValue({
      data: { data: [{ method: 'bank_transfer', remark: '郑州银行' }] },
    })
    const { result } = renderHook(() => useOrderPaymentMethodOptions())
    expect(result.current).toEqual([])
    await waitFor(() =>
      expect(result.current).toEqual([{ method: 'bank_transfer', remark: '郑州银行' }]),
    )
  })

  it('接口失败 ⇒ fail-soft 保持空数组（不抛、不阻断输入）', async () => {
    mockGetPaymentMethodOptions.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useOrderPaymentMethodOptions())
    await waitFor(() => expect(mockGetPaymentMethodOptions).toHaveBeenCalledTimes(1))
    expect(result.current).toEqual([])
  })
})
