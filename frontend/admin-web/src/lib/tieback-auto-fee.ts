/**
 * 绑带自动加工费 / 自动用料（issue #10507）的**唯一前端取值与计算点**。
 *
 * 背景：两个独立的特殊选项「新式绑带 / 老式绑带」由生产设置维护自动费规则；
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
  /** 展示名（目录组 key，如「绑带」）；用于费用行名称/纸面口径。 */
  optionName: string
  /** 实际落库的 join key（布绑带/纱绑带/新式绑带…）；用于 autoFeeOptionKeys 精确匹配。 */
  optionKeys: string[]
  autoFeeEnabled: boolean
  autoFeeUnitPrice: number | null
  autoFeeCountMode: TiebackCountMode
  autoMaterialPerPiece: number | null
  autoMaterialMinHeight: number | null
  /** 用料米数的计料单位：per_open 按开数 / per_set 按套（一套 = 当前订单行，不乘开数） */
  autoMaterialCountMode: TiebackCountMode
  /** 通用算料规则类型（V280）：extra_material / join_band；缺省由旧字段推导。 */
  calcRuleType?: string | null
  /** 通用收费规则（V280）；缺省由旧 auto_fee_* 字段推导。 */
  feeRule?: {
    mode: string
    enabled: boolean
    countBasis: string
    unit: string
    price: number | null
  } | null
}

export interface TiebackCalcInfo {
  style: string
  pieces: number
  extraMeters: number
  baseMeters: number
  materialMode: typeof TIEBACK_MATERIAL_MODE_LEFT | typeof TIEBACK_MATERIAL_MODE_EXTRA
  threshold: number | null
  /** 自动规则算出的额外米数（操作员手改前），用于「恢复自动」 */
  autoExtraMeters?: number
  /** 是否由操作员手改了额外米数（issue #10510；随快照落库，改单可恢复） */
  extraOverridden?: boolean
  /** 是否由操作员手改了主布米数（issue #10516；随快照落库，改单可恢复） */
  baseOverridden?: boolean
}

export type TiebackCalcPlan = CraftCalcPlan & {
  /** 前端派生：引擎算出的接高布带自动另加米数（操作员手改前），用于「恢复自动」 */
  join_band_auto_extra_m?: number | null
  tieback_base_m?: number | null
  tieback_extra_m?: number | null
  tieback_material_mode?: string | null
  tieback_style?: string | null
}

