// case_ids: UI-019
/**
 * SessionInsight（会话简报抽屉）组件测试
 *
 * 覆盖 UI-019「生意管家工作台『洞察』重构为『会话简报』」组件侧：
 *  - 标题/顶部按钮文案为「会话简报」；三区块齐备（结论/需要你处理/办理结果）
 *  - 业务语言结论，不渲染工具原始名与 agent 内部动作（order_query/参数校验）
 *  - 办理结果明细行带状态徽标/金额/客户；建议 chip 点击即发送
 *  - 会话标识保留（弱化展示）；空会话显示友好空态
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

/**
 * issue #8062：简报抽屉的**读面** = `chatApi.getHistory`（由 store 的 `selectSession` 调用）。
 * 只桩这一个读接口，store / 组件走真代码（同族口径：`chat-session-read-failure.test.tsx` 的
 * 「UI 读的失败读数与 store 写的失败读数同一个真值」）。
 */
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    chatApi: {
      ...(actual.chatApi ?? {}),
      getHistory: vi.fn().mockResolvedValue({ data: { data: { messages: [] } } }),
    },
  }
})

import SessionInsight from '@/components/chat/SessionInsight'
import { useChatStore } from '@/store/chat'
import type { ChatSession, ChatMessage } from '@/types'

function assistantMsg(overrides: Partial<ChatMessage>): ChatMessage {
  return { id: `m-${Math.random().toString(36).slice(2, 8)}`, role: 'assistant', content: '', ...overrides }
}

function userMsg(content: string): ChatMessage {
  return { id: `m-${Math.random().toString(36).slice(2, 8)}`, role: 'user', content }
}

/** 一个完整业务会话：查询订单(卡片+建议) + 待确认交互 + 失败操作 */
const SESSION_ID = 'sess-001'
const SESSION: ChatSession = {
  session_id: SESSION_ID,
  title: '测试会话',
  status: 'active',
  message_count: 5,
  created_at: '2026-09-01T10:00:00Z',
  updated_at: '2026-09-01T10:10:00Z',
}

function buildMessages(): ChatMessage[] {
  return [
    userMsg('查看订单 A001'),
    assistantMsg({
      tool_calls: [
        {
          name: 'order_query',
          input: { order_no: 'A001' },
          status: 'completed',
          result: { success: true },
        },
      ],
      cards: [
        {
          type: 'order',
          data: {
            order: { id: 'o1', orderNo: 'A001', status: 'shipped', totalAmount: 2340, customerName: '张三' },
          },
        },
      ],
    }),
    userMsg('把 A002 改成已发货'),
    assistantMsg({
      tool_calls: [
        {
          name: 'order_manage',
          input: { order_no: 'A002', status: 'shipped' },
          status: 'error',
          result: { success: false, suggestion: '订单 A002 不存在或已删除' },
        },
      ],
    }),
    assistantMsg({
      interactive: {
        component: 'confirm',
        title: '确认修改订单 A001 为已发货？',
        fields: [{ label: '订单', value: 'A001' }],
        confirmLabel: '确认',
      },
    }),
  ]
}

beforeEach(() => {
  const sendMessage = vi.fn().mockResolvedValue(undefined)
  useChatStore.setState({
    currentSessionId: SESSION_ID,
    sessions: [SESSION],
    messages: buildMessages(),
    sendMessage,
  } as Partial<typeof useChatStore.getState>)
})

