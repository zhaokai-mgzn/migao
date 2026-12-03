// case_ids: KF-029, KF-036, KF-045
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

// lucide-react mock（页面用 Bot/MessageSquare/Send）—— 必须 spread actual，见既有用例的说明
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return { ...actual, Bot: stub('bot'), MessageSquare: stub('message-square'), Send: stub('send') }
})

const { getSessionsMock, getSessionMock, sendMessageMock, kfMessagesMock } = vi.hoisted(() => ({
  getSessionsMock: vi.fn(),
  getSessionMock: vi.fn(),
  sendMessageMock: vi.fn(),
  kfMessagesMock: vi.fn(),
}))

vi.mock('@/lib/kf-ai-sessions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    kfAiSessionApi: {
      ...actual.kfAiSessionApi,
      list: vi.fn().mockResolvedValue({ data: { success: true, data: [] } }),
      messages: (...args: any[]) => kfMessagesMock(...args),
    },
  }
})

vi.mock('@/lib/api', () => ({
  agentSessionApi: {
    getSessions: (...args: any[]) => getSessionsMock(...args),
    getSession: (...args: any[]) => getSessionMock(...args),
    sendMessage: (...args: any[]) => sendMessageMock(...args),
  },
}))

import HumanAgentSessionsPage from '@/app/(dashboard)/agent-workspace/human-sessions/page'

function listResolve(items: any[]) {
  return Promise.resolve({ data: { success: true, data: { items, total: items.length } } })
}
function detailResolve(session: any) {
  return Promise.resolve({
    data: { success: true, data: { ...session, status: 'active', messages: [] } },
  })
}

const plainSession = {
  id: 'as-plain',
  customerId: 'cust-1',
  customerName: '张先生',
  aiSessionId: 'ai-1',
  status: 'active',
  priority: 1,
  reason: '窗帘色差',
  queuePosition: 0,
  createdAt: '2026-11-25T10:00:00Z',
  startedAt: '2026-11-25T10:00:00Z',
}

const kfSession = {
  ...plainSession,
  id: 'as-kf',
  customerName: '李女士',
  channel: 'wechat_kf',
  sendStatus: 'accepted',
  budgetUsed: 2,
  budgetLimit: 5,
}

