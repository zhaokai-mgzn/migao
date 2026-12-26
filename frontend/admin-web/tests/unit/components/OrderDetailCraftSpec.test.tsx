// case_ids: OR-034
// 原声明 `OR-001, UI-020` 是**借用式**（issue #4431 B7 核实并替换）：OR-001 是订单列表查询、
// UI-020 是订单列表「采购明细」的**加工费**展示 —— 两条都不覆盖本文件被测行为（工艺规格展示）。
// 改用 **OR-034**（本 PR 新增，判据即本文件 + craft-display.test.ts）。
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'

// issue #7276：订单详情页的**页面码 = order:detail**（判据见 tests/unit/pages/order-detail-permission-gate.test.tsx）
// ⇒ 本文件渲染的是「有权限的商家」形态，必须给登录态一份 `*` 权限；否则页面走拒绝态，
// 本文件的全部断言会凭空变红（那不是被测行为）。
const authMock = vi.hoisted(() => ({
  state: {
    user: { id: '1', username: 'tester', name: '测试账号', permissions: ['*'] as string[], roles: [] as string[] },
  },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))

/**
 * 订单详情「商品明细」表展示工艺规格（issue #4355 / 设计文档 §4.9 ② 订单）。
 *
 * 真值来源 = `order_items.processing_info`（camelCase，§4.5），**直读不二次推导**；
 * 缺值不渲染（键缺席 / null / 空串 ⇒ 该行不出现，绝不出现 undefined/null/NaN）。
 */

const mockGetOrder = vi.fn()
const mockPODetail = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: {
    getOrder: (...args: any[]) => mockGetOrder(...args),
    closeOrder: vi.fn(),
    confirmPayment: vi.fn(),
    updateOrderStatus: vi.fn(),
    updateLogistics: vi.fn(),
    refundOrder: vi.fn(),
  },
  processingOrderApi: {
    detail: (...args: any[]) => mockPODetail(...args),
  },
}))

