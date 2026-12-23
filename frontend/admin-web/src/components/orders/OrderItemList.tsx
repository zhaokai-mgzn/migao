'use client'

/**
 * 订单详情页「商品明细」—— **只读展示**（issue #4426 · 设计文档 §4.9 ②）。
 *
 * 用户 2026-09-19 口径：「新增订单有交互设计，而**订单详情页面只读展示**，可以另外设计」。
 * 本组件**不引入任何编辑入口**（订单行编辑是另一个议题，见 `processing-order-design.md` 决策 6）。
 *
 * ── 展示重构（issue #4426，用户「信息偏多，不能全部挤在一块区域」）──
 *
 * 外壳仍是可横向扫读的表（多行明细要对齐比价），改的是**单元格内的信息层次**：
 * ① **尺寸独立成行并加重**：宽 / 高是用料与加工单的复核依据（§5.9.3「不可推导的原始输入」），
 *    此前只是 12px 灰字行内的一项，现在单独一行、字号与字重都提上来；
 * ② **工艺规格 / 算料口径 分成两组**（§5.9.3 的「原始输入 vs 算料输出」）：一组 label/value 网格，
 *    不再 16 行竖排；
 * ③ **非工艺键的原始键值兜底行收进折叠区**：`edgeType` / `quantity` 这类**内部键名**
 *    不该摊在首屏给商家看；
 * ④ **小计带算式**：`5 × ¥100.00 + 加工 ¥50.00` —— 商家能对上报价单与加工单。
 *
 * 两条硬约束（§4.9，沿用未改）：
 * 1. **缺值不渲染**：键缺席 / `null` / 空串 ⇒ 该行不出现；绝不渲染 `undefined`/`null`/`NaN`；
 * 2. **只做展示**：不推导金额、不加价（展示映射的单一真值是 `lib/craft-display.ts`，不另写一份）。
 *
 * 金额口径（issue #4965）：行小计 = `lib/order-amount.ts` 的 `lineSubtotal(item)`
 * —— 报价单纸面（`QuotationDoc.tsx` 的「本套金额」）用**同一份**实现，
 * 屏幕与纸面不得各算一套（商家是照纸面对账的）。
 */

import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { isCraftSpecKey, type CraftSpecRow } from '@/lib/craft-display'
// 商品身份（货号 / 颜色 / 门幅）的唯一读取口 —— issue #6882；`craftRowsWithoutDoorWidth` = 同一口径
// 「工艺行但不要门幅」（issue #6893：门幅本行已单独印一处）
import { craftRowsWithoutDoorWidth, orderItemSku } from '@/lib/order-item-sku'
import { fabricSubtotal, lineSubtotal } from '@/lib/order-amount'
// 售卖形态的唯一读点（issue #7320）：布料单不涉及加工费 ⇒ 不印「未定价 / 加工费米数」。
import { isFabricSaleLine } from '@/lib/sale-form'
// 加工费的行级展示（读 detail / 编算式 / 判未定价）**issue #5843 起住在共享层** ——
// 订单详情页的「费用构成」区消费的是**同一份**实现（同一个数不许有两种显示）。
import {
  feeFormula,
  isUnpriced,
  manualFeeRowsOf,
  readFeeDetail,
  type ProcessingFeeDetail,
} from '@/lib/order-fee-display'
import type { OrderItem } from '@/types'

interface OrderItemListProps {
  items: OrderItem[]
  className?: string
}

