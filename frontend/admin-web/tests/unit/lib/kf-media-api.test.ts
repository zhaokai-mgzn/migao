// case_ids: KF-059
import { describe, expect, it, vi, beforeEach } from 'vitest'

const { getMock, postMock } = vi.hoisted(() => ({ getMock: vi.fn(), postMock: vi.fn() }))

vi.mock('@/lib/request', () => ({
  default: { get: (...a: any[]) => getMock(...a), post: (...a: any[]) => postMock(...a) },
}))

import { kfMediaApi } from '@/lib/kf-media-api'

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * 图片消息接口（issue #9628）。
 *
 * 两件事钉死：① 发图是 multipart（文件走字段 `file`、会话走 query）—— 写成 JSON 会 415；
 * ② 读图必须 `responseType: 'blob'`（JWT 在 header，`<img src>` 取不到鉴权）。
 */
describe('kfMediaApi', () => {
  it('sendImage：multipart 字段 file + sessionId 走 query', async () => {
    postMock.mockResolvedValue({ data: { success: true } })
    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' })

    await kfMediaApi.sendImage('s-1', file)

    const [url, body, config] = postMock.mock.calls[0]
    expect(url).toBe('/api/admin/kf/media/images')
    expect(body).toBeInstanceOf(FormData)
    expect((body as FormData).get('file')).toBe(file)
    expect(config.params).toEqual({ sessionId: 's-1' })
  })

  it('fetchImage：带 key 参数 + responseType=blob', async () => {
    getMock.mockResolvedValue({ data: new Blob([new Uint8Array([9])]) })

    await kfMediaApi.fetchImage('in/mid-1')

    expect(getMock).toHaveBeenCalledWith('/api/admin/kf/media', {
      params: { key: 'in/mid-1' },
      responseType: 'blob',
    })
  })
})
