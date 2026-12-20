/**
 * 工人端「本部位生产信息」的展示口径（issue #10194）—— **旧 H5 报工屏迁移到 Taro**。
 *
 * <p>数据源只有一份：服务端扫码响应 `set_overview.positions[]`（`ProductionScanService` 通过
 * `PositionDetailFields` 补齐的同一组明细键）。本模块只做**标签 / 格式化**，不另查接口、不补算。</p>
 *
 * <p>🔴 迁移来源 = `frontend/bmini-app/report-h5/src/position-spec.mjs`
 * （原 `/w/` 报工屏；母单 #6901）。两份表必须同名同键：H5 侧仍是机台 / 旧静态页的展示面；
 * 本文件服务 Taro 报工页，二者由 `PositionDetailFieldsTest` 的跨端键集守卫一起钉住。</p>
 *
 * <p>缺值口径：整行不渲染（工人手机不摆「宽 —」）；纯空白串按缺值；真实 0 保留（不把「没填」与「0」混在一起）。</p>
 */

export const EMPTY = '—'

type PositionSpecFormat =
  | 'raw'
  | 'm'
  | 'number'
  | 'int'
  | 'bool'
  | 'list'
  | 'formula'
  | 'optionList'
  | 'selling_method'

interface PositionSpecKeyDef {
  key: string
  label: string
  unit?: string
  format?: PositionSpecFormat
}

/** 与 H5 `POSITION_SPEC_KEYS` 逐键同名（后端 `PositionDetailFields.DETAIL_KEYS` 的超集由守卫检查）。 */
export const POSITION_SPEC_KEYS: PositionSpecKeyDef[] = [
  // ── 组 1 商品身份 ──
  { key: 'product_name', label: '商品名称' },
  { key: 'product_code', label: '货号' },
  { key: 'color_name', label: '颜色' },
  { key: 'door_width', label: '门幅' },
  { key: 'selling_method', label: '售卖方式', format: 'selling_method' },
  { key: 'roll_count', label: '卷数', unit: '卷', format: 'int' },
  { key: 'unit', label: '数量单位' },
  // ── 组 2 规格尺寸 ──
  { key: 'width', label: '宽', unit: '米', format: 'm' },
  { key: 'height', label: '高', unit: '米', format: 'm' },
  // ── 组 3 加工信息 ──
  { key: 'fee_combination_items', label: '加工费组合', format: 'list' },
  // 帘种由报工主卡片的「帘种」行单独显示；这里登记只为键集覆盖，渲染时排除
  { key: 'curtain_type', label: '帘种' },
  { key: 'craft', label: '安装工艺' },
  { key: 'cutting_mode', label: '加工类型' },
  { key: 'open_count', label: '开数', format: 'int' },
  { key: 'is_shaped', label: '是否定型', format: 'bool' },
  { key: 'style', label: '款式' },
  { key: 'pleat_count', label: '总褶数', format: 'int' },
  { key: 'per_panel_pleats', label: '每片褶数', format: 'int' },
  { key: 'panels', label: '幅数', format: 'int' },
  { key: 'has_pattern', label: '是否对花', format: 'bool' },
  { key: 'pattern_repeat', label: '花距', format: 'number' },
  { key: 'special_options', label: '特殊选项', format: 'optionList' },
  // ── 组 4 算料 / 排料 ──
  { key: 'fabric_meters', label: '面料米数', unit: '米', format: 'm' },
  { key: 'processing_meters', label: '加工费米数', unit: '米', format: 'm' },
  { key: 'formula_text', label: '算料公式', format: 'formula' },
  // ── 组 5 派工 ──
  { key: 'batch_no', label: '批号' },
  { key: 'batch_meters', label: '指派米数', unit: '米', format: 'm' },
  { key: 'component_role', label: '组件' },
  // 部位备注由专门的位置承担；登记只为键集覆盖，不在此块重复
  { key: 'remark', label: '部位备注' },
]

const SCAN_BLOCK_EXCLUDED_KEYS = new Set(['remark', 'curtain_type'])

