// case_ids: KF-057
/**
 * 顾客档案 API 形状（issue #9574）。
 *
 * 判 URL / 方法 / 请求体；页面渲染由 `human-sessions-v2.test.tsx` 判。
 * 身份（租户/用户）只来自登录态，前端不传 tenantId/userId。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
  },
}))

import { kfCustomerApi } from '@/lib/kf-customer-api'

describe('kfCustomerApi（顾客档案）', () => {
  beforeEach(() => {
    get.mockReset()
    post.mockReset()
  })

  it('get / candidates 打对端点，且不带身份参数', async () => {
    get.mockResolvedValue({ data: { success: true, data: null } })

    await kfCustomerApi.get('s-1')
    await kfCustomerApi.candidates('s-1', '赵')

    expect(get).toHaveBeenNthCalledWith(1, '/api/admin/agent-sessions/s-1/customer')
    expect(get).toHaveBeenNthCalledWith(
      2,
      '/api/admin/agent-sessions/s-1/customer/candidates',
      { params: { keyword: '赵' } },
    )
  })

  it('create / bind 用 POST + 精确 body', async () => {
    post.mockResolvedValue({ data: { success: true, data: null } })

    await kfCustomerApi.create('s-1', { name: '赵小佩', phone: '13800000000' })
    await kfCustomerApi.bind('s-1', 'c-1')

    expect(post).toHaveBeenNthCalledWith(
      1,
      '/api/admin/agent-sessions/s-1/customer/create',
      { name: '赵小佩', phone: '13800000000' },
    )
    expect(post).toHaveBeenNthCalledWith(
      2,
      '/api/admin/agent-sessions/s-1/customer/bind',
      { customerId: 'c-1' },
    )
  })
})
