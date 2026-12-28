/* eslint-disable react/no-unescaped-entities */
'use client'

import { useMemo, useState } from 'react'
import { Plus, Trash2, AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button, DecimalInput, NumberInput, Select } from '@/components/ui'
import { useDecimalValidity } from '@/components/ui/DecimalInput'
import type { ProductColor, ProductSku } from '@/types'
import { rebuildSkus, nextTempId, DOOR_WIDTH_OPTIONS, doorWidthSelectOptions, normalizeDoorWidth, formatDoorWidth, sameDoorWidth } from '@/lib/sku-utils'
// 三处上限抽到 `lib/product-limits.ts`（issue #6354）：图片识别预填按**同一个数**裁剪识别结果，
// 不再是「组件里一份、预填侧再写一份」的第二份口径。
import { COLOR_NAME_MAX, MAX_COLORS, MAX_SKUS } from '@/lib/product-limits'
import ColorMultiSelect from './BatchColorMultiSelect'

interface SkuMatrixProps {
  value: {
    colors: ProductColor[]
    doorWidths: string[]
    skus: ProductSku[]
  }
  onChange: (v: {
    colors: ProductColor[]
    doorWidths: string[]
    skus: ProductSku[]
  }) => void
  errors?: {
    colors?: string
    doorWidths?: string
    skus?: string
  }
}

// 字段标签旁不挂来源徽标（issue #10707）：识别预填后不再显示「图片识别 / 生意管家解读」字样，避免排版错位。

// 门幅选项（值 canonical 裸数值 / 显示带单位）见 @/lib/sku-utils 的 DOOR_WIDTH_OPTIONS
// （issue #3621：值/显示分离，避免选项值 '2.8米' 与库内 '2.8' 口径不一致）

type BatchScope = 'all' | 'color' | 'width'

/**
 * 销售属性矩阵：**颜色 × 门幅**。
 *
 * ⚠️ 「售卖方式（整卷 / 散剪）」**不在这里** —— 它是商品级基础属性
 * （`ProductForm` 的基础属性区，请求体顶层 `sellingMethods`），不是 SKU 的组合项。
 */
