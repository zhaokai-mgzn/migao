// case_ids: BM-072
/**
 * 手机坐席「值班状态」切换（issue #9760 判据 3）
 *
 * PC 在线接待工作台早有值班状态（在线 / 忙碌 / 离线），手机坐席此前没有入口。
 * 本判据钉住：① 端点与 PC 同一个（`PUT /api/admin/agent-sessions/me/status`）、body 只有 `status`；
 * ② 服务端拒绝时带回可读原因（页面据此**回滚**乐观切换）。
 */
jest.mock('@tarojs/taro', () => ({ __esModule: true, default: { request: jest.fn() } }))
jest.mock('../src/utils/request', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  del: jest.fn(),
}))

import { put } from '../src/utils/request'
import { updateMySeatStatus } from '../src/services/agentSessionService'

const mockPut = put as jest.MockedFunction<typeof put>

describe('手机坐席值班状态（#9760）', () => {
  beforeEach(() => jest.clearAllMocks())

  it('切状态打 PUT /api/admin/agent-sessions/me/status，body 只有 status', async () => {
    mockPut.mockResolvedValueOnce({ success: true })
    const r = await updateMySeatStatus('busy')
    expect(r).toEqual({ ok: true })
    expect(mockPut).toHaveBeenCalledWith(
      '/api/admin/agent-sessions/me/status',
      { status: 'busy' },
      expect.objectContaining({ baseURL: expect.any(String) }),
    )
  })

  it('服务端拒绝 ⇒ ok=false 且带可读原因（页面据此回滚）', async () => {
    mockPut.mockResolvedValueOnce({ success: false, error: { message: '状态只能是在线 / 忙碌 / 离线' } })
    const r = await updateMySeatStatus('offline')
    expect(r).toEqual({ ok: false, message: '状态只能是在线 / 忙碌 / 离线' })
  })
})
