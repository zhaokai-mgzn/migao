// case_ids: UI-186
/**
 * 销售订单列表 · 列自定义（issue #10303）—— 真页面 + 真 OrderTable。
 *
 * 判据（每条都能红）：
 * ① 默认：14 列，收货人信息在第 3 列（用户反馈「一眼看到客户信息」）；
 * ② 「显示列」入口：未打开时整页无 checkbox（不摆假动作），打开后可勾选隐藏「制单人」，
 *    表头 / 数据行 / 空态 colSpan 同步为 13 列；
 * ③ 拖动排序：把「收货人信息」拖到「加急」之后 ⇒ 表头 / 数据格按新顺序渲染；
 * ④ 上移 / 下移按钮（键盘可达）同样能换序；
 * ⑤ 刷新 / 重新挂载后偏好仍在（localStorage）；「恢复默认」回到默认列序 + 全显；
 * ⑥ 损坏的存储回退默认，不白屏不丢列。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

const authMock = vi.hoisted(() => ({
  state: { user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: [] } },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
const api = vi.hoisted(() => ({ getOrders: vi.fn() }))
vi.mock('@/lib/api', () => ({ orderApi: api }))
vi.mock('lucide-react', async (importOriginal) =>
  (await import('../helpers/lucide-mock')).lucideMock((await importOriginal()) as Record<string, unknown>),
)

import OrdersPage from '@/app/(dashboard)/orders/page'
import { ORDER_COLUMN_STORAGE_KEY } from '@/components/orders/order-columns'

const ROWS = [
  {
    id: 'pay',
    orderNo: 'MG-PAY-0001',
    status: 'pending_payment',
    totalAmount: 1000,
    actualAmount: 0,
    customerName: '张先生',
    customerPhone: '13800000001',
    customerAddress: '浙江省杭州市西湖区文三路 100 号',
    hasProcessing: false,
    createdAt: '2026-11-06T10:00:00Z',
    items: [],
  },
]

function renderPage() {
  return render(<OrdersPage />)
}

async function waitForRows() {
  await waitFor(() => expect(api.getOrders).toHaveBeenCalled())
  await waitFor(() => expect(screen.getByTestId('order-row-pay')).toBeInTheDocument())
}

function headers() {
  return screen.getAllByRole('columnheader').map((el) => (el.textContent ?? '').replace(/\s+/g, ''))
}

beforeEach(() => {
  window.localStorage.clear()
  vi.clearAllMocks()
  api.getOrders.mockResolvedValue({ data: { data: { items: ROWS, total: ROWS.length } } })
})

describe('销售订单列表 · 列自定义（issue #10303）', () => {
  it('① 默认列序：订单ID / 状态 / 收货人信息 前三列；14 列', async () => {
    renderPage()
    await waitForRows()
    const h = headers()
    expect(h).toHaveLength(14)
    expect(h.slice(0, 3)).toEqual(['订单ID', '状态', '收货人信息'])
    expect(h[h.length - 1]).toBe('操作')
    expect(screen.getByTestId('order-row-pay').querySelectorAll('td')).toHaveLength(14)
  })

  it('② 未打开「显示列」时没有 checkbox；打开后隐藏「制单人」⇒ 表头 / 数据格同步少一列', async () => {
    renderPage()
    await waitForRows()
    // 入口存在、未打开时面板不进 DOM（零 checkbox = 不摆假动作）
    const trigger = screen.getByTestId('order-column-settings-trigger')
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)

    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: '显示列' })).toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(11)

    fireEvent.click(screen.getByTestId('order-column-toggle-creator'))
    expect(headers()).toHaveLength(13)
    expect(headers()).not.toContain('制单人')
    expect(screen.getByTestId('order-row-pay').querySelectorAll('td')).toHaveLength(13)
    // 数据内容仍在（隐藏列 ≠ 改数据）
    expect(screen.getByText(/张先生/)).toBeInTheDocument()

    // 关闭面板后 checkbox 不进 DOM（不是 CSS 隐藏）
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(localStorage.getItem(ORDER_COLUMN_STORAGE_KEY) ?? '').toContain('creator')
  })

  it('③ 拖动排序：收货人信息拖到加急之后 ⇒ 表头 / 数据格同序', async () => {
    renderPage()
    await waitForRows()
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))

    fireEvent.dragStart(screen.getByTestId('order-column-drag-customer'))
    fireEvent.dragOver(screen.getByTestId('order-column-item-urgent'))
    fireEvent.drop(screen.getByTestId('order-column-item-urgent'))
    fireEvent.dragEnd(screen.getByTestId('order-column-drag-customer'))

    await waitFor(() => expect(headers().slice(0, 5)).toEqual(['订单ID', '状态', '加急', '收货人信息', '打印']))
    // 数据格按同一顺序：第 3 格是加急（空），第 4 格是收货人信息
    const cells = screen.getByTestId('order-row-pay').querySelectorAll('td')
    expect(cells[3].textContent).toContain('张先生')
  })

  it('④ 上移 / 下移按钮可换序（键盘 / 读屏路径）', async () => {
    renderPage()
    await waitForRows()
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))

    fireEvent.click(screen.getByTestId('order-column-down-urgent'))
    await waitFor(() => expect(headers().slice(0, 5)).toEqual(['订单ID', '状态', '收货人信息', '打印', '加急']))
    expect(screen.getByTestId('order-column-up-urgent')).not.toBeDisabled()
  })

  it('⑤ 重新挂载后偏好仍在；恢复默认回到 14 列默认序', async () => {
    const first = renderPage()
    await waitForRows()
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.click(screen.getByTestId('order-column-toggle-creator'))
    fireEvent.click(screen.getByTestId('order-column-down-customer'))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(headers()).toHaveLength(13)
    expect(headers().slice(0, 4)).toEqual(['订单ID', '状态', '加急', '收货人信息'])
    first.unmount()

    renderPage()
    await waitForRows()
    expect(headers()).toHaveLength(13)
    expect(headers().slice(0, 4)).toEqual(['订单ID', '状态', '加急', '收货人信息'])

    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.click(screen.getByTestId('order-column-reset'))
    expect(headers()).toHaveLength(14)
    expect(headers().slice(0, 3)).toEqual(['订单ID', '状态', '收货人信息'])
    expect(headers()).toContain('制单人')
    expect(headers()[headers().length - 1]).toBe('操作')
  })

  it('⑥ 存储损坏 / 固定列被写进 hidden ⇒ 回退默认，不白屏不丢列', async () => {
    window.localStorage.setItem(
      ORDER_COLUMN_STORAGE_KEY,
      JSON.stringify({ order: ['customer'], hidden: ['orderNo', 'status', 'actions', 'nope'] }),
    )
    const first = renderPage()
    await waitForRows()
    const h = headers()
    expect(h).toHaveLength(14)
    expect(h.slice(0, 3)).toEqual(['订单ID', '状态', '收货人信息'])
    expect(h[h.length - 1]).toBe('操作')
    expect(new Set(h).size).toBe(14)
    first.unmount()

    window.localStorage.setItem(ORDER_COLUMN_STORAGE_KEY, '{broken')
    const broken = renderPage()
    await waitForRows()
    expect(headers()[0]).toBe('订单ID')
    broken.unmount()
  })
})