describe('工作台：微信客服状态渲染（issue #9202 / 母单 #9194 子项 2 前端面）', () => {
  it('KF 会话详情 ⇒ 拉转人工前历史并渲染顾客/智能客服原话（issue #9429）', async () => {
    kfMessagesMock.mockResolvedValue({
      data: {
        success: true,
        data: [
          { role: 'user', content: '窗帘什么时候发货？', createdAt: '2026-12-01T10:00:00Z' },
          { role: 'assistant', content: '预计后天发出。', createdAt: '2026-12-01T10:00:05Z' },
          { role: 'tool', content: '{"internal":"不该上屏"}', createdAt: null },
        ],
      },
    })
    getSessionsMock.mockResolvedValue(listResolve([kfSession]))
    getSessionMock.mockResolvedValue(detailResolve(kfSession))
    render(<HumanAgentSessionsPage />)

    fireEvent.click(await screen.findByText('李女士'))

    expect(await screen.findByText(/顾客与智能客服的对话 · 转人工前/)).toBeTruthy()
    await waitFor(() => expect(screen.getByText('窗帘什么时候发货？')).toBeTruthy())
    expect(screen.getByText('预计后天发出。')).toBeTruthy()
    expect(screen.queryByText(/不该上屏/)).toBeNull()
    expect(kfMessagesMock).toHaveBeenCalledWith('ai-1')
  })


  it('转人工前历史读取失败 ⇒ 可见失败 + 重试，不画「没聊过」空壳（issue #9429/#6713）', async () => {
    kfMessagesMock.mockRejectedValueOnce(new Error('history down'))
    getSessionsMock.mockResolvedValue(listResolve([kfSession]))
    getSessionMock.mockResolvedValue(detailResolve(kfSession))
    render(<HumanAgentSessionsPage />)

    fireEvent.click(await screen.findByText('李女士'))

    expect(await screen.findByTestId('kf-history-error')).toBeTruthy()
    expect(screen.getByTestId('kf-history-retry')).toBeTruthy()
    expect(screen.queryByText(/顾客与智能客服的对话 · 转人工前/)).toBeNull()
  })

  it('普通人工会话 ⇒ 不去拉微信客服历史（不伪造来源）', async () => {
    getSessionsMock.mockResolvedValue(listResolve([plainSession]))
    getSessionMock.mockResolvedValue(detailResolve(plainSession))
    render(<HumanAgentSessionsPage />)

    fireEvent.click(await screen.findByText('张先生'))
    await waitFor(() => expect(getSessionMock).toHaveBeenCalledWith('as-plain'))
    expect(kfMessagesMock).not.toHaveBeenCalled()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    sendMessageMock.mockResolvedValue({ data: { success: true, data: {} } })
  })

  it('微信客服会话 ⇒ 渠道标识 + 发送状态 + 48h 余量', async () => {
    getSessionsMock.mockReturnValue(listResolve([kfSession]))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-badge-as-kf')).toBeTruthy())
    expect(screen.getByTestId('kf-badge-as-kf').textContent).toContain('微信客服')
    expect(screen.getByTestId('kf-send-status-as-kf').textContent).toContain('已接收')
    expect(screen.getByTestId('kf-budget-as-kf').textContent).toContain('2/5')
  })

  it('普通人工会话 ⇒ 不出现任何微信客服标识（不得伪造渠道）', async () => {
    getSessionsMock.mockReturnValue(listResolve([plainSession]))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByText('张先生')).toBeTruthy())
    expect(screen.queryByTestId('kf-badge-as-plain')).toBeNull()
    expect(screen.queryByText('微信客服')).toBeNull()
  })

  it('sendStatus=unknown ⇒ 明确的「状态未知」，不留空白', async () => {
    getSessionsMock.mockReturnValue(
      listResolve([{ ...kfSession, sendStatus: 'unknown' }]),
    )
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-send-status-as-kf')).toBeTruthy())
    expect(screen.getByTestId('kf-send-status-as-kf').textContent).toContain('状态未知')
  })

  it('余量用尽（5/5）⇒ 输入框禁用 + 明确文案', async () => {
    const exhausted = { ...kfSession, budgetUsed: 5 }
    getSessionsMock.mockReturnValue(listResolve([exhausted]))
    getSessionMock.mockReturnValue(detailResolve(exhausted))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-badge-as-kf')).toBeTruthy())
    fireEvent.click(screen.getByText('李女士'))

    await waitFor(() => expect(screen.getByTestId('kf-budget-exhausted')).toBeTruthy())
    const textarea = screen.getByPlaceholderText(/48 小时|额度/)
    expect((textarea as HTMLTextAreaElement).disabled).toBe(true)
  })

  // ── issue #9375：详情区一行「剩余可发 N 条 · 窗口倒计时」（KF-036）──────────────
  it('详情区 ⇒ 「本会话剩余可发 3 条 · 窗口还剩 …」（倒计时不是空串）', async () => {
    const detailSession = {
      ...kfSession,
      budgetWindowExpiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
    }
    getSessionsMock.mockReturnValue(listResolve([detailSession]))
    getSessionMock.mockReturnValue(detailResolve(detailSession))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-badge-as-kf')).toBeTruthy())
    fireEvent.click(screen.getByText('李女士'))

    await waitFor(() => expect(screen.getByTestId('kf-detail-budget')).toBeTruthy())
    const row = screen.getByTestId('kf-detail-budget').textContent ?? ''
    expect(row).toContain('本会话剩余可发 3 条')
    expect(row).toContain('窗口还剩')
    expect(row).toContain('小时')
  })

  it('详情区剩余 0 条 ⇒ 显示 0 + 输入框禁用 + 「让顾客先发一条消息」', async () => {
    const exhausted = {
      ...kfSession,
      budgetUsed: 5,
      budgetWindowExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    }
    getSessionsMock.mockReturnValue(listResolve([exhausted]))
    getSessionMock.mockReturnValue(detailResolve(exhausted))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByTestId('kf-badge-as-kf')).toBeTruthy())
    fireEvent.click(screen.getByText('李女士'))

    await waitFor(() => expect(screen.getByTestId('kf-detail-budget')).toBeTruthy())
    expect(screen.getByTestId('kf-detail-budget').textContent).toContain('本会话剩余可发 0 条')
    expect(screen.getByTestId('kf-budget-exhausted').textContent).toContain('让顾客先发一条消息')
    const textarea = screen.getByPlaceholderText(/48 小时|额度/)
    expect((textarea as HTMLTextAreaElement).disabled).toBe(true)
  })

  it('普通人工会话详情 ⇒ 不画「剩余可发」那一行（没有 48h 窗口这回事）', async () => {
    getSessionsMock.mockReturnValue(listResolve([plainSession]))
    getSessionMock.mockReturnValue(detailResolve(plainSession))
    render(<HumanAgentSessionsPage />)

    await waitFor(() => expect(screen.getByText('张先生')).toBeTruthy())
    fireEvent.click(screen.getByText('张先生'))

    await waitFor(() => expect(getSessionMock).toHaveBeenCalled())
    expect(screen.queryByTestId('kf-detail-budget')).toBeNull()
  })
})
