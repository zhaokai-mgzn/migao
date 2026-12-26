// case_ids: UI-003, UI-004, DA-005, DA-006, DA-007
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'

// Mock request (for /api/admin/orders/statistics)
const mockRequestGet = vi.fn()
vi.mock('@/lib/request', () => ({
  default: { get: (...args: any[]) => mockRequestGet(...args) },
}))

// Mock useAuthStore
const mockUseAuthStore = vi.fn()
vi.mock('@/store/auth', () => ({
  useAuthStore: (...args: any[]) => mockUseAuthStore(...args),
}))

// Mock dashboard API
const mockGetStats = vi.fn()
const mockGetOrderTrend = vi.fn()
const mockGetRecentOrders = vi.fn()
const mockGetProductRanking = vi.fn()
// issue #5792 第二阶段：订单状态分布（端点此前未被任何页面调用）
const mockGetOrderStatus = vi.fn()
// 智能每日经营简报（issue #3468）：企业开关接口（默认关闭）
const mockBriefingGetConfig = vi.fn()

vi.mock('@/lib/api', () => ({
  dashboardApi: {
    getStats: (...args: any[]) => mockGetStats(...args),
    getOrderTrend: (...args: any[]) => mockGetOrderTrend(...args),
    getRecentOrders: (...args: any[]) => mockGetRecentOrders(...args),
    getProductRanking: (...args: any[]) => mockGetProductRanking(...args),
    getOrderStatusDistribution: (...args: any[]) => mockGetOrderStatus(...args),
  },
  briefingApi: {
    getConfig: (...args: any[]) => mockBriefingGetConfig(...args),
  },
}))

// Mock next/link
// issue #8852：经营报表页把原报表中心内容嵌进「经营分析」段。dashboard 用例只测看板块
// （报表五卡的行为判据在 BusinessReportsSection.test.tsx / business-reports-page.test.tsx），此处桩掉整段。
vi.mock('@/components/reports/BusinessReportsSection', () => ({ default: () => null }))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

import DashboardPage from '@/app/(dashboard)/dashboard/page'
import { OrderStatusLabels } from '@/types'

