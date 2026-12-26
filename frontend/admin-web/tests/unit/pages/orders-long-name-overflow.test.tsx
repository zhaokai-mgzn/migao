// case_ids: UI-186, UI-165, UI-175
/**
 * 订单列表 · 长姓名不再撑出页面（issue #10565 F20 追补）。
 *
 * 验收复核：F20 首修把姓名锁成 `whitespace-nowrap`，长姓名把「加急 / 打印 / 采购商品」等列压叠，
 * 订单页在 1440 / 390 都出现页面级横向溢出（整页宽 1599 / 1193 > 视口）。
 * 本文件钉住：
 * ① 姓名允许安全换行（不再是 nowrap），电话保持 nowrap，地址 break-words；全部信息保留；
 * ② 页面根 / 表格卡片 / `orders-table-scroll` 都有 `min-w-0`，宽表只在该容器内 `overflow-x-auto`；
 * ③ 长姓名样本下这些约束仍在（jsdom 无布局引擎 ⇒ 判的是「产生约束的类名形态」；真实像素溢出由
 *    部署后 Playwright 读图 / 几何复算，见 PR body）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'

const authMock = vi.hoisted(() => ({
  state: {
    user: {
      id: '1',
      username: 'admin',
      name: '管理员',
      permissions: ['*'],
      roles: [] as string[],
      capabilities: { voidOrder: false },
    },
  },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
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

const LONG_NAME = '欧阳娜娜-窗帘定制旗舰店-超长客户名称-ACME-20261226-验收样本'
const LONG_ADDRESS = '浙江省杭州市西湖区文三路 100 号 3 幢 2 单元 1801 室（窗帘定制旗舰店超长收货地址验收样本）'

const ROW = {
  id: 'long-name-1',
  orderNo: 'MG-20261226-0001',
  status: 'pending_shipment',
  totalAmount: 1000,
  actualAmount: 0,
  customerName: LONG_NAME,
  customerPhone: '13976462327',
  customerAddress: LONG_ADDRESS,
  hasProcessing: true,
  createdAt: '2026-12-26T10:00:00Z',
  items: [],
  isUrgent: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetOrders.mockResolvedValue({ data: { data: { items: [ROW], total: 1 } } })
})

describe('订单列表 · 长姓名不撑出页面（issue #10565 F20 追补）', () => {
  it('长姓名允许安全换行（不是 nowrap）；电话仍 nowrap、地址 break-words；全部信息保留', async () => {
    render(<OrdersPage />)
    await waitFor(() => expect(screen.getByTestId('order-customer-long-name-1')).toBeInTheDocument())

    const cell = screen.getByTestId('order-customer-long-name-1')
    const nameLine = screen.getByTestId('order-customer-name-long-name-1')
    const phoneLine = screen.getByTestId('order-customer-phone-long-name-1')
    const addressLine = screen.getByTestId('order-customer-address-long-name-1')
    const valueOf = (line: HTMLElement) => line.querySelectorAll('span')[line.querySelectorAll('span').length - 1]

    const nameValue = valueOf(nameLine)
    expect(nameValue.className).toContain('break-words')
    expect(nameValue.className).toContain('whitespace-normal')
    expect(nameValue.className).toContain('min-w-0')
    expect(nameValue.className).not.toContain('whitespace-nowrap')
    expect(nameValue.className).not.toContain('break-all')

    expect(valueOf(phoneLine).className).toContain('whitespace-nowrap')
    expect(valueOf(phoneLine).className).toContain('tabular-nums')
    expect(valueOf(addressLine).className).toContain('break-words')

    // 全部信息保留（不截断 / 不省略）
    expect(nameLine).toHaveTextContent(LONG_NAME)
    expect(phoneLine).toHaveTextContent('13976462327')
    expect(addressLine).toHaveTextContent(LONG_ADDRESS)
    expect(cell.querySelector('.truncate')).toBeNull()
    // 姓名行 / 单元格内层都在 min-w-0 链内（flex 行可收缩，长内容不会把整行顶宽）
    expect(nameLine.className).toContain('min-w-0')
    expect(cell.firstElementChild?.className).toContain('min-w-0')
    expect(cell.firstElementChild?.className).toContain('whitespace-normal')
    expect(cell.className).toContain('max-w-[320px]')
  })

  it('页面根 / 表格卡片 / 表格滚动容器都受 min-w-0 约束：宽表只在 orders-table-scroll 内横向滚动', async () => {
    const { container } = render(<OrdersPage />)
    await waitFor(() => expect(screen.getByTestId('orders-table-scroll')).toBeInTheDocument())

    const root = container.firstChild as HTMLElement
    expect(root.className).toContain('min-w-0')
    expect(root.className).toContain('space-y-4')
    // 页面根不得靠 overflow-hidden 把溢出裁掉（那是把问题藏起来，不是不溢出）
    expect(root.className).not.toContain('overflow-hidden')

    const scroll = screen.getByTestId('orders-table-scroll')
    expect(scroll.className).toContain('min-w-0')
    expect(scroll.className).toContain('overflow-x-auto')
    const tableCard = scroll.parentElement as HTMLElement
    expect(tableCard.className).toContain('min-w-0')
    expect(tableCard.className).toContain('flex-col')

    // 表格本体是 w-full（列宽由表内布局决定，宽了只滚 orders-table-scroll）
    expect(scroll.querySelector('table')?.className).toContain('w-full')

    // 基础动作列仍在（长姓名不会把「操作」等列挤掉 / 渲染丢）
    const actions = within(screen.getByTestId('order-actions-long-name-1'))
    expect(actions.getByRole('button', { name: '查看详情' })).toBeInTheDocument()
    expect(actions.getByRole('button', { name: '备注' })).toBeInTheDocument()
  })
})
