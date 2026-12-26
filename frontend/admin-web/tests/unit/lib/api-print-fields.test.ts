// case_ids: UI-189
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.hoisted(() => vi.fn())
const mockPut = vi.hoisted(() => vi.fn())
vi.mock('@/lib/request', () => ({ default: { get: mockGet, put: mockPut } }))

import { printFieldsApi } from '@/lib/api-print-fields'

beforeEach(() => {
  mockGet.mockReset()
  mockPut.mockReset()
})

describe('打印字段接口面（issue #10475）', () => {
  it('打印面读 / 管理面读 / 写 三条端点各走各的路径', async () => {
    mockGet.mockResolvedValue({ data: { data: {} } })
    mockPut.mockResolvedValue({ data: { data: {} } })
    await printFieldsApi.get()
    await printFieldsApi.getManage()
    await printFieldsApi.save({ sales: ['customer', 'col.code'] })
    expect(mockGet.mock.calls.map((call) => call[0])).toEqual([
      '/api/admin/print-fields',
      '/api/admin/settings/print-fields',
    ])
    expect(mockPut).toHaveBeenCalledWith('/api/admin/print-fields', {
      sales: ['customer', 'col.code'],
    })
  })
})
