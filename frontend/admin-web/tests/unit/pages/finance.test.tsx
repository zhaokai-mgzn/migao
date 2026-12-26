import React from 'react';
// case_ids: FN-001, FN-002, FN-003, FN-004, FN-007, UI-055, UI-057, UI-058
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// issue #5983：「登记收支」按钮改为按 `finance:create` 显隐（`canWrite = hasPermission('finance:create')`）
// ⇒ 渲染必须带**登录态**，否则 user 为 null ⇒ 按钮恒不渲染（该页「打开登记收支弹窗」等用例会假红）。
// 默认给管理员（`permissions: ['*']`）。
const authMock = vi.hoisted(() => ({
  state: {
    user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'] as string[], roles: [] as string[] },
  },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))

// Mock API
const mockGetSummary = vi.fn()
const mockGetTransactions = vi.fn()
const mockGetReconciliation = vi.fn()
const mockCreateTransaction = vi.fn()
const mockExportReconciliation = vi.fn()
const mockConfirmReconciliationPayments = vi.fn()

vi.mock('@/lib/api', () => ({
  financeApi: {
    getSummary: (...args: any[]) => mockGetSummary(...args),
    getTransactions: (...args: any[]) => mockGetTransactions(...args),
    getReconciliation: (...args: any[]) => mockGetReconciliation(...args),
    exportReconciliation: (...args: any[]) => mockExportReconciliation(...args),
    confirmReconciliationPayments: (...args: any[]) => mockConfirmReconciliationPayments(...args),
    createTransaction: (...args: any[]) => mockCreateTransaction(...args),
  },
}))

// Mock lucide-react
vi.mock('lucide-react', async (importOriginal) => {
  // ⚠️ 必须 spread `...actual`：本 mock 是**闭合集合**（只列页面直接用到的那几个图标），
  // 而模块一旦经 `@/components/ui` 桶加载真 `EmptyState`（它自己 import `Package`），
  // 闭集就漏了它 ⇒ 报 `No "Package" export is defined on the "lucide-react" mock`
  // （与「整模块 mock `@/components/ui`」同一种病，见 issue #7007）。
  // `...actual` 在前 ⇒ 显式桩的 testid 仍然赢。
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return {
    ...actual,
    Plus: stub('plus'),
    Search: stub('search'),
    RotateCcw: stub('reset'),
    Wallet: stub('wallet'),
    ArrowDownCircle: stub('arrow-down'),
    ArrowUpCircle: stub('arrow-up'),
    TrendingUp: stub('trending'),
  }
})

// Mock types
vi.mock('@/types', () => ({
  FinanceTransactionTypeLabels: { income: '收款', refund: '退款' },
  FinancePaymentMethodLabels: {
    wechat: '微信',
    alipay: '支付宝',
    bank_transfer: '银行转账',
    cash: '现金',
    other: '其他',
  },
  FinanceTransactionStatusLabels: {
    pending: '待处理',
    success: '成功',
    failed: '失败',
  },
}))

// Mock UI components
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    // issue #7007：**先摊开真原语，再覆盖**（`...actual` 在前 ⇒ 显式 mock 仍然赢）。
    // 此前这里是**整模块** mock 且不合并真值，只列被替身的几个原语 ⇒ 页面一旦用上
    // **当时不存在的原语**（本轮加了 PageHeader / PageCard / SearchPanel）就报
    // `No "PageHeader" export is defined on the "@/components/ui" mock` ——
    // 报错离病灶很远（本轮 144 条红的根因，与页面改动对错无关）。
    // 摊开真值后，新增原语不必再逐个补 mock。口径与同目录
    // `production-remnants-paging.test.tsx` 既有写法同源。
    ...actual,
  Pagination: ({ current, total }: any) => (
    <div data-testid="pagination">第 {current} 页, 共 {total} 条</div>
  ),
  Modal: ({ open, title, children, footer }: any) =>
    open ? (
      <div data-testid="modal" role="dialog">
        <h2>{title}</h2>
        {children}
        <div data-testid="modal-footer">{footer}</div>
      </div>
    ) : null,
  Button: ({ children, onClick, ...props }: any) => <button onClick={onClick} {...props}>{children}</button>,
  Input: ({ label, value, onChange, onKeyDown, ...props }: any) => (
    <div>
      <label htmlFor={label}>{label}</label>
      <input id={label} value={value} onChange={onChange} onKeyDown={onKeyDown} {...props} />
    </div>
  ),
  Select: ({ label, options, value, onChange }: any) => (
    <div>
      <label>{label}</label>
      <select value={value} onChange={onChange}>
        {options?.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  ),
  Badge: ({ children, variant }: any) => <span data-testid="badge" data-variant={variant}>{children}</span>,
  }
})

