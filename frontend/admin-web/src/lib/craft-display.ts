/**
 * 工艺规格（craft spec）展示映射 —— **单一真值定义**，多处渲染共用（设计文档 §4.9）。
 *
 * 用户原话（issue #4355）：「这些信息需要在报价单和订单中展示，未来加工单去生产也需要。」
 * §4.9 的一致性硬约束：三处**同一份定义**，不得各写一份推导 ⇒ 本文件就是那份定义：
 *   ① 报价单（C 端 QuotationCard）   ← 渲染 `curtain_calc` 输出（snake_case）
 *   ② 订单（admin-web 详情/明细行）   ← 渲染 `order_items.processing_info`（camelCase）
 *   ③ 加工单（区块/打印/复制全部）     ← 渲染 `items_snapshot`（与 ② 同键名）
 *
 * ⚠️ **本文件在 mini-app / bmini-app / admin-web 三端逐字同源**：三端是独立 npm 工程、
 * 无共享包（与 QuotationCard 等既有跨端重复文件同一处置）。**改一处必须同步另外两处**，
 * 否则就回到「各写一份推导」——那正是 §4.9 要禁止的形态。
 *
 * 两条硬约束（§4.9）：
 * 1. **缺值不渲染**：键缺席 / `null` / 空串 / 非有限数 / 空数组 ⇒ 该行**不出现**；
 *    **绝不**渲染 `undefined` / `null` / `NaN`，也**不补默认值**（存量单没有工艺键 = 未携带，不是错值）。
 * 2. **只做展示**：本文件不推导金额、不加价 —— 拼色/定型/特殊选项加价待客户裁定（issue #4341）。
 *
 * 键名口径（§4.5）：订单/快照层 = camelCase，算料输出（`curtain_calc`）= snake_case。
 * ⇒ 每个字段同时登记两种键名（同一真值的两种载体，**不是**两套定义）。
 */

/** 一行工艺规格（标签 + 已格式化的展示值） */
export interface CraftSpecRow {
  /** 展示标签（§4.9 表左列） */
  label: string
  /** 已格式化的展示值（只由真值渲染，不编默认值） */
  value: string
}

type Formatter = (value: unknown) => string | null

/**
 * 打开方式（§4.2 字段表 A：`openCount` = 1 单开 / 2 双开 / 3 三开 / 4 四开）。
 * 开数是**正整数**不是固定枚举（issue #4387 判据 1）⇒ 表外的开数由 `openCount()` 如实标「N 开」。
 */
const OPEN_COUNT_LABELS: Record<string, string> = {
  '1': '单开',
  '2': '双开',
  '3': '三开',
  '4': '四开',
}

/** 标量直出（数字/布尔/字符串）；数组、对象、空值 ⇒ `null`（不渲染） */
function plainText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  }
  return null
}

/** 取有限数值（容忍 JSON 里以字符串承载的数字）；其余 ⇒ `null` */
function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 长度（米）：`12.3米`。
 *
 * 单位后缀 `米` / `m` 可带可不带（`'3.2米'` / `'3.2'` / `3.2` ⇒ 同一份解析，都渲染 `3.2米`）——
 * 门幅在**订单/快照层落的是 SKU 原串**（`product_skus.door_width`，存量两种形态都有：
 * `'2.8米'` 与 `'2.8'`），而算料输出是**数字**（issue #5022）。
 * 非数 / 残缺数（`'3.2.1'`）/ 非正数 ⇒ `null` ⇒ 该行不渲染（**不补默认值**）。
 */
function meters(value: unknown): string | null {
  const n =
    typeof value === 'string' ? numeric(value.trim().replace(/\s*[米m]$/, '')) : numeric(value)
  return n === null || n <= 0 ? null : `${n}米`
}

/** 倍数：`2 倍` */
function times(value: unknown): string | null {
  const n = numeric(value)
  return n === null ? null : `${n} 倍`
}

/** 是否类：`true` → 是 / `false` → 否；其余 ⇒ 不渲染（不把「不知道」渲染成「否」） */
function yesNo(value: unknown): string | null {
  if (value === true || value === 'true') return '是'
  if (value === false || value === 'false') return '否'
  return null
}

