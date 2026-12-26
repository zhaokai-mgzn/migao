// case_ids: UI-078, OR-072, UI-167

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * 发货单列表页（/shipments）—— 大菜单「仓储与物料 ▸ 发货单」的第一屏（issue #5939）。
 *
 * 用户的报障（2026-10-02 原话）：「我让你开发过发货单的，但是在大菜单上没见到这个单据」。
 * 本文件钉住**页面侧**的三件事：
 *   ① 全量发货单看得见（单号 / 订单号 / 客户 / 发货人 / 发货时间 / 实发）；
 *   ② 缺值**显式**，不伪装：未发货 ⇒「未发货」（不填当前时间）、发货人未采集 ⇒「-」、
 *      无明细 ⇒「无实发明细」（不是 0、不是空白）；
 *   ③ **补打**走 #5914 的唯一打印入口：取订单 → 打开**纸面自检层**（真尺寸 A4）。
 * 菜单三源同构另见 `tests/unit/lib/shipments-menu-isomorphic.test.ts`。
 */

const mockList = vi.fn()
const mockGetOrder = vi.fn()

vi.mock('@/lib/api', () => ({
  shipmentApi: {
    list: (...args: any[]) => mockList(...args),
  },
  orderApi: {
    getOrder: (...args: any[]) => mockGetOrder(...args),
  },
}))

// RBAC v2（issue #10023）：发货单页路由守卫仍是 order:list；「查看订单」入口按目标域码 order:view 显隐
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: any) => any) => {
    const state = { user: { id: '1', username: 'u', permissions: ['order:list', 'order:view'], roles: ['operator'] } }
    return typeof selector === 'function' ? selector(state) : state
  },
}))

const mockPush = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}))

/** 列表一行：已发货、工人拍照、有实发明细 */
const shippedRow = {
  id: 's-1',
  shipmentNo: 'FH-20261002120000-A001',
  orderId: 'o-1',
  orderNo: 'CSO261002-0001',
  customerName: '张女士',
  source: 'worker_photo',
  packedAt: '2026-10-02T10:00:00+08:00',
  shippedAt: '2026-10-02T12:00:00+08:00',
  shippedByWorkerName: '小王',
  trackingNo: 'SF1234567890',
  logisticsCompany: '顺丰',
  itemCount: 2,
  shippedTotals: { set_count: 2, roll_count: 0, by_unit: { 米: 12.5 } },
}

/** 列表一行：只打包未发货、发货人未采集、无明细 */
const packedRow = {
  id: 's-2',
  shipmentNo: 'FH-20261002130000-A002',
  orderId: 'o-2',
  orderNo: 'CSO261002-0002',
  customerName: null,
  source: 'worker',
  packedAt: '2026-10-02T13:00:00+08:00',
  shippedAt: null,
  shippedByWorkerName: null,
  trackingNo: null,
  logisticsCompany: null,
  itemCount: 0,
  shippedTotals: { set_count: 0, roll_count: 0, by_unit: {} },
}

const order = {
  id: 'o-1',
  orderNo: 'CSO261002-0001',
  customerName: '张女士',
  status: 'shipped',
  items: [],
}

import Shipments, { shippedSummary } from '@/app/(dashboard)/shipments/page'

beforeEach(() => {
  vi.clearAllMocks()
  mockList.mockResolvedValue({ data: { data: [shippedRow, packedRow] } })
  mockGetOrder.mockResolvedValue({ data: { data: order } })
})

