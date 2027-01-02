// case_ids: OR-001, OR-002, OR-003, OR-046, OR-055, OR-067, OR-068, OR-070, OR-080, UI-024, UI-040, UI-053, UI-076, UI-090, OR-072, UI-149, UI-151, UI-152, OR-078, OR-079, PP-024, OR-082, UI-241
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useEffect } from 'react'
import { render, cleanup, screen, waitFor, fireEvent, within } from '@testing-library/react'

// issue #7276：订单详情页的**页面码 = order:detail**（判据见 tests/unit/pages/order-detail-permission-gate.test.tsx）
// ⇒ 本文件渲染的是「有权限的商家」形态，必须给登录态一份 `*` 权限；否则页面走拒绝态，
// 本文件的全部断言会凭空变红（那不是被测行为）。
const poFixture = vi.hoisted(() => ({ current: null as any }))
const mockPush = vi.hoisted(() => vi.fn())
const authMock = vi.hoisted(() => ({
  state: {
    user: {
      id: '1', username: 'tester', name: '测试账号',
      permissions: ['*'] as string[], roles: [] as string[],
      capabilities: { voidOrder: true } as { voidOrder?: boolean },
    },
  },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))
import userEvent from '@testing-library/user-event'
import dayjs from 'dayjs'
import { markErrorToastShown } from '@/lib/api-error'
import { printStationApi } from '@/lib/api-print-stations'
import { fetchLocalPrinters, fetchLocalPrintStation, sendLocalPrint } from '@/lib/local-print-agent'

// 打印设置（2026-12-16 简化）：技术参数/打印机登记默认收起 —— 读纸型明细前先展开。
// 幂等：已展开时再点不会把它收起（设置面板跨单据切换保持展开）。
function openPrintSettings() {
  const toggle = screen.getByTestId('print-settings-toggle')
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
}
function printPreviewMedia() {
  openPrintSettings()
  return screen.getByTestId('print-preview-media')
}

// Mock API
const mockGetOrder = vi.fn()
// 发货读面（issue #5651 收口）：销售单数量列消费的**实发**来源 —— 详情页加载订单时一并取
const mockGetOrderShipments = vi.fn()
// 工序读面（issue #6901）：**屏幕**加工单块的工序清单来源（既有读面，按订单 id 取）；纸面自 #7274 起不印工序
const mockGetOrderOperations = vi.fn()
const mockConfirmPayment = vi.fn()
const mockRefundOrder = vi.fn()
const mockVoidOrder = vi.fn()
// 打印流水（issue #7902）：写 / 读都要有替身 —— 页面与 `PrintLogPanel` 都会调它们，
// 少一个就是渲染期 TypeError（本文件既有注释里登记过同款假绿形态）
const mockRecordPrintLogs = vi.fn()
const mockListPrintLogs = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: {
    getOrder: (...args: any[]) => mockGetOrder(...args),
    getOrderShipments: (...args: any[]) => mockGetOrderShipments(...args),
    closeOrder: vi.fn(),
    voidOrder: (...args: any[]) => mockVoidOrder(...args),
    confirmPayment: (...args: any[]) => mockConfirmPayment(...args),
    updateOrderStatus: vi.fn(),
    updateLogistics: vi.fn(),
    refundOrder: (...args: any[]) => mockRefundOrder(...args),
    recordPrintLogs: (...args: any[]) => mockRecordPrintLogs(...args),
    listPrintLogs: (...args: any[]) => mockListPrintLogs(...args),
  },
  productionApi: {
    getOrderOperations: (...args: any[]) => mockGetOrderOperations(...args),
  },
}))

// 打印站接口面已从 `@/lib/api` 下沉到 `@/lib/api-print-stations`（api.ts 是 LOC 冻结面）
vi.mock('@/lib/api-print-stations', () => ({
  printStationApi: {
    list: vi.fn(async () => ({ data: { data: [] } })),
    teamDefaults: vi.fn(async () => ({ data: { data: [] } })),
    createJob: vi.fn(),
    createLocalPage: vi.fn(),
  },
}))

// 单据抬头（issue #10373）：打印预览打开时读 `GET /api/admin/doc-headers`。
// 默认「没有抬头」⇒ 纸面回落登录态企业名，既有用例零变化；需要抬头的用例自己覆盖。
const mockDocHeaders = vi.fn()
vi.mock('@/lib/api-doc-headers', () => ({
  docHeaderApi: {
    list: (...args: any[]) => mockDocHeaders(...args),
    listManage: vi.fn(async () => ({ data: { data: [] } })),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}))

// 本机打印服务（issue #10157）：默认「终端没开」⇒ 本机打印机为空，用例自己覆盖成有打印机
vi.mock('@/lib/local-print-agent', () => ({
  fetchLocalPrinters: vi.fn(async () => []),
  fetchLocalPrintStation: vi.fn(async () => null),
  sendLocalPrint: vi.fn(async () => ({ ok: true })),
}))

// Mock useRouteId
vi.mock('@/lib/use-route-id', () => ({
  useRouteId: () => 'test-order-123',
}))

// 「修改订单」入口跳转（issue #10387：不再是弹框）
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
}))

// Mock next/link
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

// Mock sonner
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { toast } from 'sonner'

// Mock dayjs
vi.mock('dayjs', () => ({
  // 纸面组件（ProcessingDoc / DateTimeCell）除了 format / diff 还会问 `isValid()`
  // —— issue #7902 起加工单常驻本页 ⇒ 缺这个方法会让整棵子树渲染期抛错（页面变空白，判据全红）
  default: (date?: string) => ({
    format: () => date || '2026-04-25 10:00',
    diff: () => 3600,
    isValid: () => Boolean(date),
  }),
}))

// Mock child components
// 🔴 用**真实导出兜底 + 逐项替身**：`@/components/orders` 的替身少一个导出 ⇒ 渲染期直接抛
// （issue #5914 实测：漏掉 `PrintDocPreview` ⇒ 本文件整片 5s 超时红）。下面只替身"内容型"组件，
// 其余（如 `PrintDocPreview` / `usePrintDoc` / `PRINT_TARGET_SPECS`）走真货。
vi.mock('@/components/orders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/orders')>()
  return {
    ...actual,
  OrderProgressSteps: () => <div data-testid="order-progress">OrderProgressSteps</div>,
  VoidOrderModal: actual.VoidOrderModal,
  // 加工单块替身（issue #7902）：页面用它上报**派单产物** ⇒ 打印层是否出现「加工单 / 水洗唛」
  // 全靠这个回调。替身读 hoisted 夹具（默认 null = 未派单），才能分别验两条分支。
  // 加工单纸面（issue #7902）：页面只在**派单后**挂它 ⇒ 替身成空壳即可
  // （纸面版式由 ProcessingDoc 自己的测试覆盖；这里验的是"页面有没有按闸门挂它"）
  ProcessingDoc: () => null,
  ProcessingOrderBlock: (props: any) => {
    useEffect(() => {
      if (poFixture.current) props.onStatusChange?.(poFixture.current)
    }, [])
    return <div data-testid="po-block" data-is-fabric={String(Boolean(props.isFabricOrder))}>ProcessingOrderBlock</div>
  },
  // 订单加急 / 到货日改单控件（issue #5177）：本文件验的是详情页既有区块与操作区，
  // 该控件的判据在 tests/unit/components/OrderUrgencyPanel.test.tsx ⇒ 这里替身成空壳
  // （不替身会让 `@/components/orders` 的 mock 缺该导出 ⇒ 渲染期直接抛）。
  OrderUrgencyPanel: () => <div data-testid="order-urgency-panel">OrderUrgencyPanel</div>,
  // 纸质发货单（issue #3768）：本文件只验证入口按钮，单据内容由 ShipmentDoc.test.tsx 覆盖
  ShipmentDoc: () => <div data-testid="shipment-doc">ShipmentDoc</div>,
  // 纸质报价单（issue #4965）：同上 —— 入口按钮在本文件，纸面内容由 QuotationDoc.test.tsx 覆盖
  QuotationDoc: () => <div data-testid="quotation-doc">QuotationDoc</div>,
  // 纸质销售单（三联纸 241mm×140mm，issue #5651）：同上 —— 入口按钮在本文件，
  // 纸面内容由 SalesDoc.test.tsx 覆盖。
  // ⚠️ `@/components/orders` 的 mock 少一个导出 ⇒ 渲染期直接抛（同 OrderUrgencyPanel 那条注释）
  // issue #10567：销售单恢复页级打印实例 + 预览 inline 实例两份，替身同步暴露
  // printTarget / 条件化 @page，测试才能验「打印目标置位 / @page 跟纸型走」
  SalesDoc: ({ media, printTarget, inline }: any) => (
    <div
      data-testid="sales-doc"
      data-media={media ?? 'unset'}
      data-print-media={media ?? 'unset'}
      data-inline={inline ? 'true' : undefined}
      data-print-target={printTarget === 'sales' ? 'sales' : undefined}
      className={printTarget === 'sales' ? 'sales-print-area print-doc' : 'sales-print-area'}
    >
      {printTarget === 'sales' && <style>{printPageRule(media ?? 'continuous-241x140')}</style>}
      SalesDoc
    </div>
  ),
  // issue #11086：加工类型销售单（报价单版式、仅针式一版）—— 本文件验入口/纸型接线，纸面内容由
  // ProcessingSalesDoc.test.tsx 覆盖；替身暴露 printTarget / 纸型，测试才能验「加工销售单只有针式一版」
  ProcessingSalesDoc: ({ printTarget, inline }: any) => (
    <div
      data-testid="processing-sales-doc"
      data-media="continuous-241x140"
      data-print-media="continuous-241x140"
      data-inline={inline ? 'true' : undefined}
      data-print-target={printTarget === 'sales' ? 'sales' : undefined}
      className={printTarget === 'sales' ? 'processing-sales-print-area print-doc' : 'processing-sales-print-area'}
    >
      {printTarget === 'sales' && <style>{printPageRule('continuous-241x140')}</style>}
      ProcessingSalesDoc
    </div>
  ),
  CloseOrderModal: ({ open }: any) => open ? <div data-testid="close-modal">CloseModal</div> : null,
  LogisticsForm: ({ open }: any) => open ? <div data-testid="logistics-form">LogisticsForm</div> : null,
  RefundOrderModal: ({ open, onConfirm }: any) =>
    open ? (
      <div data-testid="refund-modal" role="dialog">
        <button data-testid="confirm-refund-detail" onClick={() => onConfirm({ refundAmount: 500, refundReason: '质量问题' })}>
          确认退款
        </button>
      </div>
    ) : null,
  // 修改订单（issue #5842 / #10387）：入口跳转到 /orders/{id}/edit（复用建单表单）；
  // 表单自身判据在 orders-new*.test.tsx / order-edit-*.test.tsx。
  // 打印层（issue #5914 / #7544）：**走真货**，不替身 —— 本文件要验的正是
  // 「页面唯一入口 → 预览层的单据标签（`docs` / `onSelect` 接线）→ 打印」这条链，
  // 替身成壳会让「选单据」变成空断言（几何自检那半边由 PrintDocPreview.test.tsx 负责）。
  // ⚠️ 仍然显式写出这一条（值 = 真组件直通）：`test_orders_barrel_mock_guard.py` 的 C2 要求
  // 「页面 import 的桶组件在 mock 里都有键」（它不解析 `...actual` 的展开）—— 写在这里既满足
  // 该守卫，又保住「不替身」这一点。
  PrintDocPreview: actual.PrintDocPreview,
  }
})

import OrderDetailPage from '@/app/(dashboard)/orders/[id]/OrderDetail'
import { SALES_PRINT_MEDIA_STORAGE_KEY } from '@/lib/sales-print-media'
import { printPageRule } from '@/lib/print-media'

const mockOrder = {
  id: 'test-order-123',
  orderNo: 'MG202606001',
  status: 'pending_shipment',
  customerName: '张三',
  customerPhone: '13800138000',
  customerAddress: '北京市朝阳区xx小区',
  totalAmount: 1999,
  discountAmount: 0,
  actualAmount: 1999,
  createdAt: '2026-06-20T10:00:00Z',
  paidAt: '2026-06-20T10:30:00Z',
  items: [
    {
      id: 'item1',
      productId: 'prod1',
      productName: '测试窗帘布',
      sku: 'TEST-SKU-001',
      unitPrice: 99.5,
      quantity: 20,
      subtotal: 1990,
      processingInfo: null,
    },
  ],
  processingItems: [],
}

/** issue #11086：布料单销售单保持原纸型选择（针式 / A4）；整单全部布料行才走布料版式 */
const mockFabricOrder = {
  ...mockOrder,
  items: [
    {
      ...mockOrder.items[0],
      processingInfo: { saleForm: '布料', sellingMethod: 'bulk_cut' },
    },
  ],
}