function formatAmount(amount: number): string {
  return `¥${amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const sellingMethodLabel: Record<string, string> = {
  bulk_cut: '散剪',
  full_roll: '整卷',
  per_meter: '按米',
  per_piece: '按件',
}

/**
 * **算料输出**行的标签（§5.9.3 表右列）—— 与「原始输入」分开展示。
 *
 * 为什么分两组：输入丢了永远拿不回来、输出可重算；商家核对时看的是两组不同的东西
 * （「我报的宽高对不对」vs「系统算的褶数用料对不对」）。混在一列 16 行里两组都读不出来。
 *
 * **导出**（issue #4965）：报价单（`QuotationDoc.tsx`）的「部位信息 / 部位备注」两列是同一份
 * 切分口径 ⇒ 从本处 import，**不**在纸面再写一份会漂移的副本。
 */
export const CALC_OUTPUT_LABELS = new Set([
  '总褶数',
  '褶数（每片）',
  '幅数',
  '理论褶倍',
  '实际褶倍',
  '面料米数',
  '加工费米数',
  // 算料公式（issue #4546）：它是算料**输出**的说明（「米数是怎么来的」）⇒ 归算料组
  '算料公式',
])

/**
 * 加工费构成（后端 #4406 落库 → 本组件**只展示**，不重算）。
 *
 * ⚠️ 实现（`ProcessingFeeDetail` / `readFeeDetail` / `feeFormula` / `isUnpriced`）已按
 * **issue #5843** 上移到 `frontend/admin-web/src/lib/order-fee-display.ts`：详情页补「费用构成」区时
 * 若各写一份，就会出现第二套口径。这里只做**兼容再导出**（既有 import 路径不变）。
 */
export { feeFormula, isUnpriced, readFeeDetail }
export type { ProcessingFeeDetail }

/** 取有限数值（容忍 JSON 里以字符串承载的数字）；其余 ⇒ `null` */
function numericOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 整卷 / 散剪分配文案（用户裁定：**优先整卷发货**）。
 *
 * 口径（用户原话）：「客户买 100 米布，一卷=60 米，那就发 1 整卷 60 + 散剪出的 40 米」
 * ⇒ 散剪米数 = 行米数 − 整卷数 × 卷长（`order_items` 的 `quantity` / `roll_count` /
 * `roll_length_m` 三者都是后端给的真值，本函数**只做展示、不重算金额**）。
 *
 * 三条硬约束（与 §4.9「缺值不渲染」同族）：
 * 1. **卷数有值、卷长没记** ⇒ 渲染「**整卷 N 卷（未记每卷米数）**」—— 陈述**已知事实**并标注未知，
 *    **不推散剪、不补 0 米**（🔻 2026-10-01 用户复核改判：这是「不编数字」的**正确形态**，
 *    不是放宽红线。`roll_count=2 / roll_length_m=NULL` 是服务端的新**合法态** ——
 *    「客户要 2 卷」是真实意图，让它不可见 = 用户输入被吞掉的一半）；
 * 2. **只有长度没有卷数**（`rollCount` 为空）、或**两列都为空** ⇒ 返回 `null`（长度单独出现
 *    不构成「要几卷」的意图，**别硬编**；也不显示「未配置」这类占位 —— 那会让商家以为系统算过了）；
 * 3. 散剪为 0（正好整卷）⇒ 只显示「整卷 N」。
 *
 * @returns 展示文案；无法陈述时 `null`
 */
export function rollAllocationText(item: OrderItem): string | null {
  const rollCount = numericOrNull(item.rollCount)
  const rollLengthM = numericOrNull(item.rollLengthM)

  // 🔻 新合法态（issue #5846 二次裁定）：卷数有值、卷长没记 ⇒ 只陈述卷数，绝不编米数
  if (rollLengthM === null) {
    if (rollCount === null || rollCount < 0) return null
    return `整卷 ${rollCount} 卷（未记每卷米数）`
  }
  if (rollCount === null) return null
  if (rollCount < 0 || rollLengthM <= 0) return null

  const quantity = numericOrNull(item.quantity)
  if (quantity === null) return null
  // 浮点噪声（60 × 1.1 之类）→ 保留 2 位后去掉尾零
  const remaining = Math.round((quantity - rollCount * rollLengthM) * 100) / 100

  // 余量为负 = 数据自相矛盾（整卷数 × 卷长 > 数量）⇒ **不渲染**，不要把不一致渲染成正常分配
  // （独立对抗式复核实测：`{quantity:100, rollCount:2, rollLengthM:60}` 原本会渲染「整卷 2」，
  //   把 -20 米余量静默吞掉）。服务端不会产出这种组合（分配由 floor 保证），
  // 但前端读的是**可能被改过的存量行**，宁可什么都不说。
  if (remaining < 0) return null

  if (rollCount === 0) {
    return remaining > 0 ? `散剪 ${remaining} 米` : null
  }
  return remaining > 0
    ? `整卷 ${rollCount} + 散剪 ${remaining} 米`
    : `整卷 ${rollCount}`
}

/**
 * **负差额**告警（issue #5846）：整卷合计（卷数 × 每卷实际米数）**大于**行米数时，
 * 两侧对不上 —— 由**人**决定改哪一个，系统**不自动改写** `quantity`。
 *
 * <p>为什么必须有它（而不是继续「什么都不显示」）：用户 2026-10-01 裁定 A 让订单行可以
 * **显式**录「卷数 + 每卷实际米数」（行业卷长是区间值 ⇒ 实际米数 ≠ 卷数 × 卷长是常态）
 * ⇒ 负差额从「服务端不可能产出」变成「人录得出来的真实状态」。
 * {@link rollAllocationText} 对它的处置一字不变（**不把不一致渲染成「整卷 N + 散剪 -17 米」**），
 * 但**静默什么都不说**等于把商家自己录的数吞掉 ⇒ 单独给一条显式提示。</p>
 *
 * @returns 告警文案；非负差额 / 缺值 / 非法值 ⇒ `null`（不虚报）
 */
export function rollAllocationWarning(item: OrderItem): string | null {
  const rollCount = numericOrNull(item.rollCount)
  const rollLengthM = numericOrNull(item.rollLengthM)
  if (rollCount === null || rollLengthM === null) return null
  if (rollCount < 0 || rollLengthM <= 0) return null
  const quantity = numericOrNull(item.quantity)
  if (quantity === null) return null

  // 浮点噪声（58.5 × 2 之类）→ 保留 2 位后去掉尾零（与 `rollAllocationText` 同口径）
  const rollsTotal = Math.round(rollCount * rollLengthM * 100) / 100
  const remaining = Math.round((quantity - rollsTotal) * 100) / 100
  if (remaining >= 0) return null

  return `整卷合计 ${rollsTotal} 米 ＞ 行米数 ${quantity} 米（差 ${Math.round(-remaining * 100) / 100} 米）`
    + ` —— 请人工核对改哪一个，系统不会自动改米数`
}

/**
 * 订单行的**整卷 / 散剪**展示（issue #5846 起接线到订单详情页）。
 *
 * 为什么抽成组件：「整卷 N + 散剪 M 米」这段在此之前只存在于 `OrderItemList` 自己的行里，
 * 而**订单详情页不渲染该组件** ⇒ 功能是**没接线的死代码**（用户 2026-10-01 报的缺口）。
 * 两处（明细组件 / 详情页表格）用**同一个组件**渲染 ⇒ 文案与口径只有一份，
 * 不会出现「列表页说整卷 1、详情页说整卷 2」的漂移。
 *
 * @param withPrefix 是否带「优先整卷发货：」前缀（详情页表格格子窄，用 `false`）
 */
export function RollAllocationNote({
  item,
  withPrefix = true,
}: {
  item: OrderItem
  withPrefix?: boolean
}) {
  const text = rollAllocationText(item)
  const warning = rollAllocationWarning(item)
  if (!text && !warning) return null
  return (
    <>
      {text && (
        <div data-testid="roll-allocation" className="mt-1 text-xs text-neutral-500">
          {withPrefix ? '优先整卷发货：' : ''}
          {text}
        </div>
      )}
      {warning && (
        <div data-testid="roll-allocation-warning" className="mt-1 text-xs text-amber-600">
          {warning}
        </div>
      )}
    </>
  )
}

/** 一组 label/value 网格（缺值行已由 `craftSpecRows` 丢弃 ⇒ 空组不渲染） */
function SpecGroup({ title, rows }: { title: string; rows: CraftSpecRow[] }) {
  if (rows.length === 0) return null
  return (
    <div>
      <div className="text-xs font-medium text-neutral-500 mb-1.5">{title}</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5">
        {rows.map((row) => (
          <div key={row.label} className="min-w-0">
            <div className="text-xs text-neutral-400">{row.label}</div>
            <div className="text-sm text-neutral-800 break-words">{row.value}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function OrderItemList({ items, className }: OrderItemListProps) {
  // 🔴 面料金额走 `fabricSubtotal`（= 服务端 `amount` 优先）—— 直读 `item.subtotal` 会把
  // 「新增订单」页建的单双算（它落的 subtotal 已含加工费，issue #7724）。
  const subtotalSum = items.reduce((sum, item) => sum + (fabricSubtotal(item) ?? 0), 0)
  const processingFeeSum = items.reduce((sum, item) => sum + (item.processingFee || 0), 0)
  const totalAmount = subtotalSum + processingFeeSum
  // 未定价行数（#4406：未定价按用户裁定计 0）—— 合计区必须显式提示，不能让它藏在 0 里。
  // ⚠️ 布料行**不计入**（issue #7320）：落库 `fee_source=unpriced` 是「本来就不收加工费」，不是未定价。
  const unpricedCount = items.filter(
    (it) => !isFabricSaleLine(it.processingInfo) && isUnpriced(readFeeDetail(it.processingInfo))
  ).length

  return (
    <div className={className}>
      {/* 表头 */}
      <div className="grid grid-cols-12 gap-2 px-4 py-2.5 bg-neutral-50 rounded-t-lg text-xs font-semibold text-neutral-500 uppercase">
        <div className="col-span-4">商品信息</div>
        <div className="col-span-2 text-center">数量</div>
        <div className="col-span-2 text-right">单价</div>
        <div className="col-span-2 text-right">加工费</div>
        <div className="col-span-2 text-right">小计</div>
      </div>

      {/* 明细行 */}
      <div className="divide-y divide-neutral-100">
        {items.map((item, index) => (
          <ItemRow key={item.id || index} item={item} />
        ))}
      </div>

      {/* 合计 */}
      <div className="border-t border-neutral-200 px-4 py-3 space-y-2">
        <div className="flex justify-between text-sm">
          <span className="text-neutral-500">商品金额</span>
          <span className="text-neutral-700">{formatAmount(subtotalSum)}</span>
        </div>
        {processingFeeSum > 0 && (
          <div className="flex justify-between text-sm">
            <span className="text-neutral-500">加工费合计</span>
            <span className="text-amber-600">{formatAmount(processingFeeSum)}</span>
          </div>
        )}
        {unpricedCount > 0 && (
          <div className="rounded bg-amber-50 px-2.5 py-1.5 text-xs text-amber-700">
            有 {unpricedCount} 行加工费未定价 —— 这些行按 0 计入订单金额，
            请到「加工费组合」定价后再核对
          </div>
        )}
        <div className="flex justify-between text-base font-semibold pt-2 border-t border-neutral-100">
          <span className="text-neutral-900">订单总金额</span>
          <span className="text-primary-600">{formatAmount(totalAmount)}</span>
        </div>
      </div>
    </div>
  )
}

function ItemRow({ item }: { item: OrderItem }) {
  // 非工艺键的原始键值兜底行（内部键名）默认收起 —— issue #4426
  const [otherOpen, setOtherOpen] = useState(false)

  // 🔴 issue #6893：`craftRowsWithoutDoorWidth`（而非直调 `craftSpecRows`）—— 「门幅」在本行块里
  // 已经单独印了一处（`门幅: …`），组里再来一遍就是同一真值两处。
  const specRows = craftRowsWithoutDoorWidth(item.processingInfo)
  // 工艺键已由规格块按标签展示 ⇒ 兜底行只留非工艺键（同一真值不重复展示）
  const otherEntries = Object.entries(item.processingInfo ?? {}).filter(
    ([key]) => !isCraftSpecKey(key)
  )
  const craftRows = specRows.filter((row) => !CALC_OUTPUT_LABELS.has(row.label))
  const calcRows = specRows.filter((row) => CALC_OUTPUT_LABELS.has(row.label))

  const info = (item.processingInfo ?? {}) as Record<string, unknown>
  const colorName = typeof info.colorName === 'string' ? info.colorName : undefined
  // 售卖方式：**订单行字段优先**（`order_items.selling_method`），
  // 历史单该键缺席 ⇒ 回落到 `processingInfo.sellingMethod`（老口径，键名不变）
  const rawSellingMethod =
    typeof item.sellingMethod === 'string' && item.sellingMethod !== ''
      ? item.sellingMethod
      : typeof info.sellingMethod === 'string'
        ? info.sellingMethod
        : undefined
  const sellingMethod = rawSellingMethod
    ? sellingMethodLabel[rawSellingMethod] || rawSellingMethod
    : undefined
  // 🔴 issue #6882：门幅走**唯一读取口**（`craftSpecRows` 同一份格式化 ⇒ `'2.8'` 与 `'2.8米'` 同值），
  // 不再就地直读 `info.doorWidth`（那是同一件事实的第二份口径，且不归一）。
  const doorWidth = orderItemSku(item).doorWidth || undefined

  const processingFee = item.processingFee || 0
  // 加工费构成（#4406）：只展示服务端已算好的数，**不重算**。
  // 布料行**不涉及加工费**（issue #7320）：落库的 `fee_source=unpriced` 是定价引擎「没有加工项」
  // 的默认态，对布料不是「未定价」⇒ 不读 detail，避免印出「未定价 · 缺选配信息」。
  const feeDetail = isFabricSaleLine(item.processingInfo) ? null : readFeeDetail(item.processingInfo)
  const feeExpr = feeFormula(feeDetail)
  const unpriced = isUnpriced(feeDetail)
  // 本单手工加工费组合行（issue #9835 第 2 项）：名称 + 金额逐行摆出（不藏钱）
  const manualFeeRows = manualFeeRowsOf(feeDetail)
  /** 选项那半（issue #4594）：组合未定价时它**照常计入**行金额 ⇒ 展示面必须报出来 */
  const specialOptionsTotal = numericOrNull(feeDetail?.special_options_total) ?? 0

  return (
    <div className="grid grid-cols-12 gap-2 px-4 py-3 items-start">
      <div className="col-span-4">
        <div className="font-medium text-neutral-900 text-sm">{item.productName}</div>

        {/* 尺寸：独立成行 + 加重（issue #4426）—— 用料与加工单的复核依据 */}
        {(item.width || item.height) && (
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            {item.width ? (
              <span className="text-sm font-semibold text-neutral-900 tabular-nums">
                宽: {item.width}m
              </span>
            ) : null}
            {item.height ? (
              <span className="text-sm font-semibold text-neutral-900 tabular-nums">
                高: {item.height}m
              </span>
            ) : null}
          </div>
        )}

        <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1">
          {/* 🔴 issue #6882：原「SKU: {item.sku}」与「规格: {item.specification}」读的两个键**都不在**
              详情响应里（真值 = 货号 `skuCode`）⇒ 前者恒不渲染；后者恒不渲染、且与下面那行
              「门幅:」是**同一件事实**的重复（§31 P2 信息不重复）⇒ 两处一起退场。 */}
          {item.skuCode && <span className="text-xs text-neutral-400">货号: {item.skuCode}</span>}
          {/* 销售信息：颜色、销售方式、门幅 */}
          {colorName && (
            <span className="text-xs text-primary-600 font-medium">{colorName}</span>
          )}
          {sellingMethod && <span className="text-xs text-neutral-400">{sellingMethod}</span>}
          {doorWidth && <span className="text-xs text-neutral-400">门幅: {doorWidth}</span>}
        </div>

        {/* 优先整卷发货的分配（用户裁定）：买 100 米 / 1 卷 60 米 ⇒ 整卷 1 + 散剪 40 米。
            未配置卷长（两字段任一为空）⇒ 整行不出现 —— 不编数字。
            #5846 起抽成 `RollAllocationNote`（订单详情页用**同一份**渲染，见该组件注释）。 */}
        <RollAllocationNote item={item} />

        {/* 工艺规格 + 算料口径：分两组（§5.9.3 输入 / 输出）—— 无任何工艺键时整块不出现 */}
        {specRows.length > 0 && (
          <div className="mt-2.5 space-y-2.5 rounded-lg bg-neutral-50/70 px-3 py-2.5">
            <SpecGroup title="工艺规格" rows={craftRows} />
            <SpecGroup title="算料口径" rows={calcRows} />
          </div>
        )}

        {/* 其它字段（非工艺键的原始键值）—— 内部键名不该占首屏，默认收起 */}
        {otherEntries.length > 0 && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setOtherOpen((v) => !v)}
              aria-expanded={otherOpen}
              className="inline-flex items-center gap-1 text-xs text-neutral-400 hover:text-neutral-600 transition-colors"
            >
              {otherOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              其它字段（{otherEntries.length}）
            </button>
            {otherOpen && (
              <div className="mt-1 text-xs text-amber-600">
                加工: {otherEntries.map(([k, v]) => `${k}: ${v}`).join(', ')}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="col-span-2 text-center text-sm text-neutral-700">×{item.quantity}</div>
      <div className="col-span-2 text-right text-sm text-neutral-700">
        {formatAmount(item.unitPrice)}
      </div>
      <div className="col-span-2 text-right">
        {unpriced ? (
          <>
            {/* 未定价必须显式：`¥0.00` 与「本来就不收加工费」长得一样 ⇒ 不标就是静默改钱的外观。
                ⚠️ 只指**组合那半**（issue #4594）：已定价的特殊选项照常计入行金额 ⇒ 有选项价时
                必须把那一半也报出来（否则商家以为这行一分钱都不收）。 */}
            <div className="text-sm font-medium text-amber-600">
              未定价{specialOptionsTotal > 0 ? ` + 选项 ${formatAmount(specialOptionsTotal)}` : ''}
            </div>
            {specialOptionsTotal > 0 && (
              <div className="mt-0.5 text-xs text-neutral-500 tabular-nums">
                组合那半按 0 计；特殊选项照计
              </div>
            )}
            {feeDetail?.hint && (
              <div className="mt-0.5 text-xs text-amber-600 break-words">{feeDetail.hint}</div>
            )}
          </>
        ) : (
          <>
            <div className="text-sm text-neutral-500">
              {processingFee ? formatAmount(processingFee) : '-'}
            </div>
            {/* 算式（issue #4444，用户口径「米数 × 组合加工费 = 具体费用」）—— 缺值不编 */}
            {feeExpr && (
              <div className="mt-0.5 text-xs text-neutral-400 tabular-nums break-words">
                {feeExpr}
              </div>
            )}
            {feeDetail?.fee_source === 'manual' && (
              <div className="mt-0.5 text-xs text-amber-600">人工改价</div>
            )}
          </>
        )}
        {manualFeeRows.map((row) => (
          <div
            key={row.key}
            data-testid="order-item-manual-fee-row"
            className="mt-0.5 text-xs text-neutral-500 tabular-nums break-words"
          >
            <span className="text-neutral-600">{row.name}</span>
            <span className="ml-1 text-neutral-700">{formatAmount(row.amount)}</span>
          </div>
        ))}
      </div>
      <div className="col-span-2 text-right">
        <div className="text-sm font-medium text-neutral-900">
          {/* #6720：`lineSubtotal` 现在可能返回 `null`（= 算不出来，不折成 0）。
              🔴 **屏幕侧口径有意不变**（本单只改纸面）：这里保持原样 `¥0.00`。 */}
          {formatAmount(lineSubtotal(item) ?? 0)}
        </div>
        {/* 算式（issue #4426）：商家据此对上报价单与加工单 */}
        <div className="mt-0.5 text-xs text-neutral-400 tabular-nums">
          {item.quantity} × {formatAmount(item.unitPrice)}
          {processingFee > 0 ? ` + 加工 ${formatAmount(processingFee)}` : ''}
        </div>
      </div>
    </div>
  )
}