// ── 冻结墙钟（issue #4761 第 2 条：**模块级** `currentPeriod`）────────────────
// 病根（比 #1/#3 更隐蔽）：本文件的 `currentPeriod` 是**模块级求值** —— 它在
// `import FinancePage from ...` 的**那一刻**定格；而被测页面 `src/app/(dashboard)/finance/page.tsx`
// 也有一份**同形的模块级** `CURRENT_PERIOD = getCurrentPeriod()`。两者各自在「模块加载」与
// 「模块加载」取时钟（测试侧定格于加载期、页面侧在加载期定格后**沿用到用例执行**）⇒ 只要
// **模块加载 → 断言**之间跨过午夜（或跨月首），两者就分叉必红。
// 模块级求值还把两个时刻的间隔从「一次 render」放大到「整个文件加载 + 用例执行」。
//
// 修法（要处理「模块级求值在导入时定格」这一点，**不是只改断言**）：
//   ① 用**导入期夹具** `./helpers/frozen-clock` 在**被测页面之前**冻结系统时钟
//      ⇒ 页面的模块级 `CURRENT_PERIOD` 与本文件的 `currentPeriod` 都定格在**同一冻结时刻**；
//      ⚠️ 这一步**必须**走独立模块：`import` 声明会被提升，写在文件里「先冻结后导入」不成立
//      （实测：页面仍在真实墙钟上定格，`结束日期` 读回真实今天）；
//   ② 每条用例前 `setSystemTime(FROZEN_NOW)` 复位 ⇒ 用例之间不累积漂移。
import { FROZEN_NOW } from '../helpers/frozen-clock'
import FinancePage from '@/app/(dashboard)/finance/page'

// 与页面 `getCurrentPeriod()` **同形**的本期派生（自然月 = 本月 1 号 ~ 今天）。
// 关键：它现在在**冻结之后**求值 ⇒ 与页面 `CURRENT_PERIOD` 同一时刻定格。
const fmtDate = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const currentPeriod = {
  start: fmtDate(new Date(FROZEN_NOW.getFullYear(), FROZEN_NOW.getMonth(), 1)),
  end: fmtDate(FROZEN_NOW),
}

const mockSummary = {
  totalIncome: 150,
  totalRefund: 30,
  netIncome: 120,
  incomeCount: 2,
  refundCount: 1,
  pendingReceivable: 50,
  byPaymentMethod: [{ paymentMethod: 'wechat', income: 100, refund: 30, net: 70 }],
  dailyTrend: [{ date: '2026-08-15', income: 150, refund: 30, net: 120 }],
}

const mockTxns = [
  {
    id: 't1',
    transactionNo: 'FIN-20260815-0001',
    orderNo: 'MG202600001',
    type: 'income',
    amount: 100,
    paymentMethod: 'wechat',
    status: 'success',
    operator: 'admin',
    occurredAt: '2026-08-15T10:00:00',
    remark: '订单确认收款',
  },
]

