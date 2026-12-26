// case_ids: UI-186
/**
 * 销售订单列表 · 列自定义（issue #10303 / #10594）—— 真页面 + 真 OrderTable。
 *
 * 判据（每条都能红）：
 * ① 默认：10 列，按 issue #10594 用户指定顺序（订单号 / 收货人信息 / 采购商品 / 订单金额 /
 *    下单时间 / 交付日期 / 制单人 / 备注 / 订单状态 / 操作）；
 * ② 「显示列」入口：未打开时整页无 checkbox；打开后可勾选隐藏「制单人」，表头 / 数据行 / 空态 colSpan 同步少一列；
 * ③ 拖动排序：把「收货人信息」拖到「采购商品」之后 ⇒ 表头 / 数据格按新顺序渲染；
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

const DEFAULT_HEADERS = [
  '订单号',
  '收货人信息',
  '采购商品',
  '订单金额',
  '下单时间',
  '交付日期',
  '制单人',
  '备注',
  '订单状态',
  '操作',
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

describe('销售订单列表 · 列自定义（issue #10303 / #10594）', () => {
  it('① 默认列序：按用户指定顺序 10 列', async () => {
    renderPage()
    await waitForRows()
    const h = headers()
    expect(h).toEqual(DEFAULT_HEADERS)
    expect(screen.getByTestId('order-row-pay').querySelectorAll('td')).toHaveLength(10)
  })

  it('② 未打开「显示列」时没有 checkbox；打开后隐藏「制单人」⇒ 表头 / 数据格同步少一列', async () => {
    renderPage()
    await waitForRows()
    const trigger = screen.getByTestId('order-column-settings-trigger')
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)

    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: '显示列' })).toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(8)

    fireEvent.click(screen.getByTestId('order-column-toggle-creator'))
    expect(headers()).toHaveLength(9)
    expect(headers()).not.toContain('制单人')
    expect(screen.getByTestId('order-row-pay').querySelectorAll('td')).toHaveLength(9)
    expect(screen.getByText(/张先生/)).toBeInTheDocument()
    expect(localStorage.getItem(ORDER_COLUMN_STORAGE_KEY) ?? '').toContain('creator')

    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })

  it('③ 拖动排序：收货人信息拖到采购商品之后 ⇒ 表头 / 数据格同序', async () => {
    renderPage()
    await waitForRows()
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))

    fireEvent.dragStart(screen.getByTestId('order-column-drag-customer'))
    fireEvent.dragOver(screen.getByTestId('order-column-item-products'))
    fireEvent.drop(screen.getByTestId('order-column-item-products'))
    fireEvent.dragEnd(screen.getByTestId('order-column-drag-customer'))

    await waitFor(() => expect(headers().slice(0, 4)).toEqual(['订单号', '采购商品', '收货人信息', '订单金额']))
    const cells = screen.getByTestId('order-row-pay').querySelectorAll('td')
    // 第 3 格（下标 2）现在是收货人信息
    expect(cells[2].textContent).toContain('张先生')
  })

  it('④ 上移 / 下移按钮可换序（键盘 / 读屏路径）', async () => {
    renderPage()
    await waitForRows()
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))

    fireEvent.click(screen.getByTestId('order-column-down-customer'))
    await waitFor(() => expect(headers().slice(0, 4)).toEqual(['订单号', '采购商品', '收货人信息', '订单金额']))
    expect(screen.getByTestId('order-column-up-customer')).not.toBeDisabled()
  })

  it('⑤ 重新挂载后偏好仍在；恢复默认回到 10 列默认序', async () => {
    const first = renderPage()
    await waitForRows()
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.click(screen.getByTestId('order-column-toggle-creator'))
    fireEvent.click(screen.getByTestId('order-column-down-customer'))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(headers()).toHaveLength(9)
    expect(headers().slice(0, 4)).toEqual(['订单号', '采购商品', '收货人信息', '订单金额'])
    first.unmount()

    renderPage()
    await waitForRows()
    expect(headers()).toHaveLength(9)
    expect(headers().slice(0, 4)).toEqual(['订单号', '采购商品', '收货人信息', '订单金额'])

    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.click(screen.getByTestId('order-column-reset'))
    expect(headers()).toEqual(DEFAULT_HEADERS)
    expect(headers()).toContain('制单人')
    expect(headers()[headers().length - 1]).toBe('操作')
  })

  it('⑥ 存储损坏 / 固定列被写进 hidden ⇒ 回退默认，不白屏不丢列', async () => {
    window.localStorage.setItem(
      ORDER_COLUMN_STORAGE_KEY,
      JSON.stringify({ order: ['customer'], hidden: ['orderNo', 'actions', 'nope'] }),
    )
    const first = renderPage()
    await waitForRows()
    const h = headers()
    expect(h).toEqual(DEFAULT_HEADERS)
    expect(new Set(h).size).toBe(10)
    first.unmount()

    window.localStorage.setItem(ORDER_COLUMN_STORAGE_KEY, '{broken')
    const broken = renderPage()
    await waitForRows()
    expect(headers()[0]).toBe('订单号')
    broken.unmount()
  })
})
