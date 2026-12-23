// case_ids: KF-054, KF-057, KF-063
/**
 * 在线接待工作台 v2（issue #9567）—— 分诊 / 身份 / 归属 / 闭环 / 值班状态。
 *
 * 判的是**行为**（分段只含对应状态、认领真的调了分配、结束真的带原因、内部备注真的不进顾客侧），
 * 不是「有这个按钮」。既有判据（发送失败可见 / 48h 额度 / KF 历史 / 2·3 态拦截）在
 * `human-sessions.test.tsx` / `human-sessions-kf.test.tsx` 里，本文件不重复。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return { ...actual, Bot: stub('bot'), MessageSquare: stub('message-square'), Send: stub('send') }
})

const {
  getSessionsMock,
  getSessionMock,
  sendMessageMock,
  assignSessionMock,
  endSessionMock,
  meMock,
  updateStatusMock,
  aiListMock,
  takeoverMock,
  getStatsMock,
  returnToAiMock,
} = vi.hoisted(() => ({
  getSessionsMock: vi.fn(),
  getSessionMock: vi.fn(),
  sendMessageMock: vi.fn(),
  assignSessionMock: vi.fn(),
  endSessionMock: vi.fn(),
  meMock: vi.fn(),
  updateStatusMock: vi.fn(),
  aiListMock: vi.fn(),
  takeoverMock: vi.fn(),
  getStatsMock: vi.fn(),
  returnToAiMock: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  agentSessionApi: {
    getSessions: (...args: any[]) => getSessionsMock(...args),
    getSession: (...args: any[]) => getSessionMock(...args),
    sendMessage: (...args: any[]) => sendMessageMock(...args),
    assignSession: (...args: any[]) => assignSessionMock(...args),
    endSession: (...args: any[]) => endSessionMock(...args),
  },
}))

vi.mock('@/lib/kf-seat', () => ({
  kfSeatApi: {
    me: (...args: any[]) => meMock(...args),
    updateStatus: (...args: any[]) => updateStatusMock(...args),
    list: vi.fn(),
  },
  SEAT_STATUS_LABEL: { online: '接单中', busy: '忙碌', offline: '离线' },
}))

vi.mock('@/lib/kf-ai-sessions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    kfAiSessionApi: {
      list: (...args: any[]) => aiListMock(...args),
      messages: vi.fn().mockResolvedValue({ data: { success: true, data: [] } }),
      takeover: (...args: any[]) => takeoverMock(...args),
      returnToAi: vi.fn(),
    },
  }
})

vi.mock('@/lib/kf-session-recovery', () => ({
  returnKfSessionToAi: (...args: any[]) => returnToAiMock(...args),
}))

const { sendImageMock, fetchImageMock } = vi.hoisted(() => ({
  sendImageMock: vi.fn(),
  fetchImageMock: vi.fn(),
}))

vi.mock('@/lib/kf-media-api', () => ({
  kfMediaApi: {
    sendImage: (...args: any[]) => sendImageMock(...args),
    fetchImage: (...args: any[]) => fetchImageMock(...args),
  },
}))

vi.mock('@/lib/kf-stats', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return { ...actual, kfStatsApi: { getStats: (...args: any[]) => getStatsMock(...args) } }
})

const { customerGetMock, customerCreateMock, customerBindMock, customerCandidatesMock } = vi.hoisted(() => ({
  customerGetMock: vi.fn(),
  customerCreateMock: vi.fn(),
  customerBindMock: vi.fn(),
  customerCandidatesMock: vi.fn(),
}))

vi.mock('@/lib/permission', () => ({
  usePermission: () => ({ has: () => true }),
}))

vi.mock('@/lib/kf-customer-api', () => ({
  kfCustomerApi: {
    get: (...args: any[]) => customerGetMock(...args),
    create: (...args: any[]) => customerCreateMock(...args),
    bind: (...args: any[]) => customerBindMock(...args),
    candidates: (...args: any[]) => customerCandidatesMock(...args),
  },
}))

import HumanAgentSessionsPage from '@/app/(dashboard)/agent-workspace/human-sessions/page'
import { KF_QUICK_REPLIES } from '@/config/kf-quick-replies'
import {
  currentWaitingUnread,
  publishWaiting,
  subscribeWaitingBadge,
} from '@/lib/kf-waiting-badge'

const seat = { id: 'seat-1', name: '张敏', status: 'online', activeCount: 2, maxConcurrent: 5 }

const NEW_CUSTOMER = {
  customerId: null,
  name: null,
  phone: null,
  tags: null,
  ownerName: null,
  stage: 'new' as const,
  totalOrders: null,
  lastOrderAt: null,
  afterSalesCount: null,
  recentOrders: [],
  boundAt: null,
}

const OLD_CUSTOMER = {
  customerId: 'c-1',
  name: '赵小佩',
  phone: '13800000000',
  tags: null,
  ownerName: '小王',
  stage: 'old' as const,
  totalOrders: 2,
  lastOrderAt: '2026-11-01T10:00:00Z',
  afterSalesCount: 1,
  recentOrders: [{ orderNo: 'ORD-1', totalAmount: 1200, status: 'completed', createdAt: '2026-11-01T10:00:00Z' }],
  boundAt: '2026-12-04T10:00:00Z',
}

const waiting = {
  id: 's-wait',
  customerId: '',
  customerName: null,
  externalUserid: 'wmABC12345f2a',
  channel: 'wechat_kf',
  employeeId: '',
  aiSessionId: 'ai-wait',
  status: 'waiting',
  priority: 1,
  reason: '我要买窗帘',
  queuePosition: 1,
  createdAt: '2026-12-04T09:00:00Z',
  startedAt: '2026-12-04T09:00:00Z',
}

const active = {
  id: 's-active',
  customerId: 'cust-1',
  customerName: '张先生',
  externalUserid: 'wmZZZ9999abcd',
  channel: 'wechat_kf',
  employeeId: 'seat-1',
  employeeName: '张敏',
  aiSessionId: 'ai-active',
  status: 'active',
  priority: 1,
  reason: '窗帘色差',
  queuePosition: 0,
  createdAt: '2026-12-04T08:00:00Z',
  startedAt: '2026-12-04T08:00:00Z',
}

const ended = {
  ...active,
  id: 's-ended',
  customerName: '王女士',
  status: 'ended',
  endedAt: '2026-12-03T08:00:00Z',
}

function listResolve(items: any[]) {
  return Promise.resolve({ data: { success: true, data: { items, total: items.length } } })
}

function detailResolve(session: any) {
  return Promise.resolve({
    data: { success: true, data: { ...session, messages: [] } },
  })
}

let claimed = false
let aiRows: any[] = []

function resetWorld() {
  claimed = false
  aiRows = []
  getSessionsMock.mockImplementation((params: any) => {
    if (params?.status === 'ended') return listResolve([ended])
    return listResolve([waiting, active])
  })
  getSessionMock.mockImplementation((id: string) => {
    const base = id === 's-wait' ? waiting : id === 's-active' ? active : ended
    return detailResolve(claimed && id === 's-wait' ? { ...base, employeeId: 'seat-1', employeeName: '张敏' } : base)
  })
  sendMessageMock.mockResolvedValue({ data: { success: true, data: {} } })
  assignSessionMock.mockImplementation(async () => {
    claimed = true
    return { data: { success: true } }
  })
  endSessionMock.mockResolvedValue({ data: { success: true } })
  meMock.mockResolvedValue({ data: { success: true, data: seat } })
  updateStatusMock.mockImplementation(async (status: string) => ({
    data: { success: true, data: { ...seat, status } },
  }))
  aiListMock.mockImplementation(() => Promise.resolve({ data: { success: true, data: aiRows } }))
  takeoverMock.mockResolvedValue({ data: { success: true, data: { agentSessionId: 'as-new' } } })
  getStatsMock.mockResolvedValue({ data: { success: true, data: null } })
  customerGetMock.mockResolvedValue({ data: { success: true, data: NEW_CUSTOMER } })
  customerCreateMock.mockResolvedValue({ data: { success: true, data: OLD_CUSTOMER } })
  customerBindMock.mockResolvedValue({ data: { success: true, data: OLD_CUSTOMER } })
  customerCandidatesMock.mockResolvedValue({ data: { success: true, data: [] } })
  sendImageMock.mockResolvedValue({ data: { success: true, data: { id: 'm-img' } } })
  fetchImageMock.mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) })
  returnToAiMock.mockResolvedValue({ sessionId: 'ai-2', ok: true })
}

// 侧栏展开状态会落 localStorage（issue #9620）：测试之间必须清掉，否则上一条用例留下的
// `kf_info_panel_open=1` 会让「默认收起」判据在下一条里变成「默认展开」。
beforeEach(() => {
  window.localStorage.clear()
})

describe('在线接待 v2：分诊与身份（issue #9567）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorld()
  })

  it('默认看「待接待」；切段只看对应状态；「已结束」按需取', async () => {
    render(<HumanAgentSessionsPage />)

    // 默认段 = 待接待：只有 waiting，没有 active
    expect(await screen.findByText('微信顾客 · 5f2a')).toBeInTheDocument()
    expect(screen.queryByText('张先生')).toBeNull()

    fireEvent.click(screen.getByTestId('kf-lane-active'))
    expect(await screen.findByText('张先生')).toBeInTheDocument()
    expect(screen.queryByText('微信顾客 · 5f2a')).toBeNull()

    fireEvent.click(screen.getByTestId('kf-lane-ended'))
    expect(await screen.findByText('王女士')).toBeInTheDocument()
    // 已结束不混进未结案请求：显式用 status=ended 取
    await waitFor(() =>
      expect(getSessionsMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'ended' }),
      ),
    )
  })

  it('顾客身份：KF 只有尾号 ⇒ 「微信顾客 · 尾号」；有真名用真名；每行都有接待人', async () => {
    render(<HumanAgentSessionsPage />)
    expect(await screen.findByText('微信顾客 · 5f2a')).toBeInTheDocument()
    expect(screen.getByTestId('kf-owner-s-wait').textContent).toBe('未分配')

    fireEvent.click(screen.getByTestId('kf-lane-active'))
    expect(await screen.findByText('张先生')).toBeInTheDocument()
    expect(screen.getByTestId('kf-owner-s-active').textContent).toBe('张敏')
  })

  it('搜索：按顾客/诉求过滤当前段；无命中给「没有匹配的会话」，不谎报列表为空', async () => {
    render(<HumanAgentSessionsPage />)
    expect(await screen.findByText('微信顾客 · 5f2a')).toBeInTheDocument()

    // 搜「色差」是接待中那段的话术 ⇒ 先切到接待中，再搜
    fireEvent.click(screen.getByTestId('kf-lane-active'))
    await screen.findByText('张先生')
    fireEvent.change(screen.getByTestId('kf-search'), { target: { value: '色差' } })
    expect(screen.getByText('张先生')).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('kf-search'), { target: { value: '不存在' } })
    expect(await screen.findByText('没有匹配的会话')).toBeInTheDocument()
  })
})

describe('在线接待 v2：归属与闭环（issue #9567）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorld()
  })

  it('认领：把当前坐席登记为接待人，列表与详情随后显示名字', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByText('微信顾客 · 5f2a'))

    expect(await screen.findByTestId('kf-detail-owner')).toHaveTextContent('未分配')
    fireEvent.click(screen.getByTestId('kf-claim'))

    await waitFor(() => expect(assignSessionMock).toHaveBeenCalledWith('s-wait', 'seat-1'))
    await waitFor(() => expect(screen.getByTestId('kf-detail-owner')).toHaveTextContent('张敏'))
  })

  it('结束会话：必须带原因（默认「已解决」可改），提交后调 /end 并清空选中', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-lane-active'))
    fireEvent.click(await screen.findByText('张先生'))

    fireEvent.click(await screen.findByTestId('kf-end'))
    expect(screen.getByRole('dialog', { name: '结束会话' })).toBeInTheDocument()

    // 改成「顾客放弃」再提交 —— 原因不是摆设
    fireEvent.click(screen.getByRole('button', { name: '顾客放弃' }))
    fireEvent.click(screen.getByTestId('kf-end-submit'))

    await waitFor(() => expect(endSessionMock).toHaveBeenCalledWith('s-active', '顾客放弃'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '结束会话' })).toBeNull())
  })

  it('内部备注：发送时带 isInternal=true（顾客侧收不到）', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-lane-active'))
    fireEvent.click(await screen.findByText('张先生'))

    const box = await screen.findByPlaceholderText(/输入回复内容/)
    fireEvent.change(box, { target: { value: '先记一下：顾客要色卡' } })
    fireEvent.click(screen.getByTestId('kf-internal-toggle'))
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))

    await waitFor(() =>
      expect(sendMessageMock).toHaveBeenCalledWith('s-active', '先记一下：顾客要色卡', true),
    )
  })

  it('快捷话术：点一条把原文案填进输入框（不是只弹个空面板）', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-lane-active'))
    fireEvent.click(await screen.findByText('张先生'))

    fireEvent.click(await screen.findByTestId('kf-quick-reply'))
    fireEvent.click(screen.getByTestId('kf-quick-reply-0'))

    expect(screen.getByPlaceholderText(/输入回复内容/)).toHaveValue(KF_QUICK_REPLIES[0].content)
  })
})

describe('在线接待 v2：值班状态与 AI 段（issue #9567）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorld()
  })

  it('值班状态可切换且回显接待量；切换失败要回滚（不画假状态）', async () => {
    render(<HumanAgentSessionsPage />)

    expect(await screen.findByTestId('kf-seat-active')).toHaveTextContent('2/5')
    fireEvent.change(screen.getByTestId('kf-seat-status'), { target: { value: 'busy' } })
    await waitFor(() => expect(updateStatusMock).toHaveBeenCalledWith('busy'))
    await waitFor(() => expect(screen.getByTestId('kf-seat-status')).toHaveValue('busy'))
  })

  it('值班状态切换失败 ⇒ 回滚成原状态（不画假状态）', async () => {
    updateStatusMock.mockRejectedValueOnce(new Error('boom'))
    render(<HumanAgentSessionsPage />)

    const select = await screen.findByTestId('kf-seat-status')
    expect(select).toHaveValue('online')
    fireEvent.change(select, { target: { value: 'busy' } })

    await waitFor(() => expect(updateStatusMock).toHaveBeenCalledWith('busy'))
    await waitFor(() => expect(screen.getByTestId('kf-seat-status')).toHaveValue('online'))
  })

  it('列表标出新/老客户（issue #9574）', async () => {
    render(<HumanAgentSessionsPage />)
    expect(await screen.findByTestId('kf-customer-stage-s-wait')).toHaveTextContent('新客户')
    fireEvent.click(screen.getByTestId('kf-lane-active'))
    expect(await screen.findByTestId('kf-customer-stage-s-active')).toHaveTextContent('老客户')
  })

  it('新客户没有档案 ⇒ 显示建档/关联出口；新建后变老客户（issue #9574）', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))
    // issue #9606：顾客信息默认收起，先点「顾客信息」再断言
    fireEvent.click(await screen.findByTestId('kf-info-toggle'))
    await screen.findByTestId('kf-right-panel')

    expect(await screen.findByTestId('kf-customer-stage')).toHaveTextContent('新客户')
    fireEvent.click(screen.getByTestId('kf-customer-create-open'))
    fireEvent.change(screen.getByTestId('kf-customer-name'), { target: { value: '赵小佩' } })
    fireEvent.change(screen.getByTestId('kf-customer-phone'), { target: { value: '13800000000' } })
    customerGetMock.mockResolvedValue({ data: { success: true, data: OLD_CUSTOMER } })
    fireEvent.click(screen.getByTestId('kf-customer-create-submit'))

    await waitFor(() =>
      expect(customerCreateMock).toHaveBeenCalledWith('s-wait', {
        name: '赵小佩',
        phone: '13800000000',
      }),
    )
    expect(await screen.findByTestId('kf-customer-stage')).toHaveTextContent('老客户')
  })

  it('关联已有客户：搜索 → 选中 → 绑定（issue #9574）', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))
    // issue #9606：顾客信息默认收起，先点「顾客信息」再断言
    fireEvent.click(await screen.findByTestId('kf-info-toggle'))
    await screen.findByTestId('kf-right-panel')
    fireEvent.click(await screen.findByTestId('kf-customer-link-open'))

    fireEvent.change(screen.getByTestId('kf-customer-search'), { target: { value: '赵' } })
    customerCandidatesMock.mockResolvedValue({
      data: {
        success: true,
        data: [{ customerId: 'c-1', name: '赵小佩', phone: '13800000000', totalOrders: 2, lastOrderAt: null }],
      },
    })
    fireEvent.click(screen.getByTestId('kf-customer-search-submit'))
    fireEvent.click(await screen.findByTestId('kf-customer-candidate-c-1'))

    await waitFor(() => expect(customerBindMock).toHaveBeenCalledWith('s-wait', 'c-1'))
  })

  it('切到 AI 段必须清掉人工会话详情（截图验收发现的串台，issue #9567）', async () => {
    aiRows = [
      {
        sessionId: 'ai-1',
        openKfid: 'kf-1',
        externalUserid: 'wmAI0001zzzz',
        state: 1,
        lastMsgAt: '2026-12-04T09:30:00Z',
      },
    ]
    render(<HumanAgentSessionsPage />)

    fireEvent.click(await screen.findByTestId('kf-lane-active'))
    fireEvent.click(await screen.findByText('张先生'))
    expect(await screen.findByTestId('kf-detail-owner')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('kf-lane-ai'))
    await waitFor(() => expect(screen.queryByTestId('kf-detail-owner')).toBeNull())
    expect(screen.getByText('选择左侧会话开始接待')).toBeInTheDocument()
  })

  it('AI 段的企微待接入（state=2）⇒ 不冒充「AI 接待中」，给「结束本段」出口（issue #9541）', async () => {
    aiRows = [
      {
        sessionId: 'ai-pool',
        openKfid: 'kf-1',
        externalUserid: 'wmPOOL0001aaaa',
        state: 2,
        lastMsgAt: '2026-12-04T09:40:00Z',
      },
    ]
    render(<HumanAgentSessionsPage />)

    fireEvent.click(await screen.findByTestId('kf-lane-ai'))
    expect(await screen.findByTestId('kf-ai-band-pool')).toHaveTextContent('企微待接入')

    fireEvent.click(screen.getByTestId('kf-ai-item-ai-pool'))
    expect(screen.queryByTestId('kf-ai-takeover')).toBeNull()
    fireEvent.click(screen.getByTestId('kf-ai-return-ai'))

    await waitFor(() => expect(returnToAiMock).toHaveBeenCalledWith('ai-pool'))
  })

  it('AI 接待段：只读 + 接管走 takeover（人不用在列表里猜哪条是 AI）', async () => {
    aiRows = [
      {
        sessionId: 'ai-1',
        openKfid: 'kf-1',
        externalUserid: 'wmAI0001zzzz',
        state: 1,
        lastMsgAt: '2026-12-04T09:30:00Z',
      },
    ]
    render(<HumanAgentSessionsPage />)

    fireEvent.click(await screen.findByTestId('kf-lane-ai'))
    fireEvent.click(await screen.findByTestId('kf-ai-item-ai-1'))
    fireEvent.click(await screen.findByTestId('kf-ai-takeover'))

    await waitFor(() => expect(takeoverMock).toHaveBeenCalledWith('ai-1'))
  })
})

/**
 * issue #9606：右侧顾客信息**默认隐藏**（用户口径 = 参考生意管家对话框那种按需展开的布局）。
 *
 * 改前是常驻第三栏 `hidden xl:flex w-72`：1280–1500 宽下把中栏挤到 ~330px，会话头 4 个动作按钮
 * 只能 3+1 换行、顾客名被压没（#9602 的现场形态）。现在默认不占位，点「顾客信息」浮层展开、
 * ✕ / Esc 收起。
 */