/** 打开方式：已知开数用行业文案，未知开数如实标 `N 开` */
function openCount(value: unknown): string | null {
  const n = numeric(value)
  if (n === null) return null
  return OPEN_COUNT_LABELS[String(n)] ?? `${n} 开`
}

/**
 * 布/纱派生族的**展示归一**（issue #8007 立机制；issue #8108 接入「绑带」族）：
 * `余料带回-布` / `-纱`、`布绑带` / `纱绑带` 都是落库 join key，语义选项各只有一个
 * （`余料带回` / `绑带`）—— 材料由订单行的帘种决定 ⇒ 展示面不出现材料形态的名字。
 *
 * ⚠️ 只按**族成员**精确匹配，不拆材料字 / 后缀：`加立边` / `余料做绑带` 是独立选项名，不属任何族。
 *
 * ⚠️ 本表与 `frontend/admin-web/src/lib/order-craft-fields.ts::SPECIAL_OPTION_FAMILIES`
 * 是同一份口径；本文件三端**逐字同源**（`tests/unit_ci_workflows/test_craft_display_same_source.py`），
 * 无法跨 app import ⇒ 两侧一致性由 `frontend/admin-web/tests/unit/lib/special-option-names.test.ts` 钉住。
 */
const SPECIAL_OPTION_FAMILIES: Record<string, readonly [string, string]> = {
  余料带回: ['余料带回-布', '余料带回-纱'],
  绑带: ['布绑带', '纱绑带'],
}

/** 落库键 ⇒ 展示名（族成员收回 base 名；其余原样） */
function displayOptionName(name: string): string {
  for (const [base, variants] of Object.entries(SPECIAL_OPTION_FAMILIES)) {
    if (variants.includes(name)) return base
  }
  return name
}

/**
 * 特殊选项（join key 字符串数组）⇒ `加铅线、双褶`；布/纱派生键收回语义名；空数组 ⇒ 不渲染。
 *
 * 去重（issue #8108）：同族两个派生键并存（历史单切过帘体 / 手改过 `specialOptions`）收回同一个
 * 名字后只留一个 —— 它们是**同一语义选项的两种材料形态**，不是两个并列事实（不印「绑带、绑带」）。
 */
function optionList(value: unknown): string | null {
  if (!Array.isArray(value)) return null
  const items = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => displayOptionName(item.trim()))
    .filter((item) => item !== '')
    .filter((item, index, all) => all.indexOf(item) === index)
  return items.length > 0 ? items.join('、') : null
}

/**
 * 接高布带（issue #10490）：`1 条 15cm · 5 片 · 布带 +0.75 米`。
 * 来源 = 订单 processing_info / 快照的 `joinBand` 对象；缺键 / 非法 ⇒ `null`（不渲染）。
 */
function joinBand(value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const pieces = numeric(v.pieces)
  if (pieces === null || pieces <= 0) return null
  const strips = numeric(v.strips)
  const extra = numeric(v.extraMeters ?? v.extra_meters)
  const parts: string[] = []
  if (strips !== null && strips > 0) parts.push(`${strips} 条 15cm`)
  parts.push(`${pieces} 片`)
  if (extra !== null && extra > 0) parts.push(`布带 +${String(Number(extra.toFixed(3)))} 米`)
  return parts.join(' · ')
}

/**
 * 加工类型（定高买宽 / 定宽买高）。
 *
 * §4.2 的真值来源 = `curtain_calc` 的 `formula_used`：
 * `fixed_height*` → 定高买宽；`fixed_width*` / `roman_panel` → 定宽买高。
 * 订单/快照层已直存中文 `cuttingMode` ⇒ 原样展示。
 * **未知取值一律不渲染**（fail-closed）—— 宁可少一行，也不把内部 formula 代号漏给顾客。
 */
function cuttingMode(value: unknown): string | null {
  const text = plainText(value)
  if (text === null) return null
  if (text.startsWith('fixed_height')) return '定高买宽'
  if (text.startsWith('fixed_width') || text === 'roman_panel') return '定宽买高'
  if (text === '定高买宽' || text === '定宽买高') return text
  return null
}