describe('发货单列表页（issue #5939 / UI-078）', () => {
  it('① 全量发货单看得见：单号 / 订单号 / 客户 / 发货人 / 实发', async () => {
    render(<Shipments />)

    expect(await screen.findByText('FH-20261002120000-A001')).toBeInTheDocument()
    expect(screen.getByText('CSO261002-0001')).toBeInTheDocument()
    expect(screen.getByText('张女士')).toBeInTheDocument()
    expect(screen.getByText('小王')).toBeInTheDocument()
    // 实发：by_unit（米）+ 套数（显式填过的行求和；roll_count = 0 ⇒ 不显示「0 卷」）
    expect(screen.getByText('12.5米 / 2 套')).toBeInTheDocument()
    expect(screen.queryByText(/0 卷/)).toBeNull()
  })

  // issue #8048：加载态 = 通用表格骨架（#8036 口径），不再是 tbody 里的裸「加载中…」+ 空白表体。
  it('加载中：渲染 table-skeleton，且不出现裸「加载中…」文案（#8048）', async () => {
    mockList.mockReturnValue(new Promise(() => {}))
    render(<Shipments />)
    expect(await screen.findByTestId('table-skeleton')).toBeInTheDocument()
    // 红证：把加载分支改回 tbody 里的裸「加载中…」行 ⇒ 本条红
    expect(screen.queryByText(/加载中/)).not.toBeInTheDocument()
  })

  it('② 缺值显式：未发货 ⇒「未发货」（不填时间）、发货人未采集 ⇒「-」、无明细 ⇒「无实发明细」', async () => {
    render(<Shipments />)

    expect(await screen.findByText('FH-20261002130000-A002')).toBeInTheDocument()
    const shippedAtCells = screen.getAllByTestId('shipment-shipped-at')
    expect(shippedAtCells[1].textContent).toBe('未发货')
    const shipperCells = screen.getAllByTestId('shipment-shipper')
    expect(shipperCells[1].textContent).toBe('-')
    const shippedCells = screen.getAllByTestId('shipment-shipped')
    expect(shippedCells[1].textContent).toBe('无实发明细')
    // 客户名为空 ⇒ 「-」，不是空白
    expect(screen.getByText('CSO261002-0002').closest('tr')?.textContent).toContain('-')
  })

  it('③ 实发汇总口径：0 的维度不显示（0 = 这一维不适用，不是「发了 0」）', () => {
    expect(shippedSummary(shippedRow as any)).toBe('12.5米 / 2 套')
    expect(shippedSummary(packedRow as any)).toBe('无实发明细')
    // 只有卷数、没有米数/套数
    expect(
      shippedSummary({ itemCount: 1, shippedTotals: { set_count: 0, roll_count: 3, by_unit: {} } } as any),
    ).toBe('3 卷')
    // 读面没给汇总（服务端老版本 / 字段缺失）⇒ 仍要说清「无明细」，不是空白
    expect(shippedSummary({ itemCount: 0, shippedTotals: null } as any)).toBe('无实发明细')
  })

  it('列表页自然滚动（issue #10561）：根容器不再锁一屏高度，表格只保留横向溢出', async () => {
    const { container } = render(<Shipments />)
    const root = container.firstChild as HTMLElement
    expect(root).toHaveClass('space-y-4', 'p-6')
    expect(root.className).not.toContain('min-h-0')
    expect(screen.getByTestId('search-panel-toggle')).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(mockList).toHaveBeenCalledWith({ keyword: undefined }))
    const scroller = container.querySelector('[data-testid="shipments-table-scroll"]') as HTMLElement
    expect(scroller.className).toContain('overflow-x-auto')
    expect(scroller.className).not.toContain('min-h-0')
    expect(container.querySelector('thead th')?.className).not.toContain('sticky')
  })

  it('收起摘要只读已提交关键词（#10229）', async () => {
    const user = userEvent.setup()
    render(<Shipments />)
    await waitFor(() => expect(mockList).toHaveBeenCalledWith({ keyword: undefined }))
    const toggle = screen.getByTestId('search-panel-toggle')
    await user.click(toggle)
    await user.type(screen.getByLabelText('搜索发货单'), 'CSO261002-0002')
    await user.click(toggle)
    expect(screen.getByTestId('search-panel-summary').textContent).toContain('关键词：CSO261002-0002')
  })

  it('④ 关键词筛选：点「查询」按关键词取数；「重置」清空关键词', async () => {
    const user = userEvent.setup()
    render(<Shipments />)
    await waitFor(() => expect(mockList).toHaveBeenCalledWith({ keyword: undefined }))
    await user.click(screen.getByTestId('search-panel-toggle'))

    await user.type(screen.getByLabelText('搜索发货单'), 'CSO261002-0002')
    await user.click(screen.getByRole('button', { name: '查询' }))
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith({ keyword: 'CSO261002-0002' }),
    )

    await user.click(screen.getByRole('button', { name: '重置' }))
    expect(screen.getByLabelText('搜索发货单')).toHaveValue('')
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ keyword: undefined }))
  })

  it('⑤ 空列表 ⇒「还没有发货单」（说清它从哪来）；读面失败 ⇒ **失败态**（不是空态，issue #6664 第 3 条）', async () => {
    mockList.mockResolvedValue({ data: { data: [] } })
    const { unmount } = render(<Shipments />)
    expect(await screen.findByText(/还没有发货单/)).toBeInTheDocument()
    // 空态不得同时说「加载失败」（两态互斥）
    expect(screen.queryByText(/加载失败/)).toBeNull()
    unmount()

    // 读面故障 ≠「没有发货单」—— 故障说「加载失败」+ 重试出口，且不留半截数据
    mockList.mockRejectedValue(new Error('boom'))
    render(<Shipments />)
    expect(await screen.findByText(/加载失败/)).toBeInTheDocument()
    expect(screen.queryByText(/还没有发货单/)).toBeNull()
    expect(screen.queryAllByTestId('shipment-row')).toHaveLength(0)
    expect(screen.getByRole('button', { name: /重试/ })).toBeEnabled()
  })

  it('⑤b 失败后点重试 ⇒ 重新取数并渲染出列表（重试不是摆设）', async () => {
    mockList.mockRejectedValueOnce(new Error('boom'))
    render(<Shipments />)
    await screen.findByText(/加载失败/)

    mockList.mockResolvedValue({ data: { data: [shippedRow] } })
    fireEvent.click(screen.getByRole('button', { name: /重试/ }))

    expect(await screen.findByText('FH-20261002120000-A001')).toBeInTheDocument()
    expect(screen.queryByText(/加载失败/)).toBeNull()
  })

  it('⑤c 空态分流（issue #8040）：真没有发货单 ⇒ 说清它从哪来；筛选下为空 ⇒ 说清换个条件', async () => {
    const user = userEvent.setup()
    mockList.mockResolvedValue({ data: { data: [] } })
    render(<Shipments />)
    await user.click(screen.getByTestId('search-panel-toggle'))

    // ① 真为空：说清「在订单里点发货后自动生成」，而不是一句裸「暂无发货单」
    const trulyEmpty = await screen.findByText(/还没有发货单/)
    expect(trulyEmpty.textContent).toContain('「发货」')

    // ② 筛了关键词仍为空：改口说「换个条件」，不让商家以为一单都没发过
    await user.type(screen.getByLabelText('搜索发货单'), 'CSO-NOT-EXIST')
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ keyword: 'CSO-NOT-EXIST' }))
    expect(await screen.findByText(/没有符合筛选条件的发货单/)).toBeInTheDocument()
    expect(screen.queryByText(/还没有发货单/)).toBeNull()
  })

  it('⑥ 发货单**不再**提供补打（issue #7902：发货单这张纸整体退场，纸统一在销售订单详情出）', async () => {
    render(<Shipments />)
    await screen.findByText('FH-20261002120000-A001')

    // 正向判据：行内只剩「查看订单」，没有任何打印类入口
    expect(screen.queryByRole('button', { name: /补打/ })).toBeNull()
    expect(screen.queryByTestId('print-preview')).toBeNull()
    // 反向自证（本判据不是空跑）：这一行确实渲染出了动作区
    expect(screen.getAllByRole('button', { name: '查看订单' }).length).toBeGreaterThan(0)
    // 打印入口的唯一定位不再是本页 ⇒ 本页不再取订单读面（少一次 403 面）
    expect(mockGetOrder).not.toHaveBeenCalled()
  })

  it('⑦ 「查看订单」跳该发货单对应的订单（不是发货单本身）', async () => {
    const user = userEvent.setup()
    render(<Shipments />)
    await screen.findByText('FH-20261002120000-A001')

    await user.click(screen.getAllByRole('button', { name: '查看订单' })[0])
    expect(mockPush).toHaveBeenCalledWith('/orders/o-1')
  })
})
