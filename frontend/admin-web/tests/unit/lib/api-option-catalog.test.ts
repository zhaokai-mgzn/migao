// case_ids: UI-054
/**
 * 特殊选项目录接口面（issue #10393）：读 / 写的路径、编码与请求体。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 全局 setup 把这个模块替身成「内置目录」给页面单测用；本文件必须测**真实现**。
vi.unmock('@/lib/api-option-catalog')

const mockGet = vi.fn()
const mockPut = vi.fn()
vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    put: (...args: unknown[]) => mockPut(...args),
  },
}))

import { optionCatalogApi } from '@/lib/api-option-catalog'

describe('optionCatalogApi（issue #10393）', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockPut.mockReset()
  })

  it('读面：GET /api/admin/production/special-options', async () => {
    mockGet.mockResolvedValue({ data: { success: true, data: [] } })
    await optionCatalogApi.list()
    expect(mockGet).toHaveBeenCalledWith('/api/admin/production/special-options')
  })

  it('写面：PUT /special-options/{key}，中文语义名按 URL 编码，body 原样透传', async () => {
    mockPut.mockResolvedValue({ data: { success: true, data: {} } })
    await optionCatalogApi.update('余料带回', { order_enabled: false, customer_unit_price: null })
    expect(mockPut).toHaveBeenCalledWith(
      `/api/admin/production/special-options/${encodeURIComponent('余料带回')}`,
      { order_enabled: false, customer_unit_price: null },
    )
  })
})
