'use client'

/**
 * 订单收款方式受控字段（issue #10357）：确认付款入口（列表收款 / 详情确认付款）共用一份控件。
 * 词表唯一真值 = `lib/payment-method.ts`（复用财务支付方式词表）；
 * 选「银行转账 / 其他」时出现备注输入框，历史用过的银行 / 自定义值以 datalist 候选直接可选。
 */

import { cn } from '@/lib/utils'
import { SELECT_CONTROL } from '@/components/ui/Select'
import {
  ORDER_PAYMENT_METHODS,
  PAYMENT_METHOD_REMARK_MAX_LENGTH,
  paymentMethodNeedsRemark,
  type OrderPaymentMethodOption,
} from '@/lib/payment-method'

export interface PaymentMethodFieldProps {
  /** 控件/testid 前缀：`order-payment` / `edit-payment` / `confirm-payment` */
  idPrefix: string
  paymentMethod: string
  onPaymentMethodChange: (value: string) => void
  paymentMethodRemark: string
  onPaymentMethodRemarkChange: (value: string) => void
  /** 历史收款方式候选（可选；由 `useOrderPaymentMethodOptions` 注入） */
  historyOptions?: OrderPaymentMethodOption[]
  /** 备注的校验错误（选填；由调用方给） */
  error?: string
}

export default function PaymentMethodField({
  idPrefix,
  paymentMethod,
  onPaymentMethodChange,
  paymentMethodRemark,
  onPaymentMethodRemarkChange,
  historyOptions = [],
  error,
}: PaymentMethodFieldProps) {
  const selectId = `${idPrefix}-method`
  const remarkId = `${idPrefix}-method-remark`
  const datalistId = `${idPrefix}-method-remark-options`
  const needsRemark = paymentMethodNeedsRemark(paymentMethod)
  const historicalRemarks = Array.from(
    new Set(
      historyOptions
        .filter((o) => o.method === paymentMethod && (o.remark || '').trim())
        .map((o) => (o.remark || '').trim())
    )
  )
  return (
    <div>
      <label htmlFor={selectId} className="block text-sm font-medium text-neutral-700 mb-1.5">
        收款方式
      </label>
      {/* 下拉与备注框同一行（issue #10550）：窄屏仍上下排，避免两列挤到读不全 */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          id={selectId}
          data-testid={selectId}
          value={paymentMethod}
          onChange={(e) => {
            onPaymentMethodChange(e.target.value)
            if (!paymentMethodNeedsRemark(e.target.value)) onPaymentMethodRemarkChange('')
          }}
          className={cn(SELECT_CONTROL, 'w-full', needsRemark && 'sm:flex-1')}
        >
          {/* 「未指定」是真值：不替商家编造默认收款方式 */}
          <option value="">未指定</option>
          {ORDER_PAYMENT_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        {needsRemark && (
          <input
            id={remarkId}
            data-testid={remarkId}
            list={datalistId}
            value={paymentMethodRemark}
            onChange={(e) => onPaymentMethodRemarkChange(e.target.value)}
            maxLength={PAYMENT_METHOD_REMARK_MAX_LENGTH}
            placeholder={
              paymentMethod === 'bank_transfer'
                ? '请填写银行名称（选填），如：郑州银行'
                : '请填写收款方式（选填），如：承兑汇票'
            }
            className="h-9 w-full rounded border border-neutral-300 bg-white px-3 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 sm:flex-1"
          />
        )}
      </div>
      {needsRemark && (
        <datalist id={datalistId}>
          {historicalRemarks.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      )}
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  )
}
