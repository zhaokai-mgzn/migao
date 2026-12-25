/**
 * 绑带自动加工费 / 自动用料（issue #10507）的**唯一前端取值与计算点**。
 *
 * 背景：两个独立的特殊选项「新式绑带 / 老式绑带」由企业基础设置维护自动费规则；
 * 选择后订单页自动带一条自定义加工费行，按窗高/开数把额外用料并入 `fabric_meters`。
 * 特殊选项的显示名、模式后缀与费用明细/纸面展示都从这里的同一份快照读，避免各写一份。
 *
 * ⚠️ 本模块只产出「行 + 快照」，不提交、不改订单金额；行最终仍由 `processingInfo` 落库。
 */
import type { CraftCalcPlan, CraftCalcResult } from './api'
import type { ProcessingFeeManualRow, OrderLineItem } from './order-create/types'
import type { SpecialOptionGroup } from './api-option-catalog'

export const TIEBACK_FEE_ROW_PREFIX = 'tieback-fee-'
export const TIEBACK_MATERIAL_MODE_LEFT = '余料'
export const TIEBACK_MATERIAL_MODE_EXTRA = '加料'

export type TiebackCountMode = 'per_set' | 'per_open'

export interface TiebackAutoConfig {
  optionName: string
  autoFeeEnabled: boolean
  autoFeeUnitPrice: number | null
  autoFeeCountMode: TiebackCountMode
  autoMaterialPerPiece: number | null
  autoMaterialMinHeight: number | null
}

export interface TiebackCalcInfo {
  style: string
  pieces: number
  extraMeters: number
  baseMeters: number
  materialMode: typeof TIEBACK_MATERIAL_MODE_LEFT | typeof TIEBACK_MATERIAL_MODE_EXTRA
  threshold: number | null
}

export type TiebackCalcPlan = CraftCalcPlan & {
  tieback_base_m?: number | null
  tieback_extra_m?: number | null
  tieback_material_mode?: string | null
  tieback_style?: string | null
}

