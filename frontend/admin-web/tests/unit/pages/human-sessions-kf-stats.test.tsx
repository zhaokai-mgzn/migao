// case_ids: KF-039
/**
 * 工作台顶部 4 个微信客服指标（issue #9376）。
 *
 * 判的是**页面把 `—` 画出来了**，而不是「有这个组件」：
 * ① 有数据 ⇒ 四个数字按口径格式化（比率 / 分秒）；
 * ② 读失败 ⇒ 四个位置全部 `—`（**不得**显示 0 —— 0 会被当成经营事实）；
 * ③ 服务端说「窗口内没有会话」⇒ 会话数是真 0，比率与首响是 `—`（分母为 0 时服务端下发 null）。
 *
 * 格式化规则本身由 `tests/unit/lib/kf-stats.test.ts` 判；这里只判渲染接线。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

// lucide-react mock（页面用 Bot/MessageSquare/Send）—— 必须 spread actual（见既有用例说明）
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return { ...actual, Bot: stub('bot'), MessageSquare: stub('message-square'), Send: stub('send') }
})

const { getSessionsMock, getSessionMock, sendMessageMock, getStatsMock } = vi.hoisted(() => ({
  getSessionsMock: vi.fn(),
  getSessionMock: vi.fn(),
  sendMessageMock: vi.fn(),
  getStatsMock: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  agentSessionApi: {
    getSessions: (...args: any[]) => getSessionsMock(...args),
    getSession: (...args: any[]) => getSessionMock(...args),
    sendMessage: (...args: any[]) => sendMessageMock(...args),
  },
}))

// 只替换请求函数，格式化保持真实实现（否则本测试会「绿」在一个假 formatter 上）
vi.mock('@/lib/kf-stats', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, kfStatsApi: { getStats: (...args: any[]) => getStatsMock(...args) } }
})

import HumanAgentSessionsPage from '@/app/(dashboard)/agent-workspace/human-sessions/page'

function statsPayload(data: Record<string, unknown>) {
  return Promise.resolve({ data: { success: true, data } })
}

describe('工作台顶部：微信客服指标（issue #9376）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getSessionsMock.mockReturnValue(
      Promise.resolve({ data: { success: true, data: { items: [], total: 0 } } }),
    )
    getSessionMock.mockResolvedValue({ data: { success: true, data: null } })
    sendMessageMock.mockResolvedValue({ data: { success: true, data: {} } })
  })

  it('有数据 ⇒ 会话数 / AI 解决率 / 平均首响 / 转人工率按口径格式化', async () => {
    getStatsMock.mockReturnValue(
      statsPayload({
        days: 7,
        sessions: 10,
        humanSessions: 3,
        aiResolvedRate: 0.7,
        avgFirstResponseSeconds: 95,
        avgTurns: 2.5,
        sendFailures: 1,
        handoffReasons: [{ reason: '客户要人工', count: 3 }],
      }),
    )
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-stats-ai-resolved').textContent).toContain('70.0%'))
    expect(screen.getByTestId('kf-stats-sessions').textContent).toBe('会话数 10')
    expect(screen.getByTestId('kf-stats-ai-resolved').textContent).toBe('AI 解决率 70.0%')
    expect(screen.getByTestId('kf-stats-first-response').textContent).toBe('平均首响 1 分 35 秒')
    expect(screen.getByTestId('kf-stats-handoff').textContent).toBe('转人工率 30.0%')
    // 正向对照：有数据时不得出现失败面
    expect(screen.queryByTestId('kf-stats-load-failed')).toBeNull()
  })

  it('读失败 ⇒ 四个位置全部「—」（不得显示 0 冒充读数）', async () => {
    getStatsMock.mockRejectedValue(new Error('network down'))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(getStatsMock).toHaveBeenCalled())
    // 等一轮微任务：失败回调把 kfStats 置回 null
    await waitFor(() => expect(screen.getByTestId('kf-stats-sessions').textContent).toBe('会话数 —'))
    expect(screen.getByTestId('kf-stats-ai-resolved').textContent).toBe('AI 解决率 —')
    expect(screen.getByTestId('kf-stats-first-response').textContent).toBe('平均首响 —')
    expect(screen.getByTestId('kf-stats-handoff').textContent).toBe('转人工率 —')
    expect(screen.queryByText(/0\.0%/)).toBeNull()
    // 「—」同时意味着「暂无数据」⇒ 失败必须另有可行动的出口（不是把故障画成业务事实）
    expect(screen.getByTestId('kf-stats-load-failed').textContent).toContain('指标读取失败')
    expect(screen.getByTestId('kf-stats-load-failed-retry')).toBeTruthy()
  })

  it('窗口内没有会话 ⇒ 会话数是真 0，比率与首响是「—」（服务端下发 null，不是 0%）', async () => {
    getStatsMock.mockReturnValue(
      statsPayload({
        days: 7,
        sessions: 0,
        humanSessions: 0,
        aiResolvedRate: null,
        avgFirstResponseSeconds: null,
        avgTurns: null,
        sendFailures: 0,
        handoffReasons: [],
      }),
    )
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-stats-sessions').textContent).toBe('会话数 0'))
    expect(screen.getByTestId('kf-stats-ai-resolved').textContent).toBe('AI 解决率 —')
    expect(screen.getByTestId('kf-stats-first-response').textContent).toBe('平均首响 —')
    expect(screen.getByTestId('kf-stats-handoff').textContent).toBe('转人工率 —')
    // 关键：没有分母时不得出现任何百分比
    expect(screen.queryByText(/%/)).toBeNull()
    // 真读数 0 与「读取失败」必须可区分（失败面不出现）
    expect(screen.queryByTestId('kf-stats-load-failed')).toBeNull()
  })
})