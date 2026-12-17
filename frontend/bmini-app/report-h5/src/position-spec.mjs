// case_ids: PG-046, PG-018
//
// 工人端**部位规格**的标签 / 单位 / 格式化口径 —— **唯一一份**（母单 #6901，面①）。
//
// 为什么要有这个模块（issue #6901 的病灶形态）：工人端有两屏都在展示「这个部位是什么规格」——
//   屏 A = 扫后报工屏（`src/render.mjs`，数据 = 服务端 `set_overview.positions[]`，**snake_case** 键）
//   屏 B = 机台屏一 订单详情（`src/machine.mjs::detailRows`，数据 = `/api/worker/production/cutting-height`
//          的 `positions[]`，**同一套 snake_case 键** + 机台自己的 `brand` / `cutting_height` …）
// 两屏各写一份标签表 = 第二份口径（「实际褶倍」一屏叫 X、另一屏叫 Y；一处改成整数、另一处仍是三位小数）
// —— 漂移的那一份**不会变红**（本仓库反复复发的形态）。
// ⇒ 标签 / 单位 / 格式化只在本模块写一次，两屏都调它。
//
// 🔴 数值形态是**机台屏的既有真值**（`fmtNumber` 三位小数 · `EMPTY = '—'`），本模块**逐字搬用**、
//    不为了让报工屏好看而改动机台屏的读数（2026-10-14 集成侧硬要求）。
//
// 🔴 缺值两条口径**分开**（都是既有口径，不要合并）：
//    · 机台屏（`kvRows`）：缺值渲染 `—`（给机器旁的人「这一格没填」的显式读数）；
//    · 报工屏（`specRows`）：缺值**不渲染该行**（工人手机上不摆空占位）。
//    两者共用同一份**标签/单位**，差别只在「缺值怎么呈现」——这是**有意**的两态，不是两份口径。

/** 缺值显示（**显式**：缺就显示这个，绝不猜 0 —— 给机器的值偏小 = 裁短 = 事故）。 */
export const EMPTY = '—'

