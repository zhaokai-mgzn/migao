/**
 * 修改订单页（issue #10387）的**订单 → 下单表单行状态**回填。
 *
 * 下单页（`orders/new/page.tsx`）与修改订单页共用同一套表单；本文件只负责把
 * `Order`（已落库真值）翻译成表单的 `OrderLineItem[]`，让「复用创建订单界面」成立。
 *
 * 口径：
 * - 回填以订单行 `processingInfo` 为真值（颜色 / 门幅 / 加工项 / 特殊选项 / 加工费组合改价等），
 *   不按当前商品目录重新推导（目录可能已改价/改规格，历史单不能被改写）；
 * - 配布边明细行（`componentRole=配布边`）合并回同组主布行的配布边字段（下单页的一行 = 一套）；
 * - 已固化但当前叫不出名字的键原样留在 `persistedProcessingInfo`，保存时由
 *   `mergeProcessingInfoForEdit` 合并回去（未知键不丢）。
 */
import type { Order, OrderItem, ProcessingItem } from '@/types'
import type { OrderLineItem, OrderProductSku, ProductDetail, SaleForm } from '@/lib/order-create/types'
import { SALE_FORM_FABRIC, SALE_FORM_FINISHED } from '@/lib/order-create/types'
import { createEmptyLineItem } from '@/lib/order-create/calc'
import { craftItemKeyOf, type CraftSpecInput } from '@/lib/order-craft-fields'
import { parseDoorWidth } from '@/lib/craft-auto-features'
import { METERS_SOURCE_MANUAL } from '@/lib/craft-calc-request'
import { readAutoRuleSnapshots } from '@/lib/tieback-auto-fee'

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((entry) => (typeof entry === 'string' ? entry : '')).filter((entry) => entry.trim() !== '')
    : []
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** `processingInfo` 可能是对象或 JSON 字符串（历史/自定义查询路径）⇒ 两种都认 */
export function asProcessingInfo(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // 解析不了 ⇒ 当作没有（不猜）
    }
  }
  return {}
}

const EDGE_ROLE = '配布边'

function roleOf(info: Record<string, unknown>): string | undefined {
  return text(info.componentRole) ?? text(info.component_role)
}

function craftLineIdOf(info: Record<string, unknown>): string | undefined {
  return text(info.craftLineId) ?? text(info.craft_line_id)
}

/** 兼容旧订单（无 `saleForm`）：有加工项 = 成品帘；否则按布料处理 */
function saleFormOf(info: Record<string, unknown>): SaleForm {
  if (info.saleForm === SALE_FORM_FABRIC) return SALE_FORM_FABRIC
  if (info.saleForm === SALE_FORM_FINISHED) return SALE_FORM_FINISHED
  const rows = Array.isArray(info.processingItems) ? info.processingItems : []
  return rows.length > 0 ? SALE_FORM_FINISHED : SALE_FORM_FABRIC
}

function productFallback(item: OrderItem, info: Record<string, unknown>): ProductDetail {
  const skus: OrderProductSku[] = []
  const skuId = text(info.skuId) ?? text(info.sku_id)
  const skuCode = text(info.skuCode) ?? text(info.sku_code)
  const colorId = text(info.colorId) ?? text(info.color_id)
  const colorName = text(info.colorName) ?? text(info.color_name)
  const doorWidth = text(info.doorWidth) ?? text(info.door_width)
  if (skuId || skuCode || colorId || doorWidth) {
    skus.push({
      id: skuId ?? '',
      colorId: colorId ?? '',
      colorName,
      doorWidth,
      price: Number(item.unitPrice) || 0,
      skuCode,
    })
  }
  return {
    id: item.productId ?? '',
    name: item.productName ?? '',
    price: Number(item.unitPrice) || 0,
    skus,
  } as unknown as ProductDetail
}

