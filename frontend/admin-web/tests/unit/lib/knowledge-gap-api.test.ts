// case_ids: UI-159
import { describe, it, expect, vi, beforeEach } from 'vitest'

import request from '@/lib/request'
import { knowledgeGapApi } from '@/lib/knowledge-gap-api'

vi.mock('@/lib/request', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

const getMock = vi.mocked(request.get)
const postMock = vi.mocked(request.post)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('知识缺口 API 客户端（issue #9523）', () => {
  it('列表默认参数：days=30 / limit=50', () => {
    knowledgeGapApi.list()
    expect(getMock).toHaveBeenCalledWith('/api/admin/knowledge/gaps', {
      params: { days: 30, limit: 50 },
    })
  })

  it('列表参数可覆盖', () => {
    knowledgeGapApi.list({ days: 7, limit: 10 })
    expect(getMock).toHaveBeenCalledWith('/api/admin/knowledge/gaps', {
      params: { days: 7, limit: 10 },
    })
  })

  it('忽略：POST 到 /{id}/ignore', () => {
    knowledgeGapApi.ignore(42)
    expect(postMock).toHaveBeenCalledWith('/api/admin/knowledge/gaps/42/ignore')
  })
})