interface CraftSpecField {
  label: string
  /** 键名别名：订单/快照层 camelCase 在前，算料输出 snake_case 在后 */
  keys: string[]
  format: Formatter
}

/**
 * **用料公式**的可读文案（issue #4876 追加需求：「订单详情 / 新增订单页面同步增加表单字段」）。
 *
 * ⚠️ 这是**三端唯一一份**（admin-web / mini-app / bmini-app 逐字同源，由
 * `tests/unit_ci_workflows/test_craft_display_same_source.py` 的 C1 锁死）；
 * admin-web 下单页 chips 用的 `CRAFT_CALC_FORMULA_LABELS` **就是本表**
 * （`lib/craft-calc-request.ts` 直接 re-export ⇒ **不存在第二份会漂移的文案**）。
 *
 * ⚠️ **键**与算料引擎 `curtain_calc.FORMULA_LABELS` 逐字一致（有守卫）；**文案**是展示层的富化形态
 * （用户 2026-09-21 截图口径：「韩褶公式（褶数法）」），引擎那份是短名（「韩褶公式」）—— 两者**键同文案不同**，有意的。
 */
export const FORMULA_LABELS: Record<string, string> = {
  pleat: '韩褶公式（褶数法）',
  fullness: '褶倍数公式（倍数法）',
}

/**
 * **算料档位**（`craftTier`）的展示**兜底**文案。
 *
 * ⚠️ **权威 = 「工艺配置 → 算料配置」的 `tiers[key].label`**（租户可增删/改名，例如把
 * 「标准工艺」改成「标准档」）；而**订单只存键、不存当时的 label** ⇒ 本表是**兜底**：
 * 键已登记时给一个可读名，**未登记一律如实回显原键**（不编、不吞）。
 * ⇒ 与配置文案不同字是**允许**的（本表不冒充权威）；**键集**必须与引擎
 * `DEFAULT_CRAFT_TIERS` 一致（守卫 = `craft-calc-defaults.test.ts` 逐值读 `curtain_calc.py`）。
 */
export const TIER_LABELS: Record<string, string> = {
  standard: '标准工艺',
  economy: '经济工艺',
}

/**
 * 用料公式：登记键 → 可读文案；未登记 ⇒ **如实回显原值**。
 *
 * ⚠️ 与 `cuttingMode` 的 fail-closed **刻意不同**：那里的未知值是**引擎内部代号**
 * （`fixed_height_pleats`），漏给顾客是事故；这里的值是**商家自己配的键**
 * （档位可增删），回显原键至少可核对，静默吞掉反而让人以为"没设过"。
 */
function formula(value: unknown): string | null {
  const text = plainText(value)
  if (text === null) return null
  return FORMULA_LABELS[text] ?? text
}

/** 算料档位：与 {@link formula} 同口径（登记键 → 兜底可读名；未登记 ⇒ 如实回显原键） */
function craftTier(value: unknown): string | null {
  const text = plainText(value)
  if (text === null) return null
  return TIER_LABELS[text] ?? text
}

