/**
 * 打印字段自定义（issue #10475；issue #10488 增加设置页预设）—— 企业设置里勾选「这张单据印哪些字段」。
 *
 * 三段口径：
 * - **字段清单**（本文件）：每份单据可勾选的字段 = 表头信息 / 明细列 / 附加信息；
 * - **持久化**：租户级 JSON（`tenant_print_fields.config`，键 = quotation/sales/processing，值 = 字段 id 数组），
 *   读面 `GET /api/admin/print-fields`（order:view）、写面 `PUT`（system:manage）；
 * - **消费**：单据组件用 `usePrintFields(doc)` 取「本次要印的字段 id 集合」——未配置 / 坏值 / 读失败
 *   一律回落「全部字段」（既有纸面行为不变，不静默少印字段）。
 *
 * 🔴 字段 id 是**稳定契约**（存进数据库）：只许新增，不许改名 / 复用；显示的 label 可随文案调整。
 */

export const PRINT_FIELD_DOCS = ['quotation', 'sales', 'processing'] as const
export type PrintFieldDoc = (typeof PRINT_FIELD_DOCS)[number]

export const PRINT_FIELD_DOC_LABELS: Record<PrintFieldDoc, string> = {
  quotation: '报价单',
  sales: '销售单',
  processing: '加工单 / 面料单',
}

export type PrintFieldGroup = 'header' | 'column' | 'extra'

export const PRINT_FIELD_GROUP_LABELS: Record<PrintFieldGroup, string> = {
  header: '表头信息',
  column: '明细列',
  extra: '附加信息',
}

export interface PrintFieldDef {
  id: string
  label: string
  group: PrintFieldGroup
}

/** 三份单据共有的表头开关（id 同义；每份单据只列它实际出现的字段） */
const HEADER = {
  docNo: { id: 'docNo', label: '单号', group: 'header' },
  processingNo: { id: 'processingNo', label: '加工单号', group: 'header' },
  date: { id: 'date', label: '订单日期', group: 'header' },
  customer: { id: 'customer', label: '客户', group: 'header' },
  phone: { id: 'phone', label: '电话', group: 'header' },
  address: { id: 'address', label: '地址', group: 'header' },
  installCommunity: { id: 'installCommunity', label: '安装小区', group: 'header' },
  freight: { id: 'freight', label: '货运', group: 'header' },
  delivery: { id: 'delivery', label: '交付日期', group: 'header' },
  creator: { id: 'creator', label: '制单人', group: 'header' },
  remark: { id: 'remark', label: '备注', group: 'header' },
} as const satisfies Record<string, PrintFieldDef>

const EXTRA = {
  installRoom: { id: 'installRoom', label: '安装位置', group: 'extra' },
  processing: { id: 'processing', label: '加工项 / 特殊选项', group: 'extra' },
  processingFee: { id: 'processingFee', label: '加工费行', group: 'extra' },
  manualFee: { id: 'manualFee', label: '自定义加工费行', group: 'extra' },
  wash: { id: 'wash', label: '水洗唛补充信息', group: 'extra' },
  summary: { id: 'summary', label: '金额汇总', group: 'extra' },
  footer: { id: 'footer', label: '页脚提示', group: 'extra' },
  paymentQr: { id: 'paymentQr', label: '收款码', group: 'extra' },
  setLabel: { id: 'setLabel', label: '套序标题（第N套/共M套）', group: 'extra' },
  craft: { id: 'craft', label: '加工方式 / 特殊选项', group: 'extra' },
  gapNote: { id: 'gapNote', label: '未采集字段说明', group: 'extra' },
} as const satisfies Record<string, PrintFieldDef>

const col = (id: string, label: string): PrintFieldDef => ({ id: `col.${id}`, label, group: 'column' })

/** 每份单据的可勾选字段（顺序 = 设置页显示顺序；**默认全选**） */
export const PRINT_FIELD_SCHEMA: Record<PrintFieldDoc, PrintFieldDef[]> = {
  quotation: [
    HEADER.docNo,
    HEADER.processingNo,
    HEADER.customer,
    HEADER.phone,
    HEADER.address,
    HEADER.installCommunity,
    HEADER.freight,
    HEADER.remark,
    col('curtainType', '帘种'),
    col('code', '货号'),
    col('color', '颜色'),
    col('doorWidth', '门幅'),
    col('size', '尺寸'),
    col('processing', '加工项'),
    col('pleats', '褶法'),
    col('meters', '用料(米)'),
    col('unitPrice', '单价(元/米)'),
    col('subtotal', '小计'),
    EXTRA.setLabel,
    EXTRA.paymentQr,
    EXTRA.installRoom,
    EXTRA.processingFee,
    EXTRA.manualFee,
    EXTRA.wash,
    EXTRA.summary,
    EXTRA.footer,
  ],
  sales: [
    HEADER.docNo,
    HEADER.processingNo,
    HEADER.date,
    HEADER.customer,
    HEADER.phone,
    HEADER.address,
    HEADER.installCommunity,
    HEADER.freight,
    col('curtainType', '帘种'),
    col('code', '货号'),
    col('color', '颜色'),
    col('doorWidth', '门幅'),
    col('size', '尺寸'),
    col('pleats', '褶法'),
    col('quantity', '数量'),
    col('unit', '单位'),
    col('unitPrice', '单价'),
    col('amount', '金额'),
    EXTRA.installRoom,
    EXTRA.processing,
    EXTRA.processingFee,
    EXTRA.manualFee,
    EXTRA.wash,
    EXTRA.summary,
    EXTRA.footer,
  ],
  processing: [
    HEADER.docNo,
    HEADER.date,
    HEADER.customer,
    HEADER.phone,
    HEADER.address,
    HEADER.installCommunity,
    HEADER.freight,
    HEADER.delivery,
    HEADER.creator,
    HEADER.remark,
    col('curtainType', '帘种'),
    col('code', '货号'),
    col('color', '颜色'),
    col('doorWidth', '门幅'),
    col('size', '尺寸'),
    col('processing', '加工项'),
    col('pleats', '褶法'),
    col('quantity', '用料'),
    col('batch', '批号'),
    col('remark', '备注'),
    EXTRA.setLabel,
    EXTRA.installRoom,
    EXTRA.craft,
    EXTRA.gapNote,
  ],
}

