// case_ids: OR-082
/**
 * 改单截停并续产 API 面（issue #10418）：路径、请求体与「撤销工序 id」原样透传。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockPost = vi.fn()
vi.mock('@/lib/request', () => ({
  default: { post: (...args: unknown[]) => mockPost(...args) },
}))

import { stopProduction } from '@/lib/order-stop-production'

describe('stopProduction（issue #10418）', () => {
  beforeEach(() => {
    mockPost.mockReset()
  })

  it('POST /api/admin/orders/{id}/stop-production，body 带 revokeOperationIds', async () => {
    mockPost.mockResolvedValue({
      data: { success: true, data: { new_processing_order_no: 'JG-20261223-0002' } },
    })

    const res = await stopProduction('order-1', ['op-cut'])

    expect(mockPost).toHaveBeenCalledWith('/api/admin/orders/order-1/stop-production', {
      revokeOperationIds: ['op-cut'],
    })
    expect(res.data.data.new_processing_order_no).toBe('JG-20261223-0002')
  })

  it('不勾选撤销时传空数组（后端按全部继承处理）', async () => {
    mockPost.mockResolvedValue({ data: { success: true, data: {} } })

    await stopProduction('order-2', [])

    expect(mockPost).toHaveBeenCalledWith('/api/admin/orders/order-2/stop-production', {
      revokeOperationIds: [],
    })
  })
})