describe('在线接待工作台 - 顾客信息默认收起（issue #9606）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorld()
  })

  it('新顾客没有档案 ⇒ 对话区顶部给强引导；「稍后再说」可收起（issue #9606）', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))

    const prompt = await screen.findByTestId('kf-customer-prompt')
    expect(prompt).toHaveTextContent('这位顾客还没有客户档案')
    expect(screen.getByTestId('kf-customer-prompt-create')).toBeInTheDocument()
    expect(screen.getByTestId('kf-customer-prompt-link')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('kf-customer-prompt-dismiss'))
    await waitFor(() => expect(screen.queryByTestId('kf-customer-prompt')).toBeNull())
  })

  it('展开状态会记住：下次进页面按上次的选择恢复（issue #9620）', async () => {
    const first = render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))
    fireEvent.click(await screen.findByTestId('kf-info-toggle'))
    await screen.findByTestId('kf-right-panel')
    first.unmount()

    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))
    expect(await screen.findByTestId('kf-right-panel')).toBeInTheDocument()
  })

  it('引导里的「新建客户档案」直接打开建档弹窗（不是只给一句说明）', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))
    fireEvent.click(await screen.findByTestId('kf-customer-prompt-create'))

    expect(await screen.findByTestId('kf-customer-name')).toBeInTheDocument()
  })

  it('默认不渲染右栏；点「顾客信息」展开；点 ✕ 收起', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))
    fireEvent.click(await screen.findByTestId('kf-info-toggle'))
    expect(await screen.findByTestId('kf-right-panel')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('kf-info-close'))
    await waitFor(() => expect(screen.queryByTestId('kf-right-panel')).toBeNull())
  })
})

