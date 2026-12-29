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
 * 新增 / 删除在本面板内完成（issue #10435）；配适用工序仍走「工序单价」域（`POST /route-rules`）。
 */
import { useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { usePermission } from '@/lib/permission'
import { Modal } from '@/components/ui'
import RowActionLink from '@/components/ui/RowActionLink'
import { FIELD_CONTROL } from '@/components/ui/FormPanel'
import { SELECT_CONTROL } from '@/components/ui/Select'
import {
  useOptionCatalog,
  updateOptionGroup,
  createOptionGroup,
  deleteOptionGroup,
} from '@/lib/option-catalog'
import type { SpecialOptionGroup } from '@/lib/api-option-catalog'
import { isTiebackOption } from '@/lib/tieback-auto-fee'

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
  const { groups, loading, error, reload, applyGroup, removeGroup } = useOptionCatalog()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [priceDraft, setPriceDraft] = useState('')
  const [priceReason, setPriceReason] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createPrice, setCreatePrice] = useState('')
  const [createReason, setCreateReason] = useState('')
  const [creating, setCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<SpecialOptionGroup | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deleteLabel = deleteTarget?.key ?? ''
  const [autoEditKey, setAutoEditKey] = useState<string | null>(null)
  const [autoEnabled, setAutoEnabled] = useState(false)
  const [autoUnitPrice, setAutoUnitPrice] = useState('')
  const [autoCountMode, setAutoCountMode] = useState<'per_set' | 'per_open'>('per_set')
  const [autoPerPiece, setAutoPerPiece] = useState('')
  const [autoMinHeight, setAutoMinHeight] = useState('')
  const [autoReason, setAutoReason] = useState('')
  const [savingAuto, setSavingAuto] = useState(false)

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

  const openAutoEdit = (group: SpecialOptionGroup) => {
    setAutoEditKey(group.key)
    setAutoEnabled(group.auto_fee_enabled === true)
    setAutoUnitPrice(
      group.auto_fee_unit_price == null ? '' : String(group.auto_fee_unit_price),
    )
    setAutoCountMode(group.auto_fee_count_mode === 'per_open' ? 'per_open' : 'per_set')
    setAutoPerPiece(
      group.auto_material_per_piece == null ? '' : String(group.auto_material_per_piece),
    )
    setAutoMinHeight(
      group.auto_material_min_height == null ? '' : String(group.auto_material_min_height),
    )
    setAutoReason('')
  }

  const saveAuto = async (group: SpecialOptionGroup) => {
    const tieback = isTiebackOption(group)
    const reasons: string[] = []
    const unitPrice = autoUnitPrice.trim()
    const perPiece = autoPerPiece.trim()
    const minHeight = autoMinHeight.trim()
    if (unitPrice !== '' && !/^\d+(\.\d{1,2})?$/.test(unitPrice)) {
      reasons.push('每只加工费必须是 ≥ 0 且最多两位小数的数字')
    }
    if (tieback && perPiece !== '' && !/^\d+(\.\d{1,3})?$/.test(perPiece)) {
      reasons.push('每个绑带用料必须是 ≥ 0 且最多三位小数的数字')
    }
    if (tieback && minHeight !== '' && !/^\d+(\.\d{1,3})?$/.test(minHeight)) {
      reasons.push('窗高门槛必须是 ≥ 0 且最多三位小数的数字')
    }
    if (autoEnabled && unitPrice === '') {
      reasons.push('开启自动加工费时请填写每只加工费')
    }
    if (reasons.length > 0) {
      setAutoReason(reasons.join('；'))
      return
    }
    setSavingAuto(true)
    setAutoReason('')
    try {
      const ok = await save(group, {
        auto_fee_enabled: autoEnabled,
        auto_fee_unit_price: unitPrice === '' ? null : Number(unitPrice),
        auto_fee_count_mode: autoCountMode,
        auto_material_per_piece: tieback && perPiece !== '' ? Number(perPiece) : null,
        auto_material_min_height: tieback && minHeight !== '' ? Number(minHeight) : null,
      })
      if (ok) setAutoEditKey(null)
    } finally {
      setSavingAuto(false)
    }
  }

  const openCreate = () => {
    setCreateName('')
    setCreatePrice('')
    setCreateReason('')
    setCreateOpen(true)
  }

  const submitCreate = async () => {
    if (!canManage) {
      toast.error('需要「生产配置」权限才能新增特殊选项')
      return
    }
    const name = createName.trim()
    const raw = createPrice.trim()
    const reasons: string[] = []
    if (name === '') reasons.push('请填写选项名称')
    else if (name.length > 64) reasons.push('选项名称最多 64 个字')
    if (raw !== '' && !/^\d+(\.\d{1,2})?$/.test(raw)) {
      reasons.push('单价必须是 ≥ 0 且最多两位小数的数字；空 = 未定价')
    }
    if (reasons.length > 0) {
      setCreateReason(reasons.join('；'))
      return
    }
    setCreating(true)
    setCreateReason('')
    try {
      const created = await createOptionGroup({
        name,
        customer_unit_price: raw === '' ? null : Number(raw),
      })
      applyGroup(created)
      toast.success('已新增特殊选项')
      setCreateOpen(false)
      setCreateName('')
      setCreatePrice('')
    } catch (e) {
      const message = errorMessage(e)
      setCreateReason(message)
      toast.error(message)
    } finally {
      setCreating(false)
    }
  }

  const submitDelete = async () => {
    if (!deleteTarget) return
    if (!canManage) {
      toast.error('需要「生产配置」权限才能删除特殊选项')
      return
    }
    setDeleting(true)
    try {
      await deleteOptionGroup(deleteTarget.key)
      removeGroup(deleteTarget.key)
      toast.success(`已删除特殊选项「${deleteLabel}」`)
      setDeleteTarget(null)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setDeleting(false)
    }
  }

  const autoEditGroup = groups?.find((entry) => entry.key === autoEditKey) ?? null
  const autoTieback = autoEditGroup !== null && isTiebackOption(autoEditGroup)

  return (
    <section className="space-y-4" data-testid="option-catalog-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm text-neutral-600">
            客户下单时能加选的选项：对客价、是否可选、选中后是否每套额外打印一张专属水洗唛。
          </p>
          <p className="text-xs text-neutral-400">
            余料带回 / 绑带 按帘种自动带布、纱版本，这里改一次整组生效。新增选项在这里直接建；适用工序条件到
            <Link
              href="/settings?domain=operation-prices"
              className="mx-1 text-primary-600 underline decoration-dotted"
            >
              工序单价
            </Link>
            里配置。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreate}
            disabled={!canManage || loading || creating || deleting || busyKey !== null}
            data-testid="option-catalog-new"
            data-write-exit="special-options"
            className="h-8 rounded border border-neutral-300 px-2.5 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
          >
            新增特殊选项
          </button>
          <button
            type="button"
            onClick={reload}
            disabled={loading || busyKey !== null || creating || deleting}
            data-testid="option-catalog-refresh"
            className="h-8 rounded border border-neutral-300 px-2.5 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
          >
            刷新
          </button>
        </div>
      </div>

      {!canManage && (
        <p
          data-testid="option-catalog-readonly-hint"
          className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          当前岗位只能查看特殊选项；新增 / 修改 / 删除需要「生产配置」（processing:manage）权限。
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
          还没有特殊选项 —— 点右上「新增特殊选项」建一个。
        </p>
      )}

      {!loading && !error && groups && groups.length > 0 && (
        <div className="overflow-x-auto">
          <table className="list-table w-full text-sm" data-testid="option-catalog-table">
            <thead>
              <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                <th className="py-2 pr-4 font-medium whitespace-nowrap">特殊选项</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">对客单价（元/套）</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">下单可选</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">专属水洗唛</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">自动加工费</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">操作</th>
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
                          'h-8 whitespace-nowrap rounded-full border px-3 text-xs transition-colors disabled:opacity-50 ' +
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
                          'h-8 whitespace-nowrap rounded-full border px-3 text-xs transition-colors disabled:opacity-50 ' +
                          (group.wash_label_print
                            ? 'border-primary-600 bg-primary-50 text-primary-700'
                            : 'border-neutral-300 text-neutral-500')
                        }
                      >
                        {group.wash_label_print ? '打印' : '不打印'}
                      </button>
                      <div className="mt-1 text-xs text-neutral-400">
                        打开后，选中该选项的订单每套额外打印一张专属水洗唛
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        aria-label={`配置「${group.key}」自动加工费`}
                        data-testid={`option-catalog-auto-${group.key}`}
                        data-write-exit="special-options"
                        disabled={!canManage || busy || creating || deleting}
                        onClick={() => openAutoEdit(group)}
                        className="whitespace-nowrap rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        {group.auto_fee_enabled ? '已开启' : '配置'}
                      </button>
                      <div className="mt-1 text-xs text-neutral-400">
                        {group.auto_fee_enabled
                          ? `每只 ¥${Number(group.auto_fee_unit_price ?? 0).toFixed(2)}${
                              isTiebackOption(group)
                                ? ` / ${
                                    group.auto_material_min_height != null
                                      ? `窗高 ≥ ${group.auto_material_min_height} 米加料`
                                      : '不自动加料'
                                  }`
                                : ''
                            }`
                          : '按开数自动带加工费'}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <RowActionLink
                        size="xs"
                        tone="danger"
                        data-testid={`option-catalog-delete-${group.key}`}
                        disabled={!canManage || busy || creating || deleting}
                        onClick={() => setDeleteTarget(group)}
                      >
                        删除
                      </RowActionLink>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => {
          if (!creating) setCreateOpen(false)
        }}
        title="新增特殊选项"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={creating}
              data-testid="option-catalog-create-cancel"
              onClick={() => setCreateOpen(false)}
              className="h-9 rounded border border-neutral-300 px-4 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={creating || !canManage}
              data-testid="option-catalog-create-submit"
              data-write-exit="special-options"
              onClick={() => void submitCreate()}
              className="h-9 rounded bg-primary-600 px-4 text-sm text-white hover:bg-primary-700 disabled:opacity-50"
            >
              保存
            </button>
          </div>
        }
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block text-neutral-600" htmlFor="option-catalog-create-name">
              选项名称
            </label>
            <input
              id="option-catalog-create-name"
              aria-label="选项名称"
              data-testid="option-catalog-create-name"
              value={createName}
              disabled={creating}
              onChange={(e) => {
                setCreateName(e.target.value)
                setCreateReason('')
              }}
              placeholder="如 免熨 / 加底边"
              className={FIELD_CONTROL}
            />
            <p className="mt-1 text-xs text-neutral-400">
              下单页按这个名字显示；「余料带回 / 绑带」填语义名，按帘种自动展开布 / 纱版本。
            </p>
          </div>
          <div>
            <label className="mb-1 block text-neutral-600" htmlFor="option-catalog-create-price">
              对客单价（元/套）
            </label>
            <input
              id="option-catalog-create-price"
              inputMode="decimal"
              aria-label="对客单价（元/套）"
              data-testid="option-catalog-create-price"
              value={createPrice}
              disabled={creating}
              onChange={(e) => {
                setCreatePrice(e.target.value)
                setCreateReason('')
              }}
              placeholder="未定价"
              className={FIELD_CONTROL}
            />
            <p className="mt-1 text-xs text-neutral-400">
              空 = 未定价（不是 0 元）；填 0 表示真 0 元。下单可选 / 专属水洗唛先按默认值，新增后可继续调整。
            </p>
          </div>
          {createReason !== '' && (
            <p data-testid="option-catalog-create-reason" className="text-xs text-red-600">
              {createReason}
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null)
        }}
        title="删除特殊选项"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={deleting}
              data-testid="option-catalog-delete-cancel"
              onClick={() => setDeleteTarget(null)}
              className="h-9 rounded border border-neutral-300 px-4 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deleting || !canManage}
              data-testid="option-catalog-delete-confirm"
              data-write-exit="special-options"
              onClick={() => void submitDelete()}
              className="h-9 rounded bg-red-600 px-4 text-sm text-white hover:bg-red-700 disabled:opacity-50"
            >
              删除
            </button>
          </div>
        }
      >
        {deleteTarget && (
          <div data-testid="option-catalog-delete-modal" className="space-y-2 text-sm">
            <p className="text-neutral-700">
              将删除特殊选项 <strong>{deleteLabel}</strong>。
            </p>
            <p className="text-neutral-500">
              删除后下单页不再出现它；引用它的适用工序规则与条件会一并删除。已生成的订单内容不变。
            </p>
            {deleteTarget.names.length > 1 && (
              <p className="text-xs text-neutral-400">
                布帘 / 纱帘两行会整组删除（{deleteTarget.names.join('、')}）。
              </p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={autoEditKey !== null}
        onClose={() => {
          if (!savingAuto) setAutoEditKey(null)
        }}
        title={`自动加工费配置${autoEditKey ? ` · ${autoEditKey}` : ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={savingAuto}
              data-testid="option-catalog-auto-cancel"
              onClick={() => setAutoEditKey(null)}
              className="h-9 rounded border border-neutral-300 px-4 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingAuto || !canManage}
              data-testid="option-catalog-auto-save"
              data-write-exit="special-options"
              onClick={() => {
                const group = groups?.find((entry) => entry.key === autoEditKey)
                if (group) void saveAuto(group)
              }}
              className="h-9 rounded bg-primary-600 px-4 text-sm text-white hover:bg-primary-700 disabled:opacity-50"
            >
              保存
            </button>
          </div>
        }
      >
        <div data-testid="option-catalog-auto-modal" className="space-y-3 text-sm">
          <p className="text-xs text-neutral-500">
            {autoTieback
              ? '选择该特殊选项后，订单页自动带出自定义加工费行；额外用料按窗高并入面料米数。'
              : '选择该特殊选项后，订单页自动带出自定义加工费行。'}
          </p>
          <label className="flex items-center gap-2 text-neutral-700">
            <input
              type="checkbox"
              checked={autoEnabled}
              onChange={(e) => setAutoEnabled(e.target.checked)}
            />
            开启自动加工费
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-neutral-600" htmlFor="option-auto-unit-price">
                每只加工费（元/套）
              </label>
              <input
                id="option-auto-unit-price"
                inputMode="decimal"
                value={autoUnitPrice}
                onChange={(e) => setAutoUnitPrice(e.target.value)}
                className={FIELD_CONTROL}
              />
            </div>
            <div>
              <label className="mb-1 block text-neutral-600" htmlFor="option-auto-count-mode">
                计费数量
              </label>
              <select
                id="option-auto-count-mode"
                value={autoCountMode}
                onChange={(e) => setAutoCountMode(e.target.value as 'per_set' | 'per_open')}
                className={SELECT_CONTROL}
              >
                <option value="per_open">按开数（单开 1、双开 2…）</option>
                <option value="per_set">固定 1 套</option>
              </select>
            </div>
            {autoTieback && (
              <>
                <div>
                  <label className="mb-1 block text-neutral-600" htmlFor="option-auto-per-piece">
                    每个绑带额外用料（米）
                  </label>
                  <input
                    id="option-auto-per-piece"
                    inputMode="decimal"
                    value={autoPerPiece}
                    onChange={(e) => setAutoPerPiece(e.target.value)}
                    className={FIELD_CONTROL}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-neutral-600" htmlFor="option-auto-min-height">
                    窗高门槛（米）
                  </label>
                  <input
                    id="option-auto-min-height"
                    inputMode="decimal"
                    value={autoMinHeight}
                    onChange={(e) => setAutoMinHeight(e.target.value)}
                    className={FIELD_CONTROL}
                  />
                </div>
              </>
            )}
          </div>
          <p className="text-xs text-neutral-400">
            {autoTieback && '低于窗高门槛不额外加料；空 = 不自动加料。'}
            自动加工费开启时，该选项原对客单价不再单独收取。
          </p>
          {autoReason !== '' && (
            <p data-testid="option-catalog-auto-reason" className="text-xs text-red-600">
              {autoReason}
            </p>
          )}
        </div>
      </Modal>
    </section>
  )
}
