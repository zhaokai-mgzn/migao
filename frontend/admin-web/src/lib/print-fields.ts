/**
 * 打印字段自定义（issue #10475；issue #10488 预设；issue #10491 改为单一平衡默认）——
 * 在「打印预览 → 打印设置」里选择「这张单据印哪些字段」。
 *
 * 三段口径：
 * - **字段清单**（本文件）：每份单据可勾选的字段 = 表头信息 / 明细列 / 附加信息；
 * - **持久化**：租户级 JSON（`tenant_print_fields.config`，键 = quotation/sales/processing/fabric，值 = 字段 id 数组），
 *   读面 `GET /api/admin/print-fields`（order:view）、写面 `PUT`（system:manage）；
 * - **消费**：单据组件用 `usePrintFields(doc)` 取「本次要印的字段 id 集合」——未配置 / 坏值 / 读失败
 *   一律回落「省纸 + 关键信息」的平衡默认（保留安装位置 / 加工费 / 汇总等关键项，去掉水洗唛补充 /
 *   未采集字段说明等非关键附项；既有已保存的自定义配置不变）。
 *
 * 🔴 字段 id 是**稳定契约**（存进数据库）：只许新增，不许改名 / 复用；显示的 label 可随文案调整。
 */

export const PRINT_FIELD_DOCS = ['quotation', 'sales', 'processing', 'fabric'] as const
export type PrintFieldDoc = (typeof PRINT_FIELD_DOCS)[number]

export const PRINT_FIELD_DOC_LABELS: Record<PrintFieldDoc, string> = {
  quotation: '报价单',
  sales: '销售单',
  processing: '加工单',
  fabric: '面料单',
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

/** 各份单据共有的表头开关（id 同义；每份单据只列它实际出现的字段） */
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
  gapNote: { id: 'gapNote', label: '未采集字段说明', group: 'extra' },
} as const satisfies Record<string, PrintFieldDef>

const col = (id: string, label: string): PrintFieldDef => ({ id: `col.${id}`, label, group: 'column' })

/**
 * 面料单（布料单）字段集（issue #11051）：布料只有售卖方式（散剪/整卷）与基本信息，
 * 没有帘种 / 宽*高 / 工艺加工 / 安装位置 / 套序标题 —— 这些字段不再出现在面料单设置里。
 */
const FABRIC_FIELDS: PrintFieldDef[] = [
  HEADER.docNo,
  HEADER.processingNo,
  HEADER.date,
  HEADER.customer,
  HEADER.phone,
  HEADER.address,
  HEADER.installCommunity,
  HEADER.freight,
  HEADER.delivery,
  HEADER.creator,
  HEADER.remark,
  col('sellingMethod', '售卖方式'),
  col('spec', '门幅货号'),
  col('material', '用料项目'),
  col('meters', '用料数量'),
  col('batch', '批号'),
  col('remark', '备注'),
  EXTRA.gapNote,
]

/** 作业单两型（加工单 / 面料单）当前相同的默认字段集；两份各自拷贝，配置与后续调整互不串用 */
const WORK_ORDER_FIELDS: PrintFieldDef[] = [
  HEADER.docNo,
  HEADER.processingNo,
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
  col('size', '宽*高'),
  col('processing', '工艺加工'),
  col('spec', '门幅货号'),
  col('material', '用料项目'),
  col('meters', '用料数量'),
  col('batch', '批号'),
  col('remark', '备注'),
  EXTRA.setLabel,
  EXTRA.installRoom,
  EXTRA.gapNote,
]

/** 每份单据的可勾选字段（顺序 = 设置页显示顺序；**默认走平衡预选**，见 balancedFieldIds） */
export const PRINT_FIELD_SCHEMA: Record<PrintFieldDoc, PrintFieldDef[]> = {
  quotation: [
    HEADER.docNo,
    HEADER.date,
    HEADER.delivery,
    HEADER.customer,
    HEADER.phone,
    HEADER.address,
    HEADER.freight,
    HEADER.remark,
    HEADER.creator,
    col('sellingMethod', '售卖方式'),
    col('curtainType', '帘种'),
    col('size', '宽*高'),
    col('processing', '工艺加工'),
    col('spec', '门幅货号'),
    col('material', '用料项目'),
    col('meters', '用料数量'),
    col('unitPrice', '单价'),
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
    col('sellingMethod', '售卖方式'),
    col('curtainType', '帘种'),
    col('code', '货号'),
    col('color', '颜色'),
    col('doorWidth', '门幅'),
    col('batch', '批号'),
    col('size', '尺寸'),
    col('pleats', '褶法'),
    col('quantity', '数量'),
    col('unitPrice', '单价(元/米)'),
    col('amount', '金额'),
    EXTRA.installRoom,
    EXTRA.processing,
    EXTRA.processingFee,
    EXTRA.manualFee,
    EXTRA.wash,
    EXTRA.summary,
    EXTRA.footer,
  ],
  // 加工单不提供安装小区（issue #11008）；面料单保留。
  processing: WORK_ORDER_FIELDS.filter((f) => f.id !== HEADER.installCommunity.id),
  // 面料单按布料版式（issue #11051）：没有帘种 / 宽*高 / 工艺加工 / 安装位置 / 套序标题
  fabric: [...FABRIC_FIELDS],
}

