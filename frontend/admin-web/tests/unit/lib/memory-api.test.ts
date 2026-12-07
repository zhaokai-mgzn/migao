// case_ids: MC-015
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 管理端 AI 记忆 API（issue #9725 F2）。
 *
 * 只钉三件事，零网络：
 * 1. **端点路径与后端 `@GetMapping` / `@DeleteMapping` 逐字一致** —— 路径写错时页面只会显示「读取失败」；
 * 2. **`agentType` 未选时不发该参数**（空串 ≠ 「不筛选」：后端按 agent_type 精确匹配，空串查不到任何行）；
 * 3. **删除走 DELETE + 路径带 id**（写成 POST 会被后端 405，而页面只会说「删除失败」）。
 */
const mockGet = vi.fn()
const mockDelete = vi.fn()

vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}))

describe('memoryApi（issue #9725）', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockDelete.mockReset()
  })

  it('① list：端点 = /api/admin/settings/memories，带 userId', async () => {
    mockGet.mockResolvedValue({ data: { success: true, data: [] } })
    const { memoryApi } = await import('@/lib/memory-api')

    await memoryApi.list('u1')

    expect(mockGet).toHaveBeenCalledTimes(1)
    const [url, config] = mockGet.mock.calls[0]
    expect(url).toBe('/api/admin/settings/memories')
    expect(config).toEqual({ params: { userId: 'u1' } })
  })

  it('② list：选了维度才带 agentType', async () => {
    mockGet.mockResolvedValue({ data: { success: true, data: [] } })
    const { memoryApi } = await import('@/lib/memory-api')

    await memoryApi.list('u1', 'xiaobu')

    expect(mockGet.mock.calls[0][1]).toEqual({ params: { userId: 'u1', agentType: 'xiaobu' } })
  })

  it('③ remove：DELETE 到 /api/admin/settings/memories/{id}', async () => {
    mockDelete.mockResolvedValue({ data: { success: true, data: { deleted: true } } })
    const { memoryApi } = await import('@/lib/memory-api')

    await memoryApi.remove('m1')

    expect(mockDelete).toHaveBeenCalledWith('/api/admin/settings/memories/m1')
  })
})

describe('memoryApi.stats（F4 读数）', () => {
  it('④ stats：端点 = /api/admin/settings/memories/stats', async () => {
    mockGet.mockResolvedValue({ data: { success: true, data: { total: 0, byAgentType: [], topKeys: [] } } })
    const { memoryApi } = await import('@/lib/memory-api')

    await memoryApi.stats()

    expect(mockGet).toHaveBeenCalledWith('/api/admin/settings/memories/stats')
  })
})
