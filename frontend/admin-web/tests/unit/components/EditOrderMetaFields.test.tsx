// case_ids: OR-055, OR-079
/**
 * 「修改订单」弹窗的订单级字段区（issue #10283，从 EditOrderContentModal 拆出）：
 * 常用物流 / 加急 / 外发加工 / 要求到货日 / 订单备注。
 * 判据：初值来自 props；每个控件变更都回调对应 handler（受控组件，不自己藏值）。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EditOrderMetaFields from '@/components/orders/EditOrderMetaFields'

function setup(overrides: Partial<React.ComponentProps<typeof EditOrderMetaFields>> = {}) {
  const props = {
    logisticsType: 'logistics',
    onLogisticsTypeChange: vi.fn(),
    logisticsCompany: '四季安物流',
    onLogisticsCompanyChange: vi.fn(),
    isUrgent: true,
    onToggleUrgent: vi.fn(),
    isOutsourced: false,
    onToggleOutsourced: vi.fn(),
    requiredDeliveryDate: '2026-12-25',
    onRequiredDeliveryDateChange: vi.fn(),
    remark: '原备注',
    onRemarkChange: vi.fn(),
    paymentMethod: 'other',
    onPaymentMethodChange: vi.fn(),
    paymentMethodRemark: '承兑汇票',
    onPaymentMethodRemarkChange: vi.fn(),
    ...overrides,
  }
  render(<EditOrderMetaFields {...props} />)
  return props
}

describe('EditOrderMetaFields（修改订单 · 订单级字段）', () => {
  it('① 初值全部来自 props', () => {
    setup()
    expect(screen.getByTestId('edit-logistics-type')).toHaveValue('logistics')
    expect(screen.getByTestId('edit-logistics-company')).toHaveValue('四季安物流')
    expect(screen.getByTestId('edit-urgent')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('edit-outsourced')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('edit-required-delivery-date')).toHaveValue('2026-12-25')
    expect(screen.getByTestId('edit-remark')).toHaveValue('原备注')
    expect(screen.getByTestId('edit-payment-method')).toHaveValue('other')
    expect(screen.getByTestId('edit-payment-method-remark')).toHaveValue('承兑汇票')
  })

  it('② 每个控件变更 ⇒ 回调对应 handler（受控组件）', async () => {
    const user = userEvent.setup()
    const props = setup()
    await user.selectOptions(screen.getByTestId('edit-logistics-type'), 'express')
    expect(props.onLogisticsTypeChange).toHaveBeenCalledWith('express')
    await user.type(screen.getByTestId('edit-logistics-company'), '顺')
    expect(props.onLogisticsCompanyChange).toHaveBeenCalled()
    await user.click(screen.getByTestId('edit-urgent'))
    expect(props.onToggleUrgent).toHaveBeenCalled()
    await user.click(screen.getByTestId('edit-outsourced'))
    expect(props.onToggleOutsourced).toHaveBeenCalled()
    await user.type(screen.getByTestId('edit-remark'), '新')
    expect(props.onRemarkChange).toHaveBeenCalled()
    await user.selectOptions(screen.getByTestId('edit-payment-method'), 'wechat')
    expect(props.onPaymentMethodChange).toHaveBeenCalledWith('wechat')
    await user.type(screen.getByTestId('edit-payment-method-remark'), '票')
    expect(props.onPaymentMethodRemarkChange).toHaveBeenCalled()
  })

  it('③ 非「其他」不渲染自定义名称输入框', () => {
    setup({ paymentMethod: 'alipay', paymentMethodRemark: '' })
    expect(screen.getByTestId('edit-payment-method')).toHaveValue('alipay')
    expect(screen.queryByTestId('edit-payment-method-remark')).toBeNull()
  })
})