function pickSku(
  skus: OrderProductSku[],
  info: Record<string, unknown>,
): OrderProductSku | null {
  const skuId = text(info.skuId) ?? text(info.sku_id)
  const skuCode = text(info.skuCode) ?? text(info.sku_code)
  const colorId = text(info.colorId) ?? text(info.color_id)
  const doorWidth = parseDoorWidth(text(info.doorWidth) ?? text(info.door_width))
  if (skuId) {
    const hit = skus.find((sku) => String(sku.id) === String(skuId))
    if (hit) return hit
  }
  if (skuCode) {
    const hit = skus.find((sku) => sku.skuCode === skuCode)
    if (hit) return hit
  }
  if (doorWidth !== null) {
    const hit = skus.find(
      (sku) =>
        parseDoorWidth(sku.doorWidth) === doorWidth && (!colorId || sku.colorId === colorId),
    )
    if (hit) return hit
  }
  if (colorId) {
    const hit = skus.find((sku) => sku.colorId === colorId)
    if (hit) return hit
  }
  return null
}

function processingExtrasAndSelection(
  info: Record<string, unknown>,
  catalog: ProcessingItem[],
): { extras: ProcessingItem[]; selected: Record<string, { selected: boolean; qty: number }> } {
  const extras: ProcessingItem[] = []
  const selected: Record<string, { selected: boolean; qty: number }> = {}
  const rows = Array.isArray(info.processingItems) ? info.processingItems : []
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const name = text(row.name)
    if (!name) continue
    const rowId = text(row.id)
    let catalogItem =
      (rowId ? catalog.find((entry) => entry.id === rowId) : undefined) ??
      catalog.find((entry) => craftItemKeyOf(entry.name) === craftItemKeyOf(name))
    if (!catalogItem) {
      // 自动特征（超高/超宽/倒幅）没有 id、不在目录里 —— 由算料判定重新推导，不当作手工加工项
      if (!rowId) continue
      catalogItem = {
        id: rowId,
        name,
        categoryId: '',
        unit: text(row.unit) ?? '米',
        status: 'active',
      }
      extras.push(catalogItem)
    }
    const qty = numOrNull(row.quantity)
    selected[catalogItem.id] = {
      selected: true,
      qty: qty !== null && qty > 0 ? qty : 1,
    }
  }
  return { extras, selected }
}

