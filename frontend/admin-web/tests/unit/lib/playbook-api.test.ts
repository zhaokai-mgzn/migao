// case_ids: UI-157, UI-158
import { describe, it, expect, vi, beforeEach } from 'vitest'

import request from '@/lib/request'
import { playbookApi } from '@/lib/playbook-api'

vi.mock('@/lib/request', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

const getMock = vi.mocked(request.get)
const postMock = vi.mocked(request.post)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('口径卡 API 客户端（issue #9517）', () => {
  it('列表：state / page / size 走 query，端点 = /api/admin/playbooks', () => {
    playbookApi.list({ state: 'draft', page: 2, size: 20 })
    expect(getMock).toHaveBeenCalledWith('/api/admin/playbooks', {
      params: { state: 'draft', page: 2, size: 20 },
    })
  })

  it('审核通过：不带 supersedes 时不得塞空参数（服务端口径是「无替换」）', () => {
    playbookApi.activate('pb1')
    expect(postMock).toHaveBeenCalledWith('/api/admin/playbooks/pb1/activate', undefined, undefined)
  })

  it('冲突替换：supersedes 必须走 query（服务端只接受同组 active 卡）', () => {
    playbookApi.activate('pb1', 'pb2')
    expect(postMock).toHaveBeenCalledWith('/api/admin/playbooks/pb1/activate', undefined, {
      params: { supersedes: 'pb2' },
    })
  })

  it('学习面读数：GET /api/admin/playbooks/stats?days=30（默认）', () => {
    playbookApi.stats()
    expect(getMock).toHaveBeenCalledWith('/api/admin/playbooks/stats', { params: { days: 30 } })
  })

  it('学习面读数：days 透传', () => {
    playbookApi.stats(7)
    expect(getMock).toHaveBeenCalledWith('/api/admin/playbooks/stats', { params: { days: 7 } })
  })

  it('退役：POST 到 /retire，不带 body', () => {
    playbookApi.retire('pb1')
    expect(postMock).toHaveBeenCalledWith('/api/admin/playbooks/pb1/retire')
  })
})
