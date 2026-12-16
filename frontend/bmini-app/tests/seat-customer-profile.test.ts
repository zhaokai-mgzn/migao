// case_ids: BM-076
/**
 * 手机坐席顾客档案（issue #9760）
 *
 * 判据：四个端点与 PC 工作台**同一个**（读 `/{id}/customer`、候选 `/{id}/customer/candidates?keyword=`、
 * 关联 `/{id}/customer/bind`、新建 `/{id}/customer/create`）；绑定/新建失败时带服务端原因上屏。
 */
jest.mock('@tarojs/taro', () => ({ __esModule: true, default: { request: jest.fn() } }))
jest.mock('../src/utils/request', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  del: jest.fn(),
}))

import { get, post } from '../src/utils/request'
import {
  getSessionCustomer,
  listSessionCustomerCandidates,
  bindSessionCustomer,
  createSessionCustomer,
} from '../src/services/agentSessionService'

const mockGet = get as jest.MockedFunction<typeof get>
const mockPost = post as jest.MockedFunction<typeof post>

describe('手机坐席顾客档案（#9760）', () => {
  beforeEach(() => jest.clearAllMocks())

  it('读档案：GET /api/admin/agent-sessions/{id}/customer', async () => {
    mockGet.mockResolvedValueOnce({ success: true, data: { stage: 'old', name: '张三' } })
    const v = await getSessionCustomer('s-1')
    expect(v).toEqual({ stage: 'old', name: '张三' })
    expect(mockGet).toHaveBeenCalledWith('/api/admin/agent-sessions/s-1/customer', expect.any(Object))
  })

  it('候选：GET .../customer/candidates?keyword=…', async () => {
    mockGet.mockResolvedValueOnce({ success: true, data: [{ customerId: 'c1', name: '张三' }] })
    const list = await listSessionCustomerCandidates('s-1', '张三')
    expect(list).toHaveLength(1)
    expect(mockGet).toHaveBeenCalledWith(
      '/api/admin/agent-sessions/s-1/customer/candidates',
      expect.objectContaining({ params: { keyword: '张三' } }),
    )
  })

  it('关联：POST .../customer/bind，body 只有 customerId', async () => {
    mockPost.mockResolvedValueOnce({ success: true, data: { stage: 'old' } })
    const r = await bindSessionCustomer('s-1', 'c1')
    expect(r).toEqual({ ok: true })
    expect(mockPost).toHaveBeenCalledWith(
      '/api/admin/agent-sessions/s-1/customer/bind',
      { customerId: 'c1' },
      expect.any(Object),
    )
  })

  it('新建：POST .../customer/create；失败带服务端原因', async () => {
    mockPost.mockResolvedValueOnce({ success: false, error: { message: '手机号格式不对' } })
    const r = await createSessionCustomer('s-1', { name: '李四', phone: '123' })
    expect(r).toEqual({ ok: false, message: '手机号格式不对' })
    expect(mockPost).toHaveBeenCalledWith(
      '/api/admin/agent-sessions/s-1/customer/create',
      { name: '李四', phone: '123' },
      expect.any(Object),
    )
  })
})