describe('FinancePage', () => {
  const user = userEvent.setup()

  beforeEach(() => {
    vi.setSystemTime(FROZEN_NOW) // 每条用例复位到同一冻结时刻（模块级 currentPeriod 已定格）
    vi.clearAllMocks()
    mockGetSummary.mockResolvedValue({ data: { data: mockSummary } })
    mockGetTransactions.mockResolvedValue({
      data: { data: { items: mockTxns, total: 1 } },
    })
    mockGetReconciliation.mockResolvedValue({
      data: { data: { items: [], total: 0 } },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('should render page title', () => {
    render(<FinancePage />)
    expect(screen.getByText('财务对账')).toBeInTheDocument()
    expect(screen.getByText(/资金流水、收支汇总与应收对账/)).toBeInTheDocument()
  })

  it('should render summary cards', async () => {
    render(<FinancePage />)
    await waitFor(() => {
      expect(mockGetSummary).toHaveBeenCalled()
    })
    expect(screen.getByText('本期收入')).toBeInTheDocument()
    expect(screen.getByText('本期退款')).toBeInTheDocument()
    expect(screen.getByText('净收入')).toBeInTheDocument()
    expect(screen.getByText('待收款')).toBeInTheDocument()
  })

  it('should render three tabs', () => {
    render(<FinancePage />)
    expect(screen.getByText('资金流水')).toBeInTheDocument()
    expect(screen.getByText('收支汇总')).toBeInTheDocument()
    expect(screen.getByText('应收对账')).toBeInTheDocument()
  })

  it('should load and display transactions', async () => {
    render(<FinancePage />)
    await waitFor(() => {
      expect(mockGetTransactions).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(screen.getByText('FIN-20260815-0001')).toBeInTheDocument()
      expect(screen.getByText('MG202600001')).toBeInTheDocument()
    })
  })

  // issue #8056：加载态 = 通用表格骨架（#8036 / #8048 已验收口径），不再是 tbody 里的裸「加载中…」+ 空白表体。
  it('加载中（资金流水）：渲染 table-skeleton，且不出现裸「加载中…」文案（#8056）', async () => {
    mockGetTransactions.mockReturnValue(new Promise(() => {}))
    render(<FinancePage />)
    expect(await screen.findByTestId('table-skeleton')).toBeInTheDocument()
    // 红证：把加载分支改回 tbody 里的裸文案 ⇒ 本条红
    expect(screen.queryByText(/加载中/)).not.toBeInTheDocument()
  })

  it('加载中（应收对账）：切页签后渲染 table-skeleton，且不出现裸「加载中…」文案（#8056）', async () => {
    mockGetReconciliation.mockReturnValue(new Promise(() => {}))
    render(<FinancePage />)
    await waitFor(() => expect(mockGetTransactions).toHaveBeenCalled())
    fireEvent.click(screen.getByText('应收对账'))
    expect(await screen.findByTestId('table-skeleton')).toBeInTheDocument()
    expect(screen.queryByText(/加载中/)).not.toBeInTheDocument()
  })

  it('should open 登记收支 modal', async () => {
    render(<FinancePage />)
    await user.click(screen.getByText('登记收支'))
    expect(screen.getByTestId('modal')).toBeInTheDocument()
    expect(screen.getByText('收支类型 *')).toBeInTheDocument()
  })

  // ── 应收对账差额语义（P2-1：少收/应退/多收 区分）──

  it('已完成+已退>0 订单差额显示「应退」而非「少收」', async () => {
    // given: 已完成订单，应收119.8 实收119.8 已退20 → 净应收差 +20（退款未核销）
    mockGetReconciliation.mockResolvedValue({
      data: { data: { items: [{
        orderId: 'o1', orderNo: '20260902507820031', customerName: '李雷',
        status: 'completed', receivableAmount: 119.8, receivedAmount: 119.8,
        refundAmount: 20, difference: 20,
      }], total: 1 } },
    })
    render(<FinancePage />)
    await user.click(screen.getByText('应收对账'))
    await waitFor(() => {
      expect(screen.getByText('应退')).toBeInTheDocument()
    })
    expect(screen.queryByText('少收')).not.toBeInTheDocument()
  })

  it('实收不足订单差额显示「少收」', async () => {
    // given: 待发货订单，应收119.8 实收0 已退0 → 差 +119.8（客户未付）
    mockGetReconciliation.mockResolvedValue({
      data: { data: { items: [{
        orderId: 'o2', orderNo: '2026090300001', customerName: '王五',
        status: 'confirmed', receivableAmount: 119.8, receivedAmount: 0,
        refundAmount: 0, difference: 119.8,
      }], total: 1 } },
    })
    render(<FinancePage />)
    await user.click(screen.getByText('应收对账'))
    await waitFor(() => {
      expect(screen.getByText('少收')).toBeInTheDocument()
    })
  })

  it('差额为 0 显示「已对平」', async () => {
    mockGetReconciliation.mockResolvedValue({
      data: { data: { items: [{
        orderId: 'o3', orderNo: '2026090300002', customerName: '赵六',
        status: 'completed', receivableAmount: 100, receivedAmount: 100,
        refundAmount: 0, difference: 0,
      }], total: 1 } },
    })
    render(<FinancePage />)
    await user.click(screen.getByText('应收对账'))
    await waitFor(() => {
      expect(screen.getByText('已对平')).toBeInTheDocument()
    })
  })

  // ── 本期默认时间范围（FN-004）：自然月 = 本月1号 ~ 今天 ──
  // 期望值 `currentPeriod` 见文件头（**模块级**，与页面同刻定格；issue #4761 第 2 条）

  it('打开页面默认填充本期（本月1号~今天）并生效查询', async () => {
    render(<FinancePage />)

    // 日期框被默认填充为本期范围
    await waitFor(() => {
      expect(screen.getByLabelText('开始日期')).toHaveValue(currentPeriod.start)
    })
    expect(screen.getByLabelText('结束日期')).toHaveValue(currentPeriod.end)
    // 三个数据源都按本期范围查询
    expect(mockGetSummary).toHaveBeenCalledWith({ startDate: currentPeriod.start, endDate: currentPeriod.end })
    expect(mockGetTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: currentPeriod.start, endDate: currentPeriod.end })
    )
    expect(mockGetReconciliation).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: currentPeriod.start, endDate: currentPeriod.end })
    )
  })

  it('重置后恢复本期（本月1号~今天）并重新查询', async () => {
    render(<FinancePage />)
    // 先修改日期框模拟用户筛选
    await user.clear(screen.getByLabelText('开始日期'))
    await user.type(screen.getByLabelText('开始日期'), '2025-01-01')
    await user.click(screen.getByText('重置'))

    expect(screen.getByLabelText('开始日期')).toHaveValue(currentPeriod.start)
    expect(screen.getByLabelText('结束日期')).toHaveValue(currentPeriod.end)
    expect(mockGetSummary).toHaveBeenLastCalledWith({ startDate: currentPeriod.start, endDate: currentPeriod.end })
  })

  // ── 登记收支「金额」的数值语义（issue #5228 缺口 2，**涉钱面**）──────────────
  //
  // ⚠️ 判据**不建在「`0.` 中间态」上**：jsdom 把 `type="number"` 的 `"0."` 归一成 `""`，
  // 真 Chromium 归一成 `"0"`（#5228 主会话真浏览器实测，两套读数**相反**）⇒ 谁在 jsdom 里拿它
  // 当判据，谁就是在拿与环境相反的读数下结论（必然假红或假绿）。这里一律用
  // `fireEvent.change` **一次给完整串**，钉的是与引擎无关的语义。

  /** 打开登记弹窗 → 给金额框一次性赋值（`null` = 保持空，不改动） */
  async function openCreateWithAmount(value: string | null) {
    render(<FinancePage />)
    await user.click(screen.getByText('登记收支'))
    const amount = screen.getByPlaceholderText('0.00') as HTMLInputElement
    if (value !== null) fireEvent.change(amount, { target: { value } })
    return amount
  }

  it('金额完整串 `0.5` ⇒ 原值提交 amount: 0.5（涉钱面：不取整、不被当空）', async () => {
    mockCreateTransaction.mockResolvedValue({ data: { data: {} } })
    await openCreateWithAmount('0.5')
    await user.click(screen.getByText('提交'))

    await waitFor(() => expect(mockCreateTransaction).toHaveBeenCalledTimes(1))
    expect(mockCreateTransaction.mock.calls[0][0]).toMatchObject({ amount: 0.5, type: 'income' })
  })

  it('金额留空 ⇒ 显式拒绝、**一个请求都不发**（空不是 0）', async () => {
    const amount = await openCreateWithAmount(null)
    expect(amount.value).toBe('')
    const { toast } = await import('sonner')
    const errSpy = vi.spyOn(toast, 'error')
    await user.click(screen.getByText('提交'))

    await waitFor(() => expect(errSpy).toHaveBeenCalledWith('请输入正确的金额'))
    expect(mockCreateTransaction).not.toHaveBeenCalled()
  })

  it('空态分流（issue #8040）：资金流水真为空 ⇒ 说清从哪来；筛了条件 ⇒ 说清换个条件', async () => {
    mockGetTransactions.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
    render(<FinancePage />)

    // ① 真为空：说清流水记什么（不再是裸「暂无资金流水」）
    const trulyEmpty = await screen.findByText(/这个时间范围里还没有资金流水/)
    expect(trulyEmpty.textContent).toContain('收款、退款、费用支出')

    // ② 筛了关键词仍为空：改口说「换个条件」（两个「查询」都在：区间一个、筛选一个 ⇒ 点后一个）
    await user.type(screen.getByPlaceholderText('流水号 / 订单号'), 'FIN-NOT-EXIST')
    await user.click(screen.getAllByRole('button', { name: '查询' })[1])
    await waitFor(() =>
      expect(mockGetTransactions).toHaveBeenLastCalledWith(
        expect.objectContaining({ keyword: 'FIN-NOT-EXIST' }),
      ),
    )
    expect(await screen.findByText(/这个时间范围里没有符合条件的流水/)).toBeInTheDocument()
  })

  it('空态分流（issue #8040）：收支汇总两张表各自说清「为什么空」', async () => {
    mockGetSummary.mockResolvedValue({
      data: { data: { ...mockSummary, byPaymentMethod: [], dailyTrend: [] } },
    })
    render(<FinancePage />)
    await user.click(screen.getByRole('button', { name: '收支汇总' }))

    expect(await screen.findByText(/这个时间范围里还没有收付款/)).toBeInTheDocument()
    expect(screen.getByText(/这个时间范围里没有收支/)).toBeInTheDocument()
    expect(screen.queryByText('暂无数据')).toBeNull()
  })

  it('失败 ≠ 空（issue #8049）：收支汇总读失败 ⇒ 两张表改口「没读到」，失败锚**同屏**', async () => {
    mockGetSummary.mockRejectedValue(new Error('500'))
    render(<FinancePage />)
    await user.click(screen.getByRole('button', { name: '收支汇总' }))

    // 同屏：常驻失败锚（同一次读面的出口）在，且**两张表**都改口（改前它们照旧印「没有收付款/没有收支」）
    expect(await screen.findByTestId('finance-summary-load-error')).toBeInTheDocument()
    expect(screen.getAllByText('收支汇总没读到 —— 见上方失败提示')).toHaveLength(2)
    // 红证：把空态分支里的 `summaryError` 判断删掉 ⇒ 下面两条立刻红（故障被画成「没有」）
    expect(screen.queryByText(/这个时间范围里还没有收付款/)).toBeNull()
    expect(screen.queryByText(/这个时间范围里没有收支/)).toBeNull()
  })

  it('空态分流（issue #8040）：应收对账 —— 「仅看异常」下的空不是「没有可对账的订单」', async () => {
    mockGetReconciliation.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
    render(<FinancePage />)
    await user.click(screen.getByRole('button', { name: '应收对账' }))

    expect(await screen.findByText(/这个时间范围里没有可对账的订单/)).toBeInTheDocument()

    // 勾「仅看异常」⇒ 空的原因换了：是「没有异常」，不是「没有可对账的订单」
    fireEvent.click(screen.getByLabelText(/仅看异常/))
    expect(await screen.findByText(/当前没有差额异常的订单/)).toBeInTheDocument()
    expect(screen.queryByText(/这个时间范围里没有可对账的订单/)).toBeNull()
  })

  it('#10465 应收对账筛选（制单人/收款方式）+ 导出按当前生效条件，仅看异常不影响导出', async () => {
    mockGetReconciliation.mockResolvedValue({
      data: {
        data: {
          items: [{
            orderId: 'o1', orderNo: 'MG-001', createdByName: '蒋雪云', customerName: '张先生',
            status: 'pending', paymentMethod: 'bank_transfer', paymentMethodRemark: '郑州银行',
            receivableAmount: 100, receivedAmount: 100, refundAmount: 0, difference: 0,
            createdAt: '2026-08-15T10:00:00',
          }],
          total: 1,
        },
      },
    })
    mockExportReconciliation.mockResolvedValue({ data: new Blob(['x']) })
    const createUrl = vi.fn(() => 'blob:x')
    const revokeUrl = vi.fn()
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, value: createUrl })
    Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: revokeUrl })

    render(<FinancePage />)
    await user.click(screen.getByRole('button', { name: '应收对账' }))
    expect(await screen.findByText('MG-001')).toBeInTheDocument()
    expect(screen.getByText('蒋雪云')).toBeInTheDocument()
    expect(screen.getByText('银行转账（郑州银行）')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('制单人'), { target: { value: ' 蒋雪云 ' } })
    const methodSelect = screen.getByText('收款方式', { selector: 'label' }).parentElement!.querySelector('select')!
    fireEvent.change(methodSelect, { target: { value: 'bank_transfer' } })
    fireEvent.click(screen.getAllByRole('button', { name: '查询' }).at(-1)!)
    await waitFor(() => expect(mockGetReconciliation).toHaveBeenLastCalledWith(expect.objectContaining({
      creator: '蒋雪云', paymentMethod: 'bank_transfer',
    })))

    fireEvent.click(screen.getByTestId('finance-reconciliation-export'))
    await waitFor(() => expect(mockExportReconciliation).toHaveBeenCalledWith({
      startDate: currentPeriod.start,
      endDate: currentPeriod.end,
      keyword: undefined,
      creator: '蒋雪云',
      paymentMethod: 'bank_transfer',
    }))
    expect(createUrl).toHaveBeenCalled()
  })

  it('#10465 对账后批量确认收款：只勾待付款单，确认调用批量接口并刷新', async () => {
    const items = [
      {
        orderId: 'o1', orderNo: 'MG-PENDING', status: 'pending', customerName: '张',
        receivableAmount: 100, receivedAmount: 100, refundAmount: 0, difference: 0,
        paymentMethod: 'wechat', createdAt: '2026-08-15T10:00:00',
      },
      {
        orderId: 'o2', orderNo: 'MG-CONFIRMED', status: 'confirmed', customerName: '李',
        receivableAmount: 200, receivedAmount: 200, refundAmount: 0, difference: 0,
        paymentMethod: 'cash', createdAt: '2026-08-15T11:00:00',
      },
    ]
    mockGetReconciliation.mockResolvedValue({ data: { data: { items, total: 2 } } })
    mockConfirmReconciliationPayments.mockResolvedValue({
      data: { data: { successCount: 1, failedCount: 0, failures: [] } },
    })

    render(<FinancePage />)
    await user.click(screen.getByRole('button', { name: '应收对账' }))
    expect(await screen.findByText('MG-PENDING')).toBeInTheDocument()
    // 非待付款单没有勾选框
    expect(screen.queryByLabelText('选择订单 MG-CONFIRMED')).toBeNull()
    fireEvent.click(screen.getByLabelText('选择订单 MG-PENDING'))
    const confirmBtn = screen.getByTestId('finance-reconciliation-confirm')
    expect(confirmBtn).toHaveTextContent('批量确认收款（1）')
    fireEvent.click(confirmBtn)
    expect(await screen.findByTestId('modal')).toHaveTextContent('将把选中的')
    fireEvent.click(screen.getByRole('button', { name: '确认收款（1 单）' }))
    await waitFor(() => expect(mockConfirmReconciliationPayments).toHaveBeenCalledWith(['o1']))
    await waitFor(() => expect(mockGetReconciliation).toHaveBeenCalledTimes(2))
  })

  it('金额 `0` ⇒ 显式拒绝（不是静默按 0 提交、也不是被当空吞掉）', async () => {
    await openCreateWithAmount('0')

    // issue #8004 起这条缺陷**提前一层**被拦住：涉钱格非法 ⇒ 框下当场出具名话术 + 「提交」禁用，
    // 不再等到点下按钮才 toast（旧的 toast 分支仍在 `handleCreate` 里作为第二道闸）。
    expect(screen.getByTestId('finance-form-amount-error')).toHaveTextContent('金额不能小于 0.01')
    expect(screen.getByText('提交')).toBeDisabled()
    await user.click(screen.getByText('提交'))
    expect(mockCreateTransaction).not.toHaveBeenCalled()
  })
})

describe('F-03 流水备注不截断（issue #10335）', () => {
  beforeEach(() => {
    vi.setSystemTime(FROZEN_NOW)
    vi.clearAllMocks()
    mockGetSummary.mockResolvedValue({ data: { data: mockSummary } })
    mockGetTransactions.mockResolvedValue({
      data: { data: { items: [{ ...mockTxns[0], remark: '订单作废退款：测试环境 #10175 计件单位验收数据清理（完整备注，不省略）' }], total: 1 } },
    })
    mockGetReconciliation.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('长备注完整留在格内并允许换行（无 truncate）', async () => {
    render(<FinancePage />)
    const cell = await screen.findByText(/订单作废退款：测试环境 #10175/)
    expect(cell.className).not.toMatch(/\btruncate\b/)
    expect(cell.className).toMatch(/whitespace-normal/)
  })
})
