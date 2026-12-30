'use client'

/**
 * 部位级**特殊选项**录入 —— issue #4511 从 `OrderCraftFields` **抽出来**；
 * issue #8007 起词表是**语义选项**；issue #8108 起两族合并（19 项 join key ⇒ **17 个可点项**），
 * 布/纱派生键（`余料带回-布/-纱`、`布绑带/纱绑带`）不进 UI。
 *
 * ⚠️ **文件名刻意避开 `spec`**（本组件是 `OrderExtraOptions` 而不是 `OrderSpecialOptions`）：
 * `growth_gate._is_test_file` 按「文件名含 test/spec」判定测试文件 ⇒ 含 `spec` 的**源文件**
 * 会被要求声明 `case_ids`（issue **#4376** 已登记该陷阱，结论是**只能改名**，不能靠补 case_ids 绕过）。
 *
 * 为什么抽出来：用户 2026-09-19 口径「**把加工项 - 工艺规格 - 特殊选项都放到平级**，
 * 不要把特殊选项放到工艺规格上」。原实现把它渲染在 `OrderCraftFields` 内部，
 * 而该组件被页面放在「工艺规格」区里 ⇒ 层级上**从属**，不是平级。
 *
 * 本组件**只渲染可选项**（不自己带折叠壳）——
 * 折叠与序号由页面侧的「向导步骤」负责（同一份 UI 形态只在一处定义）。
 *
 * 三条不变：
 * - **选项名 = ERP 名，且它是 join key**（issue #4389 裁定 R-e）：与 `routing.py` 及迁移
 *   V59 ∪ V65 逐字一致；
 * - 🔴 **布/纱不是商家选的**（issue #8007，用户 2026-10-28 裁定）：`SPECIAL_OPTIONS` 里的
 *   `余料带回-布` / `余料带回-纱` 是**派生键** ⇒ UI 只出 `余料带回`，落库值由本行帘种
 *   （`curtainType`）派生（纱帘 ⇒ `-纱`，布帘/帘头/缺省 ⇒ `-布`）；
 * - **用 toggle 按钮而非 checkbox**：避免与「加工项」的 checkbox 在选择器上争用（既有判据钉着）。
 */

import { useState } from 'react'
import {
  derivedSpecialOptionValues,
  selectedSpecialOptionDisplayNames,
} from '@/lib/order-craft-fields'
import { useOptionCatalog, orderOptionNames, updateOptionGroup } from '@/lib/option-catalog'
import { toast } from 'sonner'

export interface OrderExtraOptionsProps {
  /** 当前已落库的选择（族成员是派生键，如 `余料带回-纱`；缺省 = 一项没选） */
  value?: string[]
  /**
   * 本行的帘种（§4.2 `curtainType`）—— 布/纱派生键的**唯一**依据（issue #8007）。
   * 缺省 / 非纱帘 ⇒ 视为布帘（与 `DEFAULT_CURTAIN_TYPE` 同口径）。
   */
  curtainType?: string
  /** 多选变化（**累积/取消**后的完整列表，已按帘种派生） */
  onChange: (next: string[]) => void
  /** issue #10849：特殊加工费用就地保存到「生产设置 → 特殊选项」后通知页面重发取价 */
  onOptionPriceSaved?: () => void
}

