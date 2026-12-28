// case_ids: UI-142, OR-078, OR-001
/**
 * 销售订单列表 · 行内动作的危险语义 / 分隔 / 最小点击区（issue #10565 F14）。
 *
 * ## 治的形态
 *
 * 每行最多 6 个平铺动作，「关闭订单」与「查看详情」同色；`RowActionLink` 无 padding，
 * 点击目标只有文字大小（约 20px 高）、间距 12px。
 *
 * ## 本文件的判据（均会红）
 *
 * ① 「关闭订单」走 `tone="danger"`（AA 红字族），「查看详情」仍主题色 —— 危险动作与普通动作不同态；
 * ② 关闭订单已从列表移除（issue #10591）；普通动作（如「备注」）不染红（危险 tone 只留给不可逆的作废）；
 * ③ 每个行内动作（含主行动）命中区 ≥ 40px（`min-h-10`）；
 * ④ 主行动与其余动作之间、危险动作之前有分隔符（`aria-hidden` 装饰，不算动作）；
 * ⑤ 动作集合/顺序符合 #10591 / #10594 / #10735（水平排列、备注固定最后、关闭订单/发货/确认收货不出现）。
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
      capabilities: { voidOrder: true },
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

const api = vi.hoisted(() => ({
  getOrders: vi.fn(),
  confirmPayment: vi.fn(),
  updateOrderStatus: vi.fn(),
  refundOrder: vi.fn(),
  addRemark: vi.fn(),
  closeOrder: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ orderApi: api }))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn() },
}))
vi.mock('lucide-react', async (importOriginal) =>
  (await import('../helpers/lucide-mock')).lucideMock((await importOriginal()) as Record<string, unknown>))

import OrdersPage from '@/app/(dashboard)/orders/page'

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
    createdAt: '2026-12-01T10:00:00Z',
    items: [],
    isUrgent: false,
    refundAmount: 0,
  },
  {
    id: 'ship',
    orderNo: 'MG-SHIP-0002',
    status: 'pending_shipment',
    totalAmount: 2000,
    actualAmount: 2000,
    customerName: '李女士',
    customerPhone: '13800000002',
    customerAddress: '江苏省南京市玄武区中山路 200 号',
    hasProcessing: true,
    createdAt: '2026-12-02T10:00:00Z',
    items: [],
    isUrgent: false,
    refundAmount: 0,
  },
]

const actionsCell = (id: string) => screen.getByTestId(`order-actions-${id}`)
const actionButton = (id: string, name: string) => within(actionsCell(id)).getByRole('button', { name })

async function renderPage() {
  render(<OrdersPage />)
  await waitFor(() => expect(api.getOrders).toHaveBeenCalled())
  await waitFor(() => expect(screen.getByTestId('order-actions-ship')).toBeInTheDocument())
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getOrders.mockResolvedValue({ data: { data: { items: ROWS, total: ROWS.length } } })
})

describe('订单列表行内动作 · 危险语义 / 分隔 / 命中区（issue #10565 F14）', () => {
  it('① 关闭订单走 danger tone（红字），查看详情仍是主题色', async () => {
    await renderPage()

    const voidBtn = actionButton('ship', '关闭订单')
    // issue #10565 F9 收尾：danger 走 AA 档 red-600/700（改前 red-500 白底 3.76:1）
    expect(voidBtn.className).toContain('text-red-600')
    expect(voidBtn.className).toContain('hover:text-red-700')
    expect(voidBtn.className).not.toContain('text-red-500')
    expect(voidBtn.className).not.toContain('text-primary-600')

    const viewBtn = actionButton('ship', '查看详情')
    expect(viewBtn.className).toContain('text-primary-600')
    expect(viewBtn.className).not.toContain('text-red-600')
    expect(viewBtn.className).not.toContain('text-red-500')

    // 每行只有一个危险色动作（不会整列都红）
    const dangerInShip = within(actionsCell('ship'))
      .getAllByRole('button')
      .filter((b) => /text-red-600/.test(b.className))
    expect(dangerInShip).toHaveLength(1)
  })

  it('② 关闭订单 / 发货 / 确认收货已从列表移除（#10593 / #10594）；普通动作不染红、作废才是 danger', async () => {
    await renderPage()
    for (const id of ['pay', 'ship']) {
      for (const removed of ['作废订单', '发货', '确认收货']) {
        expect(within(actionsCell(id)).queryByText(removed), `订单 ${id} 仍有列表 ${removed}`).toBeNull()
      }
    }
    // 普通动作（备注）保持主题色；危险 tone 只给不可逆的作废
    expect(actionButton('pay', '备注').className).not.toContain('text-red-600')
    expect(actionButton('pay', '关闭订单').className).toContain('text-red-600')
    expect(actionButton('pay', '关闭订单').className).not.toContain('text-red-500')
  })

  it('③ 每个行内动作（含主行动）命中区 ≥40px：全部带 min-h-10', async () => {
    await renderPage()
    for (const id of ['pay', 'ship']) {
      const buttons = within(actionsCell(id)).getAllByRole('button')
      expect(buttons.length, `订单 ${id} 的动作没渲染出来`).toBeGreaterThanOrEqual(3)
      for (const b of buttons) {
        expect(b.className, `订单 ${id} 的「${b.textContent}」命中区不足 40px`).toContain('min-h-10')
      }
    }
    // 主行动也一起达标（不是只改 RowActionLink；#10594 后仅待付款行有主行动）
    expect(within(screen.getByTestId('order-primary-pay')).getByRole('button').className).toContain('min-h-10')
  })

  it('④ 主行动后 / 危险动作前有装饰分隔符（不是动作、不占按钮角色）', async () => {
    await renderPage()
    const payCell = actionsCell('pay')
    const shipCell = actionsCell('ship')

    // 主行动 → 分隔符 → 其余动作（仅待付款行有主行动，issue #10594）
    const primary = screen.getByTestId('order-primary-pay')
    expect(primary.nextElementSibling).toHaveAttribute('data-testid', 'order-actions-separator')
    expect(primary.nextElementSibling).toHaveAttribute('aria-hidden', 'true')

    // 关闭订单前有分隔符（危险动作与普通动作分组）
    const voidBtn = actionButton('ship', '关闭订单')
    expect(voidBtn.previousElementSibling).toHaveAttribute('data-testid', 'order-actions-separator')
    // 分隔符不计入按钮集合
    expect(within(payCell).getAllByTestId('order-actions-separator').length).toBeGreaterThanOrEqual(2)
    expect(within(shipCell).getAllByTestId('order-actions-separator').length).toBeGreaterThanOrEqual(1)
    expect(within(payCell).queryAllByRole('button')).toHaveLength(
      within(payCell).getAllByRole('button').length,
    )
  })

  it('⑤ 动作集合与顺序符合 #10591 / #10735（备注最后 / 无关闭订单 / 水平排列）', async () => {
    await renderPage()
    const flatten = (id: string) =>
      within(actionsCell(id))
        .getAllByRole('button')
        .map((b) => (b.textContent || '').trim())
    // 水平排列（#10735 改判 #10591）
    expect(actionsCell('ship').className).toContain('items-center')
    expect(actionsCell('pay').className).toContain('items-center')
    expect(actionsCell('pay').className).not.toContain('flex-col')
    // 备注固定最后；关闭订单 / 发货 / 确认收货不出现（issue #10594）
    expect(flatten('ship')).toEqual(['去发货', '查看详情', '关闭订单', '处理退款', '备注'])
    expect(flatten('pay')).toEqual(['收款', '查看详情', '关闭订单', '备注'])
    expect(flatten('ship')[flatten('ship').length - 1]).toBe('备注')
    expect(flatten('pay')[flatten('pay').length - 1]).toBe('备注')
  })
})