export default function SkuMatrix({ value, onChange, errors }: SkuMatrixProps) {
  const { colors, doorWidths, skus } = value

  // ========== 颜色管理 ==========
  const handleAddColor = () => {
    if (colors.length >= MAX_COLORS) {
      toast.warning(`最多只能添加 ${MAX_COLORS} 种商品色号`)
      return
    }
    const newColor: ProductColor = {
      id: nextTempId(),
      colorName: '',
      remark: '',
      sortOrder: colors.length,
    }
    const nextColors = [...colors, newColor]
    onChange({
      ...value,
      colors: nextColors,
      skus: rebuildSkus(nextColors, doorWidths, skus),
    })
  }

  // 批量添加颜色：一次 state update 中添加所有颜色，避免 forEach 中的闭包陷阱
  const handleBatchAddColors = (names: string[]) => {
    if (colors.length >= MAX_COLORS) {
      toast.warning(`最多只能添加 ${MAX_COLORS} 种商品色号`)
      return
    }
    const available = MAX_COLORS - colors.length
    const toAdd = names.slice(0, available).map((name, i) => ({
      id: nextTempId(),
      colorName: name,
      mainColorHex: undefined as string | undefined,
      remark: '',
      sortOrder: colors.length + i,
    } satisfies ProductColor))
    if (names.length > available) {
      toast.warning(`最多只能添加 ${MAX_COLORS} 种颜色，已截取前 ${available} 个`)
    }
    const nextColors = [...colors, ...toAdd]
    onChange({
      ...value,
      colors: nextColors,
      skus: rebuildSkus(nextColors, doorWidths, skus),
    })
  }

  const handleUpdateColor = (idx: number, patch: Partial<ProductColor>) => {
    const nextColors = [...colors]
    nextColors[idx] = { ...nextColors[idx], ...patch }
    // 同步 sku.colorName（兼容 colorId 和 colorName 匹配）
    const nextSkus =
      patch.colorName !== undefined
        ? skus.map((s) => {
            const idMatch = s.colorId != null && s.colorId === nextColors[idx].id
            const nameMatch = s.colorName === nextColors[idx].colorName
            if (idMatch || (s.colorId == null && nameMatch)) {
              return { ...s, colorName: patch.colorName! }
            }
            return s
          })
        : skus
    onChange({ ...value, colors: nextColors, skus: nextSkus })
  }

  const handleRemoveColor = (idx: number) => {
    const removed = colors[idx]
    const nextColors = colors.filter((_, i) => i !== idx)
    const nextSkus = skus.filter((s) => s.colorId !== removed.id)
    onChange({ ...value, colors: nextColors, skus: nextSkus })
  }

  // ========== 规格尺寸（多行下拉，去重） ==========
  const handleAddDoorWidth = () => {
    if (doorWidths.length >= DOOR_WIDTH_OPTIONS.length) {
      toast.warning('已添加全部可用的规格尺寸')
      return
    }
    onChange({ ...value, doorWidths: [...doorWidths, ''] })
  }

  const handleChangeDoorWidth = (idx: number, v: string) => {
    if (!v) {
      const next = doorWidths.filter((_, i) => i !== idx)
      onChange({
        ...value,
        doorWidths: next,
        skus: rebuildSkus(colors, next, skus),
      })
      return
    }
    // issue #3621：同一物理门幅只允许一个组合 —— 已存在 '2.8' 时不得再加 '2.8米'
    if (doorWidths.some((w, i) => i !== idx && sameDoorWidth(w, v))) {
      toast.warning('当前规格尺寸已经添加过了哦')
      return
    }
    const next = [...doorWidths]
    // 写入侧口径统一：落表单的是 canonical 裸数值（与库内 product_skus.door_width 一致）
    next[idx] = normalizeDoorWidth(v) || v
    onChange({
      ...value,
      doorWidths: next,
      skus: rebuildSkus(colors, next, skus),
    })
  }

  const handleRemoveDoorWidth = (idx: number) => {
    const next = doorWidths.filter((_, i) => i !== idx)
    onChange({
      ...value,
      doorWidths: next,
      skus: rebuildSkus(colors, next, skus),
    })
  }

  // ========== SKU 单元格 ==========
  const validDoorWidths = useMemo(
    () => doorWidths.filter((w) => !!w),
    [doorWidths]
  )

  // 规格尺寸下拉选项：值 canonical（与库内一致）+ 显示带单位；同一物理门幅只一个 entry
  // （含历史写法 '2.8米'/'门幅2.8米' 的回显兜底，issue #3621）
  const widthSelectOptions = useMemo(
    () => doorWidthSelectOptions(doorWidths),
    [doorWidths]
  )

  // 与表格渲染共用同一匹配逻辑（优先 colorId，兜底 colorName + 门幅双侧归一化）
  const findSku = (
    color: ProductColor,
    width: string
  ): ProductSku | undefined =>
    skus.find((s) => {
      const idMatch = s.colorId != null && s.colorId === color.id
      const nameMatch = s.colorName === color.colorName
      return (
        (idMatch || (s.colorId == null && nameMatch)) &&
        sameDoorWidth(s.doorWidth, width)
      )
    })

  // 未填写的价格单元格计数（与 validateProductForm 规则一致：价格>0）。
  // 库存不在本表录入（issue #7597：库存只由真实单据产生）⇒ 计数里也没有库存这一项。
  const invalidCounts = useMemo(() => {
    let price = 0
    for (const color of colors) {
      for (const width of validDoorWidths) {
        const sku = findSku(color, width)
        if (!sku || Number(sku.price) <= 0) price++
      }
    }
    return { price, total: price }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colors, validDoorWidths, skus])

  const handleSkuChange = (
    colorId: string,
    colorName: string,
    width: string,
    field: 'price',
    val: number
  ) => {
    const nextSkus = skus.map((s) => {
      const idMatch = s.colorId != null && s.colorId === colorId
      const nameMatch = s.colorName === colorName
      if ((idMatch || (s.colorId == null && nameMatch)) &&
        sameDoorWidth(s.doorWidth, width)) {
        return { ...s, [field]: val }
      }
      return s
    })
    onChange({ ...value, skus: nextSkus })
  }

  // ========== 批量填写 ==========
  const [batchScope, setBatchScope] = useState<BatchScope>('all')
  // 按规格尺寸：单选目标（canonical 门幅值）
  const [batchTarget, setBatchTarget] = useState<string>('')
  // 按商品色号：多选目标（issue #10707：支持勾选多个色号 / 全部颜色）
  const [batchColorIds, setBatchColorIds] = useState<string[]>([])
  const [batchPrice, setBatchPrice] = useState('')

  /** 批量单价（涉钱）是否合法：`DecimalInput` 不回调非法值 ⇒ 批量填写必须一起禁用，
   *  否则「敲错 → 批量填写」会按上一个有效价把整批 SKU 的价格改掉 */
  const { track: trackValidity, hasInvalid } = useDecimalValidity()

  const handleBatchFill = () => {
    if (skus.length === 0) {
      toast.warning('请先完善颜色 / 规格尺寸')
      return
    }
    const priceNum = batchPrice === '' ? null : parseFloat(batchPrice)
    if (priceNum === null) {
      toast.warning('请填写价格')
      return
    }
    const isMatch = (s: ProductSku): boolean => {
      if (batchScope === 'all') return true
      if (batchScope === 'color') {
        // 多选色号：按勾选的色号集合匹配（旧数据 colorId 为空时按色号名兜底）
        return colors.some(
          (c) =>
            batchColorIds.includes(String(c.id)) &&
            ((s.colorId != null && String(s.colorId) === String(c.id)) ||
              (s.colorId == null && s.colorName === c.colorName))
        )
      }
      if (batchScope === 'width') return sameDoorWidth(s.doorWidth, batchTarget)
      return false
    }
    if (batchScope === 'color' && batchColorIds.length === 0) {
      toast.warning('请选择批量填写目标')
      return
    }
    if (batchScope === 'width' && !batchTarget) {
      toast.warning('请选择批量填写目标')
      return
    }
    let touched = 0
    const nextSkus = skus.map((s) => {
      if (!isMatch(s)) return s
      touched++
      return {
        ...s,
        price: !isNaN(priceNum) ? priceNum : s.price,
      }
    })
    onChange({ ...value, skus: nextSkus })
    toast.success(`已批量填写 ${touched} 条`)
  }

  // 按规格尺寸的目标下拉选项（按商品色号改用多选组件，不再走这里）
  const batchWidthOptions = useMemo(
    () =>
      batchScope === 'width'
        ? validDoorWidths.map((w) => ({
            value: normalizeDoorWidth(w) || w,
            label: formatDoorWidth(w),
          }))
        : [],
    [batchScope, validDoorWidths]
  )

  const totalSkus = colors.length * validDoorWidths.length

  // ========== 颜色校验 - 单行错误 ==========
  const colorRowError = (c: ProductColor): string | null => {
    if (!c.colorName || !c.colorName.trim()) return '所填的值不能为空，请修改'
    return null
  }

  // ========== 渲染 ==========
  return (
    <div className="space-y-5">
      {/* ===== 商品色号（与基础信息同层级的字段行） ===== */}
      <SkuFieldRow label="商品色号" required count={colors.length}>
        <div>
        {/* 批量输入颜色（issue #10677：进入页面默认直接展开） */}
        <BatchColorInput onAdd={handleBatchAddColors} />

        {/* issue #10757：网格与行都顶部对齐 —— 否则同一网格行里一行有错误、一行没错误时，
            短的色号行会被垂直居中 ⇒ 输入框在打字时上下跳动 */}
        <div className="grid grid-cols-1 md:grid-cols-2 items-start gap-x-6 gap-y-3">
          {colors.map((color, idx) => {
            const err = colorRowError(color)
            // issue #10704：行内错误 basis-full 另起一行，不挤压色号 / 备注输入框
            return (
              <div key={color.id} className="flex flex-wrap items-start gap-2">
                {/* 商品色号名称 */}
                <div className="flex-1 min-w-0">
                  <input
                    type="text"
                    value={color.colorName}
                    maxLength={COLOR_NAME_MAX}
                    placeholder="请输入商品色号"
                    onChange={(e) =>
                      handleUpdateColor(idx, { colorName: e.target.value })
                    }
                    className={`w-full h-9 px-2.5 text-sm rounded border bg-white focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 ${
                      err ? 'border-red-400' : 'border-neutral-300'
                    }`}
                  />
                </div>
                {/* 备注 */}
                <div className="flex-1 min-w-0">
                  <input
                    type="text"
                    value={color.remark || ''}
                    maxLength={COLOR_NAME_MAX}
                    placeholder="备注(可选)"
                    onChange={(e) => handleUpdateColor(idx, { remark: e.target.value })}
                    className="w-full h-9 px-2.5 text-sm rounded border border-neutral-300 bg-white focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                  />
                </div>
                {/* 删除 */}
                <button
                  type="button"
                  onClick={() => handleRemoveColor(idx)}
                  className="relative z-40 shrink-0 w-9 h-9 inline-flex items-center justify-center rounded text-neutral-400 hover:text-red-500 hover:bg-red-50"
                  title="删除"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                {/* 行内错误 */}
                {err && (
                  <p className="basis-full text-xs text-red-500 -mt-0.5">{err}</p>
                )}
              </div>
            )
          })}

          {/* 添加按钮 */}
          {colors.length < MAX_COLORS && (
            <button
              type="button"
              onClick={handleAddColor}
              className="h-9 inline-flex items-center justify-center gap-1 rounded border border-dashed border-neutral-300 text-sm text-neutral-500 hover:border-primary-400 hover:text-primary-600 hover:bg-primary-50/30 transition-colors"
            >
              <Plus className="w-4 h-4" />
              添加商品色号
            </button>
          )}
        </div>
          {errors?.colors && (
            <p className="text-sm text-red-600 mt-2">{errors.colors}</p>
          )}
        </div>
      </SkuFieldRow>

      {/* ===== 规格尺寸 ===== */}
      <RowSelectorSection
        title="规格尺寸"
        count={validDoorWidths.length}
        onAdd={handleAddDoorWidth}
        canAdd={doorWidths.length < DOOR_WIDTH_OPTIONS.length}
        error={errors?.doorWidths}
      >
        {doorWidths.map((w, idx) => (
          <div key={`dw-${idx}`} className="flex items-center gap-2">
            <div className="w-44">
              <Select
                aria-label="规格尺寸"
                options={[
                  { value: '', label: '请选择' },
                  ...widthSelectOptions,
                ]}
                // 值 = canonical 裸数值（与库内一致）；显示文案由 label 带单位 →
                // 同一 Select 不会出现「2.8」与「2.8米」两种写法（issue #3621）
                value={normalizeDoorWidth(w)}
                onChange={(e) => handleChangeDoorWidth(idx, e.target.value)}
              />
            </div>
            <button
              type="button"
              onClick={() => handleRemoveDoorWidth(idx)}
              className="relative z-40 w-9 h-9 inline-flex items-center justify-center rounded text-neutral-400 hover:text-red-500 hover:bg-red-50"
              title="删除"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </RowSelectorSection>

      {/* ===== 商品价格（与基础信息同层级的字段行） ===== */}
      <SkuFieldRow label="商品价格" required>
        <div>
          {/* 批量填写工具栏 */}
        <div className="flex flex-wrap items-center gap-2 mb-2 p-2 rounded bg-neutral-50/60 border border-neutral-200/70">
          {/* issue #10707：范围选择框加宽 —— 「按商品色号 / 按规格尺寸」选中后完整显示 */}
          <div className="w-40" data-testid="batch-scope">
            <Select
              aria-label="批量填写范围"
              options={[
                { value: 'all', label: '全部' },
                { value: 'color', label: '按商品色号' },
                { value: 'width', label: '按规格尺寸' },
              ]}
              value={batchScope}
              onChange={(e) => {
                setBatchScope(e.target.value as BatchScope)
                setBatchTarget('')
                setBatchColorIds([])
              }}
            />
          </div>
          {batchScope === 'color' && (
            <div data-testid="batch-color-target">
              <ColorMultiSelect
                colors={colors}
                selectedIds={batchColorIds}
                onChange={setBatchColorIds}
              />
            </div>
          )}
          {batchScope === 'width' && (
            // issue #10707：目标选择框加宽，选中后文案完整显示（不再被 w-44 截断）
            <div className="w-64" data-testid="batch-width-target">
              <Select
                aria-label="批量填写目标"
                options={[
                  { value: '', label: '请选择' },
                  ...batchWidthOptions,
                ]}
                value={batchTarget}
                onChange={(e) => setBatchTarget(e.target.value)}
              />
            </div>
          )}
          <div className="relative w-28">
            {/* issue #8004：批量单价是**涉钱面** —— 共用 `DecimalInput`（`type="number"` 会吞 `12.` 与千分位） */}
            <DecimalInput
              data-testid="sku-batch-price"
              field="价格"
              min={0}
              placeholder="价格"
              value={batchPrice}
              onChange={setBatchPrice}
              onValidityChange={trackValidity}
              className="pl-2 pr-8"
            />
            <span className="absolute right-2 top-[18px] -translate-y-1/2 text-xs text-neutral-400">
              元
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={handleBatchFill}
            disabled={hasInvalid}
          >
            批量填写
          </Button>
        </div>

        {/* 批量填写提示（issue #10704：总数跟在这一行提示文字之后） */}
        <p className="text-xs text-neutral-400 mb-2">
          提示：选择目标范围并填入价格，点击&ldquo;批量填写&rdquo;即可统一设置。多个规格请分批次填写。
          <span className="ml-2 tabular-nums">总数: {totalSkus}/{MAX_SKUS}</span>
        </p>

        {/* #2908: SKU 校验失败醒目提示（带计数 + 锚点供滚动定位） */}
        {errors?.skus && totalSkus > 0 && (
          <div
            id="pf-skus-error"
            role="alert"
            className="flex items-start gap-2 px-3 py-2.5 mb-3 rounded-md border border-red-300 bg-red-50"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
            <p className="text-sm text-red-700 leading-relaxed">
              <span className="font-medium">{errors.skus}</span>
              {invalidCounts.total > 0 && (
                <>
                  ，还有 <span className="font-semibold">{invalidCounts.total}</span> 处价格未填写
                </>
              )}
            </p>
          </div>
        )}

        {totalSkus === 0 ? (
          <div className="text-sm text-neutral-400 text-center py-6 border border-dashed border-neutral-200 rounded">
            请先完善商品色号、规格尺寸
          </div>
        ) : (
          <div className="overflow-x-auto border border-neutral-200 rounded-md">
            <table className="w-full text-sm border-collapse">
              <thead className="bg-neutral-50/80">
                <tr className="text-neutral-600">
                  <th className="px-3 py-2.5 text-left font-medium border-b border-neutral-200 whitespace-nowrap w-[35%]">
                    商品色号
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium border-b border-neutral-200 whitespace-nowrap w-[25%]">
                    规格尺寸
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium border-b border-neutral-200 whitespace-nowrap w-[40%]">
                    <span className="text-red-500 mr-0.5">*</span>价格（元）
                  </th>
                </tr>
              </thead>
              <tbody>
                {colors.map((color) => {
                  const colorRowSpan = validDoorWidths.length || 1
                  return validDoorWidths.map((width, wIdx) => {
                    const sku = findSku(color, width)
                    // 与 validateProductForm 规则一致：价格必须 >0（库存不在本表录入，issue #7597）
                    const priceInvalid = !sku || Number(sku.price) <= 0
                    const validationOn = !!errors?.skus
                    const cellCls =
                      'w-full h-8 px-2 text-sm rounded border focus:outline-none focus:ring-2'
                    const cellClsNormal =
                      'bg-white border-neutral-300 focus:border-primary-500 focus:ring-primary-500/15'
                    const cellClsError =
                      'bg-red-50/60 border-red-400 focus:border-red-500 focus:ring-red-500/15'
                    const isFirstRowOfColor = wIdx === 0
                    return (
                      <tr
                        key={`${color.id}-${width}`}
                        className="border-b border-neutral-100 last:border-b-0 hover:bg-neutral-50/40"
                      >
                        {isFirstRowOfColor && (
                          <td
                            rowSpan={colorRowSpan}
                            className="px-3 py-2 align-middle border-r border-neutral-100 bg-white"
                          >
                            <div className="text-sm text-neutral-700 truncate">
                              {color.colorName || '未命名'}
                              {color.remark && (
                                <span className="text-neutral-400">
                                  （{color.remark}）
                                </span>
                              )}
                            </div>
                          </td>
                        )}
                        <td className="px-3 py-2 border-r border-neutral-100 text-neutral-700">
                          {formatDoorWidth(width)}
                        </td>
                        <td className="px-3 py-2">
                          {/* issue #5198：旧形态 `value={sku?.price || ''}` + `parseFloat(raw) || 0`
                              会把合法的 0 与空值混为一谈 ⇒ 用户敲下 "0" 的当刻输入框被清空。
                              issue #5218 #1：`sku?.price ? sku.price : null` 是**同一个 bug 的新形态**
                              （0 是 falsy ⇒ 外部值 12.5 → null ⇒ 外部同步把正在输入的草稿洗掉）——
                              改成「只有真缺值（undefined/NaN）才映射成空」，0 原样喂给输入框。
                              ⚠️ 可见面后果：未填的行（`rebuildSkus` 落 `price: 0`）现在显示 `0`
                              而不是占位符 `0.00` —— 「0 = 未填写」由既有校验（`price > 0` + 标红 +
                              计数横幅）表达，输入框不再替商家把它藏起来。 */}
                          <NumberInput
                            min={0}
                            decimals={2}
                            placeholder="0.00"
                            value={
                              typeof sku?.price === 'number' && Number.isFinite(sku.price) ? sku.price : null
                            }
                            onChange={(v) =>
                              handleSkuChange(
                                color.id,
                                color.colorName,
                                width,
                                'price',
                                v ?? 0
                              )
                            }
                            aria-invalid={validationOn && priceInvalid ? true : undefined}
                            className={`${cellCls} ${
                              validationOn && priceInvalid ? cellClsError : cellClsNormal
                            }`}
                          />
                        </td>
                      </tr>
                    )
                  })
                })}
              </tbody>
            </table>
          </div>
        )}
          {errors?.skus && <p className="text-sm text-red-600 mt-2">{errors.skus}</p>}
        </div>
      </SkuFieldRow>
    </div>
  )
}

// ========== 子组件：字段行（与 ProductForm FieldRow 同构）/ 规格尺寸区块 ==========

/** 与 ProductForm 的 FieldRow 同构：左列标签 + 右列内容，让三个模块与基础字段同层级。 */
function SkuFieldRow({
  label,
  required,
  count,
  children,
}: {
  label: string
  required?: boolean
  count?: number
  children: React.ReactNode
}) {
  return (
    <div className="flex gap-4 items-start">
      <label className="shrink-0 w-28 text-sm text-neutral-700 text-left text-balance pt-2">
        {/* 必填星号与无星字段共用固定宽度占位 ⇒ 所有标签文字左边缘对齐（issue #10677） */}
        <span className={`inline-block w-3 ${required ? 'text-red-500' : ''}`}>
          {required ? '*' : null}
        </span>
        {label}
        {count !== undefined && <span className="ml-1 text-neutral-400">({count})</span>}
      </label>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  )
}

interface RowSelectorSectionProps {
  title: string
  count: number
  onAdd: () => void
  canAdd: boolean
  error?: string
  children: React.ReactNode
}

function RowSelectorSection({
  title,
  count,
  onAdd,
  canAdd,
  error,
  children,
}: RowSelectorSectionProps) {
  return (
    <SkuFieldRow label={title} count={count}>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {children}
          <button
            type="button"
            onClick={onAdd}
            disabled={!canAdd}
            className={`w-9 h-9 inline-flex items-center justify-center rounded border border-dashed transition-colors ${
              canAdd
                ? 'border-neutral-300 text-neutral-500 hover:border-primary-400 hover:text-primary-600'
                : 'border-neutral-200 text-neutral-300 cursor-not-allowed'
            }`}
            title="添加"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
        {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      </div>
    </SkuFieldRow>
  )
}

// ========== 批量输入颜色 ==========

function BatchColorInput({ onAdd }: { onAdd: (names: string[]) => void }) {
  // issue #10677：进入新增商品页时批量输入框直接展开（仍可收起）
  const [collapsed, setCollapsed] = useState(false)
  const [text, setText] = useState('')

  const handleApply = () => {
    const names = text
      .split(/[\n,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (names.length === 0) return
    onAdd(names)
    setText('')
    setCollapsed(true)
  }

  return (
    <div className="mb-3">
      {/* issue #10704：色号上限说明移到「收起批量输入」按钮之后（同一行） */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="text-xs text-primary-500 hover:text-primary-700 flex items-center gap-1 shrink-0"
        >
          {collapsed ? '▸ 批量输入颜色' : '▾ 收起批量输入'}
        </button>
        <span className="text-xs text-neutral-400">
          最多新增 {MAX_COLORS} 个商品色号，每种商品色号最多可输入 {COLOR_NAME_MAX} 字符。
        </span>
      </div>
      {!collapsed && (
        <div className="mt-2 space-y-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="每行一个颜色名称，或用逗号、顿号分隔&#10;例如：红色, 蓝色, 米色"
            rows={3}
            className="w-full px-3 py-2 text-sm rounded border border-neutral-300 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 resize-none"
          />
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={handleApply} disabled={!text.trim()}>
              添加颜色
            </Button>
            <span className="text-xs text-neutral-400">
              支持换行、逗号、顿号分隔
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