describe('OrderDetailPage', () => {
  // `window.print` 用 `vi.spyOn` 注入，并在**创建它的那个用例里** `printSpy.mockRestore()` 还原。
  //
  // 反例一（#4768 之前）：`window.print = vi.fn() as any` —— **直接赋值** jsdom 的 `window.print`
  // 且从不还原 ⇒ 泄漏到同文件后续用例，让「打印没被调用」这类断言恒真/恒假。
  // 🔴 反例二（#4768 的写法，**本单修的就是它**）：`afterEach(() => vi.restoreAllMocks())` ——
  // 它对**每一个**注册过的 mock 调 `mockRestore()`（= `mockReset()` + `state.restore()`），
  // 而 `mockReset()` 会 `implementation = undefined` ⇒ **本文件的 `vi.fn()` 替身
  // （mockGetOrder / mockConfirmPayment / mockRefundOrder）被清成「返回 undefined」**。
  // 而 RTL 的 `cleanup()` 也在 `afterEach` 且**本文件先跑**（实测：那一刻组件**尚未卸载**）
  // ⇒ 存在「替身已清空、组件仍挂载」的窗口：组件 effect 只要在这个窗口里再跑一次，
  // 页面拿到 `undefined` ⇒ `undefined.then` 同步抛 ⇒ 组件崩 ⇒ **本文件任意用例随机红**、
  // **卡住前端部署**（CI 实测：`ShipOrder.tsx:154`，`deploy-frontend.yml` 的「Unit tests」步）。
  // ⇒ 只还原**自己创建的那个 spy**，不做文件级清场（issue #4773；同根因见 #4496 / #4497）。

  beforeEach(() => {
  // 本机纸型偏好（issue #9868）落在 localStorage：每条用例从「没选过」开始，避免串味
  localStorage.clear()
  mockPush.mockClear()
  // 订单作废入口默认按管理员能力位开启（issue #10182）；单条用例可临时改回 false 验隐藏
  authMock.state.user.capabilities = { voidOrder: true }
  poFixture.current = null
  mockDocHeaders.mockReset().mockResolvedValue({ data: { data: [] } })
  mockRecordPrintLogs.mockReset().mockResolvedValue({ data: { data: { ids: ['pl-1'], printedAt: '2026-10-27T15:22:00+08:00' } } })
  mockListPrintLogs.mockReset().mockResolvedValue({ data: { data: [] } })
    vi.clearAllMocks()
    // 打印站默认「没有在线打印站」（issue #9971：需要它的用例自己覆盖成在线）
    vi.mocked(printStationApi.list).mockResolvedValue({ data: { data: [] } } as never)
    // 本机打印服务默认「终端没开」（issue #10157：需要它的用例自己覆盖成有打印机）
    vi.mocked(fetchLocalPrinters).mockResolvedValue([])
    vi.mocked(fetchLocalPrintStation).mockResolvedValue(null)
    vi.mocked(printStationApi.teamDefaults).mockResolvedValue({ data: { data: [] } } as never)
    vi.mocked(sendLocalPrint).mockResolvedValue({ ok: true })
    mockGetOrder.mockResolvedValue({
      data: { data: mockOrder },
    })
    // 发货读面：默认给「未发货」（空发货单）—— 本文件验的是页面既有区块；三态纸面判据在
    // tests/unit/components/SalesDoc.test.tsx（此处只要形状对得上，不让它抛）
    mockGetOrderShipments.mockResolvedValue({
      data: { data: { order_id: 'test-order-123', status: 'producing', shipments: [] } },
    })
    // 工序读面（issue #6901 / #7274）：默认给「无工序实例」—— 工序清单的**屏幕**判据在
    // ProcessingOrderBlock.test.tsx（纸面自 #7274 起不印工序；此处只要形状对得上，不让它抛）
    mockGetOrderOperations.mockResolvedValue({ data: { data: { positions: [] } } })
  })

  it('should show loading state initially', () => {
    render(<OrderDetailPage />)
    // Loading should show before data resolves
    expect(screen.getByText('加载订单详情...')).toBeInTheDocument()
  })

  it('should render page title after loading', async () => {
    render(<OrderDetailPage />)
    // 使用 findByText 内置 waitFor 避免竞态
    const heading = await screen.findAllByText('订单详情')
    expect(heading.length).toBeGreaterThanOrEqual(1)
  })

  it('不渲染页内重复面包屑：导航路径由 Header 承载，页内不再重复（F13 / #10563）', async () => {
    render(<OrderDetailPage />)
    expect(await screen.findByTestId('order-operation-region')).toBeInTheDocument()
    expect(screen.queryByText('首页')).not.toBeInTheDocument()
    expect(screen.queryByText('销售订单')).not.toBeInTheDocument()
    expect(screen.queryByText('订单/商品')).not.toBeInTheDocument()
  })

  it('should render basic info section', async () => {
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('基础信息')).toBeInTheDocument()
      expect(screen.getByText('MG202606001')).toBeInTheDocument()
    })
    // UI-03：基础信息三列网格在窄屏回到单列，避免时间列撑破页面
    const basicGrid = screen.getByTestId('order-basic-info').querySelector('.grid')!
    expect(basicGrid.className).toContain('grid-cols-1')
    expect(basicGrid.className).toContain('lg:grid-cols-3')
  })

  it('should render customer info section', async () => {
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('收货信息')).toBeInTheDocument()
      expect(screen.getByText('张三')).toBeInTheDocument()
    })
    // UI-03：收货信息两列网格在窄屏回到单列
    const receivingGrid = screen.getByTestId('order-receiving-info').querySelector('.grid')!
    expect(receivingGrid.className).toContain('grid-cols-1')
    expect(receivingGrid.className).toContain('sm:grid-cols-2')
  })

  it('should render product info section', async () => {
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('商品信息')).toBeInTheDocument()
    })
  })

  // ===== 商品明细与作业单区块一致：宽屏主从 + 单份明细（issue #10511）=====
  // 用户 2026-12-25 口径：「订单详情里面的商品明细能不能和作业单区块的设计保持一致」。
  // 作业单区块（#10302）已是「左摘要列表 / 右选中明细 + 工艺规格多列网格」⇒ 商品明细同版式。
  it('商品明细多商品：宽屏主从（左摘要列表 / 右选中明细）+ 单份明细 DOM + 点击切换', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          items: [
            {
              ...mockOrder.items[0],
              id: 'i1',
              productName: '甲布',
              quantity: 2,
              unitPrice: 100,
              amount: 200,
              subtotal: 200,
            },
            {
              ...mockOrder.items[0],
              id: 'i2',
              productName: '乙布',
              quantity: 3,
              unitPrice: 50,
              amount: 150,
              subtotal: 150,
              processingInfo: { colorName: '米白', craft: '韩褶' },
            },
          ],
        },
      },
    })
    render(<OrderDetailPage />)
    const list = await screen.findByTestId('order-product-list')
    const detail = screen.getByTestId('order-product-detail')
    // 明细 DOM 始终只有当前选中项一份
    expect(screen.getAllByTestId('order-product-detail')).toHaveLength(1)
    expect(detail).toHaveAttribute('data-item-index', '0')
    expect(within(detail).getByText('甲布')).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: /甲布/ })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: /乙布/ })).toBeInTheDocument()
    // 宽屏主从网格；窄屏列表 display:contents（明细按 order 插到选中行之后）
    expect(screen.getByTestId('order-product-master-detail').className).toContain('lg:grid-cols-')
    expect(list.className).toContain('contents')
    expect(list.className).toContain('lg:block')
    expect(detail.className).toContain('lg:sticky')
    expect(detail.className).toContain('lg:col-start-2')
    expect(screen.getByTestId('order-product-row-0').style.order).toBe('0')
    expect(screen.getByTestId('order-product-row-1').style.order).toBe('2')
    expect(detail.style.order).toBe('1')

    await userEvent.click(within(list).getByRole('button', { name: /乙布/ }))
    const switched = screen.getByTestId('order-product-detail')
    expect(switched).toHaveAttribute('data-item-index', '1')
    expect(within(switched).getByText('乙布')).toBeInTheDocument()
    expect(switched.style.order).toBe('3')
    // 工艺规格走与作业单同一份多列网格（长字段跨满行由共享组件保证）
    const spec = within(switched).getByTestId('order-craft-spec')
    expect(spec.querySelector('dl')?.className).toContain('auto-fill')
  })

  it('商品明细单商品：直接一张完整明细卡（无主从列表），价格信息可见', async () => {
    render(<OrderDetailPage />)
    const detail = await screen.findByTestId('order-product-detail')
    expect(screen.queryByTestId('order-product-list')).toBeNull()
    expect(within(detail).getByText('测试窗帘布')).toBeInTheDocument()
    const pricing = within(detail).getByTestId('order-item-pricing')
    expect(pricing).toHaveTextContent('单价')
    expect(pricing).toHaveTextContent('¥99.50')
    expect(pricing).toHaveTextContent('¥1,990.00')
  })

  it('商品明细显示宽×高尺寸（旧表格缺失，issue #10511 用户追加）', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          items: [{ ...mockOrder.items[0], width: 2.8, height: 2.6 }],
        },
      },
    })
    render(<OrderDetailPage />)
    const detail = await screen.findByTestId('order-product-detail')
    const attrs = within(detail).getByTestId('order-item-attrs')
    expect(attrs).toHaveTextContent('宽 2.8m')
    expect(attrs).toHaveTextContent('高 2.6m')
  })

  it('should show empty state when order not found', async () => {
    mockGetOrder.mockResolvedValue({ data: { data: null } })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('订单不存在或已被删除')).toBeInTheDocument()
    })
  })

  // ── 读失败 ≠ 不存在（issue #8057）──────────────────────────────────────────
  // 修前形态：`catch` 只 `toastRequestError` + `console.error`，`order` 留在 null ⇒ 页面印
  // 「订单不存在或已被删除」—— 把**没读到**说成**这张单没了**（商家可能据此去重开单）。
  it('读失败：常驻失败锚 + 重试出口，且不印「订单不存在或已被删除」（失败 ≠ 不存在）', async () => {
    mockGetOrder.mockRejectedValueOnce(new Error('boom'))
    render(<OrderDetailPage />)

    const anchor = await screen.findByTestId('order-detail-load-error')
    expect(anchor).toHaveTextContent('加载失败')
    expect(screen.queryByText('订单不存在或已被删除')).toBeNull()

    fireEvent.click(screen.getByTestId('order-detail-load-error-retry'))
    await waitFor(() => expect(mockGetOrder).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('order-detail-load-error')).toBeNull())
    // 重试成功 ⇒ 真页面渲染出来（用 h1 这一处锚点：面包屑里也有「订单详情」四个字）
    expect(await screen.findByRole('heading', { name: '订单详情', level: 1 })).toBeInTheDocument()
  })

  it('费用明细展示优惠金额与实收款（>0 的优惠才占行）', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, discountAmount: 120, actualAmount: 1879 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('实收款')).toBeInTheDocument()
      expect(screen.getByText('优惠金额')).toBeInTheDocument()
    })
  })

  it('费用字段单块展示：卡头不再「订单实收款」，订单金额 / 实收款 / 优惠金额各只出现一次', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, discountAmount: 120, actualAmount: 1879 } },
    })
    render(<OrderDetailPage />)

    await screen.findByTestId('order-fee-breakdown')
    // 用户 2026-11-11 报障：三处重复 —— 卡头旧入口必须撤掉，费用明细是唯一金额面
    expect(screen.queryByText('订单实收款')).not.toBeInTheDocument()
    expect(screen.getAllByText('订单金额')).toHaveLength(1)
    expect(screen.getAllByText('实收款')).toHaveLength(1)
    expect(screen.getAllByText('优惠金额')).toHaveLength(1)
    // 实收款是明细面板里的最后一行（不是另一个独立汇总块）
    expect(screen.getByTestId('fee-breakdown-actual')).toHaveTextContent('¥1,879.00')
  })

  it('基础信息时间单行展示：DateTimeCell inline 输出「YYYY-MM-DD HH:mm」且 whitespace-nowrap', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, paidAt: '2026-11-05T10:30:00+08:00' } },
    })
    render(<OrderDetailPage />)

    const label = await screen.findByText('支付时间：')
    const value = label.parentElement!.querySelector('span.whitespace-nowrap')
    expect(value).toBeTruthy()
    // 单行的机制：根是行内 span、没有两个子 div（默认两行版式才有）；具体格式化由 DateTimeCell.test.tsx
    // 用真 dayjs 钉（本文件 mock 了 dayjs.format，不能在这里断言格式串）
    expect(value!.children.length).toBe(0)
    expect((value!.textContent || '').includes('\n')).toBe(false)
  })

  // ===== 退款展示（目标契约：退款不再改变订单状态，refundAmount>0 表示已退款） =====

  it('renders 已退款 badge when refundAmount > 0 (not depending on refund status)', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          status: 'completed',
          refundAmount: 150,
          refundAt: '2026-06-21T10:00:00Z',
        },
      },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('已退款 ¥150.00')).toBeInTheDocument()
    })
  })

  it('renders 退款时间 in badge when refundAt provided', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          status: 'completed',
          refundAmount: 150,
          refundAt: '2026-06-21T10:00:00Z',
        },
      },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText(/退款时间：/)).toBeInTheDocument()
    })
  })

  it('费用明细在已退款 > 0 时给出扣减行与退款时间', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: { ...mockOrder, status: 'completed', refundAmount: 150, refundAt: '2026-06-21T10:00:00Z' },
      },
    })
    render(<OrderDetailPage />)
    const refundRow = await screen.findByTestId('fee-breakdown-refund')
    expect(refundRow).toHaveTextContent('¥150.00')
    expect(refundRow).toHaveTextContent('2026-06-21')
  })

  it('does NOT render 已退款 when refundAmount is 0 or undefined', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('商品信息')).toBeInTheDocument()
    })
    expect(screen.queryByText('已退款')).not.toBeInTheDocument()
    expect(screen.queryByText('已退款 ¥0.00')).not.toBeInTheDocument()
  })

  it('renders "-" for missing paidAt/shippedAt/receivedAt（存量未采集 ⇒ 占位，不崩不猜）', async () => {
    const noTimes = { ...mockOrder, paidAt: undefined, shippedAt: undefined, receivedAt: undefined }
    mockGetOrder.mockResolvedValue({ data: { data: noTimes } })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('基础信息')).toBeInTheDocument()
    })
    // 支付时间 / 发货时间 / 确认收货时间 行均显示占位符 "-"
    for (const label of ['支付时间：', '发货时间：', '确认收货时间：']) {
      const row = screen.getByText(label).parentElement
      expect(row).toBeTruthy()
      expect(row!.textContent).toContain('-')
    }
  })

  // issue #7078：三个时刻改由**服务端真值**下发（orders.paid_at / shipped_at / received_at）。
  // 这条判据钉住的正是用户真机上那处自相矛盾：状态引导第 1 步「已付款 ✓」+ 基础信息「支付时间 -」
  // （根因 = 屏幕面读后端从不下发的键 ⇒ 恒 "-"，#6882 同类）。
  it('基础信息渲染服务端下发的 支付时间 / 发货时间 / 确认收货时间（不再是恒 -）', async () => {
    const times = {
      paidAt: '2026-06-20T10:30:00Z',
      shippedAt: '2026-06-21T02:00:00Z',
      receivedAt: '2026-06-23T06:00:00Z',
    }
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'completed', ...times } } })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('基础信息')).toBeInTheDocument()
    })
    // 期望值按系统业务时区（缺省 Asia/Shanghai）写死：UTC 10:30/02:00/06:00 ⇒ 18:30/10:00/14:00
    const rows: Array<[string, string, string]> = [
      ['支付时间：', '2026-06-20', '18:30'],
      ['发货时间：', '2026-06-21', '10:00'],
      ['确认收货时间：', '2026-06-23', '14:00'],
    ]
    for (const [label, date, clock] of rows) {
      const cell = screen.getByText(label).parentElement!
      expect(cell.textContent).toContain(date)
      expect(cell.textContent).toContain(clock)
    }
  })

  it('不再渲染「支付交易号」行（后端无真值源 ⇒ 撤下，issue #7078）', async () => {
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'confirmed' } } })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('基础信息')).toBeInTheDocument()
    })
    expect(screen.queryByText('支付交易号：')).not.toBeInTheDocument()
  })

  // ===== 详情页操作区退款按钮（P1：confirmed/producing/shipped/completed 且未退款） =====

  it('待发货（confirmed）未退款订单操作区显示 退款 按钮', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '退款' })).toBeInTheDocument()
    })
  })

  it('已完成未退款订单操作区显示 退款 按钮', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'completed', refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '退款' })).toBeInTheDocument()
    })
  })

  // ===== 打印：页面级**唯一**入口，且不跟订单状态挂钩（issue #7544）=====
  //
  // 改前（#6434）是「订单状态 × 可打单据」矩阵：4 个按钮按状态分支各渲一组，`closed` / `refund`
  // 两个状态**一个按钮都没有**（商家要给客户补一张报价单时是死路）。用户 2026-10-23 的裁定两头都要改：
  // ① **不跟状态挂钩** —— 任何状态都能打；② **收拢成一个入口** —— 点「打印」再选单据、先预览再打出纸。
  //
  // 判据形态 = 表驱动：每个状态断言「**恰好一个**以『打印』开头的按钮」（改前是 4 个），
  // 谁再往状态分支里塞第二个打印入口，这里当场红。

  const ALL_ORDER_STATUSES = [
    'pending_payment',
    'pending_shipment',
    'producing',
    'shipped',
    'completed',
    'closed',
    'refund',
  ]

  it.each(ALL_ORDER_STATUSES)(
    '打印不跟订单状态挂钩（issue #7544）：%s 也有且只有一个「打印」入口',
    async (status) => {
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status, refundAmount: 0 } } })
      render(<OrderDetailPage />)

      // 稳态锚点 = 订单号进 DOM（页面已拿到订单）——**不拿打印按钮当锚点**，
      // 否则「按钮本来就该在」这条判据会退化成「等我自己出现」（空断言）。
      await screen.findAllByText(mockOrder.orderNo)

      expect(screen.getByTestId('order-print-entry')).toBeInTheDocument()
      // 🔴 唯一性：以「打印」开头的按钮**只能有一个**（改前是「打印报价单 / 打印加工单 / 打印销售单 …」
      // 并排铺开）—— 这条就是「收拢成统一入口」本体的机器读数。
      expect(screen.getAllByRole('button', { name: /^打印/ })).toHaveLength(1)
    },
  )

  it('打印层：未派单只有报价单/销售单；**没有**发货单、也没有加工单/水洗唛（issue #7902 闸门）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)

      await user.click(screen.getByTestId('order-print-entry'))

      // 打开预览 ≠ 出纸（纸是耗材，issue #5914）
      expect(printSpy).not.toHaveBeenCalled()

      // 报价单 / 销售单：与订单状态无关，任何单子都能打
      expect(screen.getByTestId('print-preview-doc-sales')).toHaveTextContent('销售单')
      expect(screen.getByTestId('print-preview-doc-quotation')).toHaveTextContent('报价单')
      // 🔴 发货单**整体退场**（用户 2026-10-27 逐字「移除发货单打印」）
      expect(screen.queryByTestId('print-preview-doc-shipment')).toBeNull()
      // 🔴 未派单 ⇒ 加工单 / 水洗唛**不出现**（不是出现后打开是白纸）
      expect(screen.queryByTestId('print-preview-doc-processing')).toBeNull()
      expect(screen.queryByTestId('print-preview-doc-labels')).toBeNull()

      // issue #10945：默认定位报价单（A4）
      expect(screen.getByTestId('print-preview-doc-quotation')).toHaveAttribute('aria-pressed', 'true')
      expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')

      // 换成销售单再换回报价单：预览与纸型跟着换，但**仍然没出纸**
      await user.click(screen.getByTestId('print-preview-doc-sales'))
      expect(printPreviewMedia()).toHaveTextContent('241mm × 140mm')
      await user.click(screen.getByTestId('print-preview-doc-quotation'))
      expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')
      expect(printSpy).not.toHaveBeenCalled()

      await user.click(screen.getByTestId('print-preview-print'))
      expect(printSpy).toHaveBeenCalledTimes(1)
      // 出纸即留痕（issue #7902）：一条流水，单据类型 = 报价单
      await waitFor(() => expect(mockRecordPrintLogs).toHaveBeenCalledTimes(1))
      expect(mockRecordPrintLogs.mock.calls[0][1].docs[0].docType).toBe('quotation')
    } finally {
      printSpy.mockRestore()
    }
  })

  it('派单后（成品帘）：打印层多出「加工单 + 水洗唛」，并可从联合打印逐张出纸（issue #7902）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      poFixture.current = {
        id: 'po-1',
        orderId: 'test-order-123',
        processingOrderNo: 'JG-2026-0001',
        orderNo: mockOrder.orderNo,
        customerName: mockOrder.customerName,
        status: 'in_processing',
        order_kind: 'processing',
        items: [],
      }
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'producing', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)

      await user.click(screen.getByTestId('order-print-entry'))

      // 派单产物 = 加工单 + 水洗唛（面料单才没有水洗唛）
      expect(screen.getByTestId('print-preview-doc-processing')).toHaveTextContent('加工单')
      expect(screen.getByTestId('print-preview-doc-labels')).toHaveTextContent('水洗唛')
      // A4 加工单的纸型读数
      await user.click(screen.getByTestId('print-preview-doc-processing'))
      expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')

      // ---- 联合打印：勾选面板默认只勾当前这份，可全选，然后逐张出纸 ----
      await user.click(screen.getByTestId('print-batch-entry'))
      expect(screen.getByTestId('print-batch-panel')).toBeInTheDocument()
      // 默认只勾「当前正在看的那一份」（纸是耗材，不默认全打）
      expect(screen.getByTestId('print-batch-doc-processing')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByTestId('print-batch-doc-sales')).toHaveAttribute('aria-checked', 'false')

      await user.click(screen.getByTestId('print-batch-toggle-all'))
      // 四份纸全选（报价单 / 销售单 / 加工单 / 水洗唛）
      for (const t of ['quotation', 'sales', 'processing', 'labels']) {
        expect(screen.getByTestId(`print-batch-doc-${t}`)).toHaveAttribute('aria-checked', 'true')
      }
      // issue #10280：点单据框只切换预览、不改勾选；勾选只能点方形勾选框
      await user.click(screen.getByTestId('print-batch-switch-sales'))
      expect(screen.getByTestId('print-batch-doc-sales')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByTestId('print-batch-switch-sales')).toHaveAttribute('aria-pressed', 'true')
      // issue #10567：销售单与其它单据同一条 HTML 打印通道 ⇒ 四份纸一起勾选、一起逐张出纸
      expect(screen.getByTestId('print-batch-switch-processing')).toHaveAttribute('aria-pressed', 'false')

      await user.click(screen.getByTestId('print-batch-start'))

      // issue #10239：开始后自动按顺序把 4 张全出完 —— 不用逐张点「下一张」，也没有「下一张」按钮
      await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(4))
      expect(screen.queryByTestId('print-batch-next')).toBeNull()
      // 全部出完 ⇒ 回到普通打印
      await waitFor(() => expect(screen.queryByTestId('print-batch-progress')).toBeNull())
      expect(screen.getByTestId('print-preview-print')).toHaveTextContent('打印')
      // 每张出纸各写一条流水
      expect(mockRecordPrintLogs).toHaveBeenCalledTimes(4)
    } finally {
      printSpy.mockRestore()
    }
  })

  it('打印预览单据抬头（issue #10373）：默认选中默认抬头，可切换；本机打印 payload 带所选抬头 id', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      mockDocHeaders.mockResolvedValue({
        data: {
          data: [
            { id: 1, companyName: '总店', address: '总店地址', phone: '0571-1', isDefault: true },
            { id: 2, companyName: '分店', address: '分店地址', phone: '0571-2', isDefault: false },
          ],
        },
      })
      vi.mocked(fetchLocalPrinters).mockResolvedValue([{ name: 'TSC TTP-244 Pro', isDefault: true }])
      vi.mocked(printStationApi.createLocalPage).mockResolvedValue({
        data: { data: { url: 'https://merchant.migaozn.com/print/tok-1' } },
      } as never)
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))

      const select = await screen.findByTestId('print-header-select')
      expect(select).toHaveValue('1')
      // 切换抬头（只影响本次打印，不回写默认）
      fireEvent.change(select, { target: { value: '2' } })
      expect(select).toHaveValue('2')

      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() =>
        expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalledWith(
          expect.objectContaining({ docHeaderId: 2 }),
        ),
      )
    } finally {
      printSpy.mockRestore()
    }
  })

  it('水洗唛抬头下拉（issue #11017）：客户定制 title + 公司抬头，默认选中客户定制 title，出纸不传公司抬头 id', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      poFixture.current = {
        id: 'po-1',
        orderId: 'test-order-123',
        processingOrderNo: 'JG-2026-0001',
        orderNo: mockOrder.orderNo,
        customerName: mockOrder.customerName,
        status: 'in_processing',
        order_kind: 'processing',
        items: [],
      }
      mockDocHeaders.mockResolvedValue({
        data: {
          data: [
            { id: 1, companyName: '总店', address: '总店地址', phone: '0571-1', isDefault: true },
            { id: 2, companyName: '分店', address: '分店地址', phone: '0571-2', isDefault: false },
          ],
        },
      })
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'producing', washLabelTitle: '客户专属布艺' } },
      })
      vi.mocked(fetchLocalPrinters).mockResolvedValue([{ name: 'TSC TTP-244 Pro', isDefault: true }])
      vi.mocked(printStationApi.createLocalPage).mockResolvedValue({
        data: { data: { url: 'https://merchant.migaozn.com/print/tok-1' } },
      } as never)
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-labels'))

      const select = (await screen.findByTestId('print-header-select')) as HTMLSelectElement
      expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
        '客户专属布艺（默认）',
        '总店',
        '分店',
      ])
      expect(select).toHaveValue('0')
      const previewCompany = within(screen.getByTestId('print-preview-paper')).getAllByTestId(
        'task-card-company',
      )[0]
      expect(previewCompany).toHaveTextContent('客户专属布艺')

      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() => expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalled())
      const payload = vi.mocked(printStationApi.createLocalPage).mock.calls[0][0]
      expect(payload.docTarget).toBe('labels')
      expect(payload).not.toHaveProperty('docHeaderId')
    } finally {
      printSpy.mockRestore()
    }
  })

  it('水洗唛抬头下拉（issue #11017）：选公司抬头 ⇒ 纸面按该公司名出纸，本机打印 payload 带该抬头 id', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      poFixture.current = {
        id: 'po-1',
        orderId: 'test-order-123',
        processingOrderNo: 'JG-2026-0001',
        orderNo: mockOrder.orderNo,
        customerName: mockOrder.customerName,
        status: 'in_processing',
        order_kind: 'processing',
        items: [],
      }
      mockDocHeaders.mockResolvedValue({
        data: {
          data: [
            { id: 1, companyName: '总店', address: '总店地址', phone: '0571-1', isDefault: true },
            { id: 2, companyName: '分店', address: '分店地址', phone: '0571-2', isDefault: false },
          ],
        },
      })
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'producing', washLabelTitle: '客户专属布艺' } },
      })
      vi.mocked(fetchLocalPrinters).mockResolvedValue([{ name: 'TSC TTP-244 Pro', isDefault: true }])
      vi.mocked(printStationApi.createLocalPage).mockResolvedValue({
        data: { data: { url: 'https://merchant.migaozn.com/print/tok-1' } },
      } as never)
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-labels'))

      const select = (await screen.findByTestId('print-header-select')) as HTMLSelectElement
      fireEvent.change(select, { target: { value: '2' } })
      expect(select).toHaveValue('2')
      const previewCompany = within(screen.getByTestId('print-preview-paper')).getAllByTestId(
        'task-card-company',
      )[0]
      expect(previewCompany).toHaveTextContent('分店')
      expect(previewCompany).not.toHaveTextContent('客户专属布艺')

      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() =>
        expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalledWith(
          expect.objectContaining({ docTarget: 'labels', docHeaderId: 2 }),
        ),
      )
    } finally {
      printSpy.mockRestore()
    }
  })

  it('站点默认出纸（issue #10665）：没有浏览器记忆时用本机打印站默认；有显式记忆时仍以记忆优先', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      vi.mocked(fetchLocalPrinters).mockResolvedValue([
        { name: 'TSC TTP-244 Pro', isDefault: true },
        { name: 'HP LaserJet Pro MFP M126a' },
      ])
      vi.mocked(fetchLocalPrintStation).mockResolvedValue({ stationId: 30, stationName: '客服5电脑' })
      vi.mocked(printStationApi.teamDefaults).mockResolvedValue({
        data: {
          data: [
            {
              docTarget: 'sales',
              mediaId: 'continuous-241x140',
              printerName: 'HP LaserJet Pro MFP M126a',
            },
          ],
        },
      } as never)
      vi.mocked(printStationApi.createLocalPage).mockResolvedValue({
        data: { data: { url: 'https://merchant.migaozn.com/print/tok-1' } },
      } as never)
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-sales'))

      // 站点默认（sales · 241×140 → HP）优先于本机默认（TSC），且不依赖远程打印站权限
      await waitFor(() =>
        expect(screen.getByTestId('print-station-select')).toHaveValue('local::HP LaserJet Pro MFP M126a'),
      )
      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() =>
        expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalledWith(
          expect.objectContaining({ printerName: 'HP LaserJet Pro MFP M126a' }),
        ),
      )
    } finally {
      printSpy.mockRestore()
    }
  })

  it('站点默认出纸（issue #10665）：浏览器已有显式记忆时不被站点默认覆盖', async () => {
    vi.mocked(fetchLocalPrinters).mockResolvedValue([
      { name: 'TSC TTP-244 Pro', isDefault: true },
      { name: 'HP LaserJet Pro MFP M126a' },
    ])
    vi.mocked(fetchLocalPrintStation).mockResolvedValue({ stationId: 30, stationName: '客服5电脑' })
    vi.mocked(printStationApi.teamDefaults).mockResolvedValue({
      data: {
        data: [
          {
            docTarget: 'sales',
            mediaId: 'continuous-241x140',
            printerName: 'HP LaserJet Pro MFP M126a',
          },
        ],
      },
    } as never)
    localStorage.setItem(
      'migao.print.destination.sales.continuous-241x140',
      JSON.stringify({ kind: 'local', printerName: 'TSC TTP-244 Pro' }),
    )
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))

    await waitFor(() => expect(vi.mocked(printStationApi.teamDefaults)).toHaveBeenCalledWith(30))
    expect(screen.getByTestId('print-station-select')).toHaveValue('local::TSC TTP-244 Pro')
  })

  it('本机打印机自动列出（不需要配对），主「打印」走本机服务静默出纸并记住配置（issue #10157）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      vi.mocked(fetchLocalPrinters).mockResolvedValue([{ name: 'TSC TTP-244 Pro', isDefault: true }])
      vi.mocked(printStationApi.createLocalPage).mockResolvedValue({
        data: { data: { url: 'https://merchant.migaozn.com/print/tok-1' } },
      } as never)
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))

      // 打开预览即探测本机终端：默认出纸位置 = 本机默认打印机（没有任何配对）
      expect(await screen.findByTestId('print-station-select')).toHaveValue('local::TSC TTP-244 Pro')
      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() =>
        expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalledWith({
          printerName: 'TSC TTP-244 Pro',
          docTarget: 'quotation',
          orderId: 'test-order-123',
          mediaId: 'a4',
        }),
      )
      await waitFor(() =>
        expect(vi.mocked(sendLocalPrint)).toHaveBeenCalledWith(
          'https://merchant.migaozn.com/print/tok-1',
          'TSC TTP-244 Pro',
        ),
      )
      expect(printSpy).not.toHaveBeenCalled()
      // issue #10368：本机打印成功也要写订单打印流水
      await waitFor(() => expect(mockRecordPrintLogs).toHaveBeenCalledTimes(1))
      expect(mockRecordPrintLogs.mock.calls[0][1].docs[0]).toMatchObject({ docType: 'quotation' })
      expect(
        JSON.parse(localStorage.getItem('migao.print.destination.quotation.a4') ?? 'null'),
      ).toMatchObject({ kind: 'local', printerName: 'TSC TTP-244 Pro' })
    } finally {
      printSpy.mockRestore()
    }
  })

  it('打印在途期间不再受理第二次打印：按钮显示打印中并禁用，只生成一份打印页（issue #10419）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      let resolveLocal: (value: { ok: boolean }) => void = () => {}
      vi.mocked(fetchLocalPrinters).mockResolvedValue([{ name: 'TSC TTP-244 Pro', isDefault: true }])
      vi.mocked(printStationApi.createLocalPage).mockResolvedValue({
        data: { data: { url: 'https://merchant.migaozn.com/print/tok-1' } },
      } as never)
      vi.mocked(sendLocalPrint).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveLocal = resolve
          }),
      )
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))

      await user.click(await screen.findByTestId('print-preview-print'))
      // 在途：按钮禁用 + 文案给出反馈（不再是「点了没反应」）
      await waitFor(() => expect(screen.getByTestId('print-preview-print')).toBeDisabled())
      expect(screen.getByTestId('print-preview-print')).toHaveTextContent('打印中')
      // 在途期间再点（含绕过 disabled 的直接点击）与启动联合打印 ⇒ 都不得新建第二份打印页/任务
      fireEvent.click(screen.getByTestId('print-preview-print'))
      fireEvent.click(screen.getByTestId('print-preview-print'))
      await user.click(screen.getByTestId('print-batch-entry'))
      await user.click(screen.getByTestId('print-batch-start'))
      expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalledTimes(1)
      expect(vi.mocked(sendLocalPrint)).toHaveBeenCalledTimes(1)

      // 在途那一次完成后才恢复可点
      resolveLocal({ ok: true })
      await waitFor(() => expect(screen.getByTestId('print-preview-print')).not.toBeDisabled())
      expect(vi.mocked(printStationApi.createLocalPage)).toHaveBeenCalledTimes(1)
      expect(vi.mocked(sendLocalPrint)).toHaveBeenCalledTimes(1)
      expect(printSpy).not.toHaveBeenCalled()
    } finally {
      printSpy.mockRestore()
    }
  })

  it('本机/远程打印机都没有时给出可行动的本机网络提示（issue #10369）', async () => {
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))
    expect(await screen.findByTestId('local-print-hint')).toHaveTextContent('访问本机网络')
  })

  it('有远程打印站打印机但本机打印机为空时仍给出本机网络提示（issue #10383）', async () => {
    vi.mocked(printStationApi.list).mockResolvedValue({
      data: {
        data: [
          {
            id: 5,
            name: '客服6电脑',
            platform: 'windows',
            agentVersion: '1.0.0',
            printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
            online: true,
            lastSeenAt: null,
            createdAt: null,
          },
        ],
      },
    } as never)
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))
    expect(await screen.findByTestId('local-print-hint')).toHaveTextContent('访问本机网络')
  })

  it('打印面板选好打印站打印机后，主「打印」直接下发静默出纸并记住该单据配置（issue #10157）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
    const onlineStation = {
      id: 5,
      name: '客服6电脑',
      platform: 'windows',
      agentVersion: '1.0.0',
      printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
      online: true,
      lastSeenAt: null,
      createdAt: null,
    }
    vi.mocked(printStationApi.list).mockResolvedValue({ data: { data: [onlineStation] } } as never)
    vi.mocked(printStationApi.createJob).mockResolvedValue({
      data: { data: { id: 77, status: 'dispatched' } },
    } as never)
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))

    await user.selectOptions(
      await screen.findByTestId('print-station-select'),
      'station:5::HP LaserJet Pro MFP M126a',
    )
    await user.click(screen.getByTestId('print-preview-print'))
    await waitFor(() =>
      expect(vi.mocked(printStationApi.createJob)).toHaveBeenCalledWith({
        stationId: 5,
        printerName: 'HP LaserJet Pro MFP M126a',
        docTarget: 'quotation',
        orderId: 'test-order-123',
        mediaId: 'a4',
      }),
    )
    expect(printSpy).not.toHaveBeenCalled()
    // issue #10368：打印站下发成功也要写订单打印流水
    await waitFor(() => expect(mockRecordPrintLogs).toHaveBeenCalledTimes(1))
    expect(mockRecordPrintLogs.mock.calls[0][1].docs[0]).toMatchObject({ docType: 'quotation' })
    expect(
      JSON.parse(localStorage.getItem('migao.print.destination.quotation.a4') ?? 'null'),
    ).toMatchObject({ kind: 'station', stationId: 5, printerName: 'HP LaserJet Pro MFP M126a' })
    } finally {
      printSpy.mockRestore()
    }
  })

  it('联合打印按单据各自绑定出纸：报价单/销售单绑定不同打印站，各自从自己的打印机出纸（issue #10291）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      const stationA = {
        id: 5,
        name: '客服6电脑',
        platform: 'windows',
        agentVersion: '1.0.0',
        printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
        online: true,
        lastSeenAt: null,
        createdAt: null,
      }
      const stationB = {
        id: 6,
        name: '客服7电脑',
        platform: 'windows',
        agentVersion: '1.0.0',
        printers: [{ name: 'TSC TTP-244 Pro', isDefault: true }],
        online: true,
        lastSeenAt: null,
        createdAt: null,
      }
      vi.mocked(printStationApi.list).mockResolvedValue({ data: { data: [stationA, stationB] } } as never)
      vi.mocked(printStationApi.createJob).mockResolvedValue({
        data: { data: { id: 77, status: 'dispatched' } },
      } as never)
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-sales'))

      // 销售单绑定打印站 A
      await user.selectOptions(
        await screen.findByTestId('print-station-select'),
        'station:5::HP LaserJet Pro MFP M126a',
      )
      // 打开联合打印面板：点单据框只切换预览，给报价单绑定打印站 B
      await user.click(screen.getByTestId('print-batch-entry'))
      await user.click(screen.getByTestId('print-batch-switch-quotation'))
      expect(screen.getByTestId('print-batch-doc-quotation')).toHaveAttribute('aria-checked', 'false')
      await user.selectOptions(
        await screen.findByTestId('print-station-select'),
        'station:6::TSC TTP-244 Pro',
      )

      await user.click(screen.getByTestId('print-batch-toggle-all'))
      await user.click(screen.getByTestId('print-batch-start'))
      // 第 1 张 = 报价单 → 站 B；第 2 张 = 销售单 → 站 A（不被「上一次默认」覆盖）
      await waitFor(() =>
        expect(vi.mocked(printStationApi.createJob)).toHaveBeenNthCalledWith(1, {
          stationId: 6,
          printerName: 'TSC TTP-244 Pro',
          docTarget: 'quotation',
          orderId: 'test-order-123',
          mediaId: 'a4',
        }),
      )
      await waitFor(() =>
        expect(vi.mocked(printStationApi.createJob)).toHaveBeenNthCalledWith(2, {
          stationId: 5,
          printerName: 'HP LaserJet Pro MFP M126a',
          docTarget: 'sales',
          orderId: 'test-order-123',
          mediaId: 'continuous-241x140',
        }),
      )
      await waitFor(() => expect(vi.mocked(printStationApi.createJob)).toHaveBeenCalledTimes(2))
      expect(printSpy).not.toHaveBeenCalled()
      // 各自绑定落盘
      expect(
        JSON.parse(localStorage.getItem('migao.print.destination.sales.continuous-241x140') ?? 'null'),
      ).toMatchObject({ kind: 'station', stationId: 5, printerName: 'HP LaserJet Pro MFP M126a' })
      expect(
        JSON.parse(localStorage.getItem('migao.print.destination.quotation.a4') ?? 'null'),
      ).toMatchObject({ kind: 'station', stationId: 6, printerName: 'TSC TTP-244 Pro' })
    } finally {
      printSpy.mockRestore()
    }
  })

  it('联合打印某张出纸失败 ⇒ 停在当张可重试，重试成功后自动接着出下一张（issue #10239）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      const onlineStation = {
        id: 5,
        name: '客服6电脑',
        platform: 'windows',
        agentVersion: '1.0.0',
        printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
        online: true,
        lastSeenAt: null,
        createdAt: null,
      }
      vi.mocked(printStationApi.list).mockResolvedValue({ data: { data: [onlineStation] } } as never)
      vi.mocked(printStationApi.createJob)
        .mockResolvedValueOnce({
          data: { data: { id: 1, status: 'pending', errorMessage: '打印机离线' } },
        } as never)
        .mockResolvedValue({ data: { data: { id: 2, status: 'dispatched' } } } as never)
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.selectOptions(
        await screen.findByTestId('print-station-select'),
        'station:5::HP LaserJet Pro MFP M126a',
      )

      await user.click(screen.getByTestId('print-batch-entry'))
      await user.click(screen.getByTestId('print-batch-toggle-all'))
      await user.click(screen.getByTestId('print-batch-start'))

      // 第 1 张（报价单）下发失败 ⇒ 停在当张，可重试；不得自动跳过
      await waitFor(() => expect(vi.mocked(printStationApi.createJob)).toHaveBeenCalledTimes(1))
      expect(screen.getByTestId('print-batch-progress')).toHaveTextContent('联合打印 1/2')
      expect(screen.getByTestId('print-preview-print')).toHaveTextContent('打印这一张')

      // 重试成功 ⇒ 自动接着出第 2 张（销售单），无需手点「下一张」
      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() => expect(vi.mocked(printStationApi.createJob)).toHaveBeenCalledTimes(3))
      await waitFor(() => expect(screen.queryByTestId('print-batch-progress')).toBeNull())
    } finally {
      printSpy.mockRestore()
    }
  })

  it('派单后（面料单 outbound）：有「面料单」但**没有**水洗唛（issue #7891 裁定）', async () => {
    poFixture.current = {
      id: 'po-2',
      orderId: 'test-order-123',
      processingOrderNo: 'JG-2026-0002',
      orderNo: mockOrder.orderNo,
      customerName: mockOrder.customerName,
      status: 'in_processing',
      order_kind: 'outbound',
      items: [],
    }
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'producing', refundAmount: 0 } } })
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))

    expect(screen.getByTestId('print-preview-doc-processing')).toHaveTextContent('面料单')
    expect(screen.queryByTestId('print-preview-doc-labels')).toBeNull()
  })

  it('打印流水视图：入口在打印预览表头，订单明细页不再常驻（issue #7964）', async () => {
    mockListPrintLogs.mockResolvedValue({
      data: {
        data: [
          {
            id: 'pl-1',
            docType: 'sales',
            docTitle: '销售单',
            mediaId: 'continuous-241x140',
            sheets: 1,
            channel: 'browser',
            status: 'fired',
            operatorName: '王五',
            orderStatus: 'shipped',
            createdAt: '2026-10-27T15:22:00+08:00',
          },
        ],
      },
    })
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)

    // ① 订单明细页不再有流水区块（用户 2026-10-28「不要放到订单明细中」）—— 也不该先读一次
    expect(screen.queryByTestId('order-print-logs')).toBeNull()
    expect(mockListPrintLogs).not.toHaveBeenCalled()

    // ② 打开打印层 ⇒ 表头有入口；**点开后才读**（打开预览本身不多打一条读请求）
    await user.click(screen.getByTestId('order-print-entry'))
    expect(screen.queryByTestId('order-print-logs')).toBeNull()
    expect(mockListPrintLogs).not.toHaveBeenCalled()
    await user.click(screen.getByTestId('print-preview-logs-entry'))

    const panel = await screen.findByTestId('order-print-logs')
    expect(panel).toHaveTextContent('销售单')
    expect(panel).toHaveTextContent('王五')
    expect(panel).toHaveTextContent('241×140mm')
    expect(screen.getByTestId('print-log-pl-1')).toBeInTheDocument()

    // ③ 流水视图打开时纸面与打印动作退场（流水不属于纸面、不随纸印出）
    expect(screen.queryByTestId('print-preview-paper')).toBeNull()
    expect(screen.queryByTestId('print-preview-actions')).toBeNull()
    expect(screen.getByTestId('print-preview-logs-entry')).toHaveTextContent('返回预览')
  })

  it('已关闭订单也能打开打印层（改前这个状态一张单据都打不出来）', async () => {
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'closed', refundAmount: 0 } } })
    render(<OrderDetailPage />)

    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))

    expect(screen.getByTestId('print-preview')).toBeInTheDocument()
  })

  it('🔴 销售单与其它单据同通道（issue #10567）：点打印直接 window.print，不开新标签页 / 不生成 PDF + 记打印流水', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-sales'))
      // 不再有「会生成 PDF 并在新标签页打开」的事前提示
      expect(screen.queryByTestId('print-preview-hint')).toBeNull()
      await user.click(screen.getByTestId('print-preview-print'))

      await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1))
      // 不弹新标签页（不再有 PDF 中间页）
      expect(openSpy).not.toHaveBeenCalled()
      // 打印目标已置位 ⇒ 页级 HTML 实例带 data-print-target（只让销售单上纸）
      await waitFor(() =>
        expect(
          document.querySelector('.processing-sales-print-area[data-print-target="sales"]')
        ).toHaveAttribute('data-print-media', 'continuous-241x140')
      )
      // 打印流水照记
      await waitFor(() => expect(mockRecordPrintLogs).toHaveBeenCalledTimes(1))
      expect(mockRecordPrintLogs.mock.calls[0][1].docs[0].docType).toBe('sales')
      expect(mockRecordPrintLogs.mock.calls[0][1].docs[0].mediaId).toBe('continuous-241x140')
    } finally {
      printSpy.mockRestore()
      openSpy.mockRestore()
    }
  })

  it('其它单据（报价单）仍走 window.print()（销售单与它同一通道）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-quotation'))
      await user.click(screen.getByTestId('print-preview-print'))
      expect(printSpy).toHaveBeenCalledTimes(1)
    } finally {
      printSpy.mockRestore()
    }
  })

  it('打印用例跑完后 window.print 必须已还原（否则泄漏到后续用例 ⇒「没打印」类断言恒真/恒假）', () => {
    // 反向护栏：删掉上面那条用例的 `finally { printSpy.mockRestore() }` ⇒ 本判据必红。
    expect(vi.isMockFunction(window.print)).toBe(false)
  })

  // ===== 销售单纸型可选（issue #9868，用户 2026-12-15 逐字「应该让用户可以选择打印格式比较好，
  // 万一其他客户想打印A4纸张呢」「切换后就变成了默认格式」；打印通道 issue #10567 起与其它单据一致）=====
  // 判据：默认 241×140；切 A4 后 **预览纸框 / 预览里的 SalesDoc / 单据标签 / 页级打印实例的 @page /
  // 打印流水 mediaId** 一起变；切换记在本机（下次打开就是新的默认）；坏值回落默认；
  // 其它单据不出现选择器；联合打印里的销售单也遵守当前选择。
  it('销售单纸型选择（issue #9868）：默认 241×140，切 A4 后预览 / SalesDoc / @page / 流水同步，并记住为下次默认', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockFabricOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockFabricOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-sales'))

      // ① 默认 = 针式连续纸 241×140；选择器可访问（radiogroup + radio），文案是人话、不露介质 id
      const choice = screen.getByTestId('print-media-choice')
      expect(choice).toHaveAttribute('role', 'radiogroup')
      expect(choice).toHaveAccessibleName('打印纸型')
      expect(screen.getByTestId('print-media-option-continuous-241x140')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByTestId('print-media-option-continuous-241x140')).toHaveTextContent('针式连续纸 241×140')
      expect(screen.getByTestId('print-media-option-a4')).toHaveAttribute('aria-checked', 'false')
      expect(screen.getByTestId('print-media-option-a4')).toHaveTextContent('A4')
      expect(choice).not.toHaveTextContent('continuous-241x140')
      expect(printPreviewMedia()).toHaveTextContent('241mm × 140mm')
      expect(within(screen.getByTestId('print-preview-paper')).getByTestId('sales-doc')).toHaveAttribute(
        'data-media',
        'continuous-241x140'
      )

      // ② 切 A4：预览纸框 / 预览里的 SalesDoc / 单据标签行 三处一起变，并写本机偏好
      await user.click(screen.getByTestId('print-media-option-a4'))
      expect(screen.getByTestId('print-media-option-a4')).toHaveAttribute('aria-checked', 'true')
      expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')
      expect(within(screen.getByTestId('print-preview-paper')).getByTestId('sales-doc')).toHaveAttribute(
        'data-media',
        'a4'
      )
      expect(screen.getByTestId('print-preview-doc-sales')).toHaveTextContent('210×297mm')
      expect(localStorage.getItem(SALES_PRINT_MEDIA_STORAGE_KEY)).toBe('a4')

      // ③ 打印走 window.print（issue #10567），页级 HTML 实例的 @page 纸型跟当前选择走 + 流水 mediaId 同步
      await user.click(screen.getByTestId('print-preview-print'))
      await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1))
      const pageSales = document.querySelector<HTMLElement>('.sales-print-area[data-print-target="sales"]')
      expect(pageSales?.getAttribute('data-print-media')).toBe('a4')
      const pageStyles = Array.from(pageSales?.querySelectorAll('style') ?? [])
        .map((el) => el.textContent ?? '')
        .join('\n')
      expect(pageStyles).toContain('@page { size: A4; margin: 0; }')
      await waitFor(() => expect(mockRecordPrintLogs).toHaveBeenCalledTimes(1))
      expect(mockRecordPrintLogs.mock.calls[0][1].docs[0].mediaId).toBe('a4')

      // ④ 重新挂载（= 下次打开）⇒ 默认就是上次切到的 A4（「切换后就变成了默认格式」）
      cleanup()
      render(<OrderDetailPage />)
      const user2 = userEvent.setup()
      await screen.findAllByText(mockFabricOrder.orderNo)
      await user2.click(screen.getByTestId('order-print-entry'))
      await user2.click(screen.getByTestId('print-preview-doc-sales'))
      expect(screen.getByTestId('print-media-option-a4')).toHaveAttribute('aria-checked', 'true')
      expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')
      expect(within(screen.getByTestId('print-preview-paper')).getByTestId('sales-doc')).toHaveAttribute(
        'data-media',
        'a4'
      )
    } finally {
      printSpy.mockRestore()
    }
  })

  it('销售单纸型：本机记住的值是坏值 ⇒ 回落默认 241×140（不崩）', async () => {
    localStorage.setItem(SALES_PRINT_MEDIA_STORAGE_KEY, 'not-a-paper')
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockFabricOrder, status: 'shipped', refundAmount: 0 } } })
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockFabricOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))
    await user.click(screen.getByTestId('print-preview-doc-sales'))
    expect(screen.getByTestId('print-media-option-continuous-241x140')).toHaveAttribute('aria-checked', 'true')
    expect(printPreviewMedia()).toHaveTextContent('241mm × 140mm')
    expect(within(screen.getByTestId('print-preview-paper')).getByTestId('sales-doc')).toHaveAttribute(
      'data-media',
      'continuous-241x140'
    )
  })

  it('纸型选择器只给销售单：默认报价单不出现，切销售单才出现（issue #9868 / #10945）', async () => {
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockFabricOrder, status: 'shipped', refundAmount: 0 } } })
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockFabricOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))
    // issue #10945：默认定位报价单（A4），无销售单纸型选择器
    expect(screen.queryByTestId('print-media-choice')).toBeNull()
    expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')
    await user.click(screen.getByTestId('print-preview-doc-sales'))
    expect(screen.getByTestId('print-media-choice')).toBeInTheDocument()
    await user.click(screen.getByTestId('print-preview-doc-quotation'))
    expect(screen.queryByTestId('print-media-choice')).toBeNull()
    expect(printPreviewMedia()).toHaveTextContent('210mm × 297mm')
  })

  it('加工类型销售单只留针式一版（issue #11086）：没有 A4 选项、本机 A4 偏好不漏、走报价单版式', async () => {
    localStorage.setItem(SALES_PRINT_MEDIA_STORAGE_KEY, 'a4')
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
    render(<OrderDetailPage />)
    const user = userEvent.setup()
    await screen.findAllByText(mockOrder.orderNo)
    await user.click(screen.getByTestId('order-print-entry'))
    await user.click(screen.getByTestId('print-preview-doc-sales'))
    // 没有纸型选择器（加工销售单只有一版）
    expect(screen.queryByTestId('print-media-choice')).toBeNull()
    expect(printPreviewMedia()).toHaveTextContent('241mm × 140mm')
    const paper = within(screen.getByTestId('print-preview-paper'))
    expect(paper.getByTestId('processing-sales-doc')).toHaveAttribute(
      'data-media',
      'continuous-241x140'
    )
    // 页级打印实例也是连续纸 / 报价单版式组件
    expect(document.querySelector('.processing-sales-print-area')).toBeTruthy()
    expect(document.querySelector('.sales-print-area')).toBeNull()
  })

  it('联合打印里的销售单也遵守当前选择的纸型（issue #9868 / #10567）', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      mockGetOrder.mockResolvedValue({ data: { data: { ...mockFabricOrder, status: 'shipped', refundAmount: 0 } } })
      render(<OrderDetailPage />)
      const user = userEvent.setup()
      await screen.findAllByText(mockFabricOrder.orderNo)
      await user.click(screen.getByTestId('order-print-entry'))
      await user.click(screen.getByTestId('print-preview-doc-sales'))
      await user.click(screen.getByTestId('print-media-option-a4'))

      // 联合打印：候选 = 报价单 → 销售单（顺序即出纸顺序）
      await user.click(screen.getByTestId('print-batch-entry'))
      await user.click(screen.getByTestId('print-batch-toggle-all'))
      await user.click(screen.getByTestId('print-batch-start'))
      // 第 1 张 = 报价单，第 2 张 = 销售单：都走 window.print，自动连续出完（issue #10239）
      await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2))
      // 最后一张销售单的页级 HTML 实例：@page 仍是当前选择的 A4
      const pageSales = document.querySelector<HTMLElement>('.sales-print-area[data-print-target="sales"]')
      expect(pageSales?.getAttribute('data-print-media')).toBe('a4')
      const pageStyles = Array.from(pageSales?.querySelectorAll('style') ?? [])
        .map((el) => el.textContent ?? '')
        .join('\n')
      expect(pageStyles).toContain('@page { size: A4; margin: 0; }')
    } finally {
      printSpy.mockRestore()
    }
  })

  it('报价单在页面级挂载一份（不进 Modal；每页只挂一份）', async () => {
    mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } } })
    render(<OrderDetailPage />)

    await screen.findAllByText(mockOrder.orderNo)
    expect(screen.getAllByTestId('quotation-doc')).toHaveLength(1)
  })

  // ===== 工序清单读面接线（issue #6901）=====
  //
  // 🔴 「加了 prop 不等于接线」：**屏幕**加工单块（含「复制全部」文本）靠本页把
  // `GET /api/admin/production/orders/{id}/operations` 的结果传下去 —— 没有真实调用方时
  // 工序清单在生产里**永远不出现**，而组件单测喂夹具会全绿（本仓反复复发的假绿形态）。
  // 本用例直连**真实调用路径**（页面 → 读面 → state）；`ProcessingOrderBlock` 端子行逐值由
  // ProcessingOrderBlock.test.tsx 的工序用例负责（本文件把该组件替身成空壳）。
  // 🔴 纸面 `ProcessingDoc` 自 issue #7274 起**不再接收** `operations`（工序细节不上纸）。
  // 接线面的机械证据另见 PR body 的 `grep -n "operations={orderOperations}"`（现在只剩加工单块那一处）。
  it('🔴 工序读面接线（issue #6901）：详情页按订单 id 取 `orders/{id}/operations` 并向下传', async () => {
    const operations = [
      {
        order_item_id: 'item1',
        position_name: '布帘',
        operations: [
          { id: 'op-1', operation: '精裁-布', logical_name: '精裁', unit: '米', qty: 20, status: 'pending' },
        ],
      },
    ]
    mockGetOrderOperations.mockResolvedValue({ data: { data: { positions: operations } } })
    // 加工单块只在「订单含加工项」时渲染（`hasProcessing`）—— 夹具与真页面同形
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'producing', processingItems: [{ id: 'pi-1', name: '打孔', quantity: 2 }] } },
    })

    const { container } = render(<OrderDetailPage />)
    // 稳态锚点 = 订单号进 DOM（页面已拿到订单）
    await screen.findAllByText(mockOrder.orderNo)

    // ① 真调了既有读面，且引用的是**本订单** id（缺这行 ⇒ 页面根本不取工序）
    await waitFor(() => expect(mockGetOrderOperations).toHaveBeenCalledWith('test-order-123'))
    // ② 页面到达稳态：加工单块渲染出来、没被工序读面拖垮，也没有失败态文案
    //    （issue #7544 起加工单块不再自带打印按钮 —— 打印统一走页面级入口，故锚点换回页面事实）
    expect(screen.getByTestId('po-block')).toBeInTheDocument()
    expect(container.textContent).not.toContain('加载订单详情失败')
  })

  // issue #10796：整卷面料单（无作业单）靠 isFabricOrder 区分「没标售卖形态」⇒ 页面必须把布料行信号传给作业单块
  it('#10796 订单含布料行 ⇒ 把 isFabricOrder 传给作业单块（整卷面料单不再误报「没标售卖形态」）', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          work_order_kind: null,
          items: [
            {
              ...mockOrder.items[0],
              processingInfo: { saleForm: '布料', sellingMethod: 'full_roll' },
            },
          ],
        },
      },
    })

    render(<OrderDetailPage />)
    await screen.findAllByText(mockOrder.orderNo)

    expect(await screen.findByTestId('po-block')).toHaveAttribute('data-is-fabric', 'true')
  })

  // issue #10385：工人换批后，订单详情的「作业单」块要能看到分配批 ≠ 实际裁剪批
  it('🔴 裁剪批次已变更（issue #10385）：作业单块展示分配批 → 实际裁剪批提示', async () => {
    mockGetOrderOperations.mockResolvedValue({
      data: {
        data: {
          positions: [],
          work_logs: [
            {
              operation_name: '裁剪',
              logical_name: '裁剪',
              position: '布帘',
              worker_name: '验收裁剪',
              qualified_qty: 1,
              work_type: 'normal',
              assigned_batch_no: 'PC-20261220-0001',
              actual_batch_no: 'PC-20261222-0001',
              created_at: '2026-12-22T00:08:25+08:00',
            },
          ],
        },
      },
    })
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'producing', processingItems: [{ id: 'pi-1', name: '打孔', quantity: 2 }] } },
    })

    render(<OrderDetailPage />)
    await screen.findAllByText(mockOrder.orderNo)

    const notice = await screen.findByTestId('batch-change-notice')
    expect(notice).toHaveTextContent('PC-20261220-0001')
    expect(notice).toHaveTextContent('PC-20261222-0001')
  })

  // 缺值面：读面失败 ⇒ 工序块**不出现**（不印空表），且**不拖垮**订单详情（同页其它读面照常）。
  it('🔴 工序读面失败 ⇒ 页面不出现工序块，订单详情照常渲染（失败隔离，issue #6901）', async () => {
    mockGetOrderOperations.mockRejectedValue(new Error('boom'))

    render(<OrderDetailPage />)
    // 稳态锚点 = 订单号进 DOM（页面已拿到订单）
    await screen.findAllByText(mockOrder.orderNo)
    await waitFor(() => expect(mockGetOrderOperations).toHaveBeenCalledWith('test-order-123'))

    expect(screen.queryAllByTestId('po-item-operation')).toHaveLength(0)
    // 纸面级 testid 也不该出现（工序块整块不出现，不印占位表头）
    expect(screen.queryByText('工序')).not.toBeInTheDocument()
  })

  it('编辑物流弹窗回填已落库的发货人（存量为空时也可在此补齐）', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          status: 'shipped',
          refundAmount: 0,
          logistics: { logisticsCompany: '顺丰速运', trackingNo: 'SF1', shipperName: '王五' },
        },
      },
    })
    render(<OrderDetailPage />)

    await userEvent.setup().click(await screen.findByRole('button', { name: '编辑物流' }))

    // LogisticsForm 在本文件被 mock 成占位 div；此处只锁定「弹窗被打开」这一可见结果，
    // 回填细节由 LogisticsForm/发货人字段的组件测试与后端落库测试覆盖
    expect(await screen.findByTestId('logistics-form')).toBeInTheDocument()
  })

  it('已退款订单（refundAmount > 0）操作区不显示 退款 按钮', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'completed', refundAmount: 500 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('已退款 ¥500.00')).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: '退款' })).not.toBeInTheDocument()
  })

  it('待付款订单操作区不显示 退款 按钮', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认付款' })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: '退款' })).not.toBeInTheDocument()
  })

  it('点击 退款 弹出退款弹窗，提交调用 refundOrder 并重新加载订单', async () => {
    const user = userEvent.setup()
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'completed', refundAmount: 0 } },
    })
    mockRefundOrder.mockResolvedValue({ data: { success: true } })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '退款' })).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: '退款' }))
    expect(screen.getByTestId('refund-modal')).toBeInTheDocument()

    await user.click(screen.getByTestId('confirm-refund-detail'))
    await waitFor(() => {
      expect(mockRefundOrder).toHaveBeenCalledWith('test-order-123', { refundAmount: 500, refundReason: '质量问题' })
    })
    // 成功后重新加载订单详情
    await waitFor(() => {
      expect(mockGetOrder.mock.calls.length).toBeGreaterThanOrEqual(2)
    })
  })

  // ===== 收款方式（issue #10357）：详情展示 + 确认付款弹窗选择 =====

  it('确认付款弹窗：可选收款方式（其他 + 自定义名称），随确认请求提交；详情顶部展示收款方式', async () => {
    const user = userEvent.setup()
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          status: 'pending',
          refundAmount: 0,
          paymentMethod: 'wechat',
        },
      },
    })
    mockConfirmPayment.mockResolvedValue({ data: { success: true } })
    render(<OrderDetailPage />)
    await waitFor(() => expect(screen.getByRole('button', { name: '确认付款' })).toBeInTheDocument())
    expect(screen.getByText('微信')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '确认付款' }))
    const dialog = await screen.findByRole('dialog')
    const select = within(dialog).getByTestId('confirm-payment-method')
    expect(select).toHaveValue('wechat')
    await user.selectOptions(select, 'other')
    await user.type(within(dialog).getByTestId('confirm-payment-method-remark'), '承兑汇票')
    await user.click(within(dialog).getByRole('button', { name: '确定' }))

    await waitFor(() => {
      expect(mockConfirmPayment).toHaveBeenCalledWith('test-order-123', {
        paymentMethod: 'other',
        paymentMethodRemark: '承兑汇票',
      })
    })
  })

  // ===== 确认付款失败：错误提示去重（issue #2923，case UI-019） =====

  it('确认付款失败：拦截器已提示具体错误 → 页面不再重复弹通用提示、弹窗保持打开', async () => {
    const user = userEvent.setup()
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
    })
    const stockError = new Error('商品「测试9999」库存不足')
    markErrorToastShown(stockError) // 模拟拦截器已 toast 具体错误并打标记
    mockConfirmPayment.mockRejectedValue(stockError)
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认付款' })).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: '确认付款' }))
    await user.click(screen.getByRole('button', { name: '确定' }))
    await waitFor(() => {
      expect(mockConfirmPayment).toHaveBeenCalledWith('test-order-123', {
        paymentMethod: '',
        paymentMethodRemark: '',
      })
    })
    // 拦截器已提示 → 页面不叠加通用错误
    expect(toast.error).not.toHaveBeenCalledWith('确认付款失败')
    // 失败不关闭确认弹窗
    expect(screen.getByText(/确认已收到付款/)).toBeInTheDocument()
  })

  it('确认付款失败：未经拦截器的错误 → 仍显示通用 fallback 提示', async () => {
    const user = userEvent.setup()
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
    })
    mockConfirmPayment.mockRejectedValue(new Error('client-side error'))
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认付款' })).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: '确认付款' }))
    await user.click(screen.getByRole('button', { name: '确定' }))
    await waitFor(() => {
      expect(mockConfirmPayment).toHaveBeenCalled()
    })
    expect(toast.error).toHaveBeenCalledWith('确认付款失败')
  })

  // ===== 修改订单入口（issue #5842：买家未付款 = 待付款，商家可改内容） =====

  it('待付款订单：显示「修改订单」入口，点击后跳转到修改订单页（不再是弹框）', async () => {
    const user = userEvent.setup()
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('edit-order-content')).toBeInTheDocument()
    })

    const entry = screen.getByTestId('edit-order-content')
    expect(entry).toHaveTextContent('修改订单')
    await user.click(entry)
    expect(mockPush).toHaveBeenCalledWith('/orders/test-order-123/edit')
  })

  it('已确认订单且关联加工单仍是「已生成」（初始化）⇒ 显示「修改订单」入口（issue #10387）', async () => {
    const user = userEvent.setup()
    poFixture.current = {
      id: 'po-1',
      orderId: 'test-order-123',
      processingOrderNo: 'JG-2026-0001',
      orderNo: mockOrder.orderNo,
      customerName: mockOrder.customerName,
      status: 'generated',
      order_kind: 'processing',
      items: [],
    }
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    const entry = await screen.findByTestId('edit-order-content')
    await user.click(entry)
    expect(mockPush).toHaveBeenCalledWith('/orders/test-order-123/edit')
  })

  it('已确认订单且加工单已发加工 ⇒ 显示「修改订单」入口（改后由操作员确认是否截停，issue #10418）', async () => {
    poFixture.current = {
      id: 'po-1',
      orderId: 'test-order-123',
      processingOrderNo: 'JG-2026-0001',
      orderNo: mockOrder.orderNo,
      customerName: mockOrder.customerName,
      status: 'issued',
      order_kind: 'processing',
      items: [],
    }
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
    })
    render(<OrderDetailPage />)
    expect(await screen.findByTestId('edit-order-content')).toBeInTheDocument()
  })

  it('非待付款订单（已确认待发货）且无加工单：**不**显示「修改订单」入口（界面不给死路）', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, status: 'confirmed', paidAt: '2026-06-20T10:30:00Z' } },
    })
    render(<OrderDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('商品信息')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('edit-order-content')).not.toBeInTheDocument()
  })
  // ===== 费用构成可见（issue #5843）：商品合计 + 加工费 + 其它构成 = 订单金额 =====
  //
  // 用户 2026-10-01 报障读数：某单「商品合计 ¥245.14」与「订单金额 ¥368.74」之间那笔
  // **¥123.60 加工费在页面上任何位置都不出现**（差额 = 10.3 米 × ¥12.00/米）。
  // 本组钉的是**页面读得出来的等式**（不是「接口里有这个字段」）：
  //   ① 含加工费 ⇒ 出现加工费行，其值 = 落库 Σ `items[].processingFee`（**不重算**）；
  //   ② 等式闭合：页面上读到的 商品合计 + 加工费 + 其它构成 = 订单金额；
  //   ③ 布料单（本来就没有加工费）⇒ 不出现加工费行、不出现 `¥0.00` 行；
  //   ④ 未定价行 ⇒ 显式「未定价」+ 点名组合，**不渲染 `¥0.00`**。
  describe('费用构成可见（issue #5843）', () => {
    /** 用户报障那一单：单价 ¥23.80 × 10.3 米 = 245.14；10.3 米 × ¥12.00/米 = 123.60；订单金额 368.74 */
    const reportedItem = {
      id: 'item-1',
      productId: 'prod-1',
      productName: '全遮光雪尼尔',
      sku: 'SKU-1',
      unitPrice: 23.8,
      quantity: 10.3,
      amount: 245.14,
      subtotal: 245.14,
      processingFee: 123.6,
      processingInfo: {
        colorName: '米白',
        processingFeeDetail: {
          composition: '韩褶 + 定型',
          unit_price: 12,
          meters: 10.3,
          fee_source: 'matched',
          amount: 123.6,
        },
      },
    }
    const reportedOrder = {
      ...mockOrder,
      totalAmount: 368.74,
      actualAmount: 368.74,
      items: [reportedItem],
    }

    /** 页面上的金额读数（`¥1,234.56` → `1234.56`）—— 判据读的是**页面**，不是 props */
    const amountOf = (testId: string): number => {
      const text = screen.getByTestId(testId).textContent ?? ''
      const matched = text.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
      if (!matched) throw new Error(`「${testId}」里没有金额读数：${JSON.stringify(text)}`)
      return Number(matched[0])
    }

    it('复现读数：这笔 ¥123.60 必须在页面上出现（改前整页金额读数里没有它）', async () => {
      mockGetOrder.mockResolvedValue({ data: { data: reportedOrder } })
      const { container } = render(<OrderDetailPage />)
      await screen.findByTestId('order-fee-breakdown')
      // 改前实测：整页金额读数只有 [¥245.14（金额列）, ¥245.14（商品合计列）, ¥368.74（订单金额）]
      // —— 差额 123.60 **一个渲染点都没有**（这就是「账对不上」）。
      const amounts = (container.textContent ?? '').replace(/,/g, '').match(/¥\d+\.\d{2}/g) ?? []
      expect(amounts, `页面上的金额读数 = ${JSON.stringify(amounts)}`).toContain('¥123.60')
    })

    it('等式闭合：页面上读到的 商品合计 + 加工费 = 订单金额', async () => {
      mockGetOrder.mockResolvedValue({ data: { data: reportedOrder } })
      render(<OrderDetailPage />)
      await screen.findByTestId('order-fee-breakdown')

      const goods = amountOf('fee-breakdown-goods')
      const fee = amountOf('fee-breakdown-processing')
      const orderTotal = amountOf('fee-breakdown-order-total')

      expect(goods).toBeCloseTo(245.14, 2)
      expect(fee).toBeCloseTo(123.6, 2) // = 落库 Σ items[].processingFee
      expect(orderTotal).toBeCloseTo(368.74, 2)
      expect(goods + fee).toBeCloseTo(orderTotal, 2)

      // 「看得见」= 等式本身在页面上有一行（不是只能自己心算）
      const equation = screen.getByTestId('fee-breakdown-equation').textContent ?? ''
      expect(equation).toContain('¥245.14')
      expect(equation).toContain('¥123.60')
      expect(equation).toContain('¥368.74')
    })

    it('行级算式：米数 × 单价/米 = 金额（与 OrderItemList 同一份算式实现）', async () => {
      mockGetOrder.mockResolvedValue({ data: { data: reportedOrder } })
      render(<OrderDetailPage />)
      await screen.findByTestId('fee-breakdown-line')
      expect(screen.getByTestId('fee-breakdown-line')).toHaveTextContent(
        '10.3 米 × ¥12.00/米 = ¥123.60'
      )
    })

    it('只展示落库快照、不重算：单价/米数与行金额不一致时以落库值为准', async () => {
      // 若详情页自己乘（9.99 × 10.3 = 102.90）⇒ 与订单金额对不上；落库值是 123.60 ⇒ 必须显示 123.60
      mockGetOrder.mockResolvedValue({
        data: {
          data: {
            ...reportedOrder,
            items: [
              {
                ...reportedItem,
                processingInfo: {
                  processingFeeDetail: {
                    composition: '韩褶 + 定型',
                    unit_price: 9.99,
                    meters: 10.3,
                    fee_source: 'manual',
                    amount: 123.6,
                  },
                },
              },
            ],
          },
        },
      })
      render(<OrderDetailPage />)
      await screen.findByTestId('fee-breakdown-processing')
      expect(amountOf('fee-breakdown-processing')).toBeCloseTo(123.6, 2)
      expect(screen.queryByText('¥102.90')).toBeNull()
      // 人工改价必须显式可见（与 OrderItemList 同一标记）
      expect(screen.getByTestId('order-fee-breakdown')).toHaveTextContent('人工改价')
    })

    it('布料单（无加工费）：费用明细仍在，但不出现加工费行、不出现 ¥0.00 行', async () => {
      mockGetOrder.mockResolvedValue({
        data: {
          data: {
            ...mockOrder,
            totalAmount: 1990,
            actualAmount: 1990,
            items: [{ ...mockOrder.items[0], subtotal: 1990, amount: 1990, processingInfo: null }],
          },
        },
      })
      render(<OrderDetailPage />)
      await screen.findByTestId('order-fee-breakdown') // 页面已加载（不是「还没渲染完」的假绿）
      expect(screen.getByTestId('fee-breakdown-goods')).toHaveTextContent('¥1,990.00')
      expect(screen.getByTestId('fee-breakdown-order-total')).toHaveTextContent('¥1,990.00')
      expect(screen.getByTestId('fee-breakdown-actual')).toHaveTextContent('¥1,990.00')
      expect(screen.queryByTestId('fee-breakdown-processing')).toBeNull()
      expect(document.body.textContent || '').not.toContain('¥0.00')
    })

    it('未定价行：显式「未定价」+ 点名组合，不渲染 ¥0.00', async () => {
      mockGetOrder.mockResolvedValue({
        data: {
          data: {
            ...reportedOrder,
            totalAmount: 245.14,
            actualAmount: 245.14,
            items: [
              {
                ...reportedItem,
                processingFee: 0,
                processingInfo: {
                  processingFeeDetail: {
                    composition: '韩褶 + 定型',
                    items: ['韩褶', '定型'],
                    fee_source: 'unpriced',
                    amount: 0,
                  },
                },
              },
            ],
          },
        },
      })
      render(<OrderDetailPage />)
      const note = await screen.findByTestId('fee-breakdown-unpriced')
      expect(note).toHaveTextContent('未定价')
      expect(note).toHaveTextContent('韩褶 + 定型') // 点名组合（口径 = 新增订单页 unpricedCombinationLabel）
      expect(note).not.toHaveTextContent('¥0.00')
      // 未定价那半按 0 计 ⇒ 不出现「加工费 ¥0.00」（与「本来就不收」长得一样）
      expect(screen.queryByTestId('fee-breakdown-processing')).toBeNull()
    })

    it('差额非 0：显式「其它构成」解释行，等式仍然在页面上闭合', async () => {
      mockGetOrder.mockResolvedValue({
        data: {
          // 商品 245.14 + 加工 123.60 = 368.74，而订单金额是 373.74 ⇒ 差额 5.00 必须有解释行
          data: { ...reportedOrder, totalAmount: 373.74, actualAmount: 373.74 },
        },
      })
      render(<OrderDetailPage />)
      await screen.findByTestId('fee-breakdown-other')
      const goods = amountOf('fee-breakdown-goods')
      const fee = amountOf('fee-breakdown-processing')
      const other = amountOf('fee-breakdown-other')
      const orderTotal = amountOf('fee-breakdown-order-total')
      expect(other).toBeCloseTo(5, 2)
      expect(goods + fee + other).toBeCloseTo(orderTotal, 2)
    })
  })

  // ===== #5846：整卷售卖 —— 订单行**看得见**「整卷 N + 散剪 M 米」 =====
  //
  // 用户 2026-10-01 报的缺口：渲染分配文案的 `rollAllocationText` 只存在于 `OrderItemList`，
  // 而**没有任何页面渲染它**（导出 + 单测都有，就是没接线）⇒ 商家在订单详情看不到卷数。
  // 本单把它接到详情页的商品明细行上（与明细组件**同一份** `RollAllocationNote`）。
  it('#5846: 订单行带 rollCount / rollLengthM ⇒ 详情页渲染「整卷 1 + 散剪 40 米」', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          items: [{ ...mockOrder.items[0], quantity: 100, rollCount: 1, rollLengthM: 60 }],
        },
      },
    })
    render(<OrderDetailPage />)

    const el = await screen.findByTestId('roll-allocation')
    expect(el.textContent).toContain('整卷 1 + 散剪 40 米')
  })

  it('#5846 改判: 卷数有值、每卷米数没记 ⇒ 详情页渲染「整卷 2 卷（未记每卷米数）」（意图可见、不编米数）', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          items: [{ ...mockOrder.items[0], quantity: 100, rollCount: 2, rollLengthM: null }],
        },
      },
    })
    render(<OrderDetailPage />)

    const el = await screen.findByTestId('roll-allocation')
    expect(el.textContent).toContain('整卷 2 卷（未记每卷米数）')
    expect(el.textContent).not.toMatch(/散剪/)
    expect(el.textContent).not.toMatch(/\d+\s*米/)
  })

  it('#5846: **两列都为空** ⇒ 详情页不渲染（既有「缺值不渲染」口径不变；只有长度没有卷数同样不渲染）', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: {
          ...mockOrder,
          items: [{ ...mockOrder.items[0], quantity: 100, rollCount: null, rollLengthM: null }],
        },
      },
    })
    render(<OrderDetailPage />)

    await screen.findByText('测试窗帘布')
    expect(screen.queryByTestId('roll-allocation')).toBeNull()
  })

  // ===== issue #7850：「收货信息」块补「物流方式」「物流公司」两格读数 =====
  //
  // 病：下单页自 issue #5840 起把「常用物流方式 / 物流公司」当必填（`order-logistics-type` /
  // `order-logistics-company`），服务端落在 `orders.logistics_type` / `logistics_company` 两列，
  // 详情读面也已透出（`Order.logisticsType` / `Order.logisticsCompany`）；但详情页「收货信息」块
  // 只印收货人 / 联系电话 / 收货地址三行 ⇒ 商家在详情页看不到这一单走快递还是物流专线、哪家承运。
  //
  // 谁会红：把 OrderDetail.tsx「收货信息」块里那两格 `InfoRow`（物流类型 / 物流公司）删掉 ⇒
  // 下面两条全红（`findByText('物流类型：')` 直接超时）。
  //
  // 口径（#4419 既有裁定）：缺值印 `-`，**不得**把「未登记」臆造成「快递」——
  // 故「物流类型」复用 `lib/logistics.ts` 的 `logisticsTypeText()`（缺值 ⇒ null），
  // **不**走表单口径的 `logisticsTypeLabel()`（那个缺值回落「快递」，是给下拉框用的）。
  //
  // 术语（issue #8080）：标签必须是「物流类型」—— 「物流方式」在本系统里专指 `shippingMethod`
  // （物流发货 / 无需物流），拿它印 `logistics_type` 就是同一个词两套口径。
  // 负控：把 label 改回「物流方式」⇒ 下面 `findByText` 超时。
  it('#10891: 收货信息块用一行「物流/快递」显示承运商（与新增订单页常用物流/快递同一份数据）', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, logisticsType: 'express', logisticsCompany: '顺丰' } },
    })
    render(<OrderDetailPage />)

    // 行 = InfoRow 的 div（标签 span + 取值 span）；整行文本逐字断言
    const row = await screen.findByText('物流/快递：')
    expect(row.parentElement?.textContent).toBe('物流/快递：顺丰')
    // 合并后不再保留单独两行
    expect(screen.queryByText('物流类型：')).toBeNull()
    expect(screen.queryByText('物流公司：')).toBeNull()
    // 负控（issue #8080）：这一格不得再叫「物流方式」（那是发货方式的专名）
    expect(screen.queryByText('物流方式：')).toBeNull()
  })

  it('#10891: 物流/快递缺值 ⇒ 印 `-`，不得臆造「快递」', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, logisticsType: null, logisticsCompany: null } },
    })
    render(<OrderDetailPage />)

    const row = await screen.findByText('物流/快递：')
    expect(row.parentElement?.textContent).toBe('物流/快递：-')
    // 负控：本夹具没有任何物流真值 ⇒ 整页不得出现被臆造出来的「快递」
    expect(screen.queryByText('快递')).toBeNull()
  })

  // ===== 安装信息（issue #7856）=====
  // 两个字段都是「只存只印」的附注；屏幕上的口径与相邻行一致：
  // 订单级的**安装小区**缺值显示 `-`（信息面要读得全），件级的**安装位置**缺值**不渲染**该行
  // （与「部位备注」同一口径：不占位、不印 `-`）。

  it('#7856: 安装小区有值 ⇒ 收货信息区显示，且**不**与收货地址互相回填', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { ...mockOrder, installCommunity: '春江花园 3栋2单元 502' } },
    })
    render(<OrderDetailPage />)

    const label = await screen.findByText('安装小区：')
    expect(label.parentElement?.textContent).toBe('安装小区：春江花园 3栋2单元 502')
    // 收货地址仍在原位（两个事实、两个地址，不合并）
    expect(screen.getByText('收货地址：').parentElement?.textContent).toBe(
      '收货地址：北京市朝阳区xx小区'
    )
  })

  it('#7856: 安装小区缺值 ⇒ `-`（与相邻行同口径，不留白、不 undefined）', async () => {
    render(<OrderDetailPage />)
    const label = await screen.findByText('安装小区：')
    expect(label.parentElement?.textContent).toBe('安装小区：-')
  })

  it('#7856: 安装位置（件级）有值 ⇒ 该行渲染「安装位置 主卧」', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: { ...mockOrder, items: [{ ...mockOrder.items[0], installRoom: '主卧' }] },
      },
    })
    render(<OrderDetailPage />)

    const el = await screen.findByTestId('order-item-install-room')
    expect(el.textContent).toBe('安装位置主卧')
  })

  it('#7856: 安装位置缺值 ⇒ 该行**不渲染**（不显示 `-`、不显示空行）', async () => {
    render(<OrderDetailPage />)
    await screen.findByText('测试窗帘布')
    expect(screen.queryByTestId('order-item-install-room')).toBeNull()
  })

  // ── issue #8066（扫描器判据①「读失败被吞」收口）────────────────────────────
  // 改前：`loadOperations` 的 catch 里 `setOrderOperations([])` 且不表达失败 ⇒ 屏幕加工单块
  // 一个工序都不印 ⇒ 商家读成「这单还没派工序」，而真相是没读到。
  it('工序清单读失败：常驻失败锚在场 + 重试只重发这一条读面（不重取订单详情）', async () => {
    mockGetOrderOperations.mockRejectedValueOnce(new Error('operations down'))
    render(<OrderDetailPage />)

    const anchor = await screen.findByTestId('order-operations-read-error')
    expect(anchor).toHaveTextContent('工序清单读取失败')
    expect(anchor).toHaveTextContent('不是「这单没有工序」')

    const orderCalls = mockGetOrder.mock.calls.length
    const opCalls = mockGetOrderOperations.mock.calls.length
    mockGetOrderOperations.mockResolvedValue({ data: { data: { positions: [] } } })
    fireEvent.click(screen.getByTestId('order-operations-read-error-retry'))
    await waitFor(() => expect(screen.queryByTestId('order-operations-read-error')).toBeNull())
    // 重试**真的**重发工序读面，且**不**顺带重取订单详情（失败隔离：一条失败不拖另一条）
    expect(mockGetOrderOperations.mock.calls.length).toBe(opCalls + 1)
    expect(mockGetOrder.mock.calls.length).toBe(orderCalls)
  }, 20_000) // ⏱ 整例 20s：失败面等到底时 RTL 的 asyncUtilTimeout 是 5s（否则红成 Test timed out = 没跑到断言）

  // ===== 三区展示与操作层级（issue #8838）=====
  //
  // 用户 2026-11-07 口径：订单详情按「商品信息 / 作业单 / 可操作」三区展示；
  // **整体操作**（打印 / 确认付款 / 发货 / 确认收货 / 退款 / 修改订单 / 关闭订单）在页面顶部，
  // **局部操作**贴对应信息（编辑物流 → 收货信息）。
  // 用户 2026-11-09 追加口径：加急/到货日**上收页面顶部**，与「订单操作」合并为同一个模块
  // （不再留在基础信息内 —— 改前按 #8838 落在基础信息，本组第 4 条随口径改判）。
  //
  // 本组判的是**渲染位置**（谁在哪个区域里、谁不在），不是「页面上有这句话」——
  // 后者在改前同样成立，判不出「操作与信息穿插」这个被投诉的形态。
  describe('三区展示与操作层级（issue #8838）', () => {
    it('三区齐备：操作区在顶部，商品信息区内含基础信息/商品明细/收货信息，作业单独立成区', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      const goods = screen.getByTestId('order-goods-region')
      const workOrder = screen.getByTestId('order-work-order-region')

      // 商品信息区域 = 三块同区（不是三张各自漂在不同位置的卡）
      expect(within(goods).getByTestId('order-basic-info')).toBeInTheDocument()
      expect(within(goods).getByTestId('order-product-info')).toBeInTheDocument()
      expect(within(goods).getByTestId('order-receiving-info')).toBeInTheDocument()
      // 作业单区域承载作业单块
      expect(within(workOrder).getByTestId('po-block')).toBeInTheDocument()

      // 页面顺序：整体操作区 → 商品信息区 → 作业单区（整体操作在页面顶部）
      expect(
        operation.compareDocumentPosition(goods) & Node.DOCUMENT_POSITION_FOLLOWING,
        '「订单操作」区应在商品信息区域之前（整体操作在页面顶部）',
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(
        goods.compareDocumentPosition(workOrder) & Node.DOCUMENT_POSITION_FOLLOWING,
        '商品信息区域应在作业单区域之前',
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    })

    it('待付款：修改订单/关闭订单/确认付款/打印都在顶部操作区，商品信息区域内没有整体操作', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      const goods = screen.getByTestId('order-goods-region')

      for (const name of ['修改订单', '关闭订单', '确认付款']) {
        expect(within(operation).getByRole('button', { name })).toBeInTheDocument()
        expect(within(goods).queryByRole('button', { name })).toBeNull()
      }
      expect(within(operation).getByTestId('order-print-entry')).toBeInTheDocument()
      expect(within(goods).queryByTestId('order-print-entry')).toBeNull()
    })

    it('待发货：退款/发货在顶部操作区，不穿插进商品信息区域', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      const goods = screen.getByTestId('order-goods-region')

      expect(within(operation).getByRole('button', { name: '退款' })).toBeInTheDocument()
      expect(within(operation).getByRole('button', { name: '发货' })).toBeInTheDocument()
      expect(within(goods).queryByRole('button', { name: '退款' })).toBeNull()
      expect(within(goods).queryByRole('button', { name: '发货' })).toBeNull()
    })

    it('加急/到货日与订单操作同区：面板在顶部操作区内，基础信息内不再有它；编辑物流仍贴收货信息', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      const goods = screen.getByTestId('order-goods-region')
      const receiving = within(goods).getByTestId('order-receiving-info')
      const basic = within(goods).getByTestId('order-basic-info')

      // 用户 2026-11-09 口径：加急/到货日整块上收页面顶部，与「订单操作」同一张区域卡
      // （改前按 #8838 落在基础信息内 ⇒ 这里判的是**渲染位置**，两侧都判，防「两处入口」半回退）
      expect(within(operation).getByTestId('order-urgency-panel')).toBeInTheDocument()
      expect(within(basic).queryByTestId('order-urgency-panel')).toBeNull()
      expect(within(goods).queryByTestId('order-urgency-panel')).toBeNull()

      // 编辑物流仍是收货信息的局部操作：贴着收货信息、不在顶部操作区
      expect(within(receiving).getByRole('button', { name: '编辑物流' })).toBeInTheDocument()
      expect(within(operation).queryByRole('button', { name: '编辑物流' })).toBeNull()
    })
  })

  // ===== 订单操作模块重排（issue #8898）=====
  // 用户 2026-11-11 口径：状态/进度与操作按钮上下分离、主次操作同排，看不出动线。
  // 判据 = **分组位置**：左列 flow（状态 + 进度），右列 primary（下一步主操作）+
  // secondary（退款/修改/关闭）；打印仍在卡头。
  describe('订单操作模块重排（issue #8898）', () => {
    it('已发货：状态/进度在左，确认收货是右列主操作，退款在次操作组', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'shipped', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      await within(operation).findByRole('button', { name: '确认收货' })
      const flow = within(operation).getByTestId('order-operation-flow')
      const primary = within(operation).getByTestId('order-operation-primary')
      const secondary = within(operation).getByTestId('order-operation-secondary')

      expect(within(flow).queryByTestId('order-status-badge')).toBeNull()
      expect(within(flow).getByTestId('order-progress')).toBeInTheDocument()
      expect(within(primary).getByRole('button', { name: '确认收货' })).toBeInTheDocument()
      expect(within(secondary).getByRole('button', { name: '退款' })).toBeInTheDocument()
      // 打印仍是卡头唯一入口
      expect(within(operation).getByTestId('order-print-entry')).toBeInTheDocument()
    })

    it('待付款：确认付款是唯一主操作，修改订单/关闭订单在次操作组', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      await within(operation).findByRole('button', { name: '确认付款' })
      const flow = within(operation).getByTestId('order-operation-flow')
      const primary = within(operation).getByTestId('order-operation-primary')
      const secondary = within(operation).getByTestId('order-operation-secondary')

      expect(within(flow).queryByTestId('order-status-badge')).toBeNull()
      expect(within(flow).getByTestId('order-progress')).toBeInTheDocument()
      expect(within(primary).getByRole('button', { name: '确认付款' })).toBeInTheDocument()
      expect(within(secondary).getByRole('button', { name: '修改订单' })).toBeInTheDocument()
      expect(within(secondary).getByRole('button', { name: '关闭订单' })).toBeInTheDocument()
    })

    it('待发货：发货是右列主操作，退款在次操作组', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      await within(operation).findByRole('button', { name: '发货' })
      const flow = within(operation).getByTestId('order-operation-flow')
      const primary = within(operation).getByTestId('order-operation-primary')
      const secondary = within(operation).getByTestId('order-operation-secondary')

      expect(within(flow).queryByTestId('order-status-badge')).toBeNull()
      expect(within(flow).getByTestId('order-progress')).toBeInTheDocument()
      expect(within(primary).getByRole('button', { name: '发货' })).toBeInTheDocument()
      expect(within(secondary).getByRole('button', { name: '退款' })).toBeInTheDocument()
    })

    it('已完成：右列不再给主操作按钮，只保留退款次操作', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'completed', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      const primary = within(operation).getByTestId('order-operation-primary')
      const secondary = within(operation).getByTestId('order-operation-secondary')

      expect(within(primary).queryByRole('button')).toBeNull()
      expect(primary).toHaveTextContent('订单已完成')
      expect(within(secondary).getByRole('button', { name: '退款' })).toBeInTheDocument()
    })

    it('管理员可见「关闭订单」：原因必填，提交调用 voidOrder 并带原因（issue #10182 / #10610）', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      fireEvent.click(within(operation).getByTestId('void-order-entry'))
      const modal = await screen.findByRole('dialog', { name: '关闭订单' })
      const confirm = within(modal).getByTestId('void-order-confirm')
      expect(confirm).toBeDisabled()
      fireEvent.change(within(modal).getByTestId('void-order-reason'), { target: { value: '录错单' } })
      fireEvent.click(confirm)
      await waitFor(() => expect(mockVoidOrder).toHaveBeenCalledWith('test-order-123', { reason: '录错单' }))
    })

    it('管理员待付款：详情页只出现一枚「关闭订单」（管理员关闭入口替代普通关闭，issue #10610）', async () => {
      authMock.state.user.capabilities = { voidOrder: true }
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      expect(within(operation).getAllByRole('button', { name: '关闭订单' })).toHaveLength(1)
      expect(within(operation).getByTestId('void-order-entry')).toBeInTheDocument()
    })

    it('已关闭订单详情只读：不再渲染加急/到货日写控件（issue #10200 / #10610）', async () => {
      authMock.state.user.capabilities = { voidOrder: true }
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'cancelled', voidedAt: '2026-12-20T00:51:09+08:00', voidReason: '录错单', closeReason: '录错单' } },
      })
      render(<OrderDetailPage />)

      expect(await screen.findByText('已关闭')).toBeInTheDocument()
      expect(screen.queryByTestId('order-urgency-panel')).toBeNull()
      expect(screen.getByText(/已关闭，仅供查看/)).toBeInTheDocument()
    })

    it('非管理员看不到管理员「关闭订单」入口（capabilities.voidOrder=false）', async () => {
      authMock.state.user.capabilities = { voidOrder: false }
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'confirmed', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      expect(within(operation).queryByTestId('void-order-entry')).toBeNull()
    })
  })

  // ===== issue #10563：状态文案/色调同源 + 唯一 primary =====
  describe('状态文案/色调与列表同源 + 唯一 primary（issue #10563 F11/F15）', () => {
    it('issue #10965：订单操作区不再渲染顶部状态标签（待付款等），进度步骤仍在', async () => {
      for (const status of ['pending', 'confirmed', 'producing', 'shipped', 'completed'] as const) {
        mockGetOrder.mockResolvedValue({ data: { data: { ...mockOrder, status } } })
        const view = render(<OrderDetailPage />)
        const operation = await screen.findByTestId('order-operation-region')
        expect(within(operation).queryByTestId('order-status-badge')).toBeNull()
        expect(within(operation).getByTestId('order-operation-flow')).toBeInTheDocument()
        view.unmount()
      }
    })

    it('待付款：操作区只有「确认付款」一个 primary 按钮（其余为 secondary）', async () => {
      mockGetOrder.mockResolvedValue({
        data: { data: { ...mockOrder, status: 'pending', refundAmount: 0 } },
      })
      render(<OrderDetailPage />)

      const operation = await screen.findByTestId('order-operation-region')
      const primaryButtons = within(operation)
        .getAllByRole('button')
        .filter((b) => b.className.includes('bg-primary-600'))
      expect(primaryButtons).toHaveLength(1)
      expect(primaryButtons[0]).toHaveTextContent('确认付款')
    })
  })

})
