// case_ids: OR-081
/**
 * 下单库存预览接口面（issue #10422）—— `src/lib/order-stock-preview-api.ts`。
 *
 * 判据：只打只读预览端点 `POST /api/admin/orders/stock-preview`，并把「即将提交的明细」
 * 原样作为请求体发出（不丢字段、不改形状）；不误打创建订单端点。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const post = vi.fn()

vi.mock('@/lib/request', () => ({
  default: { post: (...a: unknown[]) => post(...a) },
}))

import { orderStockPreviewApi, type OrderStockPreviewItemPayload } from '@/lib/order-stock-preview-api'

const payload: { items: OrderStockPreviewItemPayload[] } = {
  items: [
    {
      productId: 'p1',
      productName: '遮光布',
      quantity: 7.61,
      width: 2.8,
      height: 0,
      sellingMethod: 'bulk_cut',
      processingInfo: { saleForm: '布料', sku: 'SKU-1' },
    },
  ],
}

describe('orderStockPreviewApi（issue #10422）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    post.mockResolvedValue({ data: { data: { items: [] } } })
  })

  it('只打只读库存预览端点，并原样发出明细（不误打创建订单）', async () => {
    await orderStockPreviewApi.preview(payload)

    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0][0]).toBe('/api/admin/orders/stock-preview')
    expect(post.mock.calls[0][1]).toEqual(payload)
  })
})
