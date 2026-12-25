/**
 * 订单行「额外用料」的统一表达（issue #10510）。
 *
 * 口径：总用料永远派生 = 基础 T + Σ 各工艺额外用料；操作员只能改各自的额外用料，
 * 不能直接改总用料。接高布带 / 绑带是这套模型的前两个 kind；后续新增涉及额外用料的
 * 工艺，只需在 {@link EXTRA_MATERIAL_KINDS} 注册一项并补自动值来源，订单页与纸面复用同一套。
 *
 * ⚠️ 本模块不提交、不改订单金额；只产出「当前生效的额外用料条目 + 写回算料结果的快照」。
 */
import type { OrderLineItem } from './order-create/types'
import {
  TIEBACK_MATERIAL_MODE_EXTRA,
  TIEBACK_MATERIAL_MODE_LEFT,
  readTiebackSnapshot,
  tiebackMaterialOf,
  tiebackOpenCount,
  type TiebackAutoConfig,
  type TiebackCalcResult,
  type TiebackSnapshot,
} from './tieback-auto-fee'

export type ExtraMaterialKind = 'joinBand' | 'tieback'
export type ExtraMaterialMode = typeof TIEBACK_MATERIAL_MODE_LEFT | typeof TIEBACK_MATERIAL_MODE_EXTRA

export interface ExtraMaterialMeta {
  kind: ExtraMaterialKind
  label: string
  /** 该工艺的加工费行数量是否就等于额外用料米数（接高布带 true；绑带按套 false） */
  feeRowQuantityFollowsExtra: boolean
  /** 是否用 余料/加料 模式（绑带 true） */
  supportsMode: boolean
}

export const EXTRA_MATERIAL_KINDS: readonly ExtraMaterialMeta[] = [
  {
    kind: 'joinBand',
    label: '接高布带',
    feeRowQuantityFollowsExtra: true,
    supportsMode: false,
  },
  {
    kind: 'tieback',
    label: '绑带',
    feeRowQuantityFollowsExtra: false,
    supportsMode: true,
  },
]

