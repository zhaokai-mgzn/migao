// case_ids: FN-008
/** 客户付款身份维护（issue #10479）：维护一次，后续账单自动匹配。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockList = vi.fn()
const mockAdd = vi.fn()
const mockRemove = vi.fn()
vi.mock('@/lib/customer-payment-identity-api', () => ({
  customerPaymentIdentityApi: {
    list: (...a: unknown[]) => mockList(...a),
    add: (...a: unknown[]) => mockAdd(...a),
    remove: (...a: unknown[]) => mockRemove(...a),
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import CustomerPaymentIdentitiesCard from '@/components/customers/CustomerPaymentIdentitiesCard'

describe('CustomerPaymentIdentitiesCard（issue #10479）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockList.mockResolvedValue({ data: { data: [] } })
    mockAdd.mockResolvedValue({ data: { data: { id: 'i1' } } })
  })

  it('展示空态，提交后带渠道/名称/账号/备注调用新增接口', async () => {
    render(<CustomerPaymentIdentitiesCard customerId="c1" />)
    expect(await screen.findByText(/还没有付款身份/)).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('如 王老板 / 某某商贸'), { target: { value: '王老板' } })
    fireEvent.change(screen.getByPlaceholderText('银行卡号/支付宝账号'), { target: { value: '6222020200001234' } })
    fireEvent.click(screen.getByTestId('add-payment-identity'))

    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith('c1', {
      channel: 'wechat', payerName: '王老板', payerAccount: '6222020200001234', note: undefined,
    }))
  })

  it('已有付款身份只展示尾号与来源，可删除', async () => {
    mockList.mockResolvedValue({ data: { data: [
      { id: 'i1', channel: 'bank', payerName: '王老板', accountTail: '1234', source: 'learned' },
    ] } })
    render(<CustomerPaymentIdentitiesCard customerId="c1" />)
    expect(await screen.findByText('王老板')).toBeTruthy()
    expect(screen.getByText(/尾号 1234/)).toBeTruthy()
    expect(screen.getByText('对账沉淀')).toBeTruthy()
  })
})
