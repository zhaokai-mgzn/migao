'use client'

/**
 * 企业基础设置 →「特殊选项」域面板（V258，issue #10393）。
 *
 * 一处管理租户维护的特殊选项目录：
 * - 对客价（元/套；空 = 未定价，≠ 0 元）
 * - 下单可选（关掉后下单页不再出现该选项）
 * - 专属水洗唛（打开后，订单选中该选项时每套额外打印一张专属水洗唛）
 *
 * 布/纱派生族（余料带回、绑带）由后端按语义名合并返回，改一次整组生效。
 * 新增选项 / 配适用工序仍走「工序单价」域（同一套 `POST /route-rules` 写面，不另造入口）。
 */
import { useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { usePermission } from '@/lib/permission'
import { FIELD_CONTROL } from '@/components/ui/FormPanel'
import { useOptionCatalog, updateOptionGroup } from '@/lib/option-catalog'
import type { SpecialOptionGroup } from '@/lib/api-option-catalog'

function errorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: string; error?: { message?: string } } } })
    ?.response?.data
  return data?.error?.message ?? data?.message ?? '保存失败，请稍后重试'
}

function priceText(group: SpecialOptionGroup): string {
  if (group.price_mixed) return '多个价格'
  if (group.customer_unit_price == null) return '未定价'
  return `¥${Number(group.customer_unit_price).toFixed(2)}`
}

