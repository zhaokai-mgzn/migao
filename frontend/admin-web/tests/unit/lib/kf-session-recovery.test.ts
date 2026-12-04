// case_ids: KF-042
/**
 * 「结束本段」前端调用（issue #9457）。
 *
 * 服务端在企微报错时返回 **HTTP 200 + `ok:false` + `error`**（不抛 500）——
 * 调用方必须能拿到这条 `error` 原文（那通常就是可行动原因，如「没有接待人员」），
 * 而不是只看到一句「结束失败」。本文件判 **URL 与返回值形状**，页面渲染由
 * `human-sessions-kf.test.tsx` 判。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const post = vi.fn()
vi.mock('@/lib/request', () => ({
  default: { post: (...args: unknown[]) => post(...args) },
}))

describe('returnKfSessionToAi', () => {
  beforeEach(() => {
    post.mockReset()
  })

  it('打到 /api/admin/kf/sessions/{id}/return-to-ai', async () => {
    // 真实响应 = `{ success, data: { sessionId, ok } }`（`ApiResponse.success(map)`）——
    // 旧单测按裸对象 mock，掩盖了「ok:false 被当成功」的缺陷（2026-12-04 修，关联 #9457/#9567）
    post.mockResolvedValue({ data: { success: true, data: { sessionId: 's-1', ok: true } } })
    const { returnKfSessionToAi } = await import('@/lib/kf-session-recovery')
    const res = await returnKfSessionToAi('s-1')
    expect(post).toHaveBeenCalledWith('/api/admin/kf/sessions/s-1/return-to-ai')
    expect(res.ok).toBe(true)
  })

  it('服务端 ok:false 时**原样带回** error（不吞成一句通用失败）', async () => {
    post.mockResolvedValue({
      data: {
        success: true,
        data: { sessionId: 's-1', ok: false, error: '该客服账号在企微侧没有「接待中」的接待人员' },
      },
    })
    const { returnKfSessionToAi } = await import('@/lib/kf-session-recovery')
    const res = await returnKfSessionToAi('s-1')
    expect(res.ok).toBe(false)
    expect(res.error).toContain('没有「接待中」的接待人员')
  })

  it('响应体为空 ⇒ 至少回一个带 sessionId 的结构（调用方不会读到 undefined）', async () => {
    post.mockResolvedValue({})
    const { returnKfSessionToAi } = await import('@/lib/kf-session-recovery')
    const res = await returnKfSessionToAi('s-2')
    expect(res.sessionId).toBe('s-2')
  })
})