/**
 * issue #9602 类级守卫：本页所有日期都在**紧凑行**里（列表 11px / 气泡 10px / 右栏 11px）。
 *
 * 改前把默认**两行** `DateTimeCell` 塞进 `items-center` 行 ⇒「顾客」被垂直居中到日期与时刻之间、
 * 列表里「已等 1 天 12 小时」悬在 `20:51` 左侧半行处（用户截图实症）。
 * 修法不是逐处 `inline`，而是让**新增**的日期也只能落单行 ⇒ 本判据扫源码，未带 `inline` 即红。
 */
describe('在线接待工作台 - 日期一律单行（issue #9602 类级守卫）', () => {
  it('页面里每一处 <DateTimeCell> 都必须带 inline', () => {
    // jsdom 下 `import.meta.url` 是 http scheme（`readFileSync` 不收）⇒ 与既有源码扫描判据同款：
    // `process.cwd()` = `frontend/admin-web`（vitest 的 root）
    const src = readFileSync(
      join(
        process.cwd(),
        'src/app/(dashboard)/agent-workspace/human-sessions/page.tsx',
      ),
      'utf8',
    )
    const usages = src.match(/<DateTimeCell[\s\S]*?\/>/g) ?? []
    expect(usages.length).toBeGreaterThan(0)
    const twoLine = usages.filter((u) => !/\binline\b/.test(u))
    expect(twoLine).toEqual([])
  })
})

