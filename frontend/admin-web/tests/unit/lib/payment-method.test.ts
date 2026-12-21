// case_ids: OR-079
/**
 * 订单收款方式前端词表（issue #10357）：
 * 复用财务支付方式五个值；银行转账 / 其他可带备注；显示口径与缺值处理。
 */
import { describe, it, expect } from 'vitest'
import {
  ORDER_PAYMENT_METHODS,
  isOrderPaymentMethod,
  paymentMethodNeedsRemark,
  paymentMethodText,
} from '@/lib/payment-method'

describe('订单收款方式词表（issue #10357）', () => {
  it('复用财务支付方式：微信 / 支付宝 / 银行转账 / 现金 / 其他', () => {
    expect(ORDER_PAYMENT_METHODS.map((m) => m.label)).toEqual([
      '微信',
      '支付宝',
      '银行转账',
      '现金',
      '其他',
    ])
    expect(ORDER_PAYMENT_METHODS.map((m) => m.value)).toEqual([
      'wechat',
      'alipay',
      'bank_transfer',
      'cash',
      'other',
    ])
  })

  it('枚举值校验只认财务支付方式登记值', () => {
    expect(isOrderPaymentMethod('wechat')).toBe(true)
    expect(isOrderPaymentMethod('cash')).toBe(true)
    expect(isOrderPaymentMethod('logistics_collect')).toBe(false)
    expect(isOrderPaymentMethod('')).toBe(false)
  })

  it('只有银行转账 / 其他需要备注', () => {
    expect(paymentMethodNeedsRemark('bank_transfer')).toBe(true)
    expect(paymentMethodNeedsRemark('other')).toBe(true)
    expect(paymentMethodNeedsRemark('wechat')).toBe(false)
    expect(paymentMethodNeedsRemark(null)).toBe(false)
  })

  it('显示文案：预设转中文、银行带银行名、其他显示自定义、缺值 null', () => {
    expect(paymentMethodText('wechat')).toBe('微信')
    expect(paymentMethodText('bank_transfer')).toBe('银行转账')
    expect(paymentMethodText('bank_transfer', '郑州银行')).toBe('银行转账（郑州银行）')
    expect(paymentMethodText('other', '承兑汇票')).toBe('承兑汇票')
    expect(paymentMethodText('other', '  ')).toBe('其他')
    expect(paymentMethodText('custom-legacy')).toBe('custom-legacy')
    expect(paymentMethodText(null, '郑州银行')).toBeNull()
  })
})