export default function OrderExtraOptions({
  value,
  onChange,
  curtainType,
  onOptionPriceSaved,
}: OrderExtraOptionsProps) {
  const selected = selectedSpecialOptionDisplayNames(value ?? [])
  // 生产设置 → 特殊选项：关掉「下单可选」的选项不进新单；读面未返回时回落到内置词表
  const { groups: optionCatalog, applyGroup } = useOptionCatalog()
  // issue #10532：既有布/纱族的 key=「绑带」不在 names 里，组查找必须同时认 key（新式/老式仍靠 names）。
  const groupOf = (name: string) =>
    optionCatalog?.find((entry) => entry.key === name || entry.names.includes(name))
  // issue #10849：所选特殊加工的费用草稿（按显示名）；未配置费用（null）按 0 展示
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({})
  const [savingName, setSavingName] = useState<string | null>(null)
  const savedPriceOf = (name: string): number => {
    const price = groupOf(name)?.customer_unit_price
    return typeof price === 'number' && Number.isFinite(price) ? price : 0
  }
  // issue #10871：计价单位（套 / 开 / 米）来自特殊选项目录；缺省套
  const unitOf = (name: string): string => {
    const unit = groupOf(name)?.unit
    return typeof unit === 'string' && unit.trim() !== '' ? unit : '套'
  }
  const saveSpecialPrice = async (name: string) => {
    const raw = (priceDrafts[name] ?? '').trim()
    if (raw === '') {
      setPriceDrafts((prev) => {
        const next = { ...prev }
        delete next[name]
        return next
      })
      return
    }
    const price = Number(raw)
    if (!Number.isFinite(price) || price < 0) {
      toast.error('特殊加工费用须是不小于 0 的数字')
      return
    }
    const key = groupOf(name)?.key ?? name
    if (savedPriceOf(name) === price) {
      setPriceDrafts((prev) => {
        const next = { ...prev }
        delete next[name]
        return next
      })
      return
    }
    setSavingName(name)
    try {
      const updated = await updateOptionGroup(key, { customer_unit_price: price })
      applyGroup(updated)
      setPriceDrafts((prev) => {
        const next = { ...prev }
        delete next[name]
        return next
      })
      toast.success('已保存到「生产设置 → 特殊选项」')
      onOptionPriceSaved?.()
    } catch {
      toast.error('保存特殊加工费用失败，请稍后重试')
    } finally {
      setSavingName(null)
    }
  }
  const enabledOptions = orderOptionNames(optionCatalog)
  // 存量订单已选的选项即使后来被隐藏，也要留在编辑面里（否则既看不见也取消不了）
  const options = [
    ...enabledOptions,
    ...selected.filter((name) => !enabledOptions.includes(name)),
  ]
  const toggle = (option: string) => {
    let next = selected.includes(option)
      ? selected.filter((o) => o !== option)
      : [...selected, option]
    if (!selected.includes(option)) {
      // issue #10507：同组（如「绑带」）互斥——新式/老式绑带只能选一个。
      const group = groupOf(option)?.exclusive_group ?? null
      if (group) {
        next = [
          ...next.filter((o) => {
            if (o === option) return false
            const otherGroup = groupOf(o)?.exclusive_group ?? null
            return otherGroup !== group
          }),
          option,
        ]
      }
    }
    // 整份重派：帘种变了（布帘 ↔ 纱帘）时，已勾的族成员跟着换键 —— 不留下跨帘种的旧键
    onChange(derivedSpecialOptionValues(next, curtainType))
  }

  return (
    <div data-testid="special-options">
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const active = selected.includes(option)
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(option)}
              className={
                'h-8 px-2.5 rounded border text-xs transition-colors ' +
                (active
                  ? 'border-primary-600 bg-primary-50 text-primary-700 ring-1 ring-primary-500/30'
                  : 'border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400')
              }
            >
              {option}
            </button>
          )
        })}
      </div>
      {/* issue #10849：所选特殊加工的费用明细（所选项目 / 费用输入框）；未配置费用按 0 展示，
          手动填入后保存到「生产设置 → 特殊选项」。 */}
      {selected.length > 0 && (
        <div className="mt-3" data-testid="special-option-fees">
          <div className="mb-1.5 text-xs text-neutral-400">所选项目费用</div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {selected.map((name) => (
              <div
                key={name}
                data-testid={`special-option-fee-row-${name}`}
                className="flex items-center gap-2 text-xs"
              >
                <span className="max-w-[7rem] truncate text-neutral-700" title={name}>
                  {name}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid={`special-option-fee-input-${name}`}
                  aria-label={`${name} 费用`}
                  value={priceDrafts[name] ?? String(savedPriceOf(name))}
                  disabled={savingName === name}
                  onChange={(e) =>
                    setPriceDrafts((prev) => ({ ...prev, [name]: e.target.value }))
                  }
                  onBlur={() => void saveSpecialPrice(name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  }}
                  className="h-8 w-24 rounded border border-neutral-300 px-2 text-right text-xs tabular-nums focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                />
                <span className="text-neutral-400">元/{unitOf(name)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
