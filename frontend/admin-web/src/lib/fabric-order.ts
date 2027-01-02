/**
 * 布料订单的**纸面取值口**（issue #11051）。
 *
 * 用户 2027-01-02 截图（亿家纺织面料单，订单 261231-0002 / JG-261231-002）+ 逐字：
 * 「面料单没有宽高，工艺，帘种，只有散剪和整卷，以及基本信息，你根据布料单的特征
 * 重新设计一下布料订单的报价单/面料单以及销售单」。
 *
 * 布料订单 = **整单商品行全部是布料行**（`processing_info.saleForm` 为布料，判据复用
 * `lib/sale-form.ts` 的 `isFabricSaleLine` —— 全仓唯一读点，不另写一份）。混合单（含成品帘行）
 * 沿用成品帘版式：一张表只有一套列头，硬塞两种行会把「宽*高 / 帘种」印到布料行上。
 *
 * 布料行**没有**：帘种 / 宽*高 / 工艺加工（加工项、加工费、特殊加工）/ 褶法 / 安装位置 /
 * 安装小区 / 水洗唛补充信息；**有**：售卖方式（散剪 / 整卷）、货号、颜色、门幅、用料/数量（米）、
 * 单价（元/米）、金额、批号、备注。
 */
import { displayEnum, ENUM_UNKNOWN_LABEL } from './enum-display'
import { isFabricSaleLine } from './sale-form'

/** 售卖方式机器值 → 中文（与后端 `SkuNotation.normalizeSellingMethod` 同一映射） */
const SELLING_METHOD_LABELS: Record<string, string> = {
  bulk_cut: '散剪',
  full_roll: '整卷',
}

interface FabricLineSource {
  /** 订单行字段（`order_items.selling_method`），历史单缺席时回落 `processingInfo.sellingMethod` */
  sellingMethod?: string | null
  rollCount?: number | null
  rollLengthM?: number | null
  quantity?: number | null
  processingInfo?: Record<string, unknown> | null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 整单商品行**全部**是布料行 ⇒ 布料订单（三张单据切布料版式）。
 * 空单 / 混合单（含成品帘行）⇒ false —— 沿用成品帘版式（不猜、不把两种行混排进同一套列头）。
 */
export function isFabricOrder(
  items: readonly { processingInfo?: unknown }[] | null | undefined
): boolean {
  if (!Array.isArray(items) || items.length === 0) return false
  return items.every((item) => isFabricSaleLine(item?.processingInfo))
}

/**
 * 本行的售卖方式（散剪 / 整卷）：**订单行字段优先**（`order_items.selling_method`），
 * 历史单该键缺席 ⇒ 回落 `processingInfo.sellingMethod`（与 `OrderItemList` 同一顺序）。
 * 缺值 ⇒ 空串（调用方按自己的缺值口径占位，不编默认值）；未登记值走 `displayEnum` 的人话兜底
 * （`其他`，**不回显机器值** —— 同 `lib/enum-display.ts` 的口径）。
 */
export function fabricSellingMethodOf(item: FabricLineSource): string {
  const info = (item.processingInfo ?? {}) as Record<string, unknown>
  const raw = text(item.sellingMethod) || text(info.sellingMethod)
  // 存量中文值先归一到机器键（与后端 SkuNotation.normalizeSellingMethod 同一映射），再走 displayEnum
  const key = raw === '散剪' ? 'bulk_cut' : raw === '整卷' ? 'full_roll' : raw
  return displayEnum(SELLING_METHOD_LABELS, key, ENUM_UNKNOWN_LABEL, '')
}

/**
 * 整卷补充文案（卷数 × 每卷米数）：只有**整卷**且卷数有值才给。
 * 卷长缺 ⇒ 只报卷数（不编米数）；缺卷数 / 非整卷 ⇒ 空串。
 */
export function fabricRollNote(item: FabricLineSource): string {
  if (fabricSellingMethodOf(item) !== '整卷') return ''
  const rollCount = finiteNumber(item.rollCount)
  if (rollCount === null || rollCount <= 0) return ''
  const rollLengthM = finiteNumber(item.rollLengthM)
  if (rollLengthM === null || rollLengthM <= 0) return `整卷 ${rollCount} 卷`
  return `整卷 ${rollCount} 卷 × ${rollLengthM} 米`
}

/**
 * 用料 / 数量文案：`40米`；整卷且卷数可报 ⇒ `140米（整卷 2 卷 × 70 米）`。
 * 数量缺值 ⇒ 空串（不编数）；单位缺省按「米」（布料按米计价）。
 */
export function fabricUsageText(item: FabricLineSource, unit?: string | null): string {
  const quantity = finiteNumber(item.quantity)
  if (quantity === null) return ''
  const unitText = text(unit) || '米'
  const note = fabricRollNote(item)
  return note === '' ? `${quantity}${unitText}` : `${quantity}${unitText}（${note}）`
}
