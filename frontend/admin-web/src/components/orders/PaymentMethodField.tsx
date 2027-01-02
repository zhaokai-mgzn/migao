'use client'

/**
 * 订单收款方式受控字段（issue #10357）：确认付款入口（列表收款 / 详情确认付款）共用一份控件。
 * 词表唯一真值 = `lib/payment-method.ts`（复用财务支付方式词表）；
 * 选「银行转账 / 其他」时出现备注输入框，历史用过的银行 / 自定义值以 datalist 候选直接可选。
 */

import type { ReactNode } from 'react'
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
  /** 布局：stacked = 标签在上（既有）；inline = 标签在左、控件在右（窄屏回退上下，issue #11015） */
  layout?: 'stacked' | 'inline'
  /** 控件下方提示（选填；由调用方给） */
  hint?: ReactNode
}

export default function PaymentMethodField({
  idPrefix,
  paymentMethod,
  onPaymentMethodChange,
  paymentMethodRemark,
  onPaymentMethodRemarkChange,
  historyOptions = [],
  error,
  layout = 'stacked',
  hint,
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
  const inline = layout === 'inline'
  return (
    <div
      data-testid={`${idPrefix}-field`}
      className={inline ? 'flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3' : undefined}
    >
      <label
        htmlFor={selectId}
        className={
          inline
            ? 'block text-sm font-medium text-neutral-700 sm:w-24 sm:shrink-0 sm:pt-2'
            : 'block text-sm font-medium text-neutral-700 mb-1.5'
        }
      >
        收款方式
      </label>
      <div className={inline ? 'min-w-0 sm:flex-1' : undefined}>
        {/* 下拉与备注框同一行（issue #10550）：窄屏仍上下排，避免两列挤到读不全 */}
        <div className={cn('flex flex-col gap-2 sm:flex-row', inline && 'sm:justify-end')}>
          <select
            id={selectId}
            data-testid={selectId}
            value={paymentMethod}
            onChange={(e) => {
              onPaymentMethodChange(e.target.value)
              if (!paymentMethodNeedsRemark(e.target.value)) onPaymentMethodRemarkChange('')
            }}
            className={cn(SELECT_CONTROL, 'w-auto max-w-full shrink-0')}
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
        {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
        {hint && (
          <p className="mt-1 text-xs text-neutral-600 sm:text-right">{hint}</p>
        )}
      </div>
      {needsRemark && (
        <datalist id={datalistId}>
          {historicalRemarks.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      )}
    </div>
  )
}