export type TiebackCalcResult = CraftCalcResult & {
  tieback?: TiebackCalcInfo
  /** V280：每个有算料规则的选项一条快照（通用） */
  autoRules?: TiebackSnapshot[]
  plan?: TiebackCalcPlan | null
  /** 前端派生：主布未手改前的引擎基础 T，清空主布覆盖时恢复（issue #10520） */
  autoBaseMeters?: number | null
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

/** 绑带相关选项（绑带族 布/纱绑带 + 新式/老式绑带）：只有它们才有额外用料与窗高门槛设置。 */
const TIEBACK_OPTION_NAMES = ['布绑带', '纱绑带', '新式绑带', '老式绑带']

export function isTiebackOption(
  group: Pick<SpecialOptionGroup, 'key' | 'names' | 'exclusive_group'>,
): boolean {
  return (
    group.exclusive_group === '绑带' ||
    group.key === '绑带' ||
    group.names.some((name) => TIEBACK_OPTION_NAMES.includes(name))
  )
}

/** 该目录项是否配置了任何通用规则（V280：calc_rule / fee_rule 任一有效；兼容旧字段）。 */
function hasTiebackRule(group: SpecialOptionGroup): boolean {
  return (
    group.calc_rule != null ||
    group.fee_rule != null ||
    group.auto_fee_enabled === true ||
    (isTiebackOption(group) &&
      (finiteNumber(group.auto_material_per_piece) !== null ||
        finiteNumber(group.auto_material_min_height) !== null))
  )
}

function ruleOf(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null
}

/** 目录项 calc_rule → (perPiece, minHeight)；缺规则时回落旧 auto_material_* 字段。 */
function materialRuleOf(group: SpecialOptionGroup): {
  calcRuleType: string | null
  perPiece: number | null
  minHeight: number | null
  countMode: TiebackCountMode
} {
  const calcRule = ruleOf(group.calc_rule)
  if (calcRule) {
    const params = ruleOf(calcRule.params)
    const condition = ruleOf(params?.condition)
    return {
      calcRuleType: typeof calcRule.type === 'string' ? calcRule.type : null,
      perPiece: finiteNumber(params?.meters_per_unit),
      minHeight: finiteNumber(condition?.value),
      countMode: params?.basis === 'fixed_1' ? 'per_set' : 'per_open',
    }
  }
  // 旧 auto_material_* 只对绑带族生效（issue #10803：非绑带选项即使残留旧字段也不按绑带规则加料）
  return {
    calcRuleType: null,
    perPiece: isTiebackOption(group) ? finiteNumber(group.auto_material_per_piece) : null,
    minHeight: isTiebackOption(group) ? finiteNumber(group.auto_material_min_height) : null,
    countMode: 'per_open',
  }
}

/** 目录项 fee_rule → 收费配置；缺规则时回落旧 auto_fee_* 字段。 */
function feeRuleOf(group: SpecialOptionGroup): NonNullable<TiebackAutoConfig['feeRule']> | null {
  const feeRule = ruleOf(group.fee_rule)
  if (feeRule) {
    const mode = typeof feeRule.mode === 'string' ? feeRule.mode : 'manual_row'
    return {
      mode,
      enabled: feeRule.enabled !== false,
      countBasis:
        typeof feeRule.count_basis === 'string'
          ? feeRule.count_basis
          : mode === 'manual_row'
            ? 'fixed_1'
            : '',
      unit: typeof feeRule.unit === 'string' ? feeRule.unit : '套',
      price: finiteNumber(feeRule.price),
    }
  }
  if (group.auto_fee_enabled === true) {
    return {
      mode: 'manual_row',
      enabled: true,
      countBasis: group.auto_fee_count_mode === 'per_open' ? 'open_count' : 'fixed_1',
      unit: '套',
      price: finiteNumber(group.auto_fee_unit_price),
    }
  }
  return null
}

/** 选项名 → 当前租户配置；未配置自动规则 ⇒ null。 */
export function tiebackConfigOf(
  groups: SpecialOptionGroup[] | null | undefined,
  optionName: string,
): TiebackAutoConfig | null {
  const group = (groups ?? []).find((g) => g.names.includes(optionName))
  if (!group || !hasTiebackRule(group)) return null
  const unitPrice = finiteNumber(group.auto_fee_unit_price)
  const material = materialRuleOf(group)
  const feeRule = feeRuleOf(group)
  const perPiece = material.perPiece
  const minHeight = material.minHeight
  return {
    // 展示名统一取组 key（既有布/纱族 → 「绑带」）；落库键仍由行帘种派生，费用行名称跟随展示口径。
    optionName: group.key,
    optionKeys: [optionName],
    autoFeeEnabled: feeRule?.mode === 'manual_row' && feeRule.enabled,
    autoFeeUnitPrice: feeRule?.price ?? unitPrice,
    autoFeeCountMode: feeRule
      ? feeRule.countBasis === 'open_count'
        ? 'per_open'
        : 'per_set'
      : group.auto_fee_count_mode === 'per_open'
        ? 'per_open'
        : 'per_set',
    autoMaterialPerPiece: perPiece,
    autoMaterialMinHeight: minHeight,
    autoMaterialCountMode: material.countMode,
    calcRuleType: material.calcRuleType,
    feeRule,
  }
}

/** 当前行选中的第一个有自动规则的选项（旧调用兼容）。 */
export function selectedTiebackConfig(
  groups: SpecialOptionGroup[] | null | undefined,
  line: Pick<OrderLineItem, 'craft'>,
): TiebackAutoConfig | null {
  return selectedTiebackConfigs(groups, line)[0] ?? null
}

/** 当前行选中的**全部**有规则的选项（V280：多个选项可各自带规则，按勾选顺序）。 */
export function selectedTiebackConfigs(
  groups: SpecialOptionGroup[] | null | undefined,
  line: Pick<OrderLineItem, 'craft'>,
): TiebackAutoConfig[] {
  const out: TiebackAutoConfig[] = []
  const seen = new Set<string>()
  for (const name of line.craft.specialOptions ?? []) {
    const config = tiebackConfigOf(groups, name)
    if (!config || seen.has(config.optionName)) continue
    seen.add(config.optionName)
    out.push(config)
  }
  return out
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
  const pieces = config.autoMaterialCountMode === 'per_set' ? 1 : tiebackOpenCount(line)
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

export function tiebackAutoFeeRowId(lineId: string): string {
  return `${TIEBACK_FEE_ROW_PREFIX}${lineId}`
}

/** V280：第 N 个有自动费规则的选项的行 id（第 1 个沿用旧 id 兼容历史数据）。 */
export function optionAutoFeeRowId(lineId: string, index: number): string {
  return index === 0 ? tiebackAutoFeeRowId(lineId) : `auto-fee-${lineId}-${index}`
}

/** 自动加工费行（名称=选项展示名、单位/数量/单价取 fee_rule）；不启用 ⇒ null。 */
export function tiebackAutoFeeRow(
  line: Pick<OrderLineItem, 'id' | 'craft'>,
  config: TiebackAutoConfig | null,
): ProcessingFeeManualRow | null {
  if (!config) return null
  const feeRule = config.feeRule
  const manual =
    config.autoFeeEnabled &&
    (feeRule ? feeRule.mode === 'manual_row' && feeRule.enabled : true)
  if (!manual) return null
  const quantity = config.autoFeeCountMode === 'per_open' ? tiebackOpenCount(line) : 1
  return {
    id: tiebackAutoFeeRowId(line.id),
    name: config.optionName,
    unitPrice: feeRule?.price ?? config.autoFeeUnitPrice,
    unit: feeRule?.unit || '套',
    quantity,
  }
}

export interface TiebackRowSyncPatch {
  processingFeeManualRows: ProcessingFeeManualRow[]
  autoFeeOptionKeys: string[]
  /** V280：按选项展示名记录「删过自动行」；旧 tiebackFeeRowDismissed 仍兼容 */
  autoFeeRowsDismissed?: Record<string, boolean>
  tiebackFeeRowDismissed?: boolean
}

/**
 * 订单行 × 租户目录 → 自动费行同步补丁；无需变更 ⇒ null。
 * V280：所有带 fee_rule(mode=manual_row) 的选项各自一行；保留商家改过的名称/单价；
 * 取消选项/关闭自动费时移除；用户删过且未恢复时不再补回。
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
    | 'autoFeeRowsDismissed'
  >,
  optionCatalog: SpecialOptionGroup[] | null | undefined,
): TiebackRowSyncPatch | null {
  const configs = selectedTiebackConfigs(optionCatalog, line)
  const feeConfigs = configs.filter((config) =>
    config.feeRule
      ? config.feeRule.mode === 'manual_row' && config.feeRule.enabled
      : config.autoFeeEnabled,
  )
  const rows = line.processingFeeManualRows ?? []
  const legacyId = tiebackAutoFeeRowId(line.id)
  const autoIdPrefix = `auto-fee-${line.id}-`
  const isAutoId = (id: string) => id === legacyId || id.startsWith(autoIdPrefix)
  const desired = feeConfigs.map((config, index) => ({
    config,
    id: optionAutoFeeRowId(line.id, index),
    row: { ...tiebackAutoFeeRow(line, config)!, id: optionAutoFeeRowId(line.id, index) },
  }))
  const desiredIds = new Set(desired.map((item) => item.id))
  let nextRows = rows.filter((row) => !isAutoId(row.id) || desiredIds.has(row.id))
  let lineChanged = nextRows !== rows && nextRows.length !== rows.length

  const dismissedMap: Record<string, boolean> = { ...(line.autoFeeRowsDismissed ?? {}) }
  const legacyDismissedName =
    line.tiebackFeeRowDismissed && configs[0] ? configs[0].optionName : null
  let dismissedChanged = false
  if (configs.length === 0 && Object.keys(dismissedMap).length > 0) {
    for (const key of Object.keys(dismissedMap)) delete dismissedMap[key]
    dismissedChanged = true
  }

  for (const item of desired) {
    const existing = nextRows.find((row) => row.id === item.id)
    if (existing) {
      const merged = {
        ...existing,
        unit: item.row.unit,
        quantity: item.row.quantity,
        unitPrice: existing.unitPrice ?? item.row.unitPrice,
      }
      if (
        merged.unit !== existing.unit ||
        merged.quantity !== existing.quantity ||
        merged.unitPrice !== existing.unitPrice
      ) {
        nextRows = nextRows.map((row) => (row.id === item.id ? merged : row))
        lineChanged = true
      }
      continue
    }
    const manualSameName = nextRows.some(
      (row) => !isAutoId(row.id) && row.name.trim() === item.row.name,
    )
    const dismissed =
      Boolean(dismissedMap[item.config.optionName]) ||
      legacyDismissedName === item.config.optionName
    if (dismissed || manualSameName) continue
    nextRows = [...nextRows, item.row]
    lineChanged = true
  }

  const autoFeeOptionKeys = Array.from(
    new Set(feeConfigs.flatMap((config) => config.optionKeys)),
  )
  if (JSON.stringify(line.autoFeeOptionKeys ?? []) !== JSON.stringify(autoFeeOptionKeys)) {
    lineChanged = true
  }
  const mapChanged =
    JSON.stringify(line.autoFeeRowsDismissed ?? {}) !== JSON.stringify(dismissedMap)
  if (!lineChanged && !dismissedChanged && !mapChanged) return null
  const resetLegacy = line.tiebackFeeRowDismissed === true && configs.length === 0
  return {
    processingFeeManualRows: nextRows,
    autoFeeOptionKeys,
    autoFeeRowsDismissed: Object.keys(dismissedMap).length > 0 ? dismissedMap : undefined,
    ...(resetLegacy ? { tiebackFeeRowDismissed: undefined } : {}),
  }
}

export interface TiebackSnapshot {
  style?: string
  pieces?: number
  extraMeters?: number
  baseMeters?: number
  materialMode?: string
  threshold?: number | null
  autoExtraMeters?: number
  extraOverridden?: boolean
  baseOverridden?: boolean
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
    autoExtraMeters:
      finiteNumber(row.autoExtraMeters ?? row.auto_extra_meters) ?? undefined,
    extraOverridden: row.extraOverridden === true || row.extra_overridden === true,
    baseOverridden: row.baseOverridden === true || row.base_overridden === true,
  }
  return snapshot.style || snapshot.extraMeters !== undefined || snapshot.materialMode
    ? snapshot
    : null
}

/** 读通用规则快照数组（V280：`autoRules` 优先，兼容旧 `tieback` 单对象）。 */
export function readAutoRuleSnapshots(source: unknown): TiebackSnapshot[] {
  if (!source || typeof source !== 'object') return []
  const raw = source as Record<string, unknown>
  if (raw.processingInfo && typeof raw.processingInfo === 'object') {
    const nested = readAutoRuleSnapshots(raw.processingInfo)
    if (nested.length > 0) return nested
  }
  const list = raw.autoRules ?? raw.auto_rules
  if (Array.isArray(list)) {
    return list
      .map((entry) => readTiebackSnapshot({ tieback: entry }))
      .filter((entry): entry is TiebackSnapshot => entry !== null)
  }
  // V280 通用快照（加工单快照白名单只带 calcExtras）：从 calcExtras 里还原选项加料快照
  const extras = raw.calcExtras ?? raw.calc_extras
  if (Array.isArray(extras)) {
    const snapshots: TiebackSnapshot[] = []
    for (const item of extras) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const type = typeof row.type === 'string' ? row.type : ''
      if (type !== 'extra_material') continue
      const style =
        typeof row.label === 'string'
          ? row.label
          : typeof row.key === 'string'
            ? row.key
            : ''
      if (style === '') continue
      snapshots.push({
        style,
        pieces: finiteNumber(row.pieces) ?? undefined,
        extraMeters: finiteNumber(row.extra_meters ?? row.extraMeters) ?? undefined,
        baseMeters: finiteNumber(row.base_meters ?? row.baseMeters) ?? undefined,
        materialMode:
          typeof row.mode === 'string'
            ? row.mode
            : typeof row.materialMode === 'string'
              ? row.materialMode
              : undefined,
        threshold: finiteNumber(row.threshold),
        autoExtraMeters:
          finiteNumber(row.auto_extra_meters ?? row.autoExtraMeters) ?? undefined,
        extraOverridden: row.extraOverridden === true || row.extra_overridden === true,
        baseOverridden: row.baseOverridden === true || row.base_overridden === true,
      })
    }
    if (snapshots.length > 0) return snapshots
  }
  const legacy = readTiebackSnapshot(raw)
  return legacy ? [legacy] : []
}

/** 带模式后缀的选项展示名（如 `新式绑带-加料`）；没有快照 ⇒ 原样。 */
export function tiebackDisplayName(name: string, source: unknown): string {
  const snapshot = readAutoRuleSnapshots(source).find((entry) => entry.style === name)
  if (!snapshot?.style || !snapshot.materialMode) return name
  return `${name}-${snapshot.materialMode}`
}
