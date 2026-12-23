// case_ids: PR-055
import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * 残留单价行清理的**请求层**判据（issue #9830 / #9837）。
 *
 * 它单列一个文件而不是并进 `lib/api.ts`，因为 `api.ts` 是**冻结文件**（> 2000 行）；
 * 本判据锚的是 wire-level：**方法 + 路径**逐字，不锚调用方（组件层只是代理）。
 */

const mockDelete = vi.fn()

vi.mock('@/lib/request', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}))

import { deleteOperationPosition } from '@/lib/api-operation-positions'

describe('deleteOperationPosition（残留单价行清理）', () => {
  beforeEach(() => {
    mockDelete.mockReset().mockResolvedValue({ data: { success: true, data: { id: 'pos-1', deleted: true } } })
  })

  it('走 DELETE /api/admin/production/operation-positions/{id}，不发 body（寻址键只在路径里）', async () => {
    await deleteOperationPosition('pos-1')

    expect(mockDelete).toHaveBeenCalledTimes(1)
    const [path, body] = mockDelete.mock.calls[0] as [string, unknown?]
    expect(path).toBe('/api/admin/production/operation-positions/pos-1')
    expect(body).toBeUndefined()
  })

  it('响应形状透传（`{id, deleted}`），不在客户端改写', async () => {
    const res = await deleteOperationPosition('pos-2')
    expect(res.data.data).toEqual({ id: 'pos-1', deleted: true })
  })
})