function mockApiSuccess() {
  mockGetStats.mockResolvedValue({
    data: {
      data: {
        todayOrders: 10,
        todayOrdersChange: 25.5,
        todaySales: 39800,
        todaySalesChange: -12.3,
        monthRevenue: 5000000,
        monthRevenueChange: 15.8,
        // #1396: lowStockItems 从 stats 获取，不再调 low-stock-by-color
        lowStockItems: 2,
        // #2886: 待发货/含加工计数由 stats 聚合返回（替代 2 个重复计数接口）
        pendingShipOrders: 8,
        pendingPaymentOrders: 6,
        overdueTickets: 4,
        processingPendingOrders: 3,
      },
    },
  })
  mockGetOrderTrend.mockResolvedValue({
    data: { data: [{ date: '2026-06-11', orders: 5, amount: 200 }, { date: '2026-06-10', orders: 3, amount: 100 }] },
  })
  mockGetRecentOrders.mockResolvedValue({
    data: {
      data: [
        { id: '1', orderNo: 'ORD-001', customerName: '张三', totalAmount: 398, status: 'confirmed', createdAt: '2026-06-11T08:00:00Z' },
        { id: '2', orderNo: 'ORD-002', customerName: '李四', totalAmount: 650, status: 'shipped', createdAt: '2026-06-10T10:00:00Z' },
      ],
    },
  })
  mockGetProductRanking.mockResolvedValue({
    data: {
      data: [
        { rank: 1, productId: 'p1', productName: '2699色卡', salesQty: 30, qtyDisplay: '30', salesAmount: 12000, amountDisplay: '1.2w', dailyChange: 15.5 },
        { rank: 2, productId: 'p2', productName: '窗帘轨道', salesQty: 20, qtyDisplay: '20', salesAmount: 8000, amountDisplay: '8000', dailyChange: -5.2 },
      ],
    },
  })
  mockGetOrderStatus.mockResolvedValue({
    data: {
      data: [
        { status: 'pending_payment', label: '待支付', count: 3, color: '#f59e0b' },
        { status: 'pending_shipment', label: '待发货', count: 4, color: '#48618f' },
      ],
    },
  })
  // #2886: 待发货/含加工计数已由 stats 聚合返回，不再命中独立计数端点
  mockRequestGet.mockImplementation((url: string) => {
    if (url.startsWith('/api/admin/products/low-stock-by-color')) {
      return Promise.resolve({
        data: {
          data: [
            { skuId: 's1', productName: '2699色卡', color: '米白', stock: 50 },
            { skuId: 's2', productName: '窗帘轨道', color: '咖啡', stock: 30 },
          ],
        },
      })
    }
    return Promise.resolve({ data: { data: 0 } })
  })
  // 智能每日经营简报（issue #3468）：默认关闭（不渲染简报卡，不影响看板主体）
  mockBriefingGetConfig.mockResolvedValue({
    data: { data: { enabled: false, generateTime: '06:00' } },
  })
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 🔴 issue #6715：`clearAllMocks` **不清实现**（只清调用记录）⇒ 上一用例里改红的
    // `mockRejectedValue` 会**渗到下一个用例**（实测在同一文件里踩过两次）。
    // 逐个 `mockReset()` 再 `mockApiSuccess()`，让每个用例都从「全成功」的原状出发。
    for (const fn of [mockGetStats, mockGetOrderTrend, mockGetRecentOrders, mockGetProductRanking, mockGetOrderStatus]) {
      fn.mockReset()
    }
    mockUseAuthStore.mockReturnValue({})
    mockApiSuccess()
  })

  // ── 基础渲染 ──

  it('should render page heading', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('经营报表')).toBeInTheDocument()
    })
  })

  it('F10 数据更新时间：**一处、完整格式、可见**且紧邻刷新按钮（issue #5792 / #10566）', async () => {
    render(<DashboardPage />)
    // 🔴 原判据是「两处（页头 + 销售额卡）逐字相等」—— issue #8852 合并成一页后，新鲜度只保留
    // 一处（同页两处时间戳会让商家以为两张图各有一个更新时间）⇒ 判据为「恰好一处 + 完整格式」。
    // issue #10566 F10：该处必须**可见**（PageHeader 副标题被 sr-only 隐藏，2026-12-20 裁定），
    // 并放在刷新按钮旁（同一动作区）。
    await waitFor(() => {
      const els = screen.getAllByText(/数据更新时间：/)
      expect(els).toHaveLength(1)
      // `formatFullDateTime` 输出 `YYYY年M月D日 HH:mm`；不是 `.slice(11, 19)` 的下标碎片（#5792 红证）
      expect(els[0].textContent ?? '').toMatch(/数据更新时间：\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/)
      // 可见：不得落在 sr-only（PageHeader 视觉隐藏的标题/副标题）里
      expect(els[0].closest('.sr-only')).toBeNull()
      expect(els[0].getAttribute('data-testid')).toBe('dashboard-freshness')
      // 紧邻刷新按钮：同一动作区（同一父容器）
      const refresh = screen.getByRole('button', { name: /刷新/ })
      expect(refresh.parentElement?.contains(els[0])).toBe(true)
    })
  })

  it('F10 加载中：新鲜度如实显示「加载中…」，不印本次尝试时刻', () => {
    const hold = () => new Promise(() => {})
    for (const fn of [mockGetStats, mockGetOrderTrend, mockGetRecentOrders, mockGetProductRanking, mockGetOrderStatus]) {
      fn.mockReturnValue(hold())
    }
    render(<DashboardPage />)
    const freshness = screen.getByTestId('dashboard-freshness')
    expect(freshness.textContent).toBe('数据更新时间：加载中…')
    expect(freshness.textContent).not.toMatch(/\d{4}年/)
    // 与失败/正常态同源的可读性口径（F9）
    expect(freshness.className).toContain('text-neutral-600')
  })

  it('F10 全挂：新鲜度如实显示「本次未能取到数据」，不把尝试时刻印成新鲜度', async () => {
    mockAllDashboardReadsFail()
    render(<DashboardPage />)
    const freshness = screen.getByTestId('dashboard-freshness')
    await waitFor(() => {
      expect(freshness.textContent).toBe('数据更新时间：—（本次未能取到数据）')
    })
    expect(freshness.textContent).not.toMatch(/\d{4}年/)
    // 不得落回 sr-only（那等于把失败信号也藏了）
    expect(freshness.closest('.sr-only')).toBeNull()
  })

  // ── 生意管家「今日经营」合并卡（issue #8114：速览条 + 简报卡 → 一张卡） ──

  it('洞察条置于经营看板顶部，渲染一句话经营解读（订单/环比/加工/库存串联）', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      // issue #8114：两块 AI 内容合并成「生意管家 · 今日经营」一张卡
      expect(screen.getByText(/生意管家 · 今日经营/)).toBeInTheDocument()
      // 一句话解读：主句（订单+销售额）
      expect(screen.getByText(/今日订单 10 单、销售额 ¥3\.98万/)).toBeInTheDocument()
      // 环比句（订单+销售额）
      expect(screen.getByText(/较昨日订单 \+25\.5%、销售额 -12\.3%/)).toBeInTheDocument()
      // 提醒句（含加工占比带分母 + 低库存）—— issue #10566 F4
      expect(screen.getByText(/待发货 8 单中 3 单含加工（38%）/)).toBeInTheDocument()
      expect(screen.queryByText(/含加工订单占/)).not.toBeInTheDocument()
      expect(screen.getByText(/2 款商品库存偏低/)).toBeInTheDocument()
    })
    // 顶部定位：合并卡先于「待处理」区块
    const card = screen.getByTestId('daily-business-card')
    const pending = screen.getByText('待处理')
    expect(card.compareDocumentPosition(pending) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('洞察句数字全部来自 API 返回值（无硬编码假数据）', async () => {
    // 改 stats → 洞察句随之变化
    mockGetStats.mockResolvedValue({
      data: {
        data: {
          todayOrders: 6,
          todaySales: 9000,
          todayOrdersChange: 8.8,
          todaySalesChange: 2.1,
          monthRevenue: 5000000,
          monthRevenueChange: 15.8,
          lowStockItems: 1,
        },
      },
    })
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText(/今日订单 6 单、销售额 ¥9,000/)).toBeInTheDocument()
      expect(screen.getByText(/较昨日订单 \+8\.8%、销售额 \+2\.1%/)).toBeInTheDocument()
      expect(screen.getByText(/1 款商品库存偏低/)).toBeInTheDocument()
    })
  })

  // ── 经营数据 ──

  it('should render business stats section (3 cards)', async () => {
    // 用户 2026-11-09 钉钉：「经营报表页面：把『经营数据』里的『客单价』去掉」
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('经营数据')).toBeInTheDocument()
      expect(screen.getByText('今日订单数')).toBeInTheDocument()
      expect(screen.getByText('今日销售额')).toBeInTheDocument()
      expect(screen.getByText('本月销售额')).toBeInTheDocument()
      // 负控：客单价卡与派生读数一起退场（不是只藏标题）
      expect(screen.queryByText('客单价')).toBeNull()
      expect(screen.queryByTestId('stats-card-avg-order-value')).toBeNull()
    })
  })

  it('经营数据徽章文案口径统一：较昨日/较上月，带符号百分比', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      // 今日订单数：较昨日 +25.5%（正数带加号）
      expect(screen.getByText(/较昨日 \+25\.5%/)).toBeInTheDocument()
      // 今日销售额：较昨日 -12.3%（负数带负号）
      expect(screen.getByText(/较昨日 -12\.3%/)).toBeInTheDocument()
      // 本月销售额：较上月 +15.8% — 不再拼接「较昨天 X 较上月」
      expect(screen.getByText(/较上月 \+15\.8%/)).toBeInTheDocument()
      expect(screen.queryByText(/较昨天/)).not.toBeInTheDocument()
    })
  })

  it('涨跌语义色：上涨=绿色（好事）、下跌=红色（需关注）', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('今日订单数')).toBeInTheDocument()
    })
    // 今日订单数：+25.5% 上涨 → emerald（绿）
    const upBadge = screen.getByText(/较昨日 \+25\.5%/).closest('span')!
    expect(upBadge.className).toContain('bg-emerald-50')
    expect(upBadge.className).toContain('text-emerald-600')
    // 今日销售额：-12.3% 下跌 → red（红）
    const downBadge = screen.getByText(/较昨日 -12\.3%/).closest('span')!
    expect(downBadge.className).toContain('bg-red-50')
    expect(downBadge.className).toContain('text-red-600')
  })

  it('should display stats values after loading', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const orderElements = screen.getAllByText('今日订单数')
      expect(orderElements.length).toBeGreaterThanOrEqual(1)
      const currencyElements = screen.getAllByText(/¥[\d.]+万/)
      expect(currencyElements.length).toBeGreaterThanOrEqual(1)
    })
  })

  // ── 待处理 ──

  it('should render pending section', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('待处理')).toBeInTheDocument()
      expect(screen.getByText('待发货订单')).toBeInTheDocument()
      // issue #5881：文案由「含加工待发货订单」缩为「含加工待发货」（8 字 → 6 字），
      // 让 5 张卡在同排里都不换行 —— 详见下方 #5881 版式判据的推导。
      expect(screen.getByText('含加工待发货')).toBeInTheDocument()
      expect(screen.getByText('待补库存商品')).toBeInTheDocument()
    })
  })

  it('#2886 stats 单波并发返回全部数据：待发货/含加工计数复用 stats 字段，不再请求重复计数接口', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      // 待发货/含加工计数改由 stats.pendingShipOrders / processingPendingOrders 提供
      expect(mockRequestGet).not.toHaveBeenCalledWith('/api/admin/dashboard/pending-shipment-count')
      expect(mockRequestGet).not.toHaveBeenCalledWith('/api/admin/dashboard/processing-shipment-count')
      // #1396: lowStockItems 从 stats.lowStockItems 获取，不再调 low-stock-by-color
      expect(mockRequestGet).not.toHaveBeenCalledWith(
        '/api/admin/products/low-stock-by-color',
        expect.anything(),
      )
    })
    // 商品排行与 stats 同一波并发（不再串行等待）
    expect(mockGetProductRanking).toHaveBeenCalled()
  })

  it('should display pending shipment counts', async () => {
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      // 待发货订单 = 8 — 定位到 "待发货订单" 标题后的 count 节点
      const card1 = container.querySelector('p:has(+ p)') // 不够精确
      // 改用更直接的：找到所有 PendingCard 容器，断言 count 数字
      // PendingCard 渲染：<p className="text-xs">title</p><p className="text-xl">count</p>
      const allTitles = Array.from(container.querySelectorAll('p.text-xs'))
      const findCount = (title: string) => {
        const titleEl = allTitles.find((el) => el.textContent === title)
        return titleEl?.nextElementSibling?.textContent
      }
      // fmtNum 不会改小数字（< 1000 直接返回原值），所以 '8' / '3' / '2'
      expect(findCount('待发货订单')).toContain('8')
      expect(findCount('含加工待发货')).toContain('3')
      expect(findCount('待补库存商品')).toContain('2')
    })
  })

  // ── 待处理卡片版式（issue #5881）──
  //
  // 现象（用户 2026-10-01 截图）：第 3 张卡比同行四张**高出一截**，突兀不一致。
  // 根因（代码级）：容器是 `grid`，而 **grid 项是外层 `<Link>`**（默认 stretch ⇒ **外框**等高），
  // 卡片本体 `PendingCard` 却没有 `h-full` ⇒ **卡片高度 = 自身内容高度**，
  // 标题换了两行的第 3 张自己长出来，其余四张短一截。
  //
  // 为什么判**形态**而不是高度：jsdom 没有布局引擎（`getBoundingClientRect()` / `offsetHeight` 恒 0），
  // 在这里断言高度只会得到一份永远为 0 的假读数（= 空断言）⇒ 钉住「产生该现象的三条形态」，
  // 像素读数交由真浏览器截图复核（`migao-dev-flow` §15.7）。
  //
  // 红证（修复前实测：下面三条**全红**）：标题「含加工待发货订单」= 8 字（> 上限 6）；
  // 卡片根节点无 `h-full`；标题无 `truncate`。
  it('#5881 待处理卡片：卡片等高（h-full）+ 标题单行截断 + 标题 ≤ 6 字', async () => {
    const { container } = render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('待处理')).toBeInTheDocument())

    const cards = Array.from(container.querySelectorAll('[data-testid="pending-card"]'))
    // fail-closed：卡片数变了 ⇒ 下面的循环可能在空集 / 子集上假绿
    expect(cards.length, '待处理卡片数与判据假设不符 ⇒ 请同步本判据').toBe(5)

    for (const card of cards) {
      const titleEl = card.querySelector('[data-testid="pending-card-title"]') as HTMLElement
      expect(titleEl, '卡片缺标题节点（选择器漂移 ⇒ 本判据会空跑）').toBeTruthy()
      const text = titleEl.textContent || ''
      // ① 等高：外层 grid 项的等高必须**传导到卡片本体**，否则标题换行的那张会自己长出来
      expect(card.className, `卡片「${text}」缺 h-full ⇒ 标题换行时会比同行高出一截`).toContain('h-full')
      // ② 单行：不允许靠换行撑高；超长截断 + `title` 保证 hover 仍读得到全名
      expect(titleEl.className, `卡片「${text}」标题未单行截断（缺 truncate）`).toContain('truncate')
      expect(titleEl.getAttribute('title'), `卡片「${text}」标题缺 title ⇒ 截断后读不到全名`).toBe(text)
      // ③ 长度上限（**类级**固化）：1440 视口下 5 卡每张约 200px，图标块 40 + 间隙 / 箭头 /
      //    内边距 ≈ 116px ⇒ 留给标题约 84px ≈ 7 个 12px 汉字；留 1 字余量 ⇒ 上限 6。
      //    这条让**下一个长标签**在这里当场红，而不是等看板上再长出一截。
      expect(
        text.length,
        `卡片「${text}」标题 ${text.length} 字 > 上限 6 ⇒ 会把该卡撑高换行（改短或调版式，别只加断言）`,
      ).toBeLessThanOrEqual(6)
    }
  })

  // ── 子集语义（issue #8026 / issue #10566 F19）──
  //
  // 现象：「待处理」里「待发货订单」与「含加工待发货」是**严格子集**关系
  // （后者 = 前者 ∧ 含加工项）。2026-10-24 / 2026-10-28 两轮冒烟数据里两者都是 49
  // （那批待发货单**全部**含加工）⇒ 并排两张卡被读成 `49 + 49 = 98`，多算 49 单。
  //
  // 修法：#8026 先在数字下加副标题「其中」；#10566 F19 认定「其中」悬空（读成「40 其中」）⇒
  // 改成自解释的「待发货 8 单中 3 单含加工」；不动标题（#5881 的 ≤6 字版式判据）、
  // **不动计数口径与下钻链接**（`docs/design/dashboard-refactor-stage2.md` §1 的裁定）。
  it('#8026 / #10566 F19 「含加工待发货」卡副标题自解释（待发货 8 单中 3 单含加工），计数与 href 逐字不变', async () => {
    const { container } = render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('待处理')).toBeInTheDocument())

    // 定位卡：标题文本 → 所属卡本体 / 外层下钻 `<a>`
    const titleEl = Array.from(container.querySelectorAll('p.text-xs')).find(
      (el) => el.textContent === '含加工待发货',
    ) as HTMLElement | undefined
    expect(titleEl, '找不到「含加工待发货」卡的标题（选择器漂移 ⇒ 本判据会空跑）').toBeTruthy()
    const card = titleEl!.closest('[data-testid="pending-card"]') as HTMLElement | null
    const link = titleEl!.closest('a') as HTMLAnchorElement | null
    expect(card, '「含加工待发货」卡缺 pending-card 容器').toBeTruthy()
    expect(link, '「含加工待发货」卡不在下钻 `<a>` 里').toBeTruthy()

    // ① 子集语义：副标题必须自解释 —— 写清分母（待发货）与分子（含加工），不能只写悬空的「其中」
    const noteEl = within(card!).queryByTestId('pending-card-note')
    expect(noteEl, '卡内没有副标题 ⇒ 两张卡仍被读成 49 + 49 = 98').toBeTruthy()
    expect(noteEl!.textContent).toBe('待发货 8 单中 3 单含加工')
    expect(noteEl!.textContent).not.toBe('其中')

    // ② 负控：计数与下钻链接**逐字不变**（夹具 stats.processingPendingOrders = 3）
    const countEl = titleEl!.nextElementSibling as HTMLElement | null
    expect(countEl?.textContent, '计数口径被动了（#8026 明令不动）').toBe('3')
    expect(link!.getAttribute('href'), '下钻链接被动了（端点契约，一字不改）').toBe(
      '/orders?category=含加工订单&status=待发货',
    )
  })

  it('#10566 F19 负控：stats 读不到（计数为 —）⇒ 副标题退回「待发货中含加工」，不拼出「— 单」假读数', async () => {
    mockGetStats.mockRejectedValue(new Error('Network error'))
    const { container } = render(<DashboardPage />)
    await screen.findByTestId('dashboard-load-failed')
    const titleEl = Array.from(container.querySelectorAll('p.text-xs')).find(
      (el) => el.textContent === '含加工待发货',
    ) as HTMLElement | undefined
    expect(titleEl).toBeTruthy()
    const card = titleEl!.closest('[data-testid="pending-card"]') as HTMLElement
    const noteEl = within(card).getByTestId('pending-card-note')
    expect(noteEl.textContent).toBe('待发货中含加工')
    expect(noteEl.textContent).not.toContain('—')
  })

  // ── 趋势图 ──

  it('should render order trend section', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('订单趋势')).toBeInTheDocument()
      expect(screen.getByText('销售额数据')).toBeInTheDocument()
    })
  })

  it('should render trend period toggle buttons', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('近7天')).toBeInTheDocument()
      expect(screen.getByText('近30天')).toBeInTheDocument()
    })
  })

  it('SVG viewBox height should be ≥ 230 for date label space (A1 fix)', async () => {
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      const trendSvg = container.querySelector('svg[viewBox]')
      expect(trendSvg).toBeTruthy()
      const viewBox = trendSvg!.getAttribute('viewBox') || ''
      const parts = viewBox.split(' ')
      const height = parseInt(parts[3] || '0', 10)
      expect(height).toBeGreaterThanOrEqual(230)
    })
  })

  it('SVG should not use preserveAspectRatio="none" (A3 fix)', async () => {
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      const trendSvg = container.querySelector('svg[viewBox]')
      expect(trendSvg).toBeTruthy()
      const preserveAspectRatio = trendSvg!.getAttribute('preserveAspectRatio')
      expect(preserveAspectRatio).not.toBe('none')
    })
  })

  it('date labels should exist with proper y-coordinate above data baseline', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const textElements = document.querySelectorAll('svg text')
      const dateLabels = Array.from(textElements).filter(
        (el) => el.textContent?.match(/^\d{2}-\d{2}$/)
      )
      expect(dateLabels.length).toBeGreaterThan(0)
      for (const label of dateLabels) {
        const y = parseFloat(label.getAttribute('y') || '0')
        expect(y).toBeGreaterThan(210)
        expect(y).toBeLessThan(240)
      }
    })
  })

  it('data circles should be positioned above date labels', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const circles = document.querySelectorAll('svg circle')
      const textElements = document.querySelectorAll('svg text')
      const dateLabels = Array.from(textElements).filter(
        (el) => el.textContent?.match(/^\d{2}-\d{2}$/)
      )
      expect(circles.length).toBeGreaterThan(0)
      const maxLabelY = Math.max(...dateLabels.map((el) => parseFloat(el.getAttribute('y') || '0')))
      for (const circle of circles) {
        const cy = parseFloat(circle.getAttribute('cy') || '0')
        expect(cy).toBeLessThan(maxLabelY)
      }
    })
  })

  // ── 近期订单 ──

  it('should render recent orders table', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('近期订单')).toBeInTheDocument()
      expect(screen.getByText('张三')).toBeInTheDocument()
      expect(screen.getByText('李四')).toBeInTheDocument()
    })
  })

  // #2984：近期订单直传后端 status（confirmed/shipped），状态列必须渲染对应 chip，
  // 不得因前端枚举键不匹配整体落入「暂无数据」回退
  it('近期订单状态列渲染后端状态对应 chip（confirmed→待发货，shipped→已发货），无「暂无数据」', async () => {
    render(<DashboardPage />)
    const statusHeader = await screen.findByRole('columnheader', { name: '状态' })
    const table = statusHeader.closest('table')!
    const rows = table.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThanOrEqual(2)
    expect(within(rows[0] as HTMLElement).getByText('待发货')).toBeInTheDocument()
    expect(within(rows[1] as HTMLElement).getByText('已发货')).toBeInTheDocument()
    expect(screen.queryByText('暂无数据')).not.toBeInTheDocument()
  })

  it('should render "查看全部" link', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const link = screen.getByText('查看全部')
      expect(link.closest('a')).toHaveAttribute('href', '/orders')
    })
  })

  // ── 商品排行 ──

  it('should render product ranking section', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('商品销量排行')).toBeInTheDocument()
    })
  })

  it('should render ranking items', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('2699色卡')).toBeInTheDocument()
      expect(screen.getByText('窗帘轨道')).toBeInTheDocument()
    })
  })

  it('should show empty state when ranking is empty', async () => {
    mockGetProductRanking.mockResolvedValue({ data: { data: [] } })
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('暂无排行数据')).toBeInTheDocument()
    })
  })

  // ── #2537 密度治理：表头「环比」不截断 + 订单趋势 x 轴降采样 ──
  // ── #2984 口径治理：排行「成交量」标注近7天、「环比」标注为周期环比（原「日涨/较昨日」误导）──

  it('商品销量排行表头「环比」列 whitespace-nowrap 不截断，title 标注周期环比口径', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const th = screen.getByText('环比')
      expect(th.tagName).toBe('TH')
      expect(th.className).toContain('whitespace-nowrap')
      // #2984：环比是「本统计周期 vs 上一统计周期」，不再误导为「较昨日」
      expect(th.getAttribute('title')).toContain('统计周期')
      expect(th.getAttribute('title')).not.toContain('昨日')
      // #3000：title 写明具体比较周期 —— 本期(近7天) vs 上一统计周期(前7天)
      expect(th.getAttribute('title')).toContain('本期')
      expect(th.getAttribute('title')).toContain('前7天')
    })
  })

  it('商品销量排行「环比」列有可见文字说明，讲清比较周期（本期近7天 vs 上一期前7天）(#3000)', async () => {
    render(<DashboardPage />)
    // #3000：可见说明（非 hover title）：本期近7天 与 上期前7天 对比 → 用户无需懂「环比」术语
    // 说明只随排行数据渲染（ranking.length>0），须等待数据加载完成，避免 flaky（标题在 loading 期间即出现）
    await waitFor(() => {
      expect(screen.getByText(/环比.*近7天.*前7天/)).toBeInTheDocument()
    })
  })

  // ── #5792 类级：卡片**宣称的周期**必须与**实际请求的周期**一致（防后端窗口悄悄变而文案不改）──

  it('销量排行：`period=day` 的语义 = 近 7 天（含今天），且与用户可见文案逐字一致（issue #5792）', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(mockGetProductRanking).toHaveBeenCalled())

    // ① 页面请求的周期标识 —— 后端据此算窗口（`day` ⇒ 近 7 天**含今天**；改前实现是 8 天）
    const [period] = mockGetProductRanking.mock.calls[0]
    expect(period).toBe('day')

    // ② 用户可见文案宣称的周期：表头 title 与环比脚注两处都必须是「近7天」
    //    ⇒ 与 ① 是同一事实的两面：后端改窗口若忘了改口径，本判据与后端
    //      `rankingWindowIsSevenDaysInclusive`（钉窗口日期为 today-6）会有一侧变红。
    // 🔴 2026-09-30 修 flake：`waitFor(…toHaveBeenCalled())` 只保证**发起了请求**，不保证**已渲染** ⇒
    // 紧随其后的同步 `getByText` 会抢跑（实测 CI：`Unable to find an element with the text: 成交量`，
    // 本文件 L468 / 部署腿 run 36699408618 红）。改成 `findBy*` **等渲染**；断言一字未改。
    const th = (await screen.findByText('成交量')).closest('th') as HTMLElement
    expect(th.getAttribute('title')).toContain('近7天')
    await waitFor(() => {
      expect(screen.getByText(/环比.*近7天.*前7天/)).toBeInTheDocument()
    })
  })

  it('商品销量排行「成交量」列 title 标注近7天口径（与今日订单数的时间口径显式区分）', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const th = screen.getByText('成交量')
      expect(th.tagName).toBe('TH')
      expect(th.getAttribute('title')).toContain('近7天')
    })
  })

  it('订单趋势 30 天数据 x 轴刻度自动降采样（标签数 ≤ 7，不密集重叠）', async () => {
    mockGetOrderTrend.mockResolvedValue({
      data: {
        data: Array.from({ length: 30 }, (_, i) => ({
          date: `2026-06-${String(30 - i).padStart(2, '0')}`,
          orders: i + 1,
        })),
      },
    })
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('订单趋势')).toBeInTheDocument()
    })
    await waitFor(() => {
      // 只数订单趋势图（第一个 svg[viewBox]）的日期标签；页面有两个 TrendChart（订单趋势+销售额数据）
      const trendSvg = container.querySelector('svg[viewBox]')
      const dateLabels = trendSvg
        ? Array.from(trendSvg.querySelectorAll('text')).filter(
            (el) => el.textContent?.match(/^\d{2}-\d{2}$/)
          )
        : []
      expect(dateLabels.length).toBeGreaterThan(0)
      expect(dateLabels.length).toBeLessThanOrEqual(7)
    })
  })

  // ── 加载/错误处理 ──

  it('should show loading skeleton initially', () => {
    render(<DashboardPage />)
    const skeletons = document.querySelectorAll('.animate-pulse')
    expect(skeletons.length).toBeGreaterThan(0)
  })

  it('should handle API errors gracefully', async () => {
    mockGetStats.mockRejectedValue(new Error('Network error'))
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('经营报表')).toBeInTheDocument()
    })
  })

  // ── #5792 ④ 失败态与空数据**可区分**（改前：失败只 console.error ⇒ UI 退化成空态或 0）──

  it('接口失败 ⇒ 显式告警并**指名失败块**，且不把故障画成「暂无数据」（issue #5792 ④）', async () => {
    // 只让 stats 失败（其余成功）⇒ 告警必须只点名「经营数据与待处理」，且趋势/订单/排行不报
    mockGetStats.mockRejectedValue(new Error('Network error'))
    render(<DashboardPage />)

    await waitFor(() => {
      const alert = screen.getByTestId('dashboard-load-failed')
      expect(alert).toBeInTheDocument()
      // ① 指名是哪一块（不是「加载失败」四个字）
      expect(alert.textContent).toContain('经营数据与待处理')
      expect(alert.textContent).not.toContain('趋势图')
      expect(alert.textContent).not.toContain('近期订单')
      // ② 与空态**可区分**：这里必须说「失败」，而不是「暂无」
      expect(alert.textContent).toContain('失败')
      // ③ 反向自证：趋势图那块的正常内容**照旧**（仅一块失败不得拖垮整页）
      expect(screen.getByText('订单趋势')).toBeInTheDocument()
    })
  })

  it('🔴 失败**不清零**：刷新时接口挂掉 ⇒ 保留上次成功值 + 出告警（不是把数字画成 0）', async () => {
    render(<DashboardPage />)
    // 先等首次成功加载落地（用「较昨日 +25.5%」这个由 stats 派生的唯一文案做锚）
    await waitFor(() => {
      expect(screen.getByText(/较昨日 \+25\.5%/)).toBeInTheDocument()
    })

    // 再让刷新失败
    mockGetStats.mockRejectedValue(new Error('Network error'))
    fireEvent.click(screen.getByRole('button', { name: /刷新/ }))

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-load-failed')).toBeInTheDocument()
    })
    // 🔴 关键判据：上次成功值仍在（若实现改成「失败即清零」，这里会变成 0%/消失 —— 那正是要治的形态）
    expect(screen.getByText(/较昨日 \+25\.5%/)).toBeInTheDocument()
    // 且**不得**退化成空态文案
    expect(screen.queryByText('暂无近期订单')).not.toBeInTheDocument()
  })

  // ── #6701 读面失败不得把金额画成 0（涉钱 + 商家第一屏）──
  // 复用既有用例号（不新开）：DA-005（经营看板）/ UI-003（admin-web 前端单测）/ DA-006（dashboard_stats 派生展示）。

  it('#6701 读面失败 ⇒ 金额/计数卡**不得出现 ¥0**，一律渲染读不到占位且与失败面同一口径', async () => {
    // ⚠️ 用 `*Once`：`mockRejectedValue` 会**渗到下一个用例**（vitest 的实现优先于 mockResolvedValue）
    mockGetStats.mockRejectedValueOnce(new Error('Network error'))
    render(<DashboardPage />)

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-load-failed')).toBeInTheDocument()
    })
    // 失败面必须在（本单的前提：屏上**同时**有失败面与假 0 —— 只治后者会留下两处打架的信号）
    const EMPTY = '—' // 读不到占位（与 bmini 侧 DASHBOARD_EMPTY_VALUE 同口径）
    expect(screen.getByTestId('stats-card-today-sales')).toHaveTextContent(EMPTY)
    expect(screen.getByTestId('stats-card-month-revenue')).toHaveTextContent(EMPTY)
    expect(screen.getByTestId('stats-card-today-orders')).toHaveTextContent(EMPTY)

    // 🔴 核心判据：**金额/读数面不得出现 ¥0**（改前这里是「¥0、¥0」两处 + 洞察句一处，共 3 处）
    // 边界（实测定界）：只查**非 SVG 面** —— `TrendChart` 的 y 轴刻度会画 `¥0` 基线（坐标轴下限，
    // 不是读数卡），那是合法形态；本判据要治的是「把读不到的读数印成 0」。
    const nonSvg = document.body.innerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '')
    expect(nonSvg.match(/¥\s*0(?![.\d])/g)).toBeNull() // `¥0` / `¥0万`；真读数如 `¥650.00` 不在此列

    // 洞察条（同一屏的「一句话经营解读」）口径必须与金额卡一致：说「没读到」，不说 ¥0
    expect(screen.getByTestId('today-overview-sentence')).toHaveTextContent('今日订单数 —、销售额 —')
    // 且不得把「读不到」说成「今天没卖出去」（那是错误经营判断的源头）
    expect(screen.queryByText(/今日暂无新订单/)).not.toBeInTheDocument()
  })

  it('#6701 点「只重试失败项」（放开失败）⇒ 变回**真实数值**，占位消失', async () => {
    // ⚠️ 不能用 `mockRejectedValueOnce` + `mockApiSuccess()`（后者会 `mockReset`，把 pending 的
    //    once 实现一并清掉 ⇒ 首屏直接成功、判据在空处变绿）。用「实现只失败一次」的写法。
    let first = true
    const real = mockGetStats.getMockImplementation()
    mockGetStats.mockImplementation((...args: any[]) => {
      if (first) {
        first = false
        return Promise.reject(new Error('Network error'))
      }
      return real!(...args)
    })
    render(<DashboardPage />)

    await waitFor(() => {
      expect(screen.getByTestId('stats-card-today-sales')).toHaveTextContent('—')
    })

    // 放开失败（下一次 getStats 成功返回 beforeEach 里的 mock 值）
    fireEvent.click(screen.getByTestId('dashboard-retry-block'))

    await waitFor(() => {
      expect(screen.getByTestId('stats-card-today-sales')).toHaveTextContent('¥3.98万')
    })
    expect(screen.getByTestId('stats-card-today-sales')).not.toHaveTextContent('—')
    expect(screen.getByTestId('stats-card-month-revenue')).toHaveTextContent('¥500万')
    expect(screen.getByTestId('today-overview-sentence')).toHaveTextContent(/今日订单 10 单、销售额 ¥3\.98万/)
    expect(screen.queryByTestId('dashboard-load-failed')).not.toBeInTheDocument()
  })

  it('#6701 真 0 仍显示 0（别把真实零销售变成 `--`）', async () => {
    // 统计接口**成功**但今天真的没有销售（不是读不到）
    mockGetStats.mockResolvedValue({
      data: {
        data: {
          todayOrders: 0,
          todayOrdersChange: 0,
          todaySales: 0,
          todaySalesChange: 0,
          monthRevenue: 0,
          monthRevenueChange: 0,
          lowStockItems: 0,
          pendingShipOrders: 0,
          pendingPaymentOrders: 0,
          overdueTickets: 0,
          processingPendingOrders: 0,
        },
      },
    })
    render(<DashboardPage />)

    await waitFor(() => {
      expect(screen.getByTestId('stats-card-today-sales')).toHaveTextContent('¥0')
    })
    expect(screen.getByTestId('stats-card-today-sales')).not.toHaveTextContent('—')
    expect(screen.getByTestId('stats-card-month-revenue')).toHaveTextContent('¥0')
    expect(screen.getByTestId('stats-card-today-orders')).toHaveTextContent('0')
    // 真 0 时洞察条说「今日暂无新订单」（这是**事实**），不是「—」
    expect(screen.getByTestId('today-overview-sentence')).toHaveTextContent('今日暂无新订单')
    expect(screen.queryByTestId('dashboard-load-failed')).not.toBeInTheDocument()
  })

  // ── #5792 可插拔：能力位决定卡片**在不在**（端侧不判权限码）──

  it('🔴 `capabilities.aiService = true` ⇒ 渲染「AI 接待占比」卡，数字取服务端 `aiSessionRate`', async () => {
    mockUseAuthStore.mockImplementation((sel: any) =>
      sel ? sel({ user: { capabilities: { aiService: true } } }) : { user: { capabilities: { aiService: true } } },
    )
    mockGetStats.mockResolvedValue({
      data: { data: { todayOrders: 10, todaySales: 39800, aiSessionRate: 66.7, activeSessions: 9 } },
    })
    render(<DashboardPage />)
    const card = await screen.findByTestId('dashboard-card-ai-service-rate')
    // 🔴 2026-09-30 修 flake（两阶段渲染：骨架先出、数字后到）：等「元素在」≠ 等「数字到」⇒
    // 把**被断言的数字**纳入等待；断言本身一字未改。
    await waitFor(() => {
      expect(card.textContent).toContain('AI 接待占比')
      // 数字**来自服务端字段**（不是前端硬编码 0）
      expect(card.textContent).toContain('66.7%')
      expect(card.textContent).toContain('9')
    })
  })

  it('🔴 `aiService` 未启用/未下发 ⇒ 卡片**不渲染**（不是渲染成 0、也不是空白占位）', async () => {
    // 缺省：能力位根本没有这个字段（老后端 / 请求失败）
    mockUseAuthStore.mockImplementation((sel: any) =>
      sel ? sel({ user: { capabilities: {} } }) : { user: { capabilities: {} } },
    )
    const { unmount } = render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('经营报表')).toBeInTheDocument())
    expect(screen.queryByTestId('dashboard-card-ai-service-rate')).toBeNull()
    // 反向自证：**不得**用 0 占位冒充「未购买」
    expect(screen.queryByText('AI 接待占比')).toBeNull()
    unmount()

    // 明确 false
    mockUseAuthStore.mockImplementation((sel: any) =>
      sel ? sel({ user: { capabilities: { aiService: false } } }) : { user: { capabilities: { aiService: false } } },
    )
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('经营报表')).toBeInTheDocument())
    expect(screen.queryByTestId('dashboard-card-ai-service-rate')).toBeNull()
  })

  // ── #5792 第二阶段：订单状态分布图**接线**（端点与组件此前都已写好、从未被引用）──

  it('订单状态分布图接线：读 `getOrderStatusDistribution` 并显示合计（把死代码接进页面）', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(mockGetOrderStatus).toHaveBeenCalled())
    // 端点返回 3 + 4 ⇒ 组件标题下的「共 7 单」（证明数据**真的流到组件**，不是写死的空态）
    await waitFor(() => {
      expect(screen.getByText('订单状态分布')).toBeInTheDocument()
      expect(screen.getByText('共 7 单')).toBeInTheDocument()
    })
  })

  it('🔴 订单状态分布**单独失败**时只点名它自己（不牵连其他块、也不退化成空图）', async () => {
    mockGetOrderStatus.mockRejectedValue(new Error('Network error'))
    render(<DashboardPage />)
    await waitFor(() => {
      const alert = screen.getByTestId('dashboard-load-failed')
      expect(alert.textContent).toContain('订单状态分布')
      // 反向自证：其他块（经营数据/趋势/近期订单/排行）**不得**被连坐点名
      expect(alert.textContent).not.toContain('趋势图')
      expect(alert.textContent).not.toContain('近期订单')
      expect(alert.textContent).not.toContain('商品销量排行')
    })
  })

  // ── #5792 第二阶段：待付款订单卡（钱还没到）──

  it('F15 待付款订单卡：标题用统一口径（OrderStatusLabels.pending_payment），数字取 `pendingPaymentOrders`，下钻用端点枚举值', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('待付款订单')).toBeInTheDocument()
    })
    // 用 `getByRole('link', {name})` 定位：找不到会直接抛 ⇒ 不需要 `not.toBeNull()` 那种**弱断言**
    const card = screen.getByRole('link', { name: /待付款订单/ }) as HTMLAnchorElement
    // 标题逐字 = 统一状态标签（types/index.ts 的 OrderStatusLabels）+「订单」，不自造第三份叫法
    const titleEl = within(card).getByTestId('pending-card-title')
    expect(titleEl.textContent).toBe(`${OrderStatusLabels.pending_payment}订单`)
    expect(within(card).queryByText(/待支付/)).toBeNull()
    // 🔴 2026-09-30 修 flake：上面那条 waitFor 只等到**标题**在，数字是第二阶段才到（断言一字未改）。
    await waitFor(() => {
      // 🔴 数字来自服务端聚合（`pending_payment_orders` FILTER），不是本地推算；
      //    且**不得**把「问题面」写成 0 而不显示（6 来自 mock）
      expect(card.textContent).toContain('6')
    })
    // 下钻走 `pending_payment`（`resolveStatusParam` 直接匹配枚举值 ⇒ 不依赖标签词表）
    expect(card.getAttribute('href')).toBe('/orders?status=pending_payment')
  })

  it('F9 看板信息性文字用 neutral-600+（新鲜度 / 刷新按钮 / 分区提示 / 待处理卡标题与副标题）', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('待处理')).toBeInTheDocument())
    const freshness = screen.getByTestId('dashboard-freshness')
    expect(freshness.className).toContain('text-neutral-600')
    const refresh = screen.getByRole('button', { name: /刷新/ })
    expect(refresh.className).toContain('text-neutral-600')
    expect(refresh.className).not.toContain('text-neutral-500')
    const hint = screen.getByTestId('business-reports-section-overview-hint')
    expect(hint.className).toContain('text-neutral-600')
    expect(hint.className).not.toContain('text-neutral-400')
    const title = screen.getByText('待发货订单')
    expect(title.className).toContain('text-neutral-600')
    expect(title.className).not.toContain('text-neutral-500')
    const note = screen.getByTestId('pending-card-note')
    expect(note.className).toContain('text-neutral-600')
    expect(note.className).not.toContain('text-neutral-400')
  })

  // ── #5792 口径整改：无上期 ⇒ 「—」中性态（不是 0%、不是红色下跌）──

  it('🔴 上期为 0（环比为 null）⇒ 徽章显示「较昨日 —」+ **中性灰**且**不画方向箭头**', async () => {
    mockGetStats.mockResolvedValue({
      data: {
        data: {
          todayOrders: 5,
          todayOrdersChange: null,   // 🔴 后端「无上期」的显式信号
          todaySales: 1000,
          todaySalesChange: null,
          monthRevenue: 2000,
          monthRevenueChange: null,
          lowStockItems: 0,
          pendingShipOrders: 0,
          processingPendingOrders: 0,
        },
      },
    })
    render(<DashboardPage />)
    // ⚠️ 订单与销售额**两条**徽章文案相同（都是「较昨日 —」）⇒ 必须用 getAllByText
    //    （用 getByText 会因「命中多个」抛错，在 waitFor 里表现为**超时**，误导排查方向）
    let badges: HTMLElement[] = []
    await waitFor(() => {
      badges = screen.getAllByText('较昨日 —')
      expect(badges.length).toBeGreaterThanOrEqual(2)
    })
    const badge = badges[0]
    // 中性态：灰底（不是红/绿）+ **无 svg 箭头**（没有可比基数时任何方向箭头都是编造）
    expect(badge.className).toContain('bg-neutral-100')
    expect(badge.querySelector('svg')).toBeNull()
    // 且悬停可解释（用户看到「—」要知道为什么）
    expect(badge.getAttribute('title')).toContain('无上期可比')
    // 反向自证：不得出现 0%（那是「与上期持平」，另一回事）
    expect(screen.queryByText(/较昨日 0%/)).toBeNull()
  })

  // ── #5792：超时工单卡（下钻必须真的筛 —— 与 after-sales 页的 `?overdue=` 配套）──

  it('🔴 超时工单卡：数字取 `overdueTickets`，下钻到 `?overdue=1`（列表页会真的筛）', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('超时工单')).toBeInTheDocument())
    const card = screen.getByRole('link', { name: /超时工单/ }) as HTMLAnchorElement
    // 🔴 2026-09-30 修 flake：同上 —— 等标题 ≠ 等数字（断言一字未改）。
    await waitFor(() => {
      expect(card.textContent).toContain('4')   // 数字来自服务端聚合，不是本地推算
    })
    // 与 after-sales 页的筛选参数逐字对齐（那边已实装可见指示 + 可清除）
    expect(card.getAttribute('href')).toBe('/after-sales?overdue=1')
  })

  it('should handle empty trend data', async () => {
    mockGetOrderTrend.mockResolvedValue({ data: { data: [] } })
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('暂无订单数据')).toBeInTheDocument()
      expect(screen.getByText('暂无销售额数据')).toBeInTheDocument()
    })
  })

  // ── #2434: 空数据趋势图不渲染占位虚线网格 ──

  function mockEmptyTrend() {
    mockGetOrderTrend.mockResolvedValue({ data: { data: [] } })
  }

  it('空数据时订单趋势图区域不渲染占位虚线网格 (#2434)', async () => {
    mockEmptyTrend()
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('暂无订单数据')).toBeInTheDocument()
    })
    // 占位虚线网格的唯一标记：svg[preserveAspectRatio="none"]（空态 loading=false，无 ChartSkeleton）
    const orderCard = screen.getByText('订单趋势').closest('.bg-white')!
    expect(orderCard.querySelectorAll('svg[preserveAspectRatio="none"]').length).toBe(0)
    expect(container.querySelectorAll('svg[preserveAspectRatio="none"]').length).toBe(0)
  })

  it('空数据时销售额趋势图区域不渲染占位虚线网格 (#2434)', async () => {
    mockEmptyTrend()
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('暂无销售额数据')).toBeInTheDocument()
    })
    const salesCard = screen.getByText('销售额数据').closest('.bg-white')!
    expect(salesCard.querySelectorAll('svg[preserveAspectRatio="none"]').length).toBe(0)
    expect(container.querySelectorAll('svg[preserveAspectRatio="none"]').length).toBe(0)
  })

  it('空状态保留图标+标题+描述+创建订单CTA (#2434)', async () => {
    mockEmptyTrend()
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('暂无订单数据')).toBeInTheDocument()
      expect(screen.getByText('创建订单后，趋势图将在此展示')).toBeInTheDocument()
      expect(screen.getByText('暂无销售额数据')).toBeInTheDocument()
      expect(screen.getByText('产生订单后，销售趋势将在此展示')).toBeInTheDocument()
    })
    const ctas = screen.getAllByText('创建订单')
    expect(ctas).toHaveLength(2)
    for (const cta of ctas) {
      expect(cta.closest('a')).toHaveAttribute('href', '/orders/new')
    }
    // 图标保留：TrendingUp/DollarSign 在页面出现多次（经营数据卡片/标题也复用），
    // 这里断言空状态容器内仍保留对应图标
    const orderEmpty = screen.getByText('暂无订单数据').closest('.h-full')!
    const salesEmpty = screen.getByText('暂无销售额数据').closest('.h-full')!
    expect(orderEmpty.querySelector('[data-testid="icon-trending-up"]')).toBeTruthy()
    expect(salesEmpty.querySelector('[data-testid="icon-dollar-sign"]')).toBeTruthy()
  })

  it('有数据时订单趋势渲染折线图、销售额渲染面积图 (#2434)', async () => {
    // beforeEach 的 mockApiSuccess 已含 2 个趋势点
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('订单趋势')).toBeInTheDocument()
    })
    const orderCard = screen.getByText('订单趋势').closest('.bg-white')!
    const salesCard = screen.getByText('销售额数据').closest('.bg-white')!
    // 图表 SVG 在数据加载后异步挂载：waitFor 等 SVG 到位，避免竞态 flaky
    // （曾致 deploy-frontend 单测偶发失败：expected null to be truthy）
    await waitFor(() => {
      expect(orderCard.querySelector('svg polyline')).toBeTruthy()
      expect(salesCard.querySelector('svg path')).toBeTruthy()
      expect(salesCard.querySelector('svg linearGradient')).toBeTruthy()
    })
    // 有数据时不渲染占位虚线网格
    expect(container.querySelectorAll('svg[preserveAspectRatio="none"]').length).toBe(0)
  })

  it('加载中渲染 ChartSkeleton 骨架屏 (#2434)', () => {
    // 初始 loading=true，图表区域渲染 ChartSkeleton（骨架网格 + animate-pulse 柱条）
    const { container } = render(<DashboardPage />)
    expect(container.querySelectorAll('svg[preserveAspectRatio="none"]').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
  })

  it('should have refresh button', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      const refreshIcon = screen.getByTestId('icon-refresh-cw')
      expect(refreshIcon).toBeInTheDocument()
    })
  })

  // ── 线上修复：织物质感 token 全面生效（#2544）──

  it('近期订单状态渲染为语义色 chips（新样式，非旧 bg-amber-100 内联徽章）', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('张三')).toBeInTheDocument()
    })
    // mock 状态：confirmed → 未知 → neutral「暂无数据」；shipped → info「已发货」
    const shipped = screen.getByText('已发货')
    expect(shipped.className).toContain('bg-primary-50')
    expect(shipped.className).toContain('border')
    // 旧内联 StatusBadge（rounded-full、bg-blue-100/bg-amber-100）不应再出现于看板近期订单
    expect(shipped.className).not.toContain('rounded-full')
    expect(shipped.className).not.toContain('bg-blue-100')
    expect(shipped.className).not.toContain('bg-amber-100')
  })

  it('看板页图标无默认蓝/紫/橙残留（text-blue/purple/orange-*）', async () => {
    const { container } = render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('本月销售额')).toBeInTheDocument()
    })
    const icons = Array.from(container.querySelectorAll('[data-testid^="icon-"]'))
    expect(icons.length).toBeGreaterThan(0)
    for (const icon of icons) {
      const cls = icon.getAttribute('class') || ''
      expect(cls).not.toMatch(/text-(blue|purple|orange)-/)
    }
  })

  it('经营数据/待处理图标使用织物质感 token 色', async () => {
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('今日订单数')).toBeInTheDocument()
    })
    // 待发货订单图标 → primary-600（原 blue-600）
    const pendingCard = screen.getByText('待发货订单').closest('a')!
    const pendingIcon = pendingCard.querySelector('[data-testid="icon-package"]')!
    expect(pendingIcon.getAttribute('class')).toContain('text-primary-600')
    // 含加工待发货图标 → accent-600（原 purple-600）
    const processCard = screen.getByText('含加工待发货').closest('a')!
    const processIcon = processCard.querySelector('[data-testid="icon-settings"]')!
    expect(processIcon.getAttribute('class')).toContain('text-accent-600')
    // 今日订单数图标 → primary-600（原 blue-600）
    const orderCard = screen.getByText('今日订单数').closest('.bg-white')!
    const orderIcon = orderCard.querySelector('[data-testid="icon-clipboard-list"]')!
    expect(orderIcon.getAttribute('class')).toContain('text-primary-600')
    // 本月销售额图标 → accent-600（原 orange-600）
    const monthCard = screen.getByText('本月销售额').closest('.bg-white')!
    const monthIcon = monthCard.querySelector('[data-testid="icon-dollar-sign"]')!
    expect(monthIcon.getAttribute('class')).toContain('text-accent-600')
  })

  it('近期订单空态显示「暂无近期订单」（RecentOrders emptyText prop）', async () => {
    mockGetRecentOrders.mockResolvedValue({ data: { data: [] } })
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByText('暂无近期订单')).toBeInTheDocument()
    })
  })

  // ══════════════════════════════════════════════════════════════════════
  // issue #6715（独立盲复核）：**冷启动读失败**下「读不到」与「0 / 暂无数据」不得同屏
  //
  // 场景 = **登录前**就注入全部 dashboard 读面 ⇒ 500（**全程无一次成功加载**）⇒ 等 6s 读屏。
  // 改前屏上事实：四卡 `—` ＋ 五处「暂无…」＋「共 0 单」，而横幅却承诺
  // 「下方显示的仍是上次成功取到的值（不是 0，也不是「暂无数据」）」⇒ **两种误读同时都在**。
  //
  // 复用既有用例号（不新开）：DA-005（经营看板）/ DA-006（dashboard 派生展示）/ UI-003（admin-web 前端单测）。
  // ══════════════════════════════════════════════════════════════════════

  /** 五个读面**全部** reject（冷启动：从没有过一次成功）—— 每个用例都从 `beforeEach` 的全成功原状出发 */
  function mockAllDashboardReadsFail() {
    for (const fn of [mockGetStats, mockGetOrderTrend, mockGetRecentOrders, mockGetProductRanking, mockGetOrderStatus]) {
      fn.mockReset()
      fn.mockImplementation(() => Promise.reject(new Error('Network error')))
    }
  }

  it('#6715 冷启动全挂 ⇒ 横幅**只说「没有取到数据」**，不得声称「仍是上次成功取到的值」（N2）', async () => {
    mockAllDashboardReadsFail()
    render(<DashboardPage />)
    const alert = await screen.findByTestId('dashboard-load-failed')
    // ① 失败面在（本单前提：屏上**同时**有失败面与那两种误读）
    expect(alert.textContent).toContain('数据加载失败')
    // ② 冷启动形态：明说「没有取到数据」，且**不得**声称有历史值
    expect(alert.textContent).toContain('没有取到数据')
    expect(alert.textContent).not.toContain('仍是上次成功取到的值')
    expect(screen.getByTestId('dashboard-no-data-yet')).toBeInTheDocument()
  })

  it('#6715 冷启动全挂 ⇒ 屏上**不得**出现「共 0 单」与任何「暂无…」（N1 + N2 的同屏事实）', async () => {
    mockAllDashboardReadsFail()
    render(<DashboardPage />)
    await screen.findByTestId('dashboard-load-failed')
    await waitFor(() => {
      // 屏上确实渲染过（否则下面的否定断言在空页上恒真 —— 空断言）
      expect(screen.getByText('经营报表')).toBeInTheDocument()
    })
    const body = document.body.textContent ?? ''
    // N1：`total = data.reduce(…)` 的初值是 0 ⇒ 改前这里就是「共 0 单」
    expect(body).not.toMatch(/共\s*0\s*单/)
    expect(screen.queryByTestId('order-status-count')).toBeNull()
    // N2：五处「暂无…」改前与失败横幅同屏
    expect(body).not.toContain('暂无')
    // 反向自证：失败面自己必须在（否则「没有 0/暂无」可能只是页面没渲染）
    expect(screen.getByTestId('dashboard-load-failed')).toBeInTheDocument()
  })

  it('#6715 反向对照：真为 0 单 / 真无数据 ⇒ 「共 0 单」与「暂无…」**照旧显示**（不吃掉真实空态）', async () => {
    mockGetOrderStatus.mockResolvedValue({ data: { data: [] } })
    mockGetOrderTrend.mockResolvedValue({ data: { data: [] } })
    mockGetRecentOrders.mockResolvedValue({ data: { data: [] } })
    mockGetProductRanking.mockResolvedValue({ data: { data: [] } })
    render(<DashboardPage />)
    // 真无数据：三处空态照旧（多处「暂无」逐字锚 —— 与失败态的「一处都没有」成对照）
    await waitFor(() => {
      expect(screen.getByText('暂无销售额数据')).toBeInTheDocument()
      expect(screen.getByText('暂无近期订单')).toBeInTheDocument()
      expect(screen.getByText('暂无排行数据')).toBeInTheDocument()
      // 真为 0 单：计数断言照旧（这是事实，不是「读不到」）
      expect(screen.getByTestId('order-status-count')).toHaveTextContent('共 0 单')
    })
    // 且**不得**出现失败面（读都成功了）
    expect(screen.queryByTestId('dashboard-load-failed')).toBeNull()
  }, 20_000)

  it('#6715 有历史值后失败 ⇒ 保留原承诺，但**计数位与「暂无…」必须真的不在屏上**（承诺要有判据守着）', async () => {
    // 对照 A：读成功
    render(<DashboardPage />)
    await waitFor(() => {
      expect(screen.getByTestId('order-status-count')).toHaveTextContent('共 7 单')
    })
    // 让 `orders` 的**最近一次成功读**是「真为空」（这样空态断言确实在屏上 → 失败后必须消失）
    mockGetRecentOrders.mockResolvedValue({ data: { data: [] } })
    fireEvent.click(screen.getByRole('button', { name: /刷新/ }))
    await waitFor(() => {
      expect(screen.getByText('暂无近期订单')).toBeInTheDocument()
    })

    // 对照 B：五块全挂 ⇒ 保留上次成功值
    mockAllDashboardReadsFail()
    fireEvent.click(screen.getByRole('button', { name: /刷新/ }))

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-load-failed')).toBeInTheDocument()
    })
    const alert = screen.getByTestId('dashboard-load-failed')
    // 有历史值 ⇒ 原承诺保留（它在这条路径上是**真的**：最近一次成功读到的就是「没有新订单」）
    expect(alert.textContent).toContain('仍是上次成功取到的值')
    expect(screen.queryByTestId('dashboard-no-data-yet')).toBeNull()
    // 有过历史值 ⇒ 这一块**保持原样**（不清零、不藏数 —— #5792 的既有口径不放宽）：
    // 最近一次成功读到的就是「真为空」⇒「暂无近期订单」照旧在屏上（那是**事实**，不是误读）
    expect(screen.getByText('暂无近期订单')).toBeInTheDocument()
    expect(screen.getByTestId('order-status-count')).toHaveTextContent('共 7 单')
    // 🔴 反向划界：**冷启动失败**（从没有过一次成功）才是不许出现「共 0 单 / 暂无…」的形态
    //    —— 见上面两条「冷启动全挂」用例；本条钉住「别把有历史值的形态一起治掉」
  }, 20_000)

  it('#6715 单块失败：计数断言与空态只在该块缺席，其余块照旧（不连坐）', async () => {
    // 每个用例都从 beforeEach 的「全成功」原状出发（`clearAllMocks` 不清实现 ⇒ 必须显式复位）
    // `orderStatus` / `trend` 冷启动就失败（从没有过一次成功）；其余块照常成功
    mockAllDashboardReadsFail()
    mockGetStats.mockResolvedValue({ data: { data: { todayOrders: 10, todaySales: 39800, monthRevenue: 5000000 } } })
    mockGetProductRanking.mockResolvedValue({ data: { data: [] } })
    // `orders` 这次**读成功且真为空** ⇒ 它的空态照旧显示（对照：失败的两块一处都不显示）
    mockGetRecentOrders.mockResolvedValue({ data: { data: [] } })
    render(<DashboardPage />)

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-load-failed')).toBeInTheDocument()
    })
    // 冷启动失败的两块：计数断言 / 空态断言都缺席
    expect(screen.queryByTestId('order-status-count')).toBeNull()
    expect(screen.getByTestId('order-status-read-failed')).toBeInTheDocument()
    expect(screen.getByTestId('trend-read-failed')).toBeInTheDocument()
    expect(screen.getByTestId('sales-trend-read-failed')).toBeInTheDocument()
    expect(screen.queryByText('暂无销售额数据')).toBeNull()
    // 成功的块：空态照旧（真无数据）
    expect(screen.getByText('暂无近期订单')).toBeInTheDocument()
    expect(screen.getByText('暂无排行数据')).toBeInTheDocument()
  })

  it('#6715 点「只重试失败项」（放开失败）⇒ 计数断言与空态**回到真值**，失败面消失', async () => {
    // 冷启动：五块全挂；点「只重试失败项」后再放行成功实现。
    // ⚠️ 顺序 = 先取成功实现、**最后**设失败（`mockAllDashboardReadsFail` 会 `mockReset()`；
    //    若先设失败再 `mockApiSuccess()`，横幅根本不出现 —— 实测踩过）。
    mockApiSuccess()
    mockGetRecentOrders.mockResolvedValue({ data: { data: [] } })
    const okStats = mockGetStats.getMockImplementation()!
    const okTrend = mockGetOrderTrend.getMockImplementation()!
    const okOrders = mockGetRecentOrders.getMockImplementation()!
    const okRanking = mockGetProductRanking.getMockImplementation()!
    const okStatus = mockGetOrderStatus.getMockImplementation()!
    mockAllDashboardReadsFail()
    mockGetStats.mockImplementationOnce(() => Promise.reject(new Error('Network error'))).mockImplementation(okStats)
    mockGetOrderTrend.mockImplementationOnce(() => Promise.reject(new Error('Network error'))).mockImplementation(okTrend)
    mockGetRecentOrders.mockImplementationOnce(() => Promise.reject(new Error('Network error'))).mockImplementation(okOrders)
    mockGetProductRanking.mockImplementationOnce(() => Promise.reject(new Error('Network error'))).mockImplementation(okRanking)
    mockGetOrderStatus.mockImplementationOnce(() => Promise.reject(new Error('Network error'))).mockImplementation(okStatus)
    render(<DashboardPage />)

    // 冷启动失败：计数断言与「暂无」一处都不许有
    await screen.findByTestId('dashboard-load-failed')
    expect(screen.queryByTestId('order-status-count')).toBeNull()
    expect(document.body.textContent ?? '').not.toContain('暂无')

    fireEvent.click(screen.getByTestId('dashboard-retry-block'))
    await new Promise((r) => setTimeout(r, 50))

    await waitFor(() => {
      // 重试成功后：真值 / 真空态回来（读到了 ⇒ 计数断言与空态都是事实）
      expect(screen.getByTestId('order-status-count')).toHaveTextContent('共 7 单')
      expect(screen.getByText('暂无近期订单')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('dashboard-load-failed')).toBeNull()
    expect(screen.queryByTestId('dashboard-no-data-yet')).toBeNull()
  }, 20_000)
})

