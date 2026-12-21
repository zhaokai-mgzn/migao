/**
 * 订单收款方式**唯一词表**（issue #10357）：建单 / 改单 / 确认收款 / 详情展示共用。
 *
 * 直接复用财务流水的支付方式词表（`FinancePaymentMethodLabels`）；银行转账 / 其他允许带备注
 * （哪家银行 / 自定义说明）。NULL / 空 = 未采集（不猜、不补默认）。
 * 后端同名词表 = backend/admin-api/src/main/java/com/migao/admin/service/OrderPaymentMethod.java。
 */
import { FinancePaymentMethodLabels } from '@/types'

export const ORDER_PAYMENT_METHODS = [
  { value: 'wechat', label: FinancePaymentMethodLabels.wechat },
  { value: 'alipay', label: FinancePaymentMethodLabels.alipay },
  { value: 'bank_transfer', label: FinancePaymentMethodLabels.bank_transfer },
  { value: 'cash', label: FinancePaymentMethodLabels.cash },
  { value: 'other', label: FinancePaymentMethodLabels.other },
] as const

export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number]['value']

/** 银行 / 其他备注长度上限（与后端 64 字同口径） */
export const PAYMENT_METHOD_REMARK_MAX_LENGTH = 64

/** 订单上的收款方式两键（`Order` 接口在冻结的 types/index.ts 里，这里用交集扩展） */
export interface OrderPaymentMethodFields {
  paymentMethod?: string | null
  paymentMethodRemark?: string | null
}

/** 历史收款方式候选（`GET /api/admin/orders/payment-method-options`） */
export interface OrderPaymentMethodOption {
  method: string
  remark?: string | null
}

/** 是否为登记过的收款方式枚举值 */
export function isOrderPaymentMethod(value?: string | null): value is OrderPaymentMethod {
  return ORDER_PAYMENT_METHODS.some((m) => m.value === value)
}

/** 只有银行转账 / 其他需要（也允许）备注：选哪家银行 / 自定义说明 */
export function paymentMethodNeedsRemark(method?: string | null): boolean {
  return method === 'bank_transfer' || method === 'other'
}

/**
 * 只读展示文案：预设转中文；银行转账带银行名（`银行转账（郑州银行）`）；其他显示自定义说明
 * （缺说明回落「其他」）；未登记的值原样回显；缺值 ⇒ `null`（调用方印 `-`，不编值）。
 */
export function paymentMethodText(
  method?: string | null,
  remark?: string | null
): string | null {
  const value = (method || '').trim()
  if (!value) return null
  const r = (remark || '').trim()
  if (value === 'bank_transfer') {
    return r ? `${FinancePaymentMethodLabels.bank_transfer}（${r}）` : FinancePaymentMethodLabels.bank_transfer
  }
  if (value === 'other') return r || FinancePaymentMethodLabels.other
  return ORDER_PAYMENT_METHODS.find((m) => m.value === value)?.label ?? value
}