function buildLine(
  item: OrderItem,
  product: ProductDetail | undefined,
  catalog: ProcessingItem[],
  edge: OrderItem | undefined,
): OrderLineItem {
  const info = asProcessingInfo(item.processingInfo)
  const extra = item as OrderItem & {
    sellingMethod?: string
    installRoom?: string
  }
  const base = createEmptyLineItem(`order-item-${item.id}`)
  const fallback = product ?? productFallback(item, info)
  const skus = [...(fallback.skus ?? [])]
  let selectedSku = pickSku(skus, info)
  if (!selectedSku) {
    const skuId = text(info.skuId) ?? text(info.sku_id)
    const skuCode = text(info.skuCode) ?? text(info.sku_code)
    const doorWidth = text(info.doorWidth) ?? text(info.door_width)
    const colorId = text(info.colorId) ?? text(info.color_id)
    if (skuId || skuCode || doorWidth || colorId) {
      selectedSku = {
        id: skuId ?? '',
        colorId: colorId ?? '',
        colorName: text(info.colorName) ?? text(info.color_name),
        doorWidth,
        price: Number(item.unitPrice) || 0,
        skuCode,
      }
      skus.push(selectedSku)
    }
  }
  const colorId =
    selectedSku?.colorId || text(info.colorId) || text(info.color_id) || null
  const { extras, selected } = processingExtrasAndSelection(info, catalog)
  const baseCraft = base.craft
  const craft: CraftSpecInput = {
    ...baseCraft,
    cuttingMode: text(info.cuttingMode) ?? text(info.cutting_mode) ?? baseCraft.cuttingMode,
    openCount:
      numOrNull(info.openCount ?? info.open_count) ?? baseCraft.openCount,
    style: text(info.style) ?? baseCraft.style,
    hasPattern:
      typeof info.hasPattern === 'boolean'
        ? info.hasPattern
        : typeof info.has_pattern === 'boolean'
          ? info.has_pattern
          : baseCraft.hasPattern,
    patternRepeat: numOrNull(info.patternRepeat ?? info.pattern_repeat) ?? undefined,
    formula: text(info.formula) ?? undefined,
    craftTier: text(info.craftTier) ?? text(info.craft_tier) ?? undefined,
    specialOptions: stringArray(info.specialOptions ?? info.special_options),
  }
  const rawManualRows = Array.isArray(info.processingFeeManualRows)
    ? info.processingFeeManualRows
    : Array.isArray(info.processing_fee_manual_rows)
      ? info.processing_fee_manual_rows
      : []
  const manualRows = rawManualRows.flatMap((raw, index) => {
    if (!raw || typeof raw !== 'object') return []
    const row = raw as Record<string, unknown>
    return [
      {
        id: `manual-${item.id}-${index}`,
        name: text(row.name) ?? '',
        unitPrice: numOrNull(row.unitPrice ?? row.unit_price),
        unit: text(row.unit) ?? '米',
        quantity: numOrNull(row.quantity),
      },
    ]
  })
  const override = numOrNull(info.processingFeeOverride ?? info.processing_fee_override)
  const joinBandInfo = recordOf(info.joinBand ?? info.join_band)
  const autoRuleSnapshots = readAutoRuleSnapshots(info)
  const baseOverridden =
    joinBandInfo?.baseOverridden === true ||
    autoRuleSnapshots.some((snapshot) => snapshot.baseOverridden === true)
  const baseMeters = numOrNull(
    joinBandInfo?.baseMeters ?? autoRuleSnapshots.find((snapshot) => snapshot.baseMeters != null)?.baseMeters,
  )
  const productWithSkus: ProductDetail = { ...fallback, skus }
  return {
    ...base,
    product: productWithSkus,
    selectedColorId: colorId,
    selectedSku,
    skuAutoSelected: false,
    saleForm: saleFormOf(info),
    curtainBody: text(info.curtainType) === '纱帘' ? '纱帘' : '布帘',
    quantity: Number(item.quantity) || 0,
    unitPrice: Number(item.unitPrice) || 0,
    rollCount: numOrNull(item.rollCount),
    rollLengthM: numOrNull(item.rollLengthM),
    width: numOrNull(item.width),
    height: numOrNull(item.height),
    processingItems: [...catalog, ...extras],
    extraProcessingItems: extras,
    selectedProcessing: selected,
    craft,
    edgeMeters: edge ? numOrNull(edge.quantity) : null,
    edgeUnitPrice: edge ? numOrNull(edge.unitPrice) : null,
    processingFeeOverride: override !== null && override >= 0 ? override : null,
    processingFeeManualRows: manualRows,
    // 操作员手改过的额外用料（issue #10510）：只有显式标记过才回填覆盖值；
    // 未手改的历史单继续由引擎自动值重算，不把自动值误当成人工覆盖。
    extraMaterialOverrides: (() => {
      const overrides: Record<string, number | null> = {}
      if (joinBandInfo?.extraOverridden === true) {
        const value = numOrNull(joinBandInfo.extraMeters ?? joinBandInfo.extra_meters)
        if (value !== null) overrides.joinBand = value
      }
      for (const snapshot of autoRuleSnapshots) {
        if (snapshot.extraOverridden !== true || !snapshot.style) continue
        const value = numOrNull(snapshot.extraMeters)
        if (value !== null) overrides[`option:${snapshot.style}`] = value
      }
      return Object.keys(overrides).length > 0 ? overrides : undefined
    })(),
    // 操作员手改过的主布用料（issue #10516）：只有显式标记过才恢复；否则继续由算料引擎基础 T 重算。
    baseMaterialOverride: baseOverridden && baseMeters !== null ? baseMeters : null,
    installRoom: text(info.installRoom) ?? text(info.install_room) ?? text(extra.installRoom),
    remark: text(info.remark),
    metersSource: METERS_SOURCE_MANUAL,
    metersManualSignature: undefined,
    openCountTouched: numOrNull(info.openCount ?? info.open_count) !== null,
    cuttingModeTouched: text(info.cuttingMode ?? info.cutting_mode) !== undefined,
    craftItemTouched: true,
    shapedItemTouched: true,
    sellingMethod: text(extra.sellingMethod) ?? text(info.sellingMethod),
    persistedProductName: text(item.productName),
    persistedItemId: item.id,
    persistedEdgeItemId: edge?.id,
    persistedProcessingInfo: info,
    // 配方/用料由页面在 edit 模式下重新试算（不覆盖已回填的数量）
    calc: null,
    calcError: null,
  }
}

