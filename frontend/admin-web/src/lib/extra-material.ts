/**
 * 订单行「额外用料」的统一表达（issue #10510 / V280 通用算料规则）。
 *
 * 口径：总用料永远派生 = 基础米数 T + Σ 各规则额外用料；操作员只能改各自的额外用料，
 * 不能直接改总用料。V280 起额外用料来自算料引擎的 `calc_extras`（规则求值的唯一实现），
 * 本模块只负责：读取引擎逐项结果 → 叠加操作员手改 → 写回通用快照。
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
  type TiebackCalcInfo,
  type TiebackCalcResult,
  type TiebackSnapshot,
} from './tieback-auto-fee'

/** 额外用料条目的 key：接高布带 = joinBand；特殊选项 = option:<选项展示名>。 */
export type ExtraMaterialKind = string
export type ExtraMaterialMode = typeof TIEBACK_MATERIAL_MODE_LEFT | typeof TIEBACK_MATERIAL_MODE_EXTRA

export interface ExtraMaterialMeta {
  kind: string
  label: string
  /** 该规则的加工费行数量是否就等于额外米数（join_band true；按量加料 false） */
  feeRowQuantityFollowsExtra: boolean
  /** 是否用 余料/加料 模式（按量加料 true） */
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
    kind: 'option',
    label: '选项加料',
    feeRowQuantityFollowsExtra: false,
    supportsMode: true,
  },
]

