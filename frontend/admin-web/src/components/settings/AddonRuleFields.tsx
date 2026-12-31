'use client'

/**
 * 订单附加项（加工项 / 特殊选项）的额外算料编辑器（V280/V281）。
 *
 * 商家只勾「参与额外算料」并填对应参数；规则类型由系统按对象给出：
 * - 加工项 → 按门幅分片：片数自动算，只填每片布带高度（默认 0.15 米）
 * - 特殊选项 → 按量加料：窗高门槛 + 计料单位（套 / 开）+ 每单位用料（绑带默认 2.4 米 / 0.2 米）
 *
 * 收费不在这里配置：加工项固定进「加工费组合」；特殊选项用表里的「对客价」。
 */
import { useEffect, useState } from 'react'
import { FIELD_CONTROL } from '@/components/ui/FormPanel'
import { SELECT_CONTROL } from '@/components/ui/Select'

type Rule = Record<string, unknown> | null | undefined

export interface AddonRuleFieldsProps {
  calcRule?: Rule
  /** 当前配置的是加工项还是特殊选项（决定未配置时的默认算料参数） */
  kind?: 'processing' | 'special'
  onChange: (calcRule: Record<string, unknown> | null) => void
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
  enabled: boolean,
  calcType: 'join_band' | 'extra_material',
  threshold: string,
  basis: 'open_count' | 'fixed_1',
  meters: string,
  stripHeight: string,
): Record<string, unknown> | null {
  if (!enabled) return null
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
      basis,
      meters_per_unit: parseOptionalNumber(meters) ?? 0,
    },
  }
}

export function summarizeAddonRules(calcRule?: Rule, _feeRule?: Rule): string {
  const calc = asRecord(calcRule)
  if (calc?.type === 'extra_material') {
    const params = asRecord(calc.params)
    const condition = asRecord(params?.condition)
    const threshold = num(condition?.value)
    const meters = num(params?.meters_per_unit)
    const perSet = params?.basis === 'fixed_1'
    return `额外算料：窗高≥${threshold || '?'}m 每${perSet ? '套' : '开'}+${meters || '?'}m`
  }
  if (calc?.type === 'join_band') {
    const params = asRecord(calc.params)
    return `额外算料：每片布带 ${num(params?.strip_height, '0.15')}m`
  }
  return ''
}

export default function AddonRuleFields({
  calcRule,
  kind = 'processing',
  onChange,
}: AddonRuleFieldsProps) {
  const calc = asRecord(calcRule)
  const calcParams = asRecord(calc?.params)
  const calcCondition = asRecord(calcParams?.condition)
  const initialType: 'join_band' | 'extra_material' =
    calc?.type === 'extra_material'
      ? 'extra_material'
      : calc?.type === 'join_band'
        ? 'join_band'
        : kind === 'special'
          ? 'extra_material'
          : 'join_band'

  const [enabled, setEnabled] = useState<boolean>(calc != null && calc.type != null)
  const [threshold, setThreshold] = useState(num(calcCondition?.value, '2.4'))
  const [basis, setBasis] = useState<'open_count' | 'fixed_1'>(
    calcParams?.basis === 'fixed_1' ? 'fixed_1' : 'open_count',
  )
  const [meters, setMeters] = useState(num(calcParams?.meters_per_unit, '0.2'))
  const [stripHeight, setStripHeight] = useState(num(calcParams?.strip_height, '0.15'))
  const calcType = initialType

  useEffect(() => {
    onChange(buildCalcRule(enabled, calcType, threshold, basis, meters, stripHeight))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, threshold, basis, meters, stripHeight])

  return (
    <div className="space-y-3 min-w-0" data-testid="addon-rule-fields">
      <label
        className="flex cursor-pointer items-start gap-2 text-sm text-neutral-800"
        htmlFor="addon-calc-enabled"
      >
        <input
          id="addon-calc-enabled"
          data-testid="addon-calc-enabled"
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-primary-600"
        />
        <span>
          <span className="font-medium">参与额外算料</span>
          <span className="mt-1 block text-xs leading-relaxed text-neutral-500">
            {calcType === 'join_band'
              ? '勾选后：片数按门幅自动算，每片布带再计入额外用料。'
              : '勾选后：窗高达到门槛时，按所选单位（套 / 开）计入额外用料。'}
          </span>
        </span>
      </label>

      {enabled && calcType === 'join_band' && (
        <div className="grid grid-cols-2 gap-3 [&>div]:min-w-0">
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-strip-height">
              每片布带高度（米）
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

      {enabled && calcType === 'extra_material' && (
        <div className="grid grid-cols-3 gap-3 [&>div]:min-w-0">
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
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-basis">
              计料单位
            </label>
            <select
              id="addon-basis"
              data-testid="addon-basis"
              value={basis}
              onChange={(e) => setBasis(e.target.value === 'fixed_1' ? 'fixed_1' : 'open_count')}
              className={SELECT_CONTROL}
            >
              <option value="open_count">按开</option>
              <option value="fixed_1">按套</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-neutral-600" htmlFor="addon-meters">
              每单位用料（米）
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

      <p
        data-testid="addon-fee-note"
        className="rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-neutral-600"
      >
        {calcType === 'join_band'
          ? '收费：加工项固定进「加工费组合」；这里只影响额外用料。'
          : '收费：特殊选项用表里的「对客价」；这里只影响额外用料。'}
      </p>

      {enabled && (
        <div
          data-testid="addon-rule-preview"
          className="rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600"
        >
          {calcType === 'join_band' &&
            `每片布带 ${stripHeight || '0.15'} 米；片数按门幅/基础用料自动计算，额外用料 = 片数 × 每片高度。`}
          {calcType === 'extra_material' &&
            `窗高 ≥ ${threshold || '?'} 米时，每${basis === 'fixed_1' ? '套' : '开'}加 ${meters || '?'} 米；低于门槛不加。`}
        </div>
      )}
    </div>
  )
}
