'use client'

/**
 * 「修改订单」弹窗的订单级可编辑字段区（issue #10283）：
 * 常用物流/快递 + 物流公司、加急 / 外发加工 / 要求到货日、订单备注。
 * 从 `EditOrderContentModal` 拆出（单文件行数棘轮）；词表唯一真值 = `lib/logistics.ts`。
 */

import { cn } from '@/lib/utils'
import { LOGISTICS_TYPES, logisticsCompaniesFor } from '@/lib/logistics'
import { SELECT_CONTROL } from '@/components/ui/Select'
import PaymentMethodField from './PaymentMethodField'
import type { OrderPaymentMethodOption } from '@/lib/payment-method'

export interface EditOrderMetaFieldsProps {
  logisticsType: string
  onLogisticsTypeChange: (value: string) => void
  logisticsCompany: string
  onLogisticsCompanyChange: (value: string) => void
  isUrgent: boolean
  onToggleUrgent: () => void
  isOutsourced: boolean
  onToggleOutsourced: () => void
  requiredDeliveryDate: string
  onRequiredDeliveryDateChange: (value: string) => void
  remark: string
  onRemarkChange: (value: string) => void
  paymentMethod: string
  onPaymentMethodChange: (value: string) => void
  paymentMethodRemark: string
  onPaymentMethodRemarkChange: (value: string) => void
  historyOptions?: OrderPaymentMethodOption[]
}

const inputClass = cn(
  'mt-1.5 w-full px-3 py-2 text-sm rounded border border-neutral-300 bg-white',
  'focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
)

function Switch({
  checked,
  testId,
  label,
  text,
  onToggle,
}: {
  checked: boolean
  testId: string
  label: string
  text: string
  onToggle: () => void
}) {
  return (
    <div className="flex items-center gap-2 h-9">
      <button
        type="button"
        role="switch"
        data-testid={testId}
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className={cn(
          'inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
          checked ? 'bg-primary-500' : 'bg-neutral-300',
        )}
      >
        <span
          className={cn(
            'ml-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-4',
          )}
        />
      </button>
      <span className="text-sm text-neutral-700">{text}</span>
    </div>
  )
}

export default function EditOrderMetaFields(props: EditOrderMetaFieldsProps) {
  const {
    logisticsType,
    onLogisticsTypeChange,
    logisticsCompany,
    onLogisticsCompanyChange,
    isUrgent,
    onToggleUrgent,
    isOutsourced,
    onToggleOutsourced,
    requiredDeliveryDate,
    onRequiredDeliveryDateChange,
    remark,
    onRemarkChange,
    paymentMethod,
    onPaymentMethodChange,
    paymentMethodRemark,
    onPaymentMethodRemarkChange,
    historyOptions,
  } = props

  return (
    <>
      <section>
        <div className="text-sm font-medium text-neutral-900 mb-3">常用物流</div>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm text-neutral-700">
            常用物流/快递
            <select
              data-testid="edit-logistics-type"
              value={logisticsType}
              onChange={(e) => onLogisticsTypeChange(e.target.value)}
              className={SELECT_CONTROL}
            >
              <option value="">未指定</option>
              {LOGISTICS_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-neutral-700">
            常用物流公司
            <input
              data-testid="edit-logistics-company"
              list="edit-logistics-company-options"
              value={logisticsCompany}
              onChange={(e) => onLogisticsCompanyChange(e.target.value)}
              className={inputClass}
              placeholder="如 四季安物流"
            />
            <datalist id="edit-logistics-company-options">
              {logisticsCompaniesFor(logisticsType).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
      </section>

      <section>
        <PaymentMethodField
          idPrefix="edit-payment"
          paymentMethod={paymentMethod}
          onPaymentMethodChange={onPaymentMethodChange}
          paymentMethodRemark={paymentMethodRemark}
          onPaymentMethodRemarkChange={onPaymentMethodRemarkChange}
          historyOptions={historyOptions}
        />
      </section>

      <section>
        <div className="text-sm font-medium text-neutral-900 mb-3">加急 / 到货日</div>
        <div className="flex flex-wrap items-end gap-4">
          <Switch
            checked={isUrgent}
            testId="edit-urgent"
            label="加急"
            text="加急（插队）"
            onToggle={onToggleUrgent}
          />
          <Switch
            checked={isOutsourced}
            testId="edit-outsourced"
            label="外发加工"
            text="外发加工"
            onToggle={onToggleOutsourced}
          />
          <label className="text-sm text-neutral-700">
            要求到货日
            <input
              type="date"
              data-testid="edit-required-delivery-date"
              value={requiredDeliveryDate}
              onChange={(e) => onRequiredDeliveryDateChange(e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
      </section>

      <section>
        <div className="text-sm font-medium text-neutral-900 mb-3">订单备注</div>
        <textarea
          data-testid="edit-remark"
          rows={3}
          value={remark}
          onChange={(e) => onRemarkChange(e.target.value)}
          className={cn(inputClass, 'resize-y')}
          placeholder="可填写发货要求、特殊说明等（选填）"
        />
      </section>
    </>
  )
}
