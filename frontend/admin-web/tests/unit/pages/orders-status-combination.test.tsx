// case_ids: UI-073, UI-130, OR-001
/**
 * 订单列表 · 状态 tab 与「含加工订单」分类分离 + 深链叠加筛选可见（issue #10565 F5 / F25）。
 *
 * ## 治的形态
 *
 * - **F25**：`OrderStatusTabs` 把生命周期状态（待付款/待发货/…）与正交分类「含加工订单」混在同一组
 *   tab 里；点状态 tab 会清掉叠加筛选 ⇒ 条件不可见。
 * - **F5**：看板深链 `/orders?category=含加工订单&status=待发货` 过去只高亮「含加工订单」tab，
 *   摘要只有「近一个月」，没有 chip / 计数 / 清除入口 ⇒ 商家会误以为「订单少了」。
 *
 * ## 本文件的判据（均会红）
 *
 * ① 深链 `category=含加工订单&status=待发货`：请求参数保持 `hasProcessing=true` +
 *    `status='confirmed,producing'`（既有下钻口径不变），同时**两个条件都在屏上可见**
 *    （生命周期 tab 选中 + 含加工开关按下 + 可移除 status chip + 收起态摘要 + 计数）；
 * ② 状态 tab 只含生命周期状态；「含加工订单」是独立开关（`aria-pressed`），不在 tabs 容器里；
 * ③ 移除 status chip 只清状态、保留含加工，并写回 URL；
 * ④ 切换生命周期 tab 保留含加工开关（组合显式化）；
 * ⑤ 关闭含加工开关只清加工条件、保留状态；
 * ⑥ 清除筛选把状态 + 含加工 + 搜索字段一起恢复默认；
 * ⑦ 表单「是否加工=是」与开关同源（chip 亮 + 摘要 + URL 一致），不出现「看着关了条件还在」；
 * ⑧ 计数复用既有列表响应 `total`（不新增后端接口）；读失败时印 `—`（沿用既有失败锚）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

const authMock = vi.hoisted(() => ({
  state: { user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: [] as string[], capabilities: { voidOrder: false } } },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push, replace: h.replace, back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => h.params,
  usePathname: () => '/orders',
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

const mockGetOrders = vi.fn()
vi.mock('@/lib/api', () => ({
  orderApi: {
    getOrders: (...args: any[]) => mockGetOrders(...args),
    updateOrderStatus: vi.fn(),
    exportOrders: vi.fn(),
  },
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn() },
}))
vi.mock('lucide-react', async (importOriginal) =>
  (await import('../helpers/lucide-mock')).lucideMock((await importOriginal()) as Record<string, unknown>))

import OrdersPage from '@/app/(dashboard)/orders/page'
import { OrderStatusTabs } from '@/types'

const API_TOTAL = 7

const ROW = {
  id: 'o1',
  orderNo: 'MG-20261226-0001',
  status: 'pending_shipment',
  totalAmount: 1000,
  actualAmount: 0,
  customerName: '张先生',
  customerPhone: '13800000001',
  customerAddress: '浙江省杭州市西湖区文三路 100 号',
  hasProcessing: true,
  createdAt: '2026-12-01T10:00:00Z',
  items: [],
  isUrgent: false,
  refundAmount: 0,
}

const lastParams = (): Record<string, unknown> =>
  (mockGetOrders.mock.calls.at(-1)?.[0] ?? {}) as Record<string, unknown>

async function renderWith(params: Record<string, string> = {}) {
  h.params = new URLSearchParams(params)
  const view = render(<OrdersPage />)
  await waitFor(() => expect(mockGetOrders).toHaveBeenCalled())
  return view
}

/** 含中文参数按 URLSearchParams 的编码规则拼期望（与页面同步 URL 同一口径） */
const qs = (params: Record<string, string>) => new URLSearchParams(params).toString()

beforeEach(() => {
  vi.clearAllMocks()
  h.params = new URLSearchParams()
  h.replace.mockReset()
  mockGetOrders.mockResolvedValue({ data: { data: { items: [ROW], total: API_TOTAL } } })
})

