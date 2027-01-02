/**
 * 报价单 / 加工单共用的明细行（issue #11069）。
 *
 * 用料项目 + 用料数量的内容与格式必须同源：主布/面料 → 加工费 → 其余额外用料 /
 * 特殊选项 / 手工费用，余料带回置底。加工单只取 label/text，不印金额列。
 */
import { buildFabricMaterialRows, fabricTotalMeters } from './fabric-extra-display'
import { fabricRollNote } from './fabric-order'
import { fabricSubtotal } from './order-amount'
import {
  manualFeeRowsOf,
  manualFeeTotalOf,
  parseSpecialOptions,
  readFeeDetail,
} from '@/lib/order-fee-display'

const MISSING = '—'

type DetailItem = {
  unitPrice?: number | null
  processingFee?: number | null
  processingInfo?: unknown
  quantity?: number | null
  amount?: number
  subtotal?: number
}

export interface QuotationDetailRow {
  key: string
  label: string
  text: string
  price: number | null
  amount: number | null
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function formatMeters(value: number): string {
  return String(Number(value.toFixed(3)))
}

export function buildQuotationDetailRows(
  item: DetailItem,
  options?: { fabric?: boolean }
): QuotationDetailRow[] {
  const fabric = options?.fabric ?? false
  const processingFee = numberOrNull(item.processingFee) ?? 0
  const feeDetail = readFeeDetail(item.processingInfo)
  const manualFeeRows = manualFeeRowsOf(feeDetail)
  const manualFeeTotal = manualFeeTotalOf(feeDetail)
  const specialFees = parseSpecialOptions(
    (feeDetail as Record<string, unknown> | null)?.special_options
  )
  const detailSpecialTotal = numberOrNull(feeDetail?.special_options_total)
  let specialFee = detailSpecialTotal
  if (specialFee === null) {
    specialFee = 0
    for (const row of specialFees) {
      if (Number.isFinite(row.amount)) specialFee = specialFee + row.amount
    }
  }
  const combinationFee = processingFee - manualFeeTotal - specialFee
  const totalMeters = fabricTotalMeters(item)
  const materialRows = buildFabricMaterialRows(item, fabric ? '面料' : '主布')
  const mainMeters = materialRows[0]?.meters ?? null
  const extraMaterials = materialRows.slice(1)
  const unitPrice = numberOrNull(item.unitPrice)
  const extraMeters = extraMaterials.reduce((sum, row) => sum + (row.meters ?? 0), 0)
  const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100
  const extraAmounts = extraMaterials.map((row) =>
    unitPrice === null || row.meters === null ? null : roundMoney(row.meters * unitPrice)
  )
  const totalFabricAmount =
    fabricSubtotal(item) ??
    (totalMeters !== null && unitPrice !== null ? roundMoney(totalMeters * unitPrice) : null)
  const mainAmount =
    totalFabricAmount === null
      ? mainMeters !== null && unitPrice !== null
        ? roundMoney(mainMeters * unitPrice)
        : null
      : roundMoney(
          totalFabricAmount - extraAmounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
        )
  const rollNote = fabric ? fabricRollNote(item as never) : ''
  const mainMetersText =
    mainMeters === null
      ? MISSING
      : rollNote === ''
        ? `${formatMeters(mainMeters)}米`
        : `${formatMeters(mainMeters)}米（${rollNote}）`
  const materialLines: QuotationDetailRow[] = [
    {
      key: 'main',
      label: fabric ? '面料' : '主布',
      text: mainMetersText,
      price: unitPrice,
      amount: mainAmount,
    },
    ...extraMaterials.map((row, index) => ({
      key: row.key,
      label: row.label,
      text: `${formatMeters(row.meters ?? 0)}米`,
      price: unitPrice,
      amount: extraAmounts[index],
    })),
  ]
  // issue #11044：不再印「加工费 / 特殊加工 / 其他费用」汇总行，改为逐项目列出
  const detailMeters = numberOrNull(feeDetail?.meters)
  const detailUnitPrice = numberOrNull(feeDetail?.unit_price)
  const composition =
    typeof feeDetail?.composition === 'string' ? feeDetail.composition.trim() : ''
  const itemNames = Array.isArray(feeDetail?.items)
    ? feeDetail.items.filter((name): name is string => typeof name === 'string').join('+')
    : ''
  const combinationLabel = composition || itemNames
  const feeRows: QuotationDetailRow[] = []
  if (combinationLabel !== '' || combinationFee !== 0) {
    feeRows.push({
      key: 'processing-combination',
      label: '加工费',
      text: detailMeters === null ? MISSING : `${formatMeters(detailMeters)}米`,
      price: detailUnitPrice,
      amount: combinationFee,
    })
  }
  specialFees.forEach((row, rowIndex) => {
    // 未定价的按套选项服务端 quantity=0，但 sets 仍记录实际套数 ⇒ 展示用 sets 兜底
    const quantity = row.quantity !== null && row.quantity > 0 ? row.quantity : row.sets
    feeRows.push({
      key: `special-${rowIndex}`,
      label: row.name,
      text: `${formatMeters(quantity)}${row.unit}`,
      price: row.unit_price,
      amount: row.amount,
    })
  })
  if (specialFees.length === 0 && specialFee !== 0) {
    feeRows.push({
      key: 'special-fallback',
      label: '特殊加工',
      text: MISSING,
      price: null,
      amount: specialFee,
    })
  }
  manualFeeRows.forEach((row, rowIndex) => {
    feeRows.push({
      key: `manual-${rowIndex}`,
      label: row.name,
      text:
        row.quantity === null ? MISSING : `${formatMeters(row.quantity)}${row.unit}`,
      price: row.unitPrice,
      amount: row.amount,
    })
  })
  if (manualFeeRows.length === 0 && manualFeeTotal !== 0) {
    feeRows.push({
      key: 'manual-fallback',
      label: '其他费用',
      text: MISSING,
      price: null,
      amount: manualFeeTotal,
    })
  }
  // 布料行不涉及加工费 / 特殊加工 / 自定义费用（issue #11051）：整单布料时清空这些费用行
  if (fabric) feeRows.length = 0
  // issue #11046：行序 = 主布 → 加工费 → 其余（额外用料 / 特殊选项 / 手工费用）
  const combinationRow = feeRows.find((row) => row.key === 'processing-combination')
  const remainingFeeRows = feeRows.filter((row) => row.key !== 'processing-combination')
  const detailRows: QuotationDetailRow[] = [
    materialLines[0],
    ...(combinationRow ? [combinationRow] : []),
    ...materialLines.slice(1),
    ...remainingFeeRows,
  ].filter((row): row is QuotationDetailRow => row !== undefined)
  // issue #11058：余料带回排到最后一行；其余行相对顺序不变
  return [
    ...detailRows.filter((row) => !row.label.includes('余料带回')),
    ...detailRows.filter((row) => row.label.includes('余料带回')),
  ]
}
