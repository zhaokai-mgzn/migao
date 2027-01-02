/**
 * 费用明细的「额外用料」拆分行（issue #10507，接高布带 + 绑带同款）。
 *
 * 额外用料已由算料并入主布行 `fabric_meters`；本模块只把**已含在主布行**的几个子项
 * 按套列出来（`接高布带料` / `绑带料`），不参与商品合计/订单金额加总。
 * 单价用订单行**最终**主布单价，金额 = 额外米数 × 单价；历史单没有快照 ⇒ 不造行。
 */
import { formatMoney } from './order-fee-display'
import { readAutoRuleSnapshots } from './tieback-auto-fee'

export interface FabricExtraRow {
  key: string
  label: string
  expr: string
  amount: number
}

type ExtraItem = {
  id?: string
  productName?: string
  unitPrice?: number | null
  quantity?: number | null
  processingInfo?: unknown
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function joinBandExtra(info: unknown): number {
  if (!info || typeof info !== 'object') return 0
  const raw = (info as Record<string, unknown>).joinBand ?? (info as Record<string, unknown>).join_band
  if (!raw || typeof raw !== 'object') return 0
  const extra = numberOrNull((raw as Record<string, unknown>).extraMeters ?? (raw as Record<string, unknown>).extra_meters)
  return extra !== null && extra > 0 ? extra : 0
}

function formatExtra(extra: number): string {
  return String(Number(extra.toFixed(3)))
}

/** 实际额外用料项（主布之外：接高布带 / 绑带等选项加料）—— 报价单拆行展示用 */
export interface FabricExtraMaterial {
  key: string
  label: string
  meters: number
}

/** 实际布料总米数：优先 fabric_meters（订单 quantity 可能含其它口径） */
export function fabricTotalMeters(item: ExtraItem): number | null {
  const info = item.processingInfo
  if (info && typeof info === 'object') {
    const record = info as Record<string, unknown>
    const fabric = numberOrNull(record.fabric_meters ?? record.fabricMeters)
    if (fabric !== null) return fabric
  }
  return numberOrNull(item.quantity)
}

/** 逐项列出实际用料（主布 + 额外用料；主布已扣减额外用料，不改变任何合计） */
export function buildFabricMaterialRows(
  item: ExtraItem,
  mainLabel = '主布'
): { key: string; label: string; meters: number | null }[] {
  const extra = buildFabricExtraMaterials(item)
  const total = fabricTotalMeters(item)
  const extraMeters = extra.reduce((sum, row) => sum + row.meters, 0)
  const main = total === null ? null : Math.max(0, total - extraMeters)
  return [{ key: 'main', label: mainLabel, meters: main }, ...extra]
}

/** 逐项列出实际额外用料（不改变任何合计；无快照 ⇒ 不造行） */
export function buildFabricExtraMaterials(item: ExtraItem): FabricExtraMaterial[] {
  const rows: FabricExtraMaterial[] = []
  const info = item.processingInfo
  const join = joinBandExtra(info)
  if (join > 0) rows.push({ key: 'join-band', label: '接高布带', meters: join })
  readAutoRuleSnapshots(info).forEach((snapshot, index) => {
    const extra = snapshot.extraMeters ?? 0
    if (extra > 0 && snapshot.style) {
      rows.push({ key: `option-${index}`, label: snapshot.style, meters: extra })
    }
  })
  return rows
}

/** 逐行构造「其中项」；不改变任何合计。 */
export function buildFabricExtraRows(items: ExtraItem[]): FabricExtraRow[] {
  const rows: FabricExtraRow[] = []
  const multiple = items.length > 1
  items.forEach((item, index) => {
    const unitPrice = numberOrNull(item.unitPrice)
    const info = item.processingInfo
    const prefix = multiple ? `第 ${index + 1} 套 · ` : ''
    const add = (kind: string, label: string, extra: number) => {
      if (extra <= 0 || unitPrice === null || unitPrice <= 0) return
      const amount = Math.round((extra * unitPrice + Number.EPSILON) * 100) / 100
      rows.push({
        key: `${item.id ?? `row-${index}`}-${kind}`,
        label: `${prefix}${label}`,
        expr: `${formatExtra(extra)} 米 × ${formatMoney(unitPrice)}/米 = ${formatMoney(amount)}`,
        amount,
      })
    }
    add('join-band', '接高布带料', joinBandExtra(info))
    readAutoRuleSnapshots(info).forEach((snapshot, snapshotIndex) => {
      const extra = snapshot.extraMeters ?? 0
      if (extra > 0 && snapshot.style) {
        add(
          `option-${snapshotIndex}`,
          `${snapshot.style}料（加 ${formatExtra(extra)} 米）`,
          extra,
        )
      }
    })
  })
  return rows
}