/** §4.9「各面应展示的字段」表 —— 顺序即渲染顺序 */
const CRAFT_SPEC_FIELDS: CraftSpecField[] = [
  { label: '部位', keys: ['curtainType', 'curtain_type'], format: plainText },
  { label: '工艺', keys: ['craft'], format: plainText },
  // 加工类型：订单/快照层直存 `cuttingMode`；报价单只有 `formula_used`（§4.2 的真值来源）
  { label: '加工类型', keys: ['cuttingMode', 'cutting_mode', 'formula_used'], format: cuttingMode },
  // 门幅（issue #5022）：顾客要看到「**系统按几米算的**」——用户 2026-09-19 对算料透明度的裁定
  // 「C端也要能看到」（#4546）同样适用于门幅。两个别名都登记（camelCase 在前 = 本表约定）：
  // 订单/快照层落的是 SKU 的 `doorWidth` 原串（'2.8米' / '2.8' 两种存量形态都有），
  // 算料输出（`curtain_calc.build_quote`，#5013 起自动选中）是**数字** `door_width`（米）。
  // 值走 `meters` 同一份解析（'3.2米' / '3.2' / 3.2 ⇒ 都渲染 `3.2米`）；
  // 缺值 / 非数 / ≤0 ⇒ `null` ⇒ 该行不渲染（fail-closed，不补默认门幅 —— #4877 已删缺省门幅）。
  { label: '门幅', keys: ['doorWidth', 'door_width'], format: meters },
  { label: '打开方式', keys: ['openCount', 'open_count'], format: openCount },
  { label: '是否定型', keys: ['isShaped', 'is_shaped'], format: yesNo },
  { label: '款式', keys: ['style'], format: plainText },
  // 用料公式 / 算料档位（issue #4876 追加需求）：**与下单页表单字段同键同源** ——
  // 下单页那两个控件写的就是 `processingInfo.formula` / `craftTier`，这里按同一份 keys 读回，
  // 于是订单详情 / 加工单块 / 任务卡 / C 端报价卡**四处同步显示**（§4.9「一份 spec，三处渲染」）。
  { label: '用料公式', keys: ['formula'], format: formula },
  { label: '档位', keys: ['craftTier', 'craft_tier'], format: craftTier },
  { label: '特殊选项', keys: ['specialOptions', 'special_options'], format: optionList },
  { label: '接高布带', keys: ['joinBand', 'join_band'], format: joinBand },
  { label: '总褶数', keys: ['pleatCount', 'pleat_count'], format: plainText },
  { label: '褶数（每片）', keys: ['perPanelPleats', 'per_panel_pleats'], format: plainText },
  { label: '幅数', keys: ['panels'], format: plainText },
  { label: '理论褶倍', keys: ['fullness'], format: times },
  { label: '实际褶倍', keys: ['fullnessActual', 'fullness_actual'], format: times },
  { label: '面料米数', keys: ['fabricMeters', 'fabric_meters'], format: meters },
  { label: '加工费米数', keys: ['processingMeters', 'processing_meters'], format: meters },
  // 算料公式（issue #4546）：**两个别名都登记** —— 订单侧落 camelCase `formulaText`，
  // 报价单/算料输出口径是 snake_case `formula_text`。用户 2026-09-19 追加裁定「**C端也要能看到**」
  // ⇒ C 端报价卡（吃 `curtain_calc` 原始输出）与订单详情**都**渲染该行。
  { label: '算料公式', keys: ['formulaText', 'formula_text'], format: plainText },
  { label: '是否对花', keys: ['hasPattern', 'has_pattern'], format: yesNo },
  { label: '花距', keys: ['patternRepeat', 'pattern_repeat'], format: meters },
]

/** 按别名顺序取第一个「存在且非 null/undefined」的键值 */
function pick(source: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = source[key]
    if (value !== undefined && value !== null) return value
  }
  return undefined
}

/**
 * 把一份工艺规格对象渲染为展示行（缺值行被丢弃）。
 *
 * @param source 订单/快照层的 `processingInfo`（camelCase）**或**报价单的 `curtain_calc`
 *               输出（snake_case）—— 同一份定义同时吃两种键名（§4.5）
 * @returns 只含**真有值**的行；无任何工艺键时返回 `[]`
 */
export function craftSpecRows(source: unknown): CraftSpecRow[] {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return []
  const record = source as Record<string, unknown>
  const rows: CraftSpecRow[] = []
  for (const field of CRAFT_SPEC_FIELDS) {
    const value = field.format(pick(record, field.keys))
    if (value !== null) rows.push({ label: field.label, value })
  }
  return rows
}

/** 该键是否属于工艺规格字段（渲染方据此避免同一真值被重复展示，如订单明细的键值兜底行） */
export function isCraftSpecKey(key: string): boolean {
  return CRAFT_SPEC_FIELDS.some((field) => field.keys.includes(key))
}

/** 一行纯文本（打印/「复制全部」用）：`工艺：韩褶` */
export function craftSpecLine(row: CraftSpecRow): string {
  return `${row.label}：${row.value}`
}
