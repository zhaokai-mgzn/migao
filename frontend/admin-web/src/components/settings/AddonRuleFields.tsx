'use client'

/**
 * 订单附加项（加工项 / 特殊选项）的通用规则编辑器（V280）。
 *
 * 商家只做两件事：选「算料规则」+ 选「收费方式」，参数用表单填；不写 JSON、不按名字写死。
 * 规则值本身由算料引擎 / 订单流程消费：calc_rule / fee_rule。
 */
import { useEffect, useState } from 'react'
import { FIELD_CONTROL } from '@/components/ui/FormPanel'
import { SELECT_CONTROL } from '@/components/ui/Select'

type Rule = Record<string, unknown> | null | undefined

export interface AddonRuleFieldsProps {
  calcRule?: Rule
  feeRule?: Rule
  /** 当前配置的是加工项还是特殊选项（决定收费方式「默认」文案，不影响规则形态） */
  kind?: 'processing' | 'special'
  onChange: (calcRule: Record<string, unknown> | null, feeRule: Record<string, unknown> | null) => void
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function num(value: unknown, fallback = ''): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback
}

function parseOptionalNumber(raw: string): number | null {
  const text = raw.trim()
  if (text === '') return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function buildCalcRule(
  calcType: string,
  threshold: string,
  meters: string,
  stripHeight: string,
): Record<string, unknown> | null {
  if (calcType === 'none') return null
  if (calcType === 'join_band') {
    return {
      type: 'join_band',
      params: { strip_height: parseOptionalNumber(stripHeight) ?? 0.15 },
    }
  }
  return {
    type: 'extra_material',
    params: {
      condition: { field: 'height', op: '>=', value: parseOptionalNumber(threshold) ?? 0 },
      basis: 'open_count',
      meters_per_unit: parseOptionalNumber(meters) ?? 0,
    },
  }
}

function buildFeeRule(
  feeMode: string,
  feeBasis: string,
  feeUnit: string,
  feePrice: string,
): Record<string, unknown> | null {
  if (feeMode === 'default') return null
  if (feeMode === 'none') {
    return { mode: 'none', enabled: false, count_basis: feeBasis, unit: feeUnit || '套' }
  }
  const price = parseOptionalNumber(feePrice)
  return {
    mode: 'manual_row',
    enabled: true,
    count_basis: feeBasis,
    unit: feeUnit || '套',
    ...(price !== null ? { price } : {}),
  }
}

export function summarizeAddonRules(calcRule?: Rule, feeRule?: Rule): string {
  const calc = asRecord(calcRule)
  const fee = asRecord(feeRule)
  const parts: string[] = []
  if (calc?.type === 'extra_material') {
    const params = asRecord(calc.params)
    const condition = asRecord(params?.condition)
    const threshold = num(condition?.value)
    const meters = num(params?.meters_per_unit)
    parts.push(
      `算料：窗高≥${threshold || '?'}m 每开+${meters || '?'}m`,
    )
  } else if (calc?.type === 'join_band') {
    const params = asRecord(calc.params)
    parts.push(`算料：按片数加料 ${num(params?.strip_height, '0.15')}m/片`)
  }
  if (fee) {
    const mode = String(fee.mode ?? '')
    if (mode === 'manual_row' && fee.enabled !== false) {
      const basis =
        fee.count_basis === 'open_count'
          ? '按开数'
          : fee.count_basis === 'extra_meters'
            ? '按额外米数'
            : '固定1份'
      const price = fee.price != null ? ` ¥${num(fee.price)}` : ''
      parts.push(`收费：单独费用行 ${basis}${price}/${String(fee.unit ?? '套')}`)
    } else if (mode === 'none') {
      parts.push('收费：不自动收费')
    }
  }
  return parts.join('；')
}

export default function AddonRuleFields({
  calcRule,
  feeRule,
  kind = 'processing',
  onChange,
}: AddonRuleFieldsProps) {
  const calc = asRecord(calcRule)
  const fee = asRecord(feeRule)
  const calcParams = asRecord(calc?.params)
  const calcCondition = asRecord(calcParams?.condition)

  const [calcType, setCalcType] = useState<string>(
    typeof calc?.type === 'string' ? calc.type : 'none',
  )
  const [threshold, setThreshold] = useState(num(calcCondition?.value))
  const [meters, setMeters] = useState(num(calcParams?.meters_per_unit))
  const [stripHeight, setStripHeight] = useState(num(calcParams?.strip_height, '0.15'))
  const [feeMode, setFeeMode] = useState<string>(
    typeof fee?.mode === 'string' ? (fee.mode === 'manual_row' ? 'manual_row' : fee.mode) : 'default',
  )
  const [feeBasis, setFeeBasis] = useState<string>(
    typeof fee?.count_basis === 'string' ? fee.count_basis : 'fixed_1',
  )
  const [feeUnit, setFeeUnit] = useState<string>(
    typeof fee?.unit === 'string' ? fee.unit : '套',
  )
  const [feePrice, setFeePrice] = useState(num(fee?.price))

  useEffect(() => {
    onChange(
      buildCalcRule(calcType, threshold, meters, stripHeight),
      buildFeeRule(feeMode, feeBasis, feeUnit, feePrice),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcType, threshold, meters, stripHeight, feeMode, feeBasis, feeUnit, feePrice])

  const defaultFeeLabel =
    kind === 'special' ? '默认（按套对客价）' : '默认（进加工费组合）'

  return (
    <div className="space-y-3 min-w-0" data-testid="addon-rule-fields">
      <p
        data-testid="addon-rule-independent-hint"
        className="rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-neutral-600"
      >
        算料和收费是两件独立的事：<strong>算料</strong>只决定用料米数；
        <strong>收费</strong>只决定这一项怎么收钱。
      </p>
      <div className="grid grid-cols-2 gap-3 [&>div]:min-w-0">
        <div>
          <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-calc-type">
            算料规则（只影响用料）
          </label>
          <select
            id="addon-calc-type"
            data-testid="addon-calc-type"
            value={calcType}
            onChange={(e) => setCalcType(e.target.value)}
            className={`${SELECT_CONTROL} w-full min-w-0`}
          >
            <option value="none">不参与算料</option>
            <option value="extra_material">按开数加料（窗高门槛）</option>
            <option value="join_band">按片数加料（每片固定米数）</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-fee-mode">
            收费方式（只影响怎么收钱）
          </label>
          <select
            id="addon-fee-mode"
            data-testid="addon-fee-mode"
            value={feeMode}
            onChange={(e) => setFeeMode(e.target.value)}
            className={`${SELECT_CONTROL} w-full min-w-0`}
          >
            <option value="default">{defaultFeeLabel}</option>
            <option value="manual_row">单独生成一条费用行</option>
            <option value="none">不单独收费</option>
          </select>
        </div>
      </div>

      {calcType === 'extra_material' && (
        <div className="grid grid-cols-2 gap-3 [&>div]:min-w-0">
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-threshold">
              窗高门槛（米）
            </label>
            <input
              id="addon-threshold"
              data-testid="addon-threshold"
              inputMode="decimal"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              className={FIELD_CONTROL}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-meters">
              每只额外用料（米）
            </label>
            <input
              id="addon-meters"
              data-testid="addon-meters"
              inputMode="decimal"
              value={meters}
              onChange={(e) => setMeters(e.target.value)}
              className={FIELD_CONTROL}
            />
          </div>
        </div>
      )}

      {calcType === 'join_band' && (
        <div className="grid grid-cols-2 gap-3 [&>div]:min-w-0">
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-strip-height">
              每片额外用料（米）
            </label>
            <input
              id="addon-strip-height"
              data-testid="addon-strip-height"
              inputMode="decimal"
              value={stripHeight}
              onChange={(e) => setStripHeight(e.target.value)}
              className={FIELD_CONTROL}
            />
          </div>
        </div>
      )}

      {feeMode === 'manual_row' && (
        <div className="grid grid-cols-3 gap-3 [&>div]:min-w-0">
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-fee-basis">
              数量怎么算
            </label>
            <select
              id="addon-fee-basis"
              data-testid="addon-fee-basis"
              value={feeBasis}
              onChange={(e) => setFeeBasis(e.target.value)}
              className={`${SELECT_CONTROL} w-full min-w-0`}
            >
              <option value="fixed_1">固定 1 份</option>
              <option value="open_count">按开数</option>
              <option value="extra_meters">按额外用料米数</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-fee-unit">
              单位
            </label>
            <input
              id="addon-fee-unit"
              data-testid="addon-fee-unit"
              value={feeUnit}
              onChange={(e) => setFeeUnit(e.target.value)}
              className={FIELD_CONTROL}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-fee-price">
              单价（元，可留空）
            </label>
            <input
              id="addon-fee-price"
              data-testid="addon-fee-price"
              inputMode="decimal"
              value={feePrice}
              onChange={(e) => setFeePrice(e.target.value)}
              className={FIELD_CONTROL}
            />
          </div>
        </div>
      )}

      <div
        data-testid="addon-rule-preview"
        className="rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600"
      >
        {calcType === 'extra_material' && (
          <>
            窗高 ≥ {threshold || '?'} 米时：每开加 {meters || '?'} 米；低于门槛不加（记「余料」）。
            额外用料并入总面料米数，主加工费仍按基础米数。
          </>
        )}
        {calcType === 'join_band' && (
          <>
            按分片方案加料：每片加 {stripHeight || '0.15'} 米，片数由算料方案决定。
          </>
        )}
        {calcType === 'none' &&
          '不影响用料米数。'}
        {feeMode === 'manual_row' && ' 收费：单独生成一条费用行，单价可留空让商家在订单里填。'}
      </div>
    </div>
  )
}
