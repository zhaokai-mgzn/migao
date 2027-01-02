// case_ids: OR-079
/**
 * 订单收款方式受控字段（issue #10357）：建单 / 改单 / 确认收款共用。
 * 判据：五个财务支付方式；银行 / 其他才出现备注框；历史用过的银行（郑州银行）直接成为候选。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PaymentMethodField from '@/components/orders/PaymentMethodField'

function setup(overrides: Partial<React.ComponentProps<typeof PaymentMethodField>> = {}) {
  const props: React.ComponentProps<typeof PaymentMethodField> = {
    idPrefix: 'test-payment',
    paymentMethod: 'bank_transfer',
    onPaymentMethodChange: vi.fn(),
    paymentMethodRemark: '',
    onPaymentMethodRemarkChange: vi.fn(),
    historyOptions: [
      { method: 'bank_transfer', remark: '郑州银行' },
      { method: 'bank_transfer', remark: '郑州银行' },
      { method: 'other', remark: '承兑汇票' },
    ],
    ...overrides,
  }
  render(<PaymentMethodField {...props} />)
  return props
}

describe('PaymentMethodField（订单收款方式 · 共用控件）', () => {
  it('① 下拉选项 = 未指定 + 财务支付方式五类', () => {
    setup()
    const select = screen.getByTestId('test-payment-method') as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      '未指定',
      '微信',
      '支付宝',
      '银行转账',
      '现金',
      '其他',
    ])
  })

  it('② 银行转账：备注框出现，历史银行「郑州银行」直接作为候选（去重、不混入其他方式）', () => {
    setup()
    const input = screen.getByTestId('test-payment-method-remark')
    expect(input).toBeInTheDocument()
    const options = Array.from(
      document.querySelectorAll('#test-payment-method-remark-options option'),
    ).map((o) => (o as HTMLOptionElement).value)
    expect(options).toEqual(['郑州银行'])
  })

  it('③ 其他：备注框出现，历史自定义值成为候选', () => {
    setup({ paymentMethod: 'other' })
    expect(screen.getByTestId('test-payment-method-remark')).toBeInTheDocument()
    const options = Array.from(
      document.querySelectorAll('#test-payment-method-remark-options option'),
    ).map((o) => (o as HTMLOptionElement).value)
    expect(options).toContain('承兑汇票')
  })

  it('④ 微信 / 现金不显示备注框', () => {
    setup({ paymentMethod: 'wechat' })
    expect(screen.queryByTestId('test-payment-method-remark')).toBeNull()
  })

  it('⑤ 切换方式 / 输入备注都会回调（受控组件）', async () => {
    const user = userEvent.setup()
    const props = setup()
    await user.selectOptions(screen.getByTestId('test-payment-method'), 'cash')
    expect(props.onPaymentMethodChange).toHaveBeenCalledWith('cash')
    await user.type(screen.getByTestId('test-payment-method-remark'), '郑州')
    expect(props.onPaymentMethodRemarkChange).toHaveBeenCalled()
  })

  it('⑥ 收款方式与备注输入框同一行（issue #10550）：行容器 flex、宽屏并排，输入框不再靠 mt-* 另起一行', () => {
    setup()
    const select = screen.getByTestId('test-payment-method')
    const input = screen.getByTestId('test-payment-method-remark')
    const row = select.parentElement as HTMLElement
    expect(row).toBe(input.parentElement)
    expect(row.className).toMatch(/(^|\s)flex(\s|$)/)
    expect(row.className).toContain('sm:flex-row')
    expect(input.className).not.toMatch(/(^|\s)mt-/)
  })

  it('⑦ 左右排形态（layout="inline"）：标签在左固定宽、控件在右，窄屏上下回退，提示在控件列内（issue #11015）', () => {
    render(
      <PaymentMethodField
        idPrefix="test-payment"
        paymentMethod="bank_transfer"
        onPaymentMethodChange={vi.fn()}
        paymentMethodRemark=""
        onPaymentMethodRemarkChange={vi.fn()}
        layout="inline"
        hint="选填；确认付款时的选择会覆盖这里，确认收款后锁定"
      />,
    )
    const field = screen.getByTestId('test-payment-field')
    expect(field.className).toMatch(/(^|\s)flex-col(\s|$)/)
    expect(field.className).toContain('sm:flex-row')
    const label = screen.getByText('收款方式')
    expect(field.contains(label)).toBe(true)
    expect(label.className).toContain('sm:w-24')
    const select = screen.getByTestId('test-payment-method')
    expect(select.parentElement!.parentElement).not.toBe(label.parentElement)
    expect(field.textContent).toContain('选填；确认付款时的选择会覆盖这里')
  })

})