export interface ExtraMaterialEntry {
  kind: ExtraMaterialKind
  label: string
  autoMeters: number
  /** 操作员手改值；null = 跟随自动 */
  overrideMeters: number | null
  effectiveMeters: number
  baseMeters: number
  mode?: ExtraMaterialMode
  feeRowQuantityFollowsExtra: boolean
  supportsMode: boolean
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

function metaOf(kind: ExtraMaterialKind): ExtraMaterialMeta {
  return EXTRA_MATERIAL_KINDS.find((meta) => meta.kind === kind) ?? EXTRA_MATERIAL_KINDS[0]
}

/** 操作员覆盖值：数字（含 0）才生效；null / undefined = 跟随自动。 */
export function extraMaterialOverrideOf(
  line: Pick<OrderLineItem, 'extraMaterialOverrides'>,
  kind: ExtraMaterialKind,
): number | null {
  const raw = line.extraMaterialOverrides?.[kind]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

/** 基础 T：接高布带 base 优先，其次绑带快照 base，最后才是算料米数。 */
export function extraMaterialBaseOf(
  calc: TiebackCalcResult | null,
  baseOverride?: number | null,
): number | null {
  const override = finiteNumber(baseOverride)
  if (override !== null && override > 0) return override
  if (!calc) return null
  const autoBase = finiteNumber(calc.autoBaseMeters)
  if (autoBase !== null && autoBase > 0) return autoBase
  const planBase = finiteNumber(calc.plan?.join_band_base_m)
  if (planBase !== null && planBase > 0) return planBase
  const tiebackBase = finiteNumber(readTiebackSnapshot(calc)?.baseMeters)
  if (tiebackBase !== null && tiebackBase > 0) return tiebackBase
  return finiteNumber(calc.fabric_meters)
}

function joinBandEntry(
  calc: TiebackCalcResult,
  line: Pick<OrderLineItem, 'extraMaterialOverrides'>,
  baseMeters: number,
): ExtraMaterialEntry | null {
  const plan = calc.plan
  const joinBase = finiteNumber(plan?.join_band_base_m)
  const joinPieces = finiteNumber(plan?.join_band_pieces)
  const active = (joinBase !== null && joinBase > 0) || (joinPieces !== null && joinPieces > 0)
  if (!active) return null
  const autoMeters =
    finiteNumber(plan?.join_band_auto_extra_m) ??
    finiteNumber(plan?.join_band_extra_m) ??
    0
  const overrideMeters = extraMaterialOverrideOf(line, 'joinBand')
  const meta = metaOf('joinBand')
  return {
    kind: 'joinBand',
    label: meta.label,
    autoMeters,
    overrideMeters,
    effectiveMeters: overrideMeters ?? autoMeters,
    baseMeters,
    feeRowQuantityFollowsExtra: meta.feeRowQuantityFollowsExtra,
    supportsMode: meta.supportsMode,
  }
}

function tiebackEntry(
  calc: TiebackCalcResult,
  line: Pick<OrderLineItem, 'height' | 'craft' | 'extraMaterialOverrides'>,
  config: TiebackAutoConfig | null,
  baseMeters: number,
): ExtraMaterialEntry | null {
  const existing: TiebackSnapshot | null = readTiebackSnapshot(calc)
  const styleSelected = existing?.style
    ? (line.craft.specialOptions ?? []).includes(existing.style)
    : false
  const active = Boolean(config) || (Boolean(existing) && styleSelected)
  if (!active) return null
  const autoMeters = config
    ? tiebackMaterialOf(line, config).extraMeters
    : (finiteNumber(existing?.autoExtraMeters) ??
      finiteNumber(existing?.extraMeters) ??
      0)
  const overrideMeters = extraMaterialOverrideOf(line, 'tieback')
  const effectiveMeters = overrideMeters ?? autoMeters
  const meta = metaOf('tieback')
  return {
    kind: 'tieback',
    label: meta.label,
    autoMeters,
    overrideMeters,
    effectiveMeters,
    baseMeters,
    mode: effectiveMeters > 0 ? TIEBACK_MATERIAL_MODE_EXTRA : TIEBACK_MATERIAL_MODE_LEFT,
    feeRowQuantityFollowsExtra: meta.feeRowQuantityFollowsExtra,
    supportsMode: meta.supportsMode,
  }
}

/** 当前行生效的全部额外用料条目（按注册顺序）。 */
export function extraMaterialEntries(
  calc: TiebackCalcResult | null,
  line: Pick<OrderLineItem, 'height' | 'craft' | 'extraMaterialOverrides' | 'baseMaterialOverride'>,
  config: TiebackAutoConfig | null = null,
): ExtraMaterialEntry[] {
  if (!calc) return []
  const baseMeters = extraMaterialBaseOf(calc, line.baseMaterialOverride)
  if (baseMeters === null || baseMeters <= 0) return []
  const entries: ExtraMaterialEntry[] = []
  const join = joinBandEntry(calc, line, baseMeters)
  if (join) entries.push(join)
  const tieback = tiebackEntry(calc, line, config, baseMeters)
  if (tieback) entries.push(tieback)
  return entries
}

/**
 * 把额外用料（自动值 + 操作员覆盖）写回算料结果：
 * `fabric_meters = 基础 T + Σ 生效额外用料`；`processing_meters` 仍由基础 T 承担。
 * 自动值保存在 `join_band_auto_extra_m` / `tieback.autoExtraMeters`，清空覆盖即恢复自动。
 */
export function applyExtraMaterialsToCalc(
  calc: TiebackCalcResult | null,
  line: Pick<OrderLineItem, 'height' | 'craft' | 'extraMaterialOverrides' | 'baseMaterialOverride'>,
  config: TiebackAutoConfig | null,
): TiebackCalcResult | null {
  if (!calc) return calc
  const entries = extraMaterialEntries(calc, line, config)
  const existingTieback = readTiebackSnapshot(calc)
  const baseMeters = extraMaterialBaseOf(calc, line.baseMaterialOverride)
  const autoBaseMeters = finiteNumber(calc.autoBaseMeters) ?? extraMaterialBaseOf(calc, null)

  if (entries.length === 0) {
    if (!calc.tieback) return calc
    const base = baseMeters ?? finiteNumber(calc.fabric_meters)
    if (base === null) return calc
    const next: TiebackCalcResult = {
      ...calc,
      fabric_meters: base,
      plan: calc.plan ? { ...calc.plan, meters: base } : calc.plan,
    }
    delete next.tieback
    return next
  }

  if (baseMeters === null || baseMeters <= 0) return calc
  const total = round3(
    baseMeters + entries.reduce((sum, entry) => sum + entry.effectiveMeters, 0),
  )
  const join = entries.find((entry) => entry.kind === 'joinBand')
  const tieback = entries.find((entry) => entry.kind === 'tieback')
  const style = config?.optionName ?? existingTieback?.style ?? ''
  const tiebackInfo =
    tieback !== undefined
      ? {
          style,
          pieces: config ? tiebackOpenCount(line) : (existingTieback?.pieces ?? 1),
          extraMeters: tieback.effectiveMeters,
          baseMeters,
          materialMode: tieback.mode ?? TIEBACK_MATERIAL_MODE_LEFT,
          threshold:
            config?.autoMaterialMinHeight ?? existingTieback?.threshold ?? null,
          autoExtraMeters: tieback.autoMeters,
          extraOverridden: tieback.overrideMeters !== null,
          baseOverridden: line.baseMaterialOverride != null,
        }
      : undefined
  const nextPlan = calc.plan
    ? {
        ...calc.plan,
        meters: total,
        ...(join
          ? {
              join_band_base_m: baseMeters,
              join_band_auto_extra_m: join.autoMeters,
              join_band_extra_m: join.effectiveMeters,
            }
          : {}),
        ...(tiebackInfo
          ? {
              tieback_base_m: baseMeters,
              tieback_extra_m: tiebackInfo.extraMeters,
              tieback_material_mode: tiebackInfo.materialMode,
              tieback_style: style || null,
            }
          : {}),
      }
    : calc.plan
  const next: TiebackCalcResult = {
    ...calc,
    autoBaseMeters: calc.autoBaseMeters ?? autoBaseMeters,
    fabric_meters: total,
    plan: nextPlan,
  }
  if (tiebackInfo) next.tieback = tiebackInfo
  else delete next.tieback
  return next
}

/** 兼容旧调用名（#10507）；新代码请用 {@link applyExtraMaterialsToCalc}。 */
export const applyTiebackToCalc = applyExtraMaterialsToCalc