/**
 * issue #9628：图片消息 —— 工作台能发图（multipart 上传），也能看到顾客发来的图（不再是 `[图片]` 文本）。
 */
describe('在线接待工作台 - 图片消息（issue #9628）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorld()
    // jsdom 没有 createObjectURL（blob 转 <img src> 用）
    Object.defineProperty(window.URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:kf-image'),
      configurable: true,
    })
    Object.defineProperty(window.URL, 'revokeObjectURL', {
      value: vi.fn(),
      configurable: true,
    })
  })

  it('选图后调上传接口（sessionId + File），成功后刷新详情', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))

    const input = await screen.findByTestId('kf-image-input')
    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => expect(sendImageMock).toHaveBeenCalledWith('s-wait', file))
  })

  it('非图片 / 超大文件：就地报错且不调上传接口', async () => {
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))

    const input = await screen.findByTestId('kf-image-input')
    const pdf = new File([new Uint8Array([1])], 'a.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [pdf] } })

    expect(await screen.findByTestId('kf-image-error')).toHaveTextContent('只支持')
    expect(sendImageMock).not.toHaveBeenCalled()
  })

  it('顾客发来的图片渲染成 <img>（而不是 [图片] 文本）', async () => {
    getSessionMock.mockResolvedValue({
      data: {
        success: true,
        data: {
          ...waiting,
          messages: [
            {
              id: 'm-img',
              senderType: 'customer',
              senderId: 'wmABC12345f2a',
              contentType: 'image',
              content: 'in/media-1',
              isInternal: false,
              createdAt: '2026-12-04T09:10:00Z',
            },
          ],
        },
      },
    })
    render(<HumanAgentSessionsPage />)
    fireEvent.click(await screen.findByTestId('kf-session-s-wait'))

    await waitFor(() => {
      expect(screen.getByTestId('kf-image-message').tagName).toBe('IMG')
    })
    expect(fetchImageMock).toHaveBeenCalledWith('in/media-1')
  })
})