describe('SessionInsight 会话简报', () => {
  it('抽屉标题为「会话简报」，展开三区块', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.getByText('会话简报')).toBeInTheDocument()
    expect(screen.getByText('会话结论')).toBeInTheDocument()
    expect(screen.getByText('需要你处理')).toBeInTheDocument()
    expect(screen.getByText('办理结果')).toBeInTheDocument()
  })

  it('生意管家身份区使用品牌机器人 MibaoLogo，不再出现 🤖 emoji', () => {
    const { container } = render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.getByTestId('mibao-logo')).toBeInTheDocument()
    expect(container.textContent).not.toContain('🤖')
  })

  it('会话结论为业务语言：聚合查询 + 失败原因 + 待确认提示', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.getByText('查询了 1 笔订单')).toBeInTheDocument()
    expect(screen.getByText('订单管理失败：订单 A002 不存在或已删除')).toBeInTheDocument()
    expect(screen.getByText('有 1 项操作待你确认')).toBeInTheDocument()
  })

  it('需要你处理：渲染待确认安全闸卡（insight-pending-confirm）', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    const pending = screen.getByTestId('insight-pending-confirm')
    expect(pending).toBeInTheDocument()
    expect(screen.getByText('生意管家在等你确认')).toBeInTheDocument()
    expect(screen.getByText('确认修改订单 A001 为已发货？')).toBeInTheDocument()
  })

  it('办理结果：订单明细行带状态徽标/金额/客户，点击跳订单详情', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.getByText('订单 A001')).toBeInTheDocument()
    expect(screen.getByText('已发货')).toBeInTheDocument()
    expect(screen.getByText('¥2,340.00')).toBeInTheDocument()
    expect(screen.getByText('张三')).toBeInTheDocument()
    const detailLink = screen.getByTitle('查看订单 A001 详情')
    expect(detailLink).toHaveAttribute('href', '/orders/o1')
  })

  it('不渲染机器语言：工具原始名与参数校验均不可见', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.queryByText(/order_query|order_manage/)).not.toBeInTheDocument()
    expect(screen.queryByText('参数校验')).not.toBeInTheDocument()
    expect(screen.queryByText('处理进度')).not.toBeInTheDocument()
  })

  it('会话标识保留（弱化展示），拷贝按钮存在', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.getByText(new RegExp(SESSION_ID))).toBeInTheDocument()
    expect(screen.getByTitle('复制会话标识')).toBeInTheDocument()
  })

  it('空会话 → 友好空态', () => {
    useChatStore.setState({ messages: [] } as Partial<typeof useChatStore.getState>)
    render(<SessionInsight isOpen onClose={vi.fn()} />)
    expect(screen.getByText(/向生意管家提问后/)).toBeInTheDocument()
  })

  it('isOpen=false → 抽屉收起（不可见）', () => {
    render(<SessionInsight isOpen={false} onClose={vi.fn()} />)
    expect(screen.getByTestId('session-insight-drawer')).toHaveClass('invisible')
  })

  // ── UI-019：docked 变体（/chat 工作台右侧常驻列，默认展开、可向右缩回）──

  it('variant=docked + isOpen → 渲染简报内容，无遮罩覆盖', () => {
    render(<SessionInsight isOpen onClose={vi.fn()} variant="docked" />)
    expect(screen.getByText('会话简报')).toBeInTheDocument()
    expect(screen.getByText('会话结论')).toBeInTheDocument()
    expect(screen.queryByTestId('session-insight-overlay')).not.toBeInTheDocument()
    // docked 不复用 overlay 的 translate 隐藏，而是常驻列（宽度过渡缩回）
    expect(screen.getByTestId('session-insight-drawer')).not.toHaveClass('translate-x-full')
  })

  it('variant=docked + isOpen=false → 右侧缩回（宽度为 0，内容不可见）', () => {
    render(<SessionInsight isOpen={false} onClose={vi.fn()} variant="docked" />)
    const drawer = screen.getByTestId('session-insight-drawer')
    expect(screen.queryByTestId('session-insight-overlay')).not.toBeInTheDocument()
    expect(drawer).toHaveClass('invisible')
    expect(drawer).not.toHaveClass('translate-x-full')
  })

  // ── 「历时」的当前时间来源（渲染期 Date.now() 真缺陷的回归锁）──
  // 缺陷形态：`useMemo` 里直接调 `Date.now()` 兜底 ⇒ 快照被缓存住，
  // **没有 updated_at 的会话历时会永远停在挂载那一刻**（且渲染期调 Date.now 本身不纯）。
  // 修后：当前时间来自 useNow() 的稳定外部快照（按 30s 推进），历时随时间前进。
  it('无 updated_at 的会话：历时随当前时间前进而刷新（不是挂在挂载那一刻）', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-09-01T10:00:00Z'))
      useChatStore.setState({
        sessions: [{ ...SESSION, updated_at: undefined }],
      } as Partial<typeof useChatStore.getState>)

      render(<SessionInsight isOpen onClose={vi.fn()} />)
      expect(screen.getByText('刚刚')).toBeInTheDocument()

      // 时间推进：setSystemTime 定位到「距开始 4.5 分钟」，再推过 useNow 的 30s 快照间隔
      // （advanceTimersByTime 本身也会推进 mock 的 Date）⇒ 快照落在 5.0 分钟处。
      vi.setSystemTime(new Date('2026-09-01T10:04:30Z'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })

      expect(screen.getByText('5 分钟')).toBeInTheDocument()
      expect(screen.queryByText('刚刚')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

/**
 * issue #8062：**读面失败 ≠ 会话没有记录**。
 *
 * 修前缺陷形态：`selectSession` 的 catch 只 `console.error` ⇒ `messages` 恒为 `[]`
 * ⇒ 抽屉落到「本会话还没有记录」—— 一句**事实性断言**（把「没读到」画成「没有」）。
 * 本组判据各能单独变红：
 * ① 读失败 ⇒ 常驻失败面 `session-insight-load-failed` 在场，且**不印**空态那句；
 * ② 加载中 ⇒ 只说「正在读」，也不印空态那句（三态互斥）；
 * ③ 点重试 ⇒ `getHistory` **真被重发**（不是只把失败文案抹掉），读到后失败面消失。
 *
 * 红证（改回缺陷形态 ⇒ 当场红）：把 `messagesLoadFailed` 那两支从渲染里摘掉
 * （回到「isEmpty ? 空态 : 内容」两层三元）⇒ ① 与 ② 同时红。
 */
describe('SessionInsight —— 读面失败 ≠ 空（issue #8062）', () => {
  it('① 读历史失败 ⇒ 常驻失败面 + 重试出口，且不得印「本会话还没有记录」', () => {
    useChatStore.setState({
      messages: [],
      isLoadingMessages: false,
      messagesLoadFailed: true,
    } as Partial<typeof useChatStore.getState>)

    render(<SessionInsight isOpen onClose={vi.fn()} />)

    expect(screen.getByTestId('session-insight-load-failed')).toHaveTextContent(/会话记录没读到/)
    expect(screen.getByTestId('session-insight-load-failed-retry')).toBeInTheDocument()
    // 失败不是空：那句「本会话还没有记录」此刻一个字都不该出现
    expect(screen.queryByText(/向生意管家提问后/)).toBeNull()
  })

  it('② 加载中 ⇒ 只印「正在读会话记录」，不印空态断言', () => {
    useChatStore.setState({
      messages: [],
      isLoadingMessages: true,
      messagesLoadFailed: false,
    } as Partial<typeof useChatStore.getState>)

    render(<SessionInsight isOpen onClose={vi.fn()} />)

    expect(screen.getByText('正在读会话记录…')).toBeInTheDocument()
    expect(screen.queryByText(/向生意管家提问后/)).toBeNull()
  })

  it('③ 点重试 ⇒ 真重发 getHistory（不是只抹掉失败文案），读到后转成「真为空」', async () => {
    const { chatApi } = (await import('@/lib/api')) as any
    chatApi.getHistory.mockClear()
    useChatStore.setState({
      currentSessionId: SESSION_ID,
      messages: [],
      isLoadingMessages: false,
      messagesLoadFailed: true,
    } as Partial<typeof useChatStore.getState>)

    render(<SessionInsight isOpen onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId('session-insight-load-failed-retry'))

    await waitFor(() => expect(chatApi.getHistory).toHaveBeenCalledTimes(1))
    expect(chatApi.getHistory.mock.calls[0][0]).toBe(SESSION_ID)
    // 读到之后：失败面消失、转成「真的还没有记录」的空态（互斥、不叠着说）
    await waitFor(() => expect(screen.queryByTestId('session-insight-load-failed')).toBeNull())
    expect(screen.getByTestId('session-insight-empty')).toBeInTheDocument()
  })
})