/** 机器屏精度（三位小数 = mm；服务端 `rounding.digits` 是唯一真值，这里只是渲染兜底）。 */
export const DEFAULT_DIGITS = 3

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** HTML 转义（本模块自用；`render.mjs` / `machine.mjs` 各自的 `esc` 语义逐字相同）。 */
export const esc = (v) => String((v != null ? v : '')).replace(/[&<>"']/g, (c) => ESCAPES[c])

/** 数值 → 固定位数文本；`null` / 非数 ⇒ {@link EMPTY}（不显示 0）。 */
export function fmtNumber(value, digits = DEFAULT_DIGITS) {
  if (value === null || value === undefined || value === '') return EMPTY
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(digits) : EMPTY
}

/** 缺值兜底：空串 / null / undefined ⇒ {@link EMPTY}。 */
export function dataOr(value) {
  if (value === null || value === undefined) return EMPTY
  const text = String(value).trim()
  return text === '' ? EMPTY : text
}

/**
 * 一个规格键的展示口径。
 *
 * @typedef {object} PositionSpecKey
 * @property {string} key    wire 键名（**snake_case**，与服务端 `getOperations.positions[]` 逐字同名）
 * @property {string} label  屏上标签
 * @property {string} [unit] 单位（缺值不显示单位）
 * @property {'raw'|'m'|'number'|'int'|'bool'|'list'|'formula'|'optionList'|'selling_method'} [format] 呈现口径（缺省 `raw`；
 *           `list` = 字符串数组按「、」并列；`formula` = 公式串只留公式名）
 */

/** @type {PositionSpecKey[]} */
export const POSITION_SPEC_KEYS = [
  // ── 组 1 商品身份 ──
  { key: 'product_name', label: '商品名称' },
  // 货号 = **商品货号**（`products.sku_code`，issue #7636）：用户 2026-10-24 逐字「货号实际是2659」。
  // 不是 SKU 码（`{货号}-{色序2位}-{门幅}` = 颜色 × 门幅 的组合，屏上印成 2659-01-28）——
  // 颜色 / 门幅已在相邻两行各印一次 ⇒ 再印组合码 = 重复 + 内部标识（`migao-dev-flow` §31 P2 / P3）。
  { key: 'product_code', label: '货号' },
  { key: 'color_name', label: '颜色' },
  { key: 'door_width', label: '门幅' },
  // 售卖方式落库是**内部键**（`bulk_cut` / `full_roll`）⇒ 屏上给人话；未登记键如实回显
  // （2026-11-01 商米 V2s 真机：工人屏直接把 `bulk_cut` 印出来了）。
  { key: 'selling_method', label: '售卖方式', format: 'selling_method' },
  // 整卷卷数（issue #7523）：批次号即卷号 ⇒ 工人屏要能看见「整卷 N 卷」；散剪单缺键不渲染
  { key: 'roll_count', label: '卷数', unit: '卷', format: 'int' },
  { key: 'unit', label: '数量单位' },
  // ── 组 2 规格尺寸 ──
  { key: 'width', label: '宽', unit: '米', format: 'm' },
  { key: 'height', label: '高', unit: '米', format: 'm' },
  // ── 组 3 加工信息 ──
  // 加工费组合（issue #7842，用户 2026-10-26 逐字「工人报工页面缺乏加工费组合中倒幅，超高 韩褶 定型信息，
  // 可以参考 pc 端这样展示即可」）：值 = 该订单行选配的加工项名（服务端 `fee_combination_items`，
  // 成员 = 取价用的同一份 `ProcessingFeeQueryService.featureNames`）⇒ 屏上并列成
  // 「定型、韩褶、超高、倒幅」。工人据此知道这道活含哪些工艺（倒幅 / 超高 是系统推算、韩褶 / 定型 是手选）。
  // 缺值 / 空数组 ⇒ 整行不渲染（与其它行同一条缺值口径）。
  { key: 'fee_combination_items', label: '加工费组合', format: 'list' },
  // 帘种（issue #7739，用户逐字「工人报工详情页面也缺失帘种这一关键信息，需要告诉工人是布帘还是纱帘」）：
  // 值 = 布帘 / 纱帘 / 帘头。⚠️ 本表**登记**它（后端键集守卫要求表 ⊇ 真源键集），但报工屏**不在本块**印 ——
  // 由 `render.mjs::ternLine` 紧跟「第 N 套 · 货号」那一行单独给（见 `SCAN_BLOCK_EXCLUDED_KEYS`）。
  { key: 'curtain_type', label: '帘种' },
  { key: 'craft', label: '安装工艺' },
  { key: 'cutting_mode', label: '加工类型' },
  { key: 'open_count', label: '开数', format: 'int' },
  { key: 'is_shaped', label: '是否定型', format: 'bool' },
  { key: 'style', label: '款式' },
  // 🔴 褶倍**两行都已退场**：理论褶倍 `fullness` 按 issue #7636（2026-10-24）删除；实际褶倍
  // `fullness_actual` 按 issue #7842（2026-10-26 用户逐字「移除实际褶倍」）删除 —— 工人屏不再印褶倍，
  // 需要褶倍信息时看「算料公式」的公式名（韩褶公式 / 褶倍数公式）。
  { key: 'pleat_count', label: '总褶数', format: 'int' },
  { key: 'per_panel_pleats', label: '每片褶数', format: 'int' },
  { key: 'panels', label: '幅数', format: 'int' },
  { key: 'has_pattern', label: '是否对花', format: 'bool' },
  { key: 'pattern_repeat', label: '花距', format: 'number' },
  // 🔴 `formula`（用料公式 = `pleat`）/ `craft_tier`（算料档位 = `standard`）**已删**（issue #7636）：
  //    它们是算料引擎的内部标识，屏上是英文 —— 用户 2026-10-24 逐字「这里显示英文了，直接删除这两个字段」。
  // 🔴 issue #8007：展示面只出**语义选项名**（`余料带回`），布/纱派生键按帘种在录入侧派生
  //    ⇒ 工人屏不印 `-布` / `-纱`（形态容错见 `optionList`）。`format: 'optionList'` 同时修掉
  //    数组走 `String()` 时的英文逗号并列。
  { key: 'special_options', label: '特殊选项', format: 'optionList' },
  // ── 组 4 算料 / 排料 ──
  { key: 'fabric_meters', label: '面料米数', unit: '米', format: 'm' },
  { key: 'processing_meters', label: '加工费米数', unit: '米', format: 'm' },
  // 算料公式**只印公式名**（issue #7842，用户 2026-10-26 逐字「算料公式只需要展示韩褶公式或者褶倍公式，
  // 后面的详细算法不要展示，可以移除」）⇒ `韩褶公式：6.6×2−0.3 = … = 13.3米` 裁成 `韩褶公式`（`format: 'formula'`）。
  { key: 'formula_text', label: '算料公式', format: 'formula' },
  // ── 组 5 派工 ──
  { key: 'batch_no', label: '批号' },
  { key: 'batch_meters', label: '指派米数', unit: '米', format: 'm' },
  { key: 'component_role', label: '组件' },
  // ── 组 6 部位备注（issue #5685；机台面用 `position_remark` 这个键名，本表按扫码面口径登记）──
  { key: 'remark', label: '部位备注' },
]

/** `m` 是**机器精度**（三位小数）的别名 —— 机台屏的既有读数，不得改成两位。 */
const digitsOfFormat = (format) => (format === 'm' ? DEFAULT_DIGITS : null)

/**
 * 售卖方式内部键 → 展示名（与 `frontend/bmini-app/src/utils/selling-method.ts` 同一份口径）。
 *
 * <p>worker-h5 是零依赖静态页、import 不了 bmini 的 TS ⇒ 这里登记同样两条；未登记的键
 * **如实回显**（不编默认值、不吞成空），形态判据见 `worker-h5-position-spec.test.mjs`。</p>
 */
const SELLING_METHOD_LABELS = { bulk_cut: '散剪', full_roll: '整卷' }

/**
 * 一个值按口径 → 屏上文本；**缺值 ⇒ {@link EMPTY}**（绝不出 `undefined` / `null` / `NaN`）。
 *
 * <p>数值路径**先判数值再格式化**（同机台屏 `kvRows` 的判据）：`"2.5"` 这类字符串照旧按数字显示，
 * `'定高买宽'` 这类非数文本原样显示（不折成 `NaN`）。</p>
 *
 * <p>🔴 <b>纯空白串 = 缺值，不是 0</b>（issue #7002）：`Number('   ') === 0` ⇒ 只看 `value !== ''`
 * 会把商家**没填**的 `'   '` 编成 `0` / `0.000`（给机器的值偏小 = 裁短方向），且与同模块
 * {@link dataOr}（`'   '` ⇒ {@link EMPTY}）自相矛盾。⇒ 判数**前**先 trim；
 * 「没填」（空 / 全空白）与「填了 0」（`'0'` / `0` ⇒ `0`）是**两件事**，负控见 MC-141 判据 ②。</p>
 */
export function formatSpecValue(value, format) {
  if (value === null || value === undefined) return EMPTY
  if (format === 'bool') return value === true ? '是' : value === false ? '否' : EMPTY
  if (format === 'list') return nameList(value)
  if (format === 'optionList') return optionListValue(value)
  if (format === 'formula') return formulaName(dataOr(value))
  if (format === 'selling_method') {
    const raw = dataOr(value)
    return (SELLING_METHOD_LABELS[raw] != null ? SELLING_METHOD_LABELS[raw] : raw)
  }
  // 🔴 判数**前**先 trim（issue #7002）：只 trim **字符串** ⇒ 非字符串的既有读数（含真 0）逐字不变。
  //    突变 / 判据 = tests/worker-h5-position-spec-whitespace.test.mjs（MC-141）。
  const text = typeof value === 'string' ? value.trim() : value
  if (text !== '' && Number.isFinite(Number(text))) {
    if (format === 'int') return String(Math.trunc(Number(text)))
    if (format === 'm') return fmtNumber(text, DEFAULT_DIGITS)
    if (format === 'number') return String(Number(text))
    return String(Number(text))
  }
  return dataOr(value)
}

/**
 * 名单（字符串数组）→ `定型、韩褶、超高、倒幅`（**顿号并列**，与商家端 PC 的组合名同一形态）。
 *
 * <p>非数组 / 空数组 / 全空串 ⇒ {@link EMPTY}（整行不渲染）。数组里非字符串项一律丢掉 ——
 * 服务端下发的就是名字清单（`fee_combination_items`），别把对象 `[object Object]` 印上工人屏。</p>
 */
function nameList(value) {
  if (!Array.isArray(value)) return EMPTY
  const names = value
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item !== '')
  return names.length > 0 ? names.join('、') : EMPTY
}

/**
 * 特殊选项清单 → `余料带回、加铅块`（**顿号**并列，与商家端同一形态）。
 *
 * <p>派生族的**展示归一**（issue #8007 立机制；issue #8108 接入「绑带」族）：`余料带回-布` / `-纱`、
 * `布绑带` / `纱绑带` 都是落库 join key，语义选项各只有一个（`余料带回` / `绑带`）——
 * 工人屏不印材料形态的名字（部位行本来就写了布帘/纱帘）。同族两键并存 ⇒ 收回同名后去重。
 * 该表与 `admin-web/src/lib/order-craft-fields.ts::SPECIAL_OPTION_FAMILIES` 同口径
 * （worker-h5 无构建期共享，判据见 `worker-h5-special-option-display.test.mjs`）。</p>
 *
 * <p>形态容错：真实下发是**数组**；历史夹具 / 老载荷可能是单串 ⇒ 两种都认，不因形态退化整行。</p>
 */
function optionListValue(value) {
  const raw = Array.isArray(value) ? value : [value]
  const names = raw
    .filter((item) => typeof item === 'string')
    .map((item) => displayOptionName(item.trim()))
    .filter((item) => item !== '')
    // 同族两个派生键并存（历史单切过帘体 / 手改过 specialOptions）⇒ 收回同名后去重
    .filter((item, index, all) => all.indexOf(item) === index)
  return names.length > 0 ? names.join('、') : EMPTY
}

/** 布/纱派生族：落库键 ⇒ 展示名（族成员收回 base 名；其余原样；`余料做绑带` 不属任何族） */
const SPECIAL_OPTION_FAMILIES = {
  余料带回: ['余料带回-布', '余料带回-纱'],
  绑带: ['布绑带', '纱绑带'],
}

function displayOptionName(name) {
  for (const [base, variants] of Object.entries(SPECIAL_OPTION_FAMILIES)) {
    if (variants.includes(name)) return base
  }
  return name
}

/**
 * 算料公式串 → **只留公式名**（`韩褶公式：6.6×2−0.3 = 12.9 ÷ 0.25 = 51.6 → 52折 → … = 13.3米` ⇒ `韩褶公式`）。
 *
 * <p>用户 2026-10-26 逐字（issue #7842）：「算料公式只需要展示韩褶公式或者褶倍公式，后面的详细算法不要展示，
 * 可以移除」。🔴 <b>公式名由引擎产出</b>（`curtain_calc._formula_text` 的 `"{label}："` 前缀，
 * 引擎侧判据 `test_craft_calc_formula.py::test_*_formula_text_names_the_formula` 逐字钉住）——
 * 本函数只**截前缀**，Java / TS 侧**不自拼第二份**「pleat → 韩褶公式」的标签表（那就是会漂的第二份口径）。</p>
 *
 * <p>没有冒号（历史串 / 异常形态）⇒ 原样显示：宁可多印，也不把内容整行吞掉。</p>
 */
function formulaName(text) {
  if (text === EMPTY) return EMPTY
  const [head] = text.split(/[：:]/)
  const name = head.trim()
  return name === '' ? text : name
}

/**
 * 报工屏数值口径：**去掉无效的 0**（`3.000` → `3`、`6.300` → `6.3`、`12.500` → `12.5`）。
 *
 * <p>用户 2026-10-24 逐字（issue #7636）：「小数点后面的 3.600 就展示 3.6，不要把无效的 0 展示出来」。
 * 只裁尾零 —— **不改精度、不四舍五入**（`2.8` 仍是 `2.8`，不会被补成 `2.80`；`0.32` 仍是 `0.32`）。</p>
 *
 * <p>🔴 只接在**报工屏**（{@link specRows}）上：机台屏的 `m` 三位小数是**机器读数**（mm 级，
 * 既有真值，见文件头）⇒ **不得**接进 {@code machine.mjs} 的 `kvRows` / `detailRows`。</p>
 */
export function trimTrailingZeros(text) {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

/**
 * **报工屏的「本部位生产信息」块不渲染**的键（母单 #6901）。
 *
 * <p>本表仍**登记**它们（后端 {@code PositionDetailFields.DETAIL_KEYS} 里有，后端守卫要求本表 ⊇ 那份
 * 键集 ⇒ 缺一个就红），只是**这一块不重复上屏**：</p>
 * <ul>
 *   <li>{@code remark}（部位备注）—— 工人端另有一条**更精确**的呈现（`render.mjs::positionRemark`：
 *       「部位备注：<原文>」紧跟**它自己那个部位**的标题，issue #5685 的既有判据逐字钉住）。
 *       在规格块里再印一遍 = 同一屏同一事实两次（`migao-dev-flow` §31 P2）。</li>
 *   <li>{@code curtain_type}（帘种，issue #7739）—— 由 `render.mjs::ternLine` 紧跟「第 N 套 · 货号」
 *       那一行给（`#wh5-tern`）：它是**关键识别信息**，不能被「本块缺值即整行消失」的规则吞掉；
 *       放在识别行旁边（而不是规格网格里）也让它在规格数据全缺时**照样看得见**。</li>
 * </ul>
 */
export const SCAN_BLOCK_EXCLUDED_KEYS = new Set(['remark', 'curtain_type'])

/**
 * 一个部位 → **报工屏**的行（缺值**不渲染**：整行不出现 ⇒ 工人手机上不摆空占位）。
 *
 * <p>键集 = **本表**（{@link POSITION_SPEC_KEYS}，白名单驱动）—— 服务端 `set_overview.positions[]`
 * 里本表没登记的键**不上屏**：上屏得给它一个人话标签，而「不知道它的人话名」时只能印原始键名
 * ⇒ 内部标识上工人屏（`migao-dev-flow` §31 P3 明令禁止）。</p>
 *
 * <p>🔴 <b>但「没登记」不会静默漏掉</b>：服务端给 `positions[]` 追加新规格键而本表没跟上 ⇒
 * 判据**变红**（后端 `backend/admin-api/src/test/java/com/migao/admin/service/PositionDetailFieldsTest.java`
 * 拿**真源**的键集逐键比对本表 ⇒ 未登记即红）。这是本单要治的「加了一个字段，某一屏静默缺失」的收口。</p>
 *
 * @param {object} position 服务端下发的部位对象（snake_case 键）
 * @returns {{key: string, label: string, text: string}[]}
 */
export function specRows(position) {
  const rows = []
  for (const spec of POSITION_SPEC_KEYS) {
    if (SCAN_BLOCK_EXCLUDED_KEYS.has(spec.key)) continue
    // 帘种：`curtain_type`（订单行快照）与 `position_kind`（工序实例）是**同一件事实的两处发源**，
    // 任一在场就够（issue #7739）；别的位置键照旧只读自己的键。
    const raw = spec.key === 'curtain_type'
      ? ((_v1 => _v1 != null ? _v1 : (position == null ? void 0 : position.position_kind))((position == null ? void 0 : position.curtain_type)))
      : (position == null ? void 0 : position[spec.key])
    // 报工屏数值**去尾零**（issue #7636）：`3.000米` → `3米`；机台屏仍走 `formatSpecValue` 原样
    const shown = trimTrailingZeros(formatSpecValue(raw, spec.format))
    if (shown === EMPTY) continue
    rows.push({ key: spec.key, label: spec.label, text: `${shown}${(spec.unit != null ? spec.unit : '')}` })
  }
  // ⚠️ **未知键不上屏、也不静默消失**：服务端将来给 `positions[]` 追加新规格键时，两屏都**不会**显示它，
  // 但**判据会红**（键集覆盖在后端：`backend/admin-api/src/test/java/com/migao/admin/service/PositionDetailFieldsTest.java`
  // 的 `frontendLabelTableCoversTheWholeKeySet` 拿**真源**键集逐键比对本表 ⇒ 「未登记即红」；
  // 两屏的**上屏**形态在 `frontend/bmini-app/report-h5/tests/worker-h5-position-spec.test.mjs`）。这是**有意**取舍：
  // 宁可让工人看到一个「占位不明的原始键名」之前先让 CI 说话
  // —— 上屏内部键名违反产品口径（`migao-dev-flow` §31 P3 不摆内部标识）。
  return rows
}

/**
 * 裁高值取整位数（服务端 `rounding.digits`；缺 ⇒ 三位小数 —— 机器屏口径）。
 *
 * <p>原在 `machine.mjs`，随本模块搬迁：它读的 `rounding` 是**机台屏**的位置块，不属规格表；
 * 放这里只为让两屏共用同一份 `DEFAULT_DIGITS`（不新增第二份默认值）。</p>
 */
export function digitsOf(position) {
  const digits = Number((position == null ? void 0 : (position.rounding == null ? void 0 : position.rounding.digits)))
  return Number.isInteger(digits) && digits >= 0 && digits <= 3 ? digits : DEFAULT_DIGITS
}