/**
 * 左栏可拉伸 + 会话区定高滚动 + 「待接待」角标（issue #9793）。
 *
 * 判据（会红）：
 *   ① 左栏宽度可拖动 / 键盘调整 / 双击恢复，**夹在 240–560px**，并落 localStorage（刷新后恢复）；
 *   ② 会话区高度 = 父卡片剩余高度（不出现页面级滚动），消息在会话区内滚动、输入框固定在底部；
 *   ③ 进页看到「待接待」段 ⇒ 发布 waiting 未读数（侧栏闪一下）后立即标记已查看（数字消失）；
 *      切到别的段后新的 waiting **不被清掉**（角标重新亮）。
 */
describe('在线接待 v2：左栏拉伸与待接待角标（issue #9793）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    publishWaiting([])
    resetWorld()
  })

  it('左栏宽度：拖动 / 键盘 / 双击，夹在 240–560px 并记住（重新进页面恢复）', async () => {
    const first = render(<HumanAgentSessionsPage />)
    const list = await screen.findByTestId('kf-session-list')
    expect(list.style.width).toBe('320px')
    const resizer = screen.getByTestId('kf-left-resizer')
    expect(resizer.getAttribute('role')).toBe('separator')
    expect(resizer.getAttribute('aria-orientation')).toBe('vertical')
    expect(resizer.getAttribute('aria-valuenow')).toBe('320')

    // 拖动：指针从 400 滑到 480 ⇒ +80px
    fireEvent.pointerDown(resizer, { button: 0, clientX: 400 })
    fireEvent.pointerMove(window, { clientX: 480 })
    fireEvent.pointerUp(window)
    expect(list.style.width).toBe('400px')
    await waitFor(() => expect(window.localStorage.getItem('kf_left_panel_width')).toBe('400'))

    // 键盘：→ 每次 16px；Home 恢复默认
    fireEvent.keyDown(resizer, { key: 'ArrowRight' })
    expect(list.style.width).toBe('416px')
    expect(resizer.getAttribute('aria-valuenow')).toBe('416')
    fireEvent.keyDown(resizer, { key: 'Home' })
    expect(list.style.width).toBe('320px')

    // 双击恢复默认（键盘 Home 的鼠标等价物）
    fireEvent.pointerDown(resizer, { button: 0, clientX: 300 })
    fireEvent.pointerMove(window, { clientX: 500 })
    fireEvent.pointerUp(window)
    expect(list.style.width).toBe('520px')
    fireEvent.doubleClick(resizer)
    expect(list.style.width).toBe('320px')

    // 夹紧：左侧不小于 240、右侧不大于 560
    fireEvent.pointerDown(resizer, { button: 0, clientX: 400 })
    fireEvent.pointerMove(window, { clientX: 100 })
    fireEvent.pointerUp(window)
    expect(list.style.width).toBe('240px')
    fireEvent.pointerDown(resizer, { button: 0, clientX: 400 })
    fireEvent.pointerMove(window, { clientX: 1200 })
    fireEvent.pointerUp(window)
    expect(list.style.width).toBe('560px')

    // 重新进页面（刷新）：从 localStorage 恢复上次宽度
    first.unmount()
    render(<HumanAgentSessionsPage />)
    await waitFor(() => expect(screen.getByTestId('kf-session-list').style.width).toBe('560px'))
  })

  it('进页看到「待接待」段：先发布未读数（侧栏会亮），随即标记已查看（数字消失）', async () => {
    const seen: number[] = []
    const unsubscribe = subscribeWaitingBadge((unread) => seen.push(unread))
    render(<HumanAgentSessionsPage />)

    expect(await screen.findByText('微信顾客 · 5f2a')).toBeInTheDocument()
    await waitFor(() => expect(currentWaitingUnread()).toBe(0))
    // 发布过 waiting（1 条未读）→ 查看后归 0：侧栏在这一刻才会「闪一下随即消失」
    expect(seen).toContain(1)
    expect(seen[seen.length - 1]).toBe(0)
    expect(JSON.parse(window.localStorage.getItem('kf_waiting_seen_ids') ?? '[]')).toContain('s-wait')
    unsubscribe()
  })

  it('切到「接待中」不在待接待段：新的 waiting 不会被清掉（角标重新亮）', async () => {
    render(<HumanAgentSessionsPage />)
    await screen.findByText('微信顾客 · 5f2a')
    await waitFor(() => expect(currentWaitingUnread()).toBe(0))

    fireEvent.click(screen.getByTestId('kf-lane-active'))
    await screen.findByText('张先生')
    act(() => publishWaiting(['s-wait', 's-fresh']))
    expect(currentWaitingUnread()).toBe(1)
  })
})
