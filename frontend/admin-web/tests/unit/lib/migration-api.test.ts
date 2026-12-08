// case_ids: MIG-018
//
// 迁移助手前端 API（issue #9761）的接口面判据：地址写错时页面只会「一直读不到」，
// 不会红 —— 所以在 lib 层钉住每个动作打到哪个端点、multipart 里带什么。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from '@/lib/request'
import { migrationApi } from '@/lib/migration-api'

vi.mock('@/lib/request', () => ({
  default: { post: vi.fn() },
}))

function makeFile(name = 'stock.xlsx'): File {
  return new File(['x'], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

describe('migrationApi', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(request.post).mockResolvedValue({ data: { success: true, data: {} } } as never)
  })

  it('库存 analyze 上传文件到 inventory/analyze', async () => {
    const file = makeFile()
    await migrationApi.inventoryAnalyze(file)

    expect(request.post).toHaveBeenCalledTimes(1)
    const [url, body, config] = vi.mocked(request.post).mock.calls[0]
    expect(url).toBe('/api/admin/migration/inventory/analyze')
    expect((body as FormData).get('file')).toBe(file)
    expect(config).toMatchObject({ headers: { 'Content-Type': 'multipart/form-data' } })
  })

  it('库存 preview / commit 带 mapping JSON 到对应端点', async () => {
    const file = makeFile()
    await migrationApi.inventoryPreview(file, { skuCode: 0, quantity: 1 })
    await migrationApi.inventoryCommit(file, { skuCode: 0, quantity: 1 })

    const urls = vi.mocked(request.post).mock.calls.map((call) => call[0])
    expect(urls).toEqual([
      '/api/admin/migration/inventory/preview',
      '/api/admin/migration/inventory/commit',
    ])
    const form = vi.mocked(request.post).mock.calls[0][1] as FormData
    expect(JSON.parse(String(form.get('mapping')))).toEqual({ skuCode: 0, quantity: 1 })
  })

  it('订单三个动作打到 orders/*', async () => {
    const file = makeFile('orders.xlsx')
    const mapping = { externalOrderNo: 0, skuCode: 3, quantity: 4, unitPrice: 5 }
    await migrationApi.orderAnalyze(file)
    await migrationApi.orderPreview(file, mapping)
    await migrationApi.orderCommit(file, mapping)

    expect(vi.mocked(request.post).mock.calls.map((call) => call[0])).toEqual([
      '/api/admin/migration/orders/analyze',
      '/api/admin/migration/orders/preview',
      '/api/admin/migration/orders/commit',
    ])
    const form = vi.mocked(request.post).mock.calls[2][1] as FormData
    expect(JSON.parse(String(form.get('mapping')))).toEqual(mapping)
  })
})
