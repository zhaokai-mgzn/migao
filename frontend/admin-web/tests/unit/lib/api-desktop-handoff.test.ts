// case_ids: AU-014
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('@/lib/request', () => ({ default: { post } }))

import { desktopHandoffApi } from '@/lib/api-desktop-handoff'

describe('desktopHandoffApi.qrExchange（Windows 终端免登录跳转，issue #10663）', () => {
  beforeEach(() => {
    post.mockReset()
  })

  it('用一次性票据调既有 /api/auth/qr/exchange，原样携带 ticket', async () => {
    const response = { data: { success: true, data: { accessToken: 'mock-access' } } }
    post.mockResolvedValue(response)

    const result = await desktopHandoffApi.qrExchange('ticket-123')

    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('/api/auth/qr/exchange', { ticket: 'ticket-123' })
    expect(result).toBe(response)
  })
})
