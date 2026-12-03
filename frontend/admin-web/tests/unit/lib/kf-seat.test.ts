// case_ids: KF-054
/**
 * 坐席 API 的形状（issue #9567）。
 *
 * 判 URL / 方法 / 请求体 / 文案——页面渲染由 `human-sessions-v2.test.tsx` 判。
 * 服务端 `/me` 是**按登录身份懒开通**，所以前端不许传 tenantId/userId（越权的口子就在这里）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }))

vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: unknown[]) => get(...args),
    put: (...args: unknown[]) => put(...args),
  },
}))

import { SEAT_STATUS_LABEL, kfSeatApi } from '@/lib/kf-seat'

describe('kfSeatApi（工作台坐席）', () => {
  beforeEach(() => {
    get.mockReset()
    put.mockReset()
  })

  it('me / list 打对端点，且不传任何身份参数（租户与用户只来自登录态）', async () => {
    get.mockResolvedValue({ data: { success: true, data: null } })

    await kfSeatApi.me()
    await kfSeatApi.list()

    expect(get).toHaveBeenNthCalledWith(1, '/api/admin/agent-sessions/me')
    expect(get).toHaveBeenNthCalledWith(2, '/api/admin/agent-sessions/agents')
  })

  it('updateStatus 用 PUT + body {status}', async () => {
    put.mockResolvedValue({ data: { success: true, data: null } })

    await kfSeatApi.updateStatus('busy')

    expect(put).toHaveBeenCalledWith('/api/admin/agent-sessions/me/status', { status: 'busy' })
  })

  it('三态文案齐（不把英文状态裸奔给商家）', () => {
    expect(SEAT_STATUS_LABEL.online).toBe('接单中')
    expect(SEAT_STATUS_LABEL.busy).toBe('忙碌')
    expect(SEAT_STATUS_LABEL.offline).toBe('离线')
  })
})