export default function OptionCatalogPanel() {
  const { has } = usePermission()
  const canManage = has('processing:manage')
  const { groups, loading, error, reload, applyGroup } = useOptionCatalog()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [priceDraft, setPriceDraft] = useState('')
  const [priceReason, setPriceReason] = useState('')

  const save = async (
    group: SpecialOptionGroup,
    patch: Parameters<typeof updateOptionGroup>[1],
  ): Promise<boolean> => {
    if (!canManage) {
      toast.error('需要「生产配置」权限才能修改特殊选项')
      return false
    }
    setBusyKey(group.key)
    try {
      const updated = await updateOptionGroup(group.key, patch)
      applyGroup(updated)
      toast.success('已保存')
      return true
    } catch (e) {
      toast.error(errorMessage(e))
      return false
    } finally {
      setBusyKey(null)
    }
  }

  const startPriceEdit = (group: SpecialOptionGroup) => {
    setEditingKey(group.key)
    setPriceDraft(
      group.customer_unit_price == null || group.price_mixed
        ? ''
        : String(group.customer_unit_price),
    )
    setPriceReason('')
  }

  const savePrice = async (group: SpecialOptionGroup) => {
    const raw = priceDraft.trim()
    if (raw !== '' && !/^\d+(\.\d{1,2})?$/.test(raw)) {
      setPriceReason('单价必须是 ≥ 0 且最多两位小数的数字；空 = 未定价')
      return
    }
    const ok = await save(group, { customer_unit_price: raw === '' ? null : Number(raw) })
    if (ok) {
      setEditingKey(null)
      setPriceDraft('')
      setPriceReason('')
    }
  }

  return (
    <section className="space-y-4" data-testid="option-catalog-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm text-neutral-600">
            客户下单时能加选的选项：对客价、是否可选、选中后是否每套额外打印一张专属水洗唛。
          </p>
          <p className="text-xs text-neutral-400">
            余料带回 / 绑带 按帘种自动带布、纱版本，这里改一次整组生效。新增选项与适用工序到
            <Link
              href="/settings?domain=operation-prices"
              className="mx-1 text-primary-600 underline decoration-dotted"
            >
              工序单价
            </Link>
            里配置。
          </p>
        </div>
        <button
          type="button"
          onClick={reload}
          disabled={loading || busyKey !== null}
          data-testid="option-catalog-refresh"
          className="h-8 rounded border border-neutral-300 px-2.5 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
        >
          刷新
        </button>
      </div>

      {!canManage && (
        <p
          data-testid="option-catalog-readonly-hint"
          className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          当前岗位只能查看特殊选项；修改需要「生产配置」（processing:manage）权限。
        </p>
      )}

      {loading && (
        <p data-testid="option-catalog-loading" className="py-8 text-center text-sm text-neutral-400">
          加载中…
        </p>
      )}

      {!loading && error && (
        <div
          data-testid="option-catalog-error"
          className="flex items-center justify-between gap-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600"
        >
          <span>特殊选项配置读取失败，请重试（不是没有配置）。</span>
          <button
            type="button"
            onClick={reload}
            data-testid="option-catalog-retry"
            className="rounded border border-red-300 px-2 py-1 text-xs hover:bg-red-100"
          >
            重试
          </button>
        </div>
      )}

      {!loading && !error && groups && groups.length === 0 && (
        <p
          data-testid="option-catalog-empty"
          className="rounded border border-neutral-200 bg-neutral-50 px-3 py-8 text-center text-sm text-neutral-400"
        >
          还没有特殊选项 —— 到「工序单价」里新增一个特殊选项。
        </p>
      )}

      {!loading && !error && groups && groups.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="option-catalog-table">
            <thead>
              <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                <th className="py-2 pr-4 font-medium whitespace-nowrap">特殊选项</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">对客单价（元/套）</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">下单可选</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">专属水洗唛</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const busy = busyKey === group.key
                const editing = editingKey === group.key
                const label = group.key
                return (
                  <tr
                    key={group.key}
                    data-testid={`option-catalog-row-${group.key}`}
                    className="border-b border-neutral-100 align-top"
                  >
                    <td className="py-3 pr-4">
                      <div className="font-medium text-neutral-900">{label}</div>
                      {group.names.length > 1 && (
                        <div className="mt-0.5 text-[11px] text-neutral-400">
                          布帘 / 纱帘自动跟随（{group.names.join('、')}）
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {editing ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <div className="w-32 shrink-0">
                              <input
                                value={priceDraft}
                                inputMode="decimal"
                                aria-label={`${group.key} 对客单价（元/套）`}
                                data-testid={`option-catalog-price-input-${group.key}`}
                                disabled={busy}
                                onChange={(e) => {
                                  setPriceDraft(e.target.value)
                                  setPriceReason('')
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void savePrice(group)
                                }}
                                placeholder="未定价"
                                className={FIELD_CONTROL}
                              />
                            </div>
                            <button
                              type="button"
                              aria-label={`保存「${group.key}」对客单价`}
                              data-testid={`option-catalog-price-save-${group.key}`}
                              data-write-exit="special-options"
                              disabled={busy}
                              onClick={() => void savePrice(group)}
                              className="rounded px-2 py-1 text-xs text-primary-600 hover:bg-neutral-100 disabled:opacity-50"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              aria-label={`取消修改「${group.key}」对客单价`}
                              data-testid={`option-catalog-price-cancel-${group.key}`}
                              disabled={busy}
                              onClick={() => {
                                setEditingKey(null)
                                setPriceReason('')
                              }}
                              className="rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 disabled:opacity-50"
                            >
                              取消
                            </button>
                          </div>
                          <p className="text-[11px] text-neutral-400">
                            空 = 未定价（不是 0 元）；填 0 表示真 0 元。
                          </p>
                          {priceReason !== '' && (
                            <p
                              data-testid={`option-catalog-price-reason-${group.key}`}
                              className="text-xs text-red-600"
                            >
                              {priceReason}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span
                            data-testid={`option-catalog-price-${group.key}`}
                            data-state={
                              group.price_mixed
                                ? 'mixed'
                                : group.customer_unit_price == null
                                  ? 'unpriced'
                                  : 'priced'
                            }
                            className={
                              group.customer_unit_price == null || group.price_mixed
                                ? 'text-amber-700'
                                : 'text-neutral-900'
                            }
                          >
                            {priceText(group)}
                          </span>
                          <button
                            type="button"
                            aria-label={`修改「${group.key}」对客单价`}
                            data-testid={`option-catalog-price-edit-${group.key}`}
                            disabled={!canManage || busy}
                            onClick={() => startPriceEdit(group)}
                            className="rounded px-1.5 py-0.5 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-50"
                          >
                            改价
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        aria-pressed={group.order_enabled}
                        aria-label={`${group.key} 下单可选`}
                        data-testid={`option-catalog-order-toggle-${group.key}`}
                        data-write-exit="special-options"
                        disabled={!canManage || busy}
                        onClick={() =>
                          void save(group, { order_enabled: !group.order_enabled })
                        }
                        className={
                          'h-8 rounded-full border px-3 text-xs transition-colors disabled:opacity-50 ' +
                          (group.order_enabled
                            ? 'border-primary-600 bg-primary-50 text-primary-700'
                            : 'border-neutral-300 text-neutral-500')
                        }
                      >
                        {group.order_enabled ? '可选' : '已隐藏'}
                      </button>
                    </td>
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        aria-pressed={group.wash_label_print}
                        aria-label={`${group.key} 专属水洗唛`}
                        data-testid={`option-catalog-wash-label-toggle-${group.key}`}
                        data-write-exit="special-options"
                        disabled={!canManage || busy}
                        onClick={() =>
                          void save(group, { wash_label_print: !group.wash_label_print })
                        }
                        className={
                          'h-8 rounded-full border px-3 text-xs transition-colors disabled:opacity-50 ' +
                          (group.wash_label_print
                            ? 'border-primary-600 bg-primary-50 text-primary-700'
                            : 'border-neutral-300 text-neutral-500')
                        }
                      >
                        {group.wash_label_print ? '打印' : '不打印'}
                      </button>
                      <div className="mt-1 text-[11px] text-neutral-400">
                        打开后，选中该选项的订单每套额外打印一张专属水洗唛
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
