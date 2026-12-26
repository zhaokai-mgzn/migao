// case_ids: OR-085
import { describe, it, expect, vi, beforeEach } from 'vitest'

const get = vi.fn()

vi.mock('@/lib/request', () => ({
  default: { get: (...a: unknown[]) => get(...a) },
}))

import { remnantScrapApi } from '@/lib/remnant-scrap-api'

describe('remnantScrapApi（issue #10469 报废原料读面）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    get.mockResolvedValue({ data: { data: { total: 0, page: 1, size: 20, items: [] } } })
  })

  it('只打余料台账下的报废原料端点，并原样下传过滤与分页参数', async () => {
    await remnantScrapApi.list({ batchNo: 'PC-1', orderNo: 'ORD-1', page: 2, size: 50 })

    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0][0]).toBe('/api/admin/production/remnants/raw-scraps')
    expect(get.mock.calls[0][1]).toEqual({ params: { batchNo: 'PC-1', orderNo: 'ORD-1', page: 2, size: 50 } })
  })
})