describe('订单列表 · 状态 tab 与含加工分类分离（issue #10565 F25）', () => {
  it('① 深链 category=含加工订单&status=待发货：下钻参数不变，且两个条件都在屏上可见', async () => {
    await renderWith({ category: '含加工订单', status: '待发货' })

    await waitFor(() => {
      const p = lastParams()
      expect(p.hasProcessing).toBe(true)
      expect(p.status).toBe('confirmed,producing')
    })

    // 生命周期 tab 选中「待发货」
    expect(screen.getByTestId('order-status-tab-pending_shipment').className).toContain('text-primary-600')
    // 含加工是独立开关（按下态）
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'true')
    // 叠加状态是**可见可移除**的 chip
    const chip = screen.getByTestId('orders-filter-chip-status')
    expect(chip).toHaveTextContent('待发货')
    expect(within(chip).getByRole('button', { name: '移除状态筛选' })).toBeInTheDocument()
    expect(chip.contains(screen.getByTestId('order-status-tabs'))).toBe(false)
    // 筛选区显示当前组合的计数（复用既有列表响应 total，不新增后端接口）
    await waitFor(() => expect(screen.getByTestId('orders-filter-count')).toHaveTextContent(`共 ${API_TOTAL} 条`))
    expect(screen.getByTestId('orders-clear-filters')).toBeInTheDocument()
    // 收起态摘要同时点名「待发货」与「含加工订单」
    const summary = screen.getByTestId('search-panel-summary').textContent ?? ''
    expect(summary).toContain('待发货')
    expect(summary).toContain('含加工订单')
    // 只用了既有列表端点
    expect(mockGetOrders).toHaveBeenCalledTimes(1)
  })

  it('② 状态 tab 只含生命周期状态；含加工订单是独立开关（不在 tabs 容器内）', async () => {
    // 纯类型层：tabs 定义里不再混入正交分类
    const keys = OrderStatusTabs.map((t) => t.key as string)
    expect(keys).toEqual(['all', 'pending_payment', 'pending_shipment', 'shipped', 'completed', 'closed', 'refund'])
    expect(keys).not.toContain('processing')
    expect(OrderStatusTabs.some((t) => t.label.includes('含加工'))).toBe(false)

    await renderWith()
    const tabs = screen.getByTestId('order-status-tabs')
    expect(within(tabs).queryByText('含加工订单')).toBeNull()
    expect(within(tabs).getByTestId('order-status-tab-all')).toHaveTextContent('全部')

    const toggle = screen.getByTestId('order-processing-toggle')
    expect(toggle).toHaveTextContent('含加工订单')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(tabs.contains(toggle)).toBe(false)
    // 视觉与左侧状态 tab 同款：文字 + 底部下划线，不是胶囊按钮（issue #10809）
    const tabBase = within(tabs).getByTestId('order-status-tab-all').className
    expect(toggle.className).not.toMatch(/rounded-full|border/)
    for (const cls of ['relative', 'pb-3', 'text-sm', 'whitespace-nowrap', 'transition-colors']) {
      expect(tabBase).toContain(cls)
      expect(toggle.className).toContain(cls)
    }
    expect(toggle.className).toContain('text-neutral-600')
  })

  it('③ 移除叠加状态 chip：只清状态、保留含加工，并写回 URL', async () => {
    await renderWith({ category: '含加工订单', status: '待发货' })
    await waitFor(() => expect(lastParams().hasProcessing).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: '移除状态筛选' }))

    await waitFor(() => {
      const p = lastParams()
      expect(p.status).toBeUndefined()
      expect(p.hasProcessing).toBe(true)
    })
    expect(screen.getByTestId('order-status-tab-all').className).toContain('text-primary-600')
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('orders-filter-chip-status')).toBeNull()
    await waitFor(() =>
      expect(h.replace).toHaveBeenLastCalledWith(`/orders?${qs({ category: '含加工订单' })}`, { scroll: false }),
    )
  })

  it('④ 切换生命周期 tab 保留含加工开关（组合显式化，不再被清空）', async () => {
    await renderWith({ category: '含加工订单' })
    await waitFor(() => {
      const p = lastParams()
      expect(p.hasProcessing).toBe(true)
      expect(p.status).toBeUndefined()
    })
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByTestId('order-status-tab-pending_shipment'))

    await waitFor(() => {
      const p = lastParams()
      expect(p.status).toBe('confirmed,producing')
      expect(p.hasProcessing).toBe(true)
    })
    await waitFor(() => expect(screen.getByTestId('orders-filter-chip-status')).toHaveTextContent('待发货'))
    const summary = screen.getByTestId('search-panel-summary').textContent ?? ''
    expect(summary).toContain('待发货')
    expect(summary).toContain('含加工订单')
    await waitFor(() =>
      expect(h.replace).toHaveBeenLastCalledWith(
        `/orders?${qs({ category: '含加工订单', status: 'pending_shipment' })}`,
        { scroll: false },
      ),
    )
  })

  it('⑤ 关闭含加工开关：只清加工条件、保留生命周期状态', async () => {
    await renderWith({ category: '含加工订单', status: '待发货' })
    await waitFor(() => expect(lastParams().hasProcessing).toBe(true))

    fireEvent.click(screen.getByTestId('order-processing-toggle'))

    await waitFor(() => {
      const p = lastParams()
      expect(p.hasProcessing).toBeUndefined()
      expect(p.status).toBe('confirmed,producing')
    })
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByTestId('orders-filter-chip-processing')).toBeNull()
    expect(screen.getByTestId('order-status-tab-pending_shipment').className).toContain('text-primary-600')
    expect(screen.getByTestId('search-panel-summary').textContent).not.toContain('含加工订单')
    await waitFor(() =>
      expect(h.replace).toHaveBeenLastCalledWith(`/orders?${qs({ status: 'pending_shipment' })}`, { scroll: false }),
    )
  })

  it('⑥ 清除筛选：状态 + 含加工 + 搜索字段一起恢复默认，URL 回 /orders', async () => {
    await renderWith({ category: '含加工订单', status: '待发货' })
    await waitFor(() => expect(lastParams().hasProcessing).toBe(true))

    fireEvent.click(screen.getByTestId('orders-clear-filters'))

    await waitFor(() => {
      const p = lastParams()
      expect(p.status).toBeUndefined()
      expect(p.hasProcessing).toBeUndefined()
    })
    expect(screen.queryByTestId('orders-active-filters')).toBeNull()
    expect(screen.getByTestId('order-status-tab-all').className).toContain('text-primary-600')
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('search-panel-summary').textContent).toContain('近一个月')
    await waitFor(() => expect(h.replace).toHaveBeenLastCalledWith('/orders', { scroll: false }))
  })

  it('⑦ 表单「是否加工=是」与开关同源：查询后开关点亮、摘要点名、URL 一致', async () => {
    await renderWith()
    fireEvent.click(screen.getByTestId('search-panel-toggle'))

    const select = within(screen.getByTestId('search-area')).getByRole('combobox')
    fireEvent.change(select, { target: { value: 'true' } })
    fireEvent.click(screen.getByRole('button', { name: '查询' }))

    await waitFor(() => expect(lastParams().hasProcessing).toBe(true))
    await waitFor(() =>
      expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'true'),
    )
    await waitFor(() =>
      expect(h.replace).toHaveBeenLastCalledWith(`/orders?${qs({ category: '含加工订单' })}`, { scroll: false }),
    )

    // 收起后摘要也要说出「含加工订单」（否则收起态又变成「近一个月」的假象）
    fireEvent.click(screen.getByTestId('search-panel-toggle'))
    const summary = screen.getByTestId('search-panel-summary').textContent ?? ''
    expect(summary).toContain('含加工订单')
  })
})

