// case_ids: BM-075
/**
 * 手机坐席「交还智能客服」（issue #9760）
 *
 * 判据：① 端点与 PC 同一个（`POST /api/admin/kf/sessions/{id}/return-to-ai`，id 要 encodeURIComponent）；
 * ② 服务端把失败做成 200 + `ok=false` + `error` ⇒ 必须读 `ok`，不能只看 HTTP 状态（否则把没交还成功画成成功）。
 */
jest.mock('@tarojs/taro', () => ({ __esModule: true, default: { request: jest.fn() } }))
jest.mock('../src/utils/request', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  del: jest.fn(),
}))

import { post } from '../src/utils/request'
import { returnKfSessionToAi } from '../src/services/agentSessionService'

const mockPost = post as jest.MockedFunction<typeof post>

describe('手机坐席交还智能客服（#9760）', () => {
  beforeEach(() => jest.clearAllMocks())

  it('打 POST /api/admin/kf/sessions/{id}/return-to-ai（id 编码）', async () => {
    mockPost.mockResolvedValueOnce({ success: true, data: { ok: true } })
    const r = await returnKfSessionToAi('kf/1')
    expect(r).toEqual({ ok: true })
    expect(mockPost).toHaveBeenCalledWith(
      '/api/admin/kf/sessions/kf%2F1/return-to-ai',
      {},
      expect.objectContaining({ baseURL: expect.any(String) }),
    )
  })

  it('200 + ok=false ⇒ 失败并带服务端原因（不得当成功）', async () => {
    mockPost.mockResolvedValueOnce({ success: true, data: { ok: false, error: '企微侧暂不可用' } })
    const r = await returnKfSessionToAi('kf-1')
    expect(r).toEqual({ ok: false, message: '企微侧暂不可用' })
  })
})