export type TiebackCalcResult = CraftCalcResult & {
  tieback?: TiebackCalcInfo
  plan?: TiebackCalcPlan | null
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function round3(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** 该目录项是否配置了绑带自动规则（auto_fee / auto_material 任一有效）。 */
function hasTiebackRule(group: SpecialOptionGroup): boolean {
  return (
    group.auto_fee_enabled === true ||
    finiteNumber(group.auto_material_per_piece) !== null ||
    finiteNumber(group.auto_material_min_height) !== null
  )
}

/** 选项名 → 当前租户配置；未配置自动规则 ⇒ null。 */
export function tiebackConfigOf(
  groups: SpecialOptionGroup[] | null | undefined,
  optionName: string,
): TiebackAutoConfig | null {
  const group = (groups ?? []).find((g) => g.names.includes(optionName))
  if (!group || !hasTiebackRule(group)) return null
  const unitPrice = finiteNumber(group.auto_fee_unit_price)
  const perPiece = finiteNumber(group.auto_material_per_piece)
  const minHeight = finiteNumber(group.auto_material_min_height)
  return {
    optionName,
    autoFeeEnabled: group.auto_fee_enabled === true,
    autoFeeUnitPrice: unitPrice,
    autoFeeCountMode: group.auto_fee_count_mode === 'per_open' ? 'per_open' : 'per_set',
    autoMaterialPerPiece: perPiece,
    autoMaterialMinHeight: minHeight,
  }
}

/** 当前行选中的绑带风格（按选择顺序取第一个有自动规则的选项）。 */
export function selectedTiebackConfig(
  groups: SpecialOptionGroup[] | null | undefined,
  line: Pick<OrderLineItem, 'craft'>,
): TiebackAutoConfig | null {
  for (const name of line.craft.specialOptions ?? []) {
    const config = tiebackConfigOf(groups, name)
    if (config) return config
  }
  return null
}

export function tiebackOpenCount(line: Pick<OrderLineItem, 'craft'>): number {
  const count = finiteNumber(line.craft.openCount)
  return count !== null && count >= 1 ? Math.trunc(count) : 1
}

function heightOf(line: Pick<OrderLineItem, 'height'>): number | null {
  return finiteNumber(line.height)
}

/** 计算额外米数与模式；无配置 / 高度未知 / 未达门槛 ⇒ 余料 + 0。 */
export function tiebackMaterialOf(
  line: Pick<OrderLineItem, 'height' | 'craft'>,
  config: TiebackAutoConfig,
): { extraMeters: number; mode: TiebackCalcInfo['materialMode']; pieces: number } {
  const pieces = tiebackOpenCount(line)
  const height = heightOf(line)
  const perPiece = config.autoMaterialPerPiece
  const minHeight = config.autoMaterialMinHeight
  if (perPiece === null || perPiece <= 0 || minHeight === null || height === null || height < minHeight) {
    return { extraMeters: 0, mode: TIEBACK_MATERIAL_MODE_LEFT, pieces }
  }
  return {
    extraMeters: round3(pieces * perPiece),
    mode: TIEBACK_MATERIAL_MODE_EXTRA,
    pieces,
  }
}

/**
 * 把绑带额外用料加进算料结果：
 * - `fabric_meters = base + extra`（base 已含接高布带额外米）；
 * - `processing_meters` 由 `baseMeters`（基础 T）承担，不让额外用料进入加工费米数；
 * - `plan.meters` 同步为总面料米数，保持「plan.meters === fabric_meters」契约；
 * - 未达门槛也写 `materialMode='余料'`，水洗唛可显示 `-余料`。
 */
export function applyTiebackToCalc(
  calc: TiebackCalcResult | null,
  line: Pick<OrderLineItem, 'height' | 'craft'>,
  config: TiebackAutoConfig | null,
): TiebackCalcResult | null {
  if (!config || !calc) return calc
  const base = finiteNumber(calc.fabric_meters)
  if (base === null || base <= 0) return calc
  const { extraMeters, mode, pieces } = tiebackMaterialOf(line, config)
  const planJoinBase = finiteNumber(calc.plan?.join_band_base_m)
  const baseMeters = planJoinBase !== null && planJoinBase > 0 ? planJoinBase : base
  const total = round2(base + extraMeters)
  const info: TiebackCalcInfo = {
    style: config.optionName,
    pieces,
    extraMeters,
    baseMeters,
    materialMode: mode,
    threshold: config.autoMaterialMinHeight,
  }
  const plan = calc.plan
    ? {
        ...calc.plan,
        meters: total,
        tieback_base_m: baseMeters,
        tieback_extra_m: extraMeters,
        tieback_material_mode: mode,
        tieback_style: config.optionName,
      }
    : calc.plan
  return {
    ...calc,
    fabric_meters: total,
    plan,
    tieback: info,
  }
}

export function tiebackAutoFeeRowId(lineId: string): string {
  return `${TIEBACK_FEE_ROW_PREFIX}${lineId}`
}

/** 自动加工费行（名称=风格、单位套、数量=开数或固定 1、单价=配置默认）；不启用 ⇒ null。 */
export function tiebackAutoFeeRow(
  line: Pick<OrderLineItem, 'id' | 'craft'>,
  config: TiebackAutoConfig | null,
): ProcessingFeeManualRow | null {
  if (!config || !config.autoFeeEnabled) return null
  const quantity = config.autoFeeCountMode === 'per_open' ? tiebackOpenCount(line) : 1
  return {
    id: tiebackAutoFeeRowId(line.id),
    name: config.optionName,
    unitPrice: config.autoFeeUnitPrice,
    unit: '套',
    quantity,
  }
}

export interface TiebackRowSyncPatch {
  processingFeeManualRows: ProcessingFeeManualRow[]
  autoFeeOptionKeys: string[]
  tiebackFeeRowDismissed?: boolean
}

/**
 * 订单行 × 租户目录 → 自动费行同步补丁；无需变更 ⇒ null。
 * 规则：按配置自动补行、按开数更新数量、风格切换改名称；商家改过的名称/单价保留；
 * 关闭自动费/取消绑带时移除；用户删过且未恢复时不再补回。
 */
export function syncTiebackAutoFeeRow(
  line: Pick<
    OrderLineItem,
    | 'id'
    | 'craft'
    | 'height'
    | 'processingFeeManualRows'
    | 'autoFeeOptionKeys'
    | 'tiebackFeeRowDismissed'
  >,
  optionCatalog: SpecialOptionGroup[] | null | undefined,
): TiebackRowSyncPatch | null {
  const config = selectedTiebackConfig(optionCatalog, line)
  const autoRow = tiebackAutoFeeRow(line, config)
  const autoId = tiebackAutoFeeRowId(line.id)
  const rows = line.processingFeeManualRows ?? []
  const existing = rows.find((row) => row.id === autoId)
  const manualSameName =
    autoRow !== null &&
    rows.some((row) => row.id !== autoId && row.name.trim() === autoRow.name)
  let nextRows = rows
  let dismissed = line.tiebackFeeRowDismissed
  let lineChanged = false

  if (!autoRow) {
    if (existing) {
      nextRows = rows.filter((row) => row.id !== autoId)
      lineChanged = true
    }
    if (dismissed) {
      dismissed = undefined
      lineChanged = true
    }
  } else if (existing) {
    const previousStyle = line.autoFeeOptionKeys?.[0]
    const nextName =
      previousStyle && previousStyle !== autoRow.name ? autoRow.name : existing.name
    const merged = {
      ...existing,
      name: nextName,
      unit: autoRow.unit,
      quantity: autoRow.quantity,
      unitPrice: existing.unitPrice ?? autoRow.unitPrice,
    }
    if (
      merged.name !== existing.name ||
      merged.unit !== existing.unit ||
      merged.quantity !== existing.quantity ||
      merged.unitPrice !== existing.unitPrice
    ) {
      nextRows = rows.map((row) => (row.id === autoId ? merged : row))
      lineChanged = true
    }
  } else if (!line.tiebackFeeRowDismissed && !manualSameName) {
    nextRows = [...rows, autoRow]
    lineChanged = true
  }

  const autoFeeOptionKeys = autoRow ? [autoRow.name] : []
  if (JSON.stringify(line.autoFeeOptionKeys ?? []) !== JSON.stringify(autoFeeOptionKeys)) {
    lineChanged = true
  }
  if (!lineChanged) return null
  return {
    processingFeeManualRows: nextRows,
    autoFeeOptionKeys,
    ...(dismissed === undefined
      ? { tiebackFeeRowDismissed: undefined }
      : { tiebackFeeRowDismissed: dismissed }),
  }
}

export interface TiebackSnapshot {
  style?: string
  pieces?: number
  extraMeters?: number
  baseMeters?: number
  materialMode?: string
  threshold?: number | null
}

/** 读落库快照（camelCase `processingInfo.tieback` 优先，兼容服务端快照 snake_case）。 */
export function readTiebackSnapshot(source: unknown): TiebackSnapshot | null {
  if (!source || typeof source !== 'object') return null
  const raw = source as Record<string, unknown>
  if (raw.processingInfo && typeof raw.processingInfo === 'object') {
    const nested = readTiebackSnapshot(raw.processingInfo)
    if (nested) return nested
  }
  const value = raw.tieback
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const snapshot: TiebackSnapshot = {
    style: typeof row.style === 'string' ? row.style : undefined,
    pieces: finiteNumber(row.pieces) ?? undefined,
    extraMeters: finiteNumber(row.extraMeters ?? row.extra_meters) ?? undefined,
    baseMeters: finiteNumber(row.baseMeters ?? row.base_meters) ?? undefined,
    materialMode: typeof row.materialMode === 'string' ? row.materialMode : undefined,
    threshold: finiteNumber(row.threshold),
  }
  return snapshot.style || snapshot.extraMeters !== undefined || snapshot.materialMode
    ? snapshot
    : null
}

/** 带模式后缀的绑带展示名（如 `新式绑带-加料`）；没有快照 ⇒ 原样。 */
export function tiebackDisplayName(name: string, source: unknown): string {
  const snapshot = readTiebackSnapshot(source)
  if (!snapshot?.style || !snapshot.materialMode || snapshot.style !== name) return name
  return `${name}-${snapshot.materialMode}`
}
