// case_ids: OR-055
/**
 * 「修改订单」弹窗的**选择客户**子弹层（issue #10283，从 EditOrderContentModal 拆出）。
 * 判据：打开即按读面拉客户列表；点选 ⇒ onPick 收到该客户；无结果 ⇒ 明确空态文案。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mockGetCustomers = vi.fn()

vi.mock('@/lib/api', () => ({
  customerApi: {
    getCustomers: (...args: any[]) => mockGetCustomers(...args),
  },
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import EditOrderCustomerPicker from '@/components/orders/EditOrderCustomerPicker'

const customer: any = {
  id: 'c-1',
  name: '王五',
  defaultReceiverName: '王五',
  defaultReceiverPhone: '13700137000',
  defaultReceiverAddress: '杭州市西湖区',
  defaultLogisticsType: 'express',
  defaultLogisticsCompany: '中通快递',
}

describe('EditOrderCustomerPicker（修改订单 · 选择客户）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCustomers.mockResolvedValue({ data: { data: { items: [customer] } } })
  })

  it('① 打开即拉取客户列表并渲染候选；点选 ⇒ onPick 收到该客户', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    render(<EditOrderCustomerPicker open onClose={vi.fn()} onPick={onPick} />)

    await waitFor(() => expect(screen.getByTestId('edit-customer-option-c-1')).toBeInTheDocument())
    expect(mockGetCustomers).toHaveBeenCalledWith({ keyword: undefined, page: 1, size: 30 })
    await user.click(screen.getByTestId('edit-customer-option-c-1'))
    expect(onPick).toHaveBeenCalledWith(customer)
  })

  it('② 列表为空 ⇒ 显式空态（不把加载中当成没有客户）', async () => {
    mockGetCustomers.mockResolvedValue({ data: { data: { items: [] } } })
    render(<EditOrderCustomerPicker open onClose={vi.fn()} onPick={vi.fn()} />)

    await waitFor(() => expect(screen.getByText('暂无可选客户')).toBeInTheDocument())
  })
})