describe('订单列表 · 既有深链口径不回归（issue #10565 F5 / UI-073）', () => {
  it('`?status=待发货` 仍按生命周期 tab 解析并传多值 status', async () => {
    await renderWith({ status: '待发货' })
    await waitFor(() => expect(lastParams().status).toBe('confirmed,producing'))
    expect(lastParams().hasProcessing).toBeUndefined()
    expect(screen.getByTestId('order-status-tab-pending_shipment').className).toContain('text-primary-600')
    // 未选含加工 ⇒ 开关未按下；状态 chip 可见（当前筛选项就是 tab 本身的状态）
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('orders-filter-chip-status')).toHaveTextContent('待发货')
  })

  it('`?has_processing=true` 仍生效，并且开关反映同一生效条件', async () => {
    await renderWith({ has_processing: 'true' })
    await waitFor(() => expect(lastParams().hasProcessing).toBe(true))
    expect(screen.getByTestId('order-processing-toggle')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('order-processing-toggle')).toBeEnabled()
    expect(screen.getByTestId('search-panel-summary').textContent).toContain('含加工订单')
  })

  it('无参数：默认「全部」、无叠加筛选、无计数条（不制造假的筛选组合）', async () => {
    await renderWith()
    expect(screen.getByTestId('order-status-tab-all').className).toContain('text-primary-600')
    expect(screen.queryByTestId('orders-active-filters')).toBeNull()
    expect(screen.queryByTestId('orders-filter-chip-status')).toBeNull()
    expect(lastParams().status).toBeUndefined()
    expect(lastParams().hasProcessing).toBeUndefined()
  })
})
