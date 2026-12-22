// case_ids: BM-073
/**
 * 手机坐席「AI 接待三档」可见 + 只读对话（issue #9760）
 *
 * 判据：① 分档口径与 PC 逐字同源（AI 接待中 / 企微待接入 / 企微人工；state 2 → pool、3 → wecom-human、
 * 其余 → ai）；② 列表 / 消息端点与 PC 同一个（`/api/admin/kf/sessions/ai`、
 * `/api/admin/kf/sessions/{id}/messages`），不另造接口。
 */
jest.mock('@tarojs/taro', () => ({ __esModule: true, default: { request: jest.fn() } }))
jest.mock('../src/utils/request', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  del: jest.fn(),
}))

import fs from 'fs'
import path from 'path'
import { get } from '../src/utils/request'
import { listKfAiSessions, getKfAiMessages } from '../src/services/agentSessionService'
import { kfStateBand, kfBandBadge } from '../src/utils/kfSessionStatus'

const mockGet = get as jest.MockedFunction<typeof get>
const pcSrc = fs.readFileSync(
  path.resolve(__dirname, '../../admin-web/src/lib/kf-ai-sessions.ts'), 'utf-8')

describe('手机坐席 AI 接待三档（#9760）', () => {
  beforeEach(() => jest.clearAllMocks())

  it('分档 + 徽标与 PC 逐字同源', () => {
    expect(kfStateBand(2)).toBe('pool')
    expect(kfStateBand(3)).toBe('wecom-human')
    expect(kfStateBand(0)).toBe('ai')
    expect(kfStateBand(null)).toBe('ai')
    expect(kfBandBadge('ai')).toBe('AI 接待中')
    expect(kfBandBadge('pool')).toBe('企微待接入')
    expect(kfBandBadge('wecom-human')).toBe('企微人工')
    for (const label of ['AI 接待中', '企微待接入', '企微人工']) {
      expect(pcSrc).toContain(label)
    }
  })

  it('列表端点与 PC 同一：/api/admin/kf/sessions/ai', async () => {
    mockGet.mockResolvedValueOnce({ success: true, data: [{ sessionId: 'kf-1', state: 1 }] })
    const list = await listKfAiSessions()
    expect(list).toHaveLength(1)
    expect(mockGet).toHaveBeenCalledWith('/api/admin/kf/sessions/ai', expect.objectContaining({
      params: { limit: 50 },
    }))
  })

  it('消息端点与 PC 同一：/api/admin/kf/sessions/{id}/messages', async () => {
    mockGet.mockResolvedValueOnce({ success: true, data: [{ role: 'user', content: '你好' }] })
    const msgs = await getKfAiMessages('kf/1')
    expect(msgs[0].content).toBe('你好')
    expect(mockGet).toHaveBeenCalledWith(
      '/api/admin/kf/sessions/kf%2F1/messages',
      expect.objectContaining({ params: { limit: 100 } }),
    )
  })
})