/**
 * 默认「省纸 + 关键信息」平衡（issue #10491）：
 * 保留表头、明细列、安装位置、加工费 / 自定义加工费、金额汇总、页脚、收款码、套标题；
 * 去掉水洗唛补充（生产细节）与未采集字段说明（系统说明）。不是二选一，未配置时就走这一套。
 */
const BALANCED_EXCLUDED = new Set(['wash', 'gapNote'])

/** 已保存的字段配置（服务端 JSON）；缺键 / 空 ⇒ 该单据用平衡默认 */
export type PrintFieldsConfig = Partial<Record<PrintFieldDoc, string[]>>

export function allFieldIds(doc: PrintFieldDoc): string[] {
  return PRINT_FIELD_SCHEMA[doc].map((field) => field.id)
}

export function balancedFieldIds(doc: PrintFieldDoc): string[] {
  return PRINT_FIELD_SCHEMA[doc]
    .filter((field) => !BALANCED_EXCLUDED.has(field.id))
    .map((field) => field.id)
}

/** 已保存配置是否就是平衡默认（用于设置页显示「推荐平衡」还是「自定义」） */
export function isBalancedSelection(doc: PrintFieldDoc, saved?: string[] | null): boolean {
  if (!Array.isArray(saved)) return true
  const resolved = resolveFieldIds(doc, saved)
  const balanced = balancedFieldIds(doc)
  return balanced.length === resolved.size && balanced.every((id) => resolved.has(id))
}

/**
 * 归一：只保留已知字段 id（未知 / 重复丢弃）；**明细列**至少保留一列（全关会让表格没有列，
 * 等于把单据打成一堆附行）—— 没有列 id ⇒ 回落全部列。
 */
const QUOTATION_FIELD_ALIASES: Record<string, string | string[]> = {
  'col.code': 'col.spec',
  'col.color': 'col.spec',
  'col.doorWidth': 'col.spec',
  // issue #11064：旧「费用」列已拆为 用料项目 / 用料数量 / 单价 / 小计；旧配置四列一起放行
  'col.fee': ['col.material', 'col.meters', 'col.unitPrice', 'col.subtotal'],
}

const PROCESSING_FIELD_ALIASES: Record<string, string | string[]> = {
  'col.code': 'col.spec',
  'col.color': 'col.spec',
  'col.doorWidth': 'col.spec',
  'col.pleats': 'col.processing',
  // issue #11064：旧「用料」列已拆为 用料项目 / 用料数量；旧配置两列一起放行
  'col.quantity': ['col.material', 'col.meters'],
}

export function resolveFieldIds(doc: PrintFieldDoc, saved?: string[] | null): Set<string> {
  const schema = PRINT_FIELD_SCHEMA[doc]
  const known = new Set(schema.map((field) => field.id))
  const columnIds = schema.filter((field) => field.group === 'column').map((field) => field.id)
  if (!Array.isArray(saved)) return new Set(balancedFieldIds(doc))
  // issue #10903：报价单列合并后的旧字段 id 兼容（货号/颜色/门幅 → 规格货号；用料/单价 → 费用）
  const aliased = saved.flatMap((id) => {
    const alias =
      doc === 'quotation'
        ? QUOTATION_FIELD_ALIASES[id]
        : doc === 'processing' || doc === 'fabric'
          ? PROCESSING_FIELD_ALIASES[id]
          : undefined
    if (alias === undefined) return [id]
    return Array.isArray(alias) ? alias : [alias]
  })
  const picked = new Set(aliased.filter((id) => known.has(id)))
  const hasColumn = columnIds.some((id) => picked.has(id))
  if (!hasColumn) {
    for (const id of columnIds) picked.add(id)
  }
  return picked
}

/** 归一一份完整配置（写面用；只保留已知单据的已知字段，明细列至少一列） */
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
