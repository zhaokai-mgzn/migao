// case_ids: PR-119
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockGet = vi.fn()
vi.mock('@/lib/request', () => ({
  default: { get: (...args: unknown[]) => mockGet(...args) },
}))

import { batchLossApi } from '@/lib/batch-loss-api'

describe('batchLossApi 批次损耗统计读面（issue #10745）', () => {
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue({ data: { data: null } })
  })

  it('路径与参数名与后端一致（商品 / SKU 过滤原样下传）', async () => {
    await batchLossApi.stats({ productId: 'prod-1', skuId: 12 })
    expect(mockGet).toHaveBeenCalledWith('/api/admin/batch-stock/loss-stats', {
      params: { productId: 'prod-1', skuId: 12 },
    })
  })
})