/** 设置页的两个预设（issue #10488）：普通商家只需在这两个里选，逐项勾选收进高级自定义 */
export type PrintFieldPreset = 'standard' | 'compact'
export type PrintFieldPresetOrCustom = PrintFieldPreset | 'custom'

export const PRINT_FIELD_PRESETS: PrintFieldPreset[] = ['standard', 'compact']

export const PRINT_FIELD_PRESET_LABELS: Record<PrintFieldPreset, string> = {
  standard: '标准版',
  compact: '精简版',
}

export const PRINT_FIELD_PRESET_DESCRIPTIONS: Record<PrintFieldPreset, string> = {
  standard: '字段齐全，单据信息更完整',
  compact: '少印附加信息，更省纸',
}

const COMPACT_KEEP_EXTRAS = new Set(['setLabel', 'paymentQr', 'processingFee', 'summary', 'footer'])

export function presetFieldIds(doc: PrintFieldDoc, preset: PrintFieldPreset): string[] {
  if (preset === 'standard') return allFieldIds(doc)
  return PRINT_FIELD_SCHEMA[doc]
    .filter((field) => field.group !== 'extra' || COMPACT_KEEP_EXTRAS.has(field.id))
    .map((field) => field.id)
}

/** 已保存配置对应哪个预设；都匹配不上 ⇒ custom（保留用户原来的逐项选择） */
export function presetOf(doc: PrintFieldDoc, saved?: string[] | null): PrintFieldPresetOrCustom {
  if (!Array.isArray(saved)) return 'standard'
  const resolved = resolveFieldIds(doc, saved)
  const same = (ids: string[]) =>
    ids.length === resolved.size && ids.every((id) => resolved.has(id))
  if (same(allFieldIds(doc))) return 'standard'
  if (same(presetFieldIds(doc, 'compact'))) return 'compact'
  return 'custom'
}

/** 已保存的字段配置（服务端 JSON）；缺键 / 空 ⇒ 该单据用默认全字段 */
export type PrintFieldsConfig = Partial<Record<PrintFieldDoc, string[]>>

export function allFieldIds(doc: PrintFieldDoc): string[] {
  return PRINT_FIELD_SCHEMA[doc].map((field) => field.id)
}

/**
 * 归一：只保留已知字段 id（未知 / 重复丢弃）；**明细列**至少保留一列（全关会让表格没有列，
 * 等于把单据打成一堆附行）—— 没有列 id ⇒ 回落全部列。
 */
export function resolveFieldIds(doc: PrintFieldDoc, saved?: string[] | null): Set<string> {
  const schema = PRINT_FIELD_SCHEMA[doc]
  const known = new Set(schema.map((field) => field.id))
  const columnIds = schema.filter((field) => field.group === 'column').map((field) => field.id)
  if (!Array.isArray(saved)) return new Set(known)
  const picked = new Set(saved.filter((id) => known.has(id)))
  const hasColumn = columnIds.some((id) => picked.has(id))
  if (!hasColumn) {
    for (const id of columnIds) picked.add(id)
  }
  return picked
}

/** 归一一份完整配置（写面用；只保留三份单据的已知字段，明细列至少一列） */
export function normalizePrintFieldsConfig(input: unknown): PrintFieldsConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const out: PrintFieldsConfig = {}
  for (const doc of PRINT_FIELD_DOCS) {
    const value = raw[doc]
    if (!Array.isArray(value)) continue
    const ids = value.filter((id): id is string => typeof id === 'string')
    out[doc] = [...resolveFieldIds(doc, ids)]
  }
  return out
}

/** 某字段本次是否上纸 */
export function hasPrintField(fields: ReadonlySet<string>, id: string): boolean {
  return fields.has(id)
}

/** 明细列：按 schema 顺序取本次上纸的列 id（保留组件既有的列序） */
export function pickedColumnIds(fields: ReadonlySet<string>, doc: PrintFieldDoc): string[] {
  return PRINT_FIELD_SCHEMA[doc]
    .filter((field) => field.group === 'column' && fields.has(field.id))
    .map((field) => field.id)
}