export interface ExtraMaterialEntry {
  /** 覆盖值 key（joinBand / option:<label>） */
  kind: string
  /** 展示名（选项展示名 / 接高布带） */
  label: string
  /** 规则类型（join_band / extra_material）；旧快照推导时为空 */
  type?: string
  autoMeters: number
  /** 操作员手改值；null = 跟随自动 */
  overrideMeters: number | null
  effectiveMeters: number
  baseMeters: number
  mode?: ExtraMaterialMode
  pieces?: number
  threshold?: number | null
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

export function optionExtraKind(label: string): string {
  return `option:${label}`
}

function configList(
  config?: TiebackAutoConfig | TiebackAutoConfig[] | null,
): TiebackAutoConfig[] {
  if (!config) return []
  return Array.isArray(config) ? config : [config]
}

/** 操作员覆盖值：数字（含 0）才生效；null / undefined = 跟随自动。 */
export function extraMaterialOverrideOf(
  line: Pick<OrderLineItem, 'extraMaterialOverrides'>,
  kind: string,
): number | null {
  const overrides = line.extraMaterialOverrides ?? {}
  const exact = overrides[kind]
  if (typeof exact === 'number' && Number.isFinite(exact)) return exact
  // 兼容旧数据：旧「绑带」通配 key
  if (kind.startsWith('option:') && !Object.prototype.hasOwnProperty.call(overrides, kind)) {
    const legacy = overrides.tieback
    if (typeof legacy === 'number' && Number.isFinite(legacy)) return legacy
  }
  return null
}

/** 基础 T：手改覆盖 > 引擎基础米数 > 接高布带/旧快照基础米数 > 算料米数。 */
export function extraMaterialBaseOf(
  calc: TiebackCalcResult | null,
  baseOverride?: number | null,
): number | null {
  const override = finiteNumber(baseOverride)
  if (override !== null && override > 0) return override
  if (!calc) return null
  const autoBase = finiteNumber(calc.autoBaseMeters)
  if (autoBase !== null && autoBase > 0) return autoBase
  const engineBase = finiteNumber((calc as { base_meters?: unknown }).base_meters)
  if (engineBase !== null && engineBase > 0) return engineBase
  const planBase = finiteNumber(calc.plan?.join_band_base_m)
  if (planBase !== null && planBase > 0) return planBase
  const snapshotBase = finiteNumber(readTiebackSnapshot(calc)?.baseMeters)
  if (snapshotBase !== null && snapshotBase > 0) return snapshotBase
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
  return {
    kind: 'joinBand',
    label: '接高布带',
    type: 'join_band',
    autoMeters,
    overrideMeters,
    effectiveMeters: overrideMeters ?? autoMeters,
    baseMeters,
    pieces: joinPieces ?? undefined,
    feeRowQuantityFollowsExtra: true,
    supportsMode: false,
  }
}

function legacyOptionEntry(
  calc: TiebackCalcResult,
  line: Pick<OrderLineItem, 'height' | 'craft' | 'extraMaterialOverrides'>,
  configs: TiebackAutoConfig[],
  baseMeters: number,
): ExtraMaterialEntry | null {
  const existing: TiebackSnapshot | null = readTiebackSnapshot(calc)
  const config = configs[0] ?? null
  const styleSelected = existing?.style
    ? (line.craft.specialOptions ?? []).includes(existing.style)
    : false
  const active = Boolean(config) || (Boolean(existing) && styleSelected)
  if (!active) return null
  const material = config ? tiebackMaterialOf(line, config) : null
  const autoMeters = material
    ? material.extraMeters
    : (finiteNumber(existing?.autoExtraMeters) ?? finiteNumber(existing?.extraMeters) ?? 0)
  const label = config?.optionName ?? existing?.style ?? '选项'
  const kind = optionExtraKind(label)
  const overrideMeters = extraMaterialOverrideOf(line, kind)
  const effectiveMeters = overrideMeters ?? autoMeters
  return {
    kind,
    label,
    type: 'extra_material',
    autoMeters,
    overrideMeters,
    effectiveMeters,
    baseMeters,
    mode: effectiveMeters > 0 ? TIEBACK_MATERIAL_MODE_EXTRA : TIEBACK_MATERIAL_MODE_LEFT,
    pieces: material ? material.pieces : (existing?.pieces ?? 1),
    threshold: config?.autoMaterialMinHeight ?? existing?.threshold ?? null,
    feeRowQuantityFollowsExtra: false,
    supportsMode: true,
  }
}

function engineEntries(
  calc: TiebackCalcResult,
  line: Pick<OrderLineItem, 'extraMaterialOverrides'>,
  baseMeters: number,
): ExtraMaterialEntry[] {
  const raw = (calc as { calc_extras?: unknown }).calc_extras
  if (!Array.isArray(raw)) return []
  const out: ExtraMaterialEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const type = typeof row.type === 'string' ? row.type : ''
    const label =
      typeof row.label === 'string' && row.label.trim() !== ''
        ? row.label.trim()
        : typeof row.key === 'string'
          ? row.key
          : ''
    if (label === '') continue
    const autoMeters =
      finiteNumber(row.auto_extra_meters) ?? finiteNumber(row.extra_meters) ?? 0
    if (type === 'join_band') {
      const kind = 'joinBand'
      const overrideMeters = extraMaterialOverrideOf(line, kind)
      out.push({
        kind,
        label: '接高布带',
        type,
        autoMeters,
        overrideMeters,
        effectiveMeters: overrideMeters ?? autoMeters,
        baseMeters,
        pieces: finiteNumber(row.pieces) ?? undefined,
        threshold: finiteNumber(row.threshold),
        feeRowQuantityFollowsExtra: true,
        supportsMode: false,
      })
      continue
    }
    const kind = optionExtraKind(label)
    const overrideMeters = extraMaterialOverrideOf(line, kind)
    const effectiveMeters = overrideMeters ?? autoMeters
    out.push({
      kind,
      label,
      type: type || 'extra_material',
      autoMeters,
      overrideMeters,
      effectiveMeters,
      baseMeters,
      mode:
        typeof row.mode === 'string'
          ? (row.mode as ExtraMaterialMode)
          : effectiveMeters > 0
            ? TIEBACK_MATERIAL_MODE_EXTRA
            : TIEBACK_MATERIAL_MODE_LEFT,
      pieces: finiteNumber(row.pieces) ?? undefined,
      threshold: finiteNumber(row.threshold),
      feeRowQuantityFollowsExtra: false,
      supportsMode: true,
    })
  }
  return out
}

/** 当前行生效的全部额外用料条目（引擎 calc_extras 优先，旧快照回落）。 */
export function extraMaterialEntries(
  calc: TiebackCalcResult | null,
  line: Pick<
    OrderLineItem,
    'height' | 'craft' | 'extraMaterialOverrides' | 'baseMaterialOverride'
  >,
  config: TiebackAutoConfig | TiebackAutoConfig[] | null = null,
): ExtraMaterialEntry[] {
  if (!calc) return []
  const baseMeters = extraMaterialBaseOf(calc, line.baseMaterialOverride)
  if (baseMeters === null || baseMeters <= 0) return []
  const configs = configList(config)
  const engine = engineEntries(calc, line, baseMeters)
  if (engine.length > 0) return engine
  const entries: ExtraMaterialEntry[] = []
  const join = joinBandEntry(calc, line, baseMeters)
  if (join) entries.push(join)
  const option = legacyOptionEntry(calc, line, configs, baseMeters)
  if (option) entries.push(option)
  return entries
}