vi.mock('@/lib/use-route-id', () => ({
  useRouteId: () => 'od-order-1',
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import OrderDetailPage from '@/app/(dashboard)/orders/[id]/OrderDetail'

const orderWith = (processingInfo: Record<string, unknown> | null) => ({
  id: 'od-order-1',
  orderNo: 'MG-OD-1',
  status: 'producing',
  customerName: '张三',
  customerPhone: '13800138000',
  customerAddress: '北京市朝阳区',
  totalAmount: 1999,
  discountAmount: 0,
  actualAmount: 1999,
  createdAt: '2026-06-20T10:00:00Z',
  items: [
    {
      id: 'item1',
      productId: 'prod1',
      productName: '测试窗帘布',
      sku: 'TEST-SKU-001',
      unitPrice: 99.5,
      quantity: 20,
      subtotal: 1990,
      processingInfo,
    },
  ],
  processingItems: [],
})

describe('OrderDetail 商品明细展示工艺规格', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPODetail.mockResolvedValue({ data: { data: null } })
  })

  it('渲染工艺规格：部位/工艺/加工类型/打开方式/是否定型/款式/特殊选项（§4.9 ②）', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: orderWith({
          colorName: '米白',
          sellingMethod: 'bulk_cut',
          doorWidth: '2.8米',
          curtainType: '布帘',
          craft: '韩褶',
          cuttingMode: '定高买宽',
          openCount: 2,
          isShaped: true,
          style: '拼色',
          specialOptions: ['加铅线', '双褶'],
        }),
      },
    })

    render(<OrderDetailPage />)

    // 断言限定在商品明细表的规格块内（发货单 ShipmentDoc 也渲染同一商品名，全页查询会歧义）
    const spec = await screen.findByTestId('order-craft-spec')
    expect(within(spec).getByText('韩褶')).toBeInTheDocument()
    expect(within(spec).getByText('定高买宽')).toBeInTheDocument()
    expect(within(spec).getByText('双开')).toBeInTheDocument()
    expect(within(spec).getByText('拼色')).toBeInTheDocument()
    expect(within(spec).getByText('加铅线、双褶')).toBeInTheDocument()
    expect(within(spec).getByText('布帘')).toBeInTheDocument()
    // 「是否定型」= 是（按行断言，避免与其它「是」歧义）
    expect(within(spec).getByText('是否定型').parentElement?.textContent).toContain('是')
    // 既有的销售信息（色号/方式/门幅）不受影响
    // ⚠️ 全页查询 `米白` 现在是**多处**匹配：商品明细表（本断言的对象）**与**报价单
    // （issue #4965 的 `QuotationDoc` 纸面「货号 = productCode + colorName」也渲染它，
    // 同 `ShipmentDoc` 渲染同一商品名那类碰撞）⇒ 用 `getAllByText` 断言「至少一处」，
    // 不假定唯一（断言强度不变：本用例守的是销售信息**仍在**，不是它只出现一次）。
    expect(screen.getAllByText('米白').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/门幅 2\.8米/)).toBeInTheDocument()
  })

  /**
   * issue #6893：「门幅」在同一格里**只许出现一次**。
   *
   * 改前这一格印了两遍：行内拼 `门幅2.8米`，`CraftSpecList` 里的 `craftSpecRows()` **又**有一行
   * 「门幅」（该函数会带上门幅，见 `lib/craft-display.ts` 的字段表）⇒ 同一真值两处，外加一个
   * 只有标题没有内容的「工艺规格」组（§31 P2 / §4.9「一份 spec 一处渲染」）。
   *
   * 判据按**格的 textContent** 数「门幅」次数（跨 span 的那份 `getByText` 抓不到 ⇒ 旧判据恒绿）。
   * 红证：`CraftSpecList` 改回直用 `craftSpecRows(source)` ⇒ 计数 2 且「工艺规格」组出现 ⇒ 必红。
   */
  it('同一格里「门幅」只印一次、不出现空的「工艺规格」组（issue #6893）', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: orderWith({ colorName: '灰色', doorWidth: '2.8米' }) },
    })

    render(<OrderDetailPage />)

    // issue #10511：商品明细改为「商品明细详情」卡（不再是表格单元格）⇒ 判据锚改到详情卡。
    const cell = (await screen.findByText(/门幅 2\.8米/)).closest(
      '[data-testid="order-product-detail"]',
    )
    // 判据 = 详情卡 textContent 里「门幅」**恰好一次**（只在属性行），工艺规格网格里不再有门幅行。
    // ⚠️ 这里**不写** `expect(cell).not.toBeNull()` —— 存在性断言是弱断言，
    // `.github/weak-assert-baseline.json` 的门禁（存量只许非增 / 新增一律 fail-closed）会当场判红
    // （CI 首轮就是这么红的）。`toHaveLength` 是触内容的强断言：
    // 详情卡找不到 ⇒ 匹配数 0 ⇒ 必红。
    expect(cell?.textContent?.match(/门幅/g) ?? []).toHaveLength(1)
    // 只有门幅、没有其它工艺键 ⇒ 不出现空的「工艺规格」组
    expect(screen.queryByTestId('order-craft-spec')).toBeNull()
  })

  it('渲染算料口径：总褶数/褶数（每片）/幅数/褶倍/米数/是否对花/花距（§4.9 ②）—— ⚠️ #4876 起**不再渲染「褶距」**', async () => {
    mockGetOrder.mockResolvedValue({
      data: {
        data: orderWith({
          pleat_count: 52,
          per_panel_pleats: 26,
          pleatSpacing: 0.1,
          panels: 4,
          fullness: 2,
          fullness_actual: 1.86,
          fabric_meters: 13.3,
          processingMeters: 13.3,
          hasPattern: true,
          patternRepeat: 0.32,
        }),
      },
    })

    render(<OrderDetailPage />)

    const spec = await screen.findByTestId('order-craft-spec')
    expect(within(spec).getByText('52')).toBeInTheDocument()
    expect(within(spec).getByText('26')).toBeInTheDocument()
    // ⚠️ #4876：载荷里**仍带着** `pleatSpacing: 0.1`（存量单形态），而展示行已整体删除
    // ⇒ 这里断言的是**它不再被渲染**（反向断言比"删掉夹具字段"更强：证明残留数据也不会漏出来）。
    expect(within(spec).queryByText('褶距')).toBeNull()
    expect(within(spec).queryByText('0.1米')).toBeNull()
    expect(within(spec).getByText('4')).toBeInTheDocument()
    expect(within(spec).getByText('2 倍')).toBeInTheDocument()
    expect(within(spec).getByText('1.86 倍')).toBeInTheDocument()
    // 面料米数 / 加工费米数 = §4.9 要求的**两个字段**（§6.1 口径拆两值）⇒ 同值时出现两次
    expect(within(spec).getAllByText('13.3米')).toHaveLength(2)
    expect(within(spec).getByText('是否对花')).toBeInTheDocument()
    expect(within(spec).getByText('0.32米')).toBeInTheDocument()
  })

  it('#4876 订单详情**同步显示**下单时录的「用料公式」与「档位」（与新增订单页表单字段同键同源）', async () => {
    // 用户 2026-09-21 追加需求：「第三点需要在订单详情/新增订单页面同步增加表单字段」
    // ⇒ 下单页那两个控件写的是 `processingInfo.formula` / `craftTier`，详情页按**同一份键**读回。
    mockGetOrder.mockResolvedValue({
      data: { data: orderWith({ formula: 'fullness', craftTier: 'economy' }) },
    })

    render(<OrderDetailPage />)

    const spec = await screen.findByTestId('order-craft-spec')
    expect(within(spec).getByText('用料公式')).toBeInTheDocument()
    expect(within(spec).getByText('褶倍数公式（倍数法）')).toBeInTheDocument()
    expect(within(spec).getByText('档位')).toBeInTheDocument()
    expect(within(spec).getByText('经济工艺')).toBeInTheDocument()
  })

  it('缺值不渲染：无工艺键 / null / 空串 ⇒ 无「工艺规格」块，且不出现 undefined/null/NaN', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: orderWith({ colorName: '米白', craft: null, openCount: null, style: '' }) },
    })

    const { container } = render(<OrderDetailPage />)

    // 发货单 ShipmentDoc 也渲染同一商品名 ⇒ 用 findAllByText 等待（不假定唯一）
    await waitFor(() => expect(screen.getAllByText('测试窗帘布').length).toBeGreaterThan(0))
    expect(screen.queryAllByTestId('order-craft-spec')).toHaveLength(0)
    expect(screen.queryByText('工艺规格')).toBeNull()
    expect(screen.queryByText('加工类型')).toBeNull()
    expect(screen.queryByText('打开方式')).toBeNull()
    expect(container.textContent).not.toMatch(/undefined|null|NaN/)
  })

  it('processingInfo=null（存量单形态）时页面正常渲染且无工艺块', async () => {
    mockGetOrder.mockResolvedValue({ data: { data: orderWith(null) } })

    render(<OrderDetailPage />)

    // 发货单 ShipmentDoc 也渲染同一商品名 ⇒ 用 findAllByText 等待（不假定唯一）
    await waitFor(() => expect(screen.getAllByText('测试窗帘布').length).toBeGreaterThan(0))
    expect(screen.queryAllByTestId('order-craft-spec')).toHaveLength(0)
  })

  // issue #4546：用户裁定「要展示出来可以明确告知用料是如何计算出来的」
  // ⇒ 详情页把落库的算料公式串**原样**渲染（真值 = `order_items.processing_info.formulaText`）。
  it('判据 2（红证 #4546）：渲染「算料公式」行，且串**逐字**来自 processingInfo', async () => {
    const formulaText = '韩褶公式：(6.6+0.3)×2 → 52折 → 0.25×52+0.3 = 13.3米'
    mockGetOrder.mockResolvedValue({
      data: { data: orderWith({ craft: '韩褶', fabric_meters: 13.3, formulaText }) },
    })

    render(<OrderDetailPage />)

    const spec = await screen.findByTestId('order-craft-spec')
    expect(within(spec).getByText('算料公式')).toBeInTheDocument()
    expect(within(spec).getByText(formulaText)).toBeInTheDocument()
  })

  it('判据 4（回归 #4546）：存量单（无 formulaText 键）⇒ 无「算料公式」行，页面不出现该键名', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: orderWith({ craft: '韩褶', fabric_meters: 13.3 }) },
    })

    const { container } = render(<OrderDetailPage />)

    const spec = await screen.findByTestId('order-craft-spec')
    expect(within(spec).queryByText('算料公式')).toBeNull()
    // 也不得把内部键名兜底渲染出来（`isCraftSpecKey` 认它 ⇒ 不进「其它字段」行）
    expect(container.textContent).not.toMatch(/formulaText/)
  })

  // ══════════════════════════════════════════════════════════════════════════════════════════
  // issue #5685：**部位备注**（`processingInfo.remark`）
  //
  // 客户现行系统（加工单 / 工人扫码端）有一行「部位备注: 公式--48个折」—— 它装的是
  // 「**这个数字是怎么来的**」（算料依据的人工说明）。落库载体 = `order_items.processing_info`
  // 顶层字符串 `remark`（与 `craft` / `formula` 同层）⇒ 详情页**直读这一份**，不二次推导。
  // ⚠️ 查询一律限定在本行容器里：报价单（`QuotationDoc`，issue #4965）的表头也有一列叫
  // 「部位备注」⇒ 全页 `getByText('部位备注')` 会歧义（假红/假绿都可能）。
  // ══════════════════════════════════════════════════════════════════════════════════════════

  it('#5685 判据 1（红证）：有备注 ⇒ 「部位备注」行显示，且串**逐字**来自 processingInfo.remark', async () => {
    const remark = '公式--48个折'
    mockGetOrder.mockResolvedValue({
      data: { data: orderWith({ craft: '韩褶', fabric_meters: 13.3, remark }) },
    })

    render(<OrderDetailPage />)

    // ⚠️ 显式压到 2s：`tests/setup.ts` 把 `asyncUtilTimeout` 提到了 5s，与 vitest 默认单测超时
    // **相等** ⇒ 未命中时会报「Test timed out」而不是「找不到元素」，红证里读不出判据。
    const row = await screen.findByTestId('order-item-remark', {}, { timeout: 2000 })
    expect(within(row).getByText('部位备注')).toBeInTheDocument()
    expect(within(row).getByText(remark)).toBeInTheDocument()
    // 只加不改：既有的「工艺规格」块照常在同一格里
    expect(await screen.findByTestId('order-craft-spec')).toBeInTheDocument()
  })

  it('#5685 判据 2（红证）：缺值不渲染 —— 缺键 / null / 空串 / 纯空白 四态都不出现该行', async () => {
    const states: Array<[string, Record<string, unknown>]> = [
      ['缺键', { craft: '韩褶' }],
      ['null', { craft: '韩褶', remark: null }],
      ['空串', { craft: '韩褶', remark: '' }],
      ['纯空白', { craft: '韩褶', remark: '   ' }],
    ]
    for (const [label, processingInfo] of states) {
      mockGetOrder.mockResolvedValue({ data: { data: orderWith(processingInfo) } })
      const { unmount } = render(<OrderDetailPage />)
      // 前提自证：本态下工艺规格块照常渲染（否则「没渲染」可能只是整行没渲染 ⇒ 空断言）
      await screen.findByTestId('order-craft-spec')
      expect(screen.queryAllByTestId('order-item-remark'), label).toHaveLength(0)
      unmount()
    }
  })
})