const SELLING_METHOD_LABELS: Record<string, string> = { bulk_cut: '散剪', full_roll: '整卷' }

const SPECIAL_OPTION_FAMILIES: Record<string, readonly [string, string]> = {
  余料带回: ['余料带回-布', '余料带回-纱'],
  绑带: ['布绑带', '纱绑带'],
}

function dataOr(value: unknown): string {
  if (value === null || value === undefined) return EMPTY
  const text = String(value).trim()
  return text === '' ? EMPTY : text
}

function formatSpecValue(value: unknown, format: PositionSpecFormat | undefined): string {
  if (value === null || value === undefined) return EMPTY
  if (format === 'bool') return value === true ? '是' : value === false ? '否' : EMPTY
  if (format === 'list') return nameList(value)
  if (format === 'optionList') return optionListValue(value)
  if (format === 'formula') return formulaName(dataOr(value))
  if (format === 'selling_method') {
    const raw = dataOr(value)
    return SELLING_METHOD_LABELS[raw] ?? raw
  }
  const text = typeof value === 'string' ? value.trim() : value
  if (text !== '' && Number.isFinite(Number(text))) {
    if (format === 'int') return String(Math.trunc(Number(text)))
    if (format === 'm') return Number(text).toFixed(3)
    if (format === 'number') return String(Number(text))
    return String(Number(text))
  }
  return dataOr(value)
}

function nameList(value: unknown): string {
  if (!Array.isArray(value)) return EMPTY
  const names = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item !== '')
  return names.length > 0 ? names.join('、') : EMPTY
}

function optionListValue(value: unknown): string {
  const raw = Array.isArray(value) ? value : [value]
  const names = raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => displayOptionName(item.trim()))
    .filter((item) => item !== '')
    .filter((item, index, all) => all.indexOf(item) === index)
  return names.length > 0 ? names.join('、') : EMPTY
}

function displayOptionName(name: string): string {
  for (const [base, variants] of Object.entries(SPECIAL_OPTION_FAMILIES)) {
    if (variants.includes(name)) return base
  }
  return name
}

function formulaName(text: string): string {
  if (text === EMPTY) return EMPTY
  const [head] = text.split(/[：:]/)
  const name = head.trim()
  return name === '' ? text : name
}

/** 报工屏数值去尾零（`3.000` → `3`）；H5 同款，不四舍五入、不改精度。 */
function trimTrailingZeros(text: string): string {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

export interface PositionSpecRow {
  key: string
  label: string
  text: string
}

/** 服务端下发的部位对象 → 「本部位生产信息」行（缺值整行不渲染）。 */
export function positionSpecRows(position: unknown): PositionSpecRow[] {
  if (position === null || typeof position !== 'object') return []
  const source = position as Record<string, unknown>
  const rows: PositionSpecRow[] = []
  for (const spec of POSITION_SPEC_KEYS) {
    if (SCAN_BLOCK_EXCLUDED_KEYS.has(spec.key)) continue
    const raw = spec.key === 'curtain_type'
      ? (source.curtain_type ?? source.position_kind)
      : source[spec.key]
    const shown = trimTrailingZeros(formatSpecValue(raw, spec.format))
    if (shown === EMPTY) continue
    rows.push({ key: spec.key, label: spec.label, text: `${shown}${spec.unit ?? ''}` })
  }
  return rows
}

interface SpecViewLike {
  position?: { order_item_id?: string | null } | null
  set_overview?: { positions?: unknown[] | null } | null
}

/** 当前扫码部位（`position.order_item_id`）的规格行；取不到 ⇒ 空数组（不编默认值）。 */
export function currentPositionSpecRows(view: SpecViewLike | null | undefined): PositionSpecRow[] {
  const itemId = view?.position?.order_item_id
  if (itemId === null || itemId === undefined || String(itemId).trim() === '') return []
  const positions = view?.set_overview?.positions
  if (!Array.isArray(positions)) return []
  const me = positions.find((position) =>
    position !== null && typeof position === 'object'
      && String((position as Record<string, unknown>).order_item_id ?? '') === String(itemId),
  )
  return me ? positionSpecRows(me) : []
}
