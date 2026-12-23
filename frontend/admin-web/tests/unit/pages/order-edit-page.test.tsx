// case_ids: OR-080
/**
 * /orders/[id]/edit 路由页（issue #10387）：只负责读订单并把 initialOrder 交给建单页；
 * 本文件不重复建单页/表单判据（那些在 orders-new-edit.test.tsx 与 lib 用例）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

const mockGetOrder = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: { getOrder: (...a: unknown[]) => mockGetOrder(...a) },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/use-route-id', () => ({ useRouteId: () => 'order-1' }))
vi.mock('@/app/(dashboard)/orders/new/page', () => ({
  default: ({ initialOrder }: { initialOrder: { id: string; customerName: string } }) => (
    <div data-testid="edit-order-form">
      {initialOrder.id}::{initialOrder.customerName}
    </div>
  ),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))

import EditOrderPage from '@/app/(dashboard)/orders/[id]/edit/page'

describe('/orders/[id]/edit（issue #10387）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('读到订单 ⇒ 以 initialOrder 渲染建单页（编辑模式）', async () => {
    mockGetOrder.mockResolvedValue({
      data: { data: { id: 'order-1', customerName: '张三', items: [] } },
    })
    render(<EditOrderPage />)
    expect(await screen.findByTestId('edit-order-form')).toHaveTextContent('order-1::张三')
  })

  it('读取失败 ⇒ 给「没读到」+ 重试入口，不画成「订单不存在」', async () => {
    mockGetOrder.mockRejectedValue(new Error('网络错误'))
    render(<EditOrderPage />)
    await waitFor(() => expect(screen.getByTestId('edit-order-load-error')).toBeInTheDocument())
    expect(screen.getByTestId('edit-order-load-error-retry')).toBeInTheDocument()
  })
})