/** 把订单明细回填成下单表单的行状态（配布边合并回主布行） */
export function orderToEditLines(
  order: Order,
  products: Record<string, ProductDetail | undefined>,
  catalog: ProcessingItem[],
): OrderLineItem[] {
  const items = order.items ?? []
  const edges = items.filter((item) => roleOf(asProcessingInfo(item.processingInfo)) === EDGE_ROLE)
  const absorbedEdges = new Set<OrderItem>()
  const mainByKey = new Map<string, OrderItem>()
  for (const item of items) {
    if (roleOf(asProcessingInfo(item.processingInfo)) === EDGE_ROLE) continue
    mainByKey.set(item.id, item)
    const key = craftLineIdOf(asProcessingInfo(item.processingInfo))
    if (key) mainByKey.set(key, item)
  }
  const edgeByMain = new Map<string, OrderItem>()
  for (const edge of edges) {
    const key = craftLineIdOf(asProcessingInfo(edge.processingInfo))
    const main = key ? mainByKey.get(key) : undefined
    if (main && !edgeByMain.has(main.id)) {
      edgeByMain.set(main.id, edge)
      absorbedEdges.add(edge)
    }
  }
  const lines = items
    .filter(
      (item) =>
        roleOf(asProcessingInfo(item.processingInfo)) !== EDGE_ROLE || !absorbedEdges.has(item),
    )
    .map((item) =>
      buildLine(
        item,
        item.productId ? products[item.productId] : undefined,
        catalog,
        edgeByMain.get(item.id),
      ),
    )
  return lines
}

/**
 * 编辑保存时把「下单表单能表达的键」与「订单里原有但表单不认识的键」合并：
 * - 表单清空/改掉的键以表单为准（不会把旧值留下）；
 * - 算料输出在本次尚未重新试算（`hasFreshCalc=false`）时保留旧值，避免保存瞬间丢快照；
 * - `processingFee` / `processingFeeDetail` 永远由服务端重算，旧值一律丢弃。
 */
const ALWAYS_CLEARED_KEYS = [
  'processingItems', 'processing_items',
  'specialOptions', 'special_options',
  'installRoom', 'install_room',
  'remark',
  'processingFeeOverride', 'processing_fee_override',
  'processingFeeManualRows', 'processing_fee_manual_rows',
  'colorId', 'color_id', 'colorName', 'color_name',
  'skuId', 'sku_id', 'skuCode', 'sku_code',
  'doorWidth', 'door_width',
  'saleForm', 'componentRole', 'component_role',
  'craftLineId', 'craft_line_id', 'curtainType', 'curtain_type',
  'craft', 'cuttingMode', 'cutting_mode',
  'openCount', 'open_count', 'isShaped', 'is_shaped',
  'style', 'formula', 'craftTier', 'craft_tier',
  'hasPattern', 'has_pattern', 'patternRepeat', 'pattern_repeat',
  'processingMeters', 'processing_meters',
  'processingFee', 'processing_fee',
  'processingFeeDetail', 'processing_fee_detail',
  'sellingMethod',
]

const CALC_OUTPUT_KEYS = [
  'fabric_meters', 'pleat_count', 'per_panel_pleats', 'panels',
  'fullness', 'fullness_actual', 'formulaText', 'formula_text',
]

export function mergeProcessingInfoForEdit(
  original: Record<string, unknown> | undefined,
  built: Record<string, unknown> | undefined,
  hasFreshCalc: boolean,
): Record<string, unknown> | undefined {
  const merged: Record<string, unknown> = { ...(original ?? {}) }
  for (const key of ALWAYS_CLEARED_KEYS) delete merged[key]
  if (hasFreshCalc) for (const key of CALC_OUTPUT_KEYS) delete merged[key]
  for (const [key, value] of Object.entries(built ?? {})) {
    if (value === undefined) continue
    delete merged[key]
    merged[key] = value
  }
  return Object.keys(merged).length > 0 ? merged : undefined
}