/**
 * 把额外用料（自动值 + 操作员覆盖）写回算料结果：
 * `fabric_meters = 基础 T + Σ 生效额外用料`；`processing_meters` 仍由基础 T 承担。
 */
export function applyExtraMaterialsToCalc(
  calc: TiebackCalcResult | null,
  line: Pick<
    OrderLineItem,
    'height' | 'craft' | 'extraMaterialOverrides' | 'baseMaterialOverride'
  >,
  config: TiebackAutoConfig | TiebackAutoConfig[] | null = null,
): TiebackCalcResult | null {
  if (!calc) return calc
  const entries = extraMaterialEntries(calc, line, config)
  const baseMeters = extraMaterialBaseOf(calc, line.baseMaterialOverride)
  const autoBaseMeters =
    finiteNumber(calc.autoBaseMeters) ?? extraMaterialBaseOf(calc, null)
  const hasEngineExtras = Array.isArray((calc as { calc_extras?: unknown }).calc_extras)

  if (entries.length === 0) {
    if (!calc.tieback && !calc.autoRules) return calc
    const base = baseMeters ?? finiteNumber(calc.fabric_meters)
    if (base === null) return calc
    const next: TiebackCalcResult = {
      ...calc,
      base_meters: base,
      fabric_meters: base,
      plan: calc.plan ? { ...calc.plan, meters: base } : calc.plan,
    }
    delete next.tieback
    delete next.autoRules
    return next
  }

  if (baseMeters === null || baseMeters <= 0) return calc
  const hasOverride =
    line.baseMaterialOverride != null || entries.some((entry) => entry.overrideMeters !== null)
  const computed = round3(
    baseMeters + entries.reduce((sum, entry) => sum + entry.effectiveMeters, 0),
  )
  // 引擎已把所有规则求完且没有手改 ⇒ 直接用引擎总米数（含统一进位口径）
  const engineTotal = finiteNumber(calc.fabric_meters)
  const total = hasEngineExtras && !hasOverride && engineTotal !== null ? engineTotal : computed

  const join = entries.find((entry) => entry.kind === 'joinBand')
  const optionEntries = entries.filter((entry) => entry.kind !== 'joinBand')
  const optionSnapshots: TiebackSnapshot[] = optionEntries.map((entry) => ({
    style: entry.label,
    pieces: entry.pieces ?? tiebackOpenCount(line),
    extraMeters: entry.effectiveMeters,
    baseMeters,
    materialMode:
      entry.mode ??
      (entry.effectiveMeters > 0 ? TIEBACK_MATERIAL_MODE_EXTRA : TIEBACK_MATERIAL_MODE_LEFT),
    threshold: entry.threshold ?? null,
    autoExtraMeters: entry.autoMeters,
    extraOverridden: entry.overrideMeters !== null,
    baseOverridden: line.baseMaterialOverride != null,
  }))
  const nextPlan = calc.plan
    ? {
        ...calc.plan,
        meters: total,
        ...(join
          ? {
              join_band_base_m: baseMeters,
              join_band_auto_extra_m: join.autoMeters,
              join_band_extra_m: join.effectiveMeters,
              join_band_pieces: join.pieces ?? calc.plan.join_band_pieces,
            }
          : {}),
      }
    : calc.plan
  const next: TiebackCalcResult = {
    ...calc,
    autoBaseMeters: calc.autoBaseMeters ?? autoBaseMeters,
    base_meters: baseMeters,
    fabric_meters: total,
    plan: nextPlan,
    autoRules: optionSnapshots,
  }
  if (optionSnapshots.length > 0) next.tieback = optionSnapshots[0] as TiebackCalcInfo
  else delete next.tieback
  return next
}

/** 兼容旧调用名（#10507）。 */
export const applyTiebackToCalc = applyExtraMaterialsToCalc
