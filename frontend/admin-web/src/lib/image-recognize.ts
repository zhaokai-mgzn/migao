/**
 * 图片识别结果的**表单预填映射**（issue #5321 包 1「页面快通道」）—— 纯函数，不碰 React。
 *
 * 🔴 **不落库**：识别结果只填表，提交永远是人的动作 —— 本模块只产出
 * `ProductFormData` 的部分初值 / 收货信息的部分改写，**不请求任何写端点**。
 *
 * 口径（冻结契约，见 `lib/api.ts` 的 `imageRecognizeApi`）：
 * - `value` 非空 = 预填候选，`source` 恒为 `[图片识别]`；
 * - `value === null` = 内核**有意留空**（不确定的宁可不填）⇒ **绝不写进表单**，
 *   只在识别结果面板里连 `reason` 一起展示给商家看。
 */
import type { RecognizedField } from './api'
import type { ProductColor, ProductFormData } from '@/types'
import { SPEC_EN_TO_CN } from './attribute-keys'
import { craftItemKeyOf } from './order-craft-fields'
import { MAX_COLORS } from './product-limits'
import { nextTempId, normalizeDoorWidth, rebuildSkus, sameDoorWidth } from './sku-utils'

/** 预填来源标记（与内核返回的 `source` 逐字一致 —— 徽标文案单一事实源，不另写一份） */
export const RECOGNIZE_SOURCE_TAG = '[图片识别]'

/**
 * 多行单的一行（issue #9677；与 ai-agent `recognizer.extract_line_items` 同形）。
 *
 * 🔴 定义放在**快通道模块**：快通道不许 import 深通道（判据 = 深通道测试文件的
 * 「快通道文件零引用深通道」）；深通道的计划形状从**这里**引用（依赖方向仍是单向的）。
 */
export interface PageFillLineItem {
  name: string
  quantity?: string | null
  width?: string | null
  height?: string | null
}

/**
 * 单次识别的图片上限（issue #9666；与契约 `imageRecognizeApi` 的 **1..3 张**一致）。
 * 唯一实现：页面按它截断并提示，组件不再各写一个 3。
 */
export const MAX_RECOGNIZE_IMAGES = 3

/**
 * 识别结果**没给出原因**时的兜底话术（单一事实源，issue #6488 / 文案规范 P5）。
 * 两处面板（「填表」卡与识别结果列表）都从这里取，不各写一份。
 */
export const RECOGNIZE_NO_REASON = '系统没给出原因'

/**
 * 颜色清单的**分隔口径**（issue #6354）。
 *
 * 内核 `TARGET_FIELDS.product.color` 的 hint 是「色号 + 颜色名，**多个用顿号分隔**」⇒ 到前端
 * 时是一整串（实测：一张色卡 16 个色号 = 127 字符）。**必须拆成多行**，不能塞进一个颜色格：
 * 颜色行名称框的 `maxLength` 是 `COLOR_NAME_MAX`（30）⇒ 塞进去会被输入框**静默截断**
 * （实测被削到 `2699-01、2699-02、2699-03、`，第 4 个色号只剩半截），且 SKU 矩阵只出 1 行。
 *
 * 分隔符与 `SkuMatrix.tsx::BatchColorInput` 的「批量输入颜色」**同一套**（换行 / 中英文逗号 /
 * 顿号）—— 人工批量录入与识别预填走同一条口径，不各写一份。
 */
export const COLOR_LIST_SEPARATORS = /[\n,，、]+/

/**
 * **清单语义字段的唯一拆分实现**（颜色 / 门幅共用）。
 *
 * 分隔符表只有 {@link COLOR_LIST_SEPARATORS} 一份 —— 谁再写第二份 `.split(...)`
 * 都是复发病根（本仓反复复发的「同一真值两处口径」，issue #6403 缺陷 1 就是这么来的）。
 */
export function listValuesOf(raw: string): string[] {
  const names: string[] = []
  for (const part of raw.split(COLOR_LIST_SEPARATORS)) {
    const name = part.trim()
    if (name === '' || names.includes(name)) continue
    names.push(name)
    if (names.length >= MAX_COLORS) break
  }
  return names
}

/** 识别到的一串颜色原文 → 逐行颜色名（trim + 去空 + **逐字去重** + 封顶 `MAX_COLORS`）。 */
export function colorNamesOf(raw: string): string[] {
  return listValuesOf(raw)
}

/** 有值的字段 = 预填候选（`value: null` 的字段**不在其中**，见文件头口径） */
export function filledFields(fields: RecognizedField[]): RecognizedField[] {
  return (fields || []).filter(
    (f) => typeof f.value === 'string' && f.value.trim() !== '',
  )
}

/**
 * 这一格是否带「**参考**」原文（issue #6529）：图上抄到、但内核**没采纳**（置信度不足）。
 *
 * 与 {@link filledFields} **互斥**（`value` 有值就不叫参考）：它是「没被采纳」这件事的形状，
 * 不是第二个值 —— 消费侧**不得**据此预填表单 / 写备注。
 */
export function hasReference(field: RecognizedField): boolean {
  return (
    !(typeof field.value === 'string' && field.value.trim() !== '') &&
    typeof field.reference === 'string' &&
    field.reference.trim() !== ''
  )
}

/**
 * **参考字段**（`value` 为空、`reference` 有值）—— 消费方不是表单，而是
 * 「按名称**查目录** ⇒ 给候选 ⇒ 商家点选」（订单侧明细，issue #5345）与展示。
 *
 * 为什么单独一个出口（而不是并进 {@link filledFields}）：两者去向相反 ——
 * 前者进表单、后者一个字都不进；混在一个清单里，早晚有人拿它去填表。
 */
export function referenceFields(fields: RecognizedField[]): RecognizedField[] {
  return (fields || []).filter(hasReference)
}

/** 取「有值」字段本身（拿得到 `label`）；空值字段一律视为不存在 */
function pickField(fields: RecognizedField[], key: string): RecognizedField | undefined {
  return (fields || []).find(
    (f) => f.key === key && typeof f.value === 'string' && f.value.trim() !== '',
  )
}

/** 取「有值」字段的值（已 trim）；空值字段返回 `''` */
function valueOf(fields: RecognizedField[], key: string): string {
  const hit = pickField(fields, key)
  return hit && typeof hit.value === 'string' ? hit.value.trim() : ''
}

/**
 * 门幅归一（`'门幅2.8米'` → `'2.8'`，复用 SKU 矩阵同一实现）+ **只收数字**：
 * 预填绝不能把「深灰色」这类识别结果塞进门幅列（那会造出一个假 SKU 维度）。
 */
function normalizedDoorWidth(raw: string): string {
  const v = normalizeDoorWidth(raw)
  return v !== '' && Number.isFinite(Number(v)) ? v : ''
}

/**
 * 门幅串与色号串的**连接词差异**（issue #6403 缺陷 1）：用户实测图上的门幅逐字是
 * `2.8米和3.2米` —— 「和 / 与 / 及」「分号 / 斜杠」不是 {@link COLOR_LIST_SEPARATORS}
 * 里的字符，但它们是**同义连接写法**。这里先把它们**归一到表里已有的顿号**，
 * 再交给**同一个**拆分实现 —— 分隔符表仍只有一份（不新造第二份）。
 */
const LIST_CONJUNCTIONS = /[和与及]|[;；/／]/g

/**
 * 识别到的一串门幅原文 → 规格尺寸清单（issue #6403 缺陷 1）。
 *
 * 门幅与颜色**同为清单语义**（内核可能给一串 `2.8米和3.2米`）⇒ 走**同一份**拆分实现
 * {@link listValuesOf}，再逐个 {@link normalizeDoorWidth} 归一、**丢掉非数**
 * （`'深灰色'` 之流仍必须丢）、按 {@link sameDoorWidth} **去重**（`2.8` / `2.8米` /
 * `门幅2.8` 是同一根物理门幅）。单值串（`'2.8米'`）行为与改前**逐字一致**。
 */
export function doorWidthsOf(raw: string): string[] {
  const widths: string[] = []
  for (const part of listValuesOf(raw.replace(LIST_CONJUNCTIONS, '、'))) {
    const width = normalizedDoorWidth(part)
    if (width === '' || widths.some((w) => sameDoorWidth(w, width))) continue
    widths.push(width)
  }
  return widths
}

/**
 * 清单语义的识别字段**登记表**（类级元守卫，铁律 8）—— 判据 =
 * `frontend/admin-web/tests/unit/lib/image-recognize-door-width-split.test.ts` 的「类级元守卫」：
 * 登记 ⇄ 探针双向相等，且每一个登记项都必须能把多值串拆开落进表单。
 * 新增同类字段却按标量处理（issue #6403 的原形态）⇒ 当场红。
 */
export const LIST_SEMANTIC_FIELD_KEYS = ['color', 'door_width'] as const

export interface ProductPrefill {
  /** 传给 `<ProductForm initialData={...} />` 的初值（**只含能安全映射的键**） */
  initialData: Partial<ProductFormData>
  /** 实际预填的**响应字段键**，供表单渲染 `[图片识别]` 徽标（`recognized-marker-<key>`） */
  recognizedFields: string[]
}

/**
 * 商品侧映射（**只映射能从既有代码论证的键**，映射不到的宁可不填 —— 见下表）：
 *
 * | 响应 key | 表单字段 | 依据 |
 * |---|---|---|
 * | `name` | `name`（商品标题） | 同名直填 |
 * | `description` | `description`（图文描述 → 商品描述富文本区，issue #6362） | 同名直填（**文案**不是事实：低可信度 —— 页面上按**解读来源**挂另一枚徽标提醒复核；本节只搬值、**不引用深通道** —— 判据 5 的射程与本文件的分工见 `docs/wiki/Frontend.md`）；`ProductFormData.description` 已存在、提交链路已通 ⇒ **不新增落库字段** |
 * | `material` / `craft`（及 `weight` / `function` / `style` / `pattern`） | `specifications.<en-key>` | `ProductAttributes` 读的是**英文 key**（`lib/attribute-keys.ts`：表单内部英文 key、提交时 `toChineseSpecKeys` 转中文落库）⇒ 只有英文 key 才**在表单里看得见**，且落库口径仍是「材质 / 工艺」 |
 * | `sku_code` | `skuCode`（货号，必填项） | 来源只有 `[商家填写]`（issue #7528：内核字段表里没有这一格） |
 * | `color` | `colors[].colorName` | `ProductColor` 需要 `id` ⇒ 复用 SkuMatrix「添加颜色」同一条路径的 `nextTempId()` |
 * | `door_width` | `doorWidths[]` | 与 `color` **同为清单字段**（issue #6403）：拆多值 → 逐个 `normalizeDoorWidth` 归一 → 丢非数 → 按 `sameDoorWidth` 去重 |
 * | `price` | **不映射**（有意） | `ProductFormData.price` 只是 `derivePrice(skus, price)` 的**兜底值**，商品页上**没有任何控件显示它** ⇒ 预填了商家看不见也改不了（「看得见才敢提交」）⇒ 留给商家在 SKU 矩阵里按门幅填 |
 */
export function buildProductPrefill(fields: RecognizedField[]): ProductPrefill {
  const initialData: Partial<ProductFormData> = {}
  const recognizedFields: string[] = []

  const name = valueOf(fields, 'name')
  if (name) {
    initialData.name = name
    recognizedFields.push('name')
  }

  // 商品货号（issue #7528）：唯一来源是**商家在文字框里明说的**（`[商家填写]`）——
  // 图片识别与模型推理都不产这一格（内核字段表里根本没有它）。本函数只做**键映射**，
  // 不发明值：`sku_code` 有值才写键（空键会覆盖商家手填的货号）。
  const skuCode = valueOf(fields, 'sku_code')
  if (skuCode) {
    initialData.skuCode = skuCode
    recognizedFields.push('sku_code')
  }

  // **商品描述文案**（issue #6362）：落点是既有富文本区（`Section title="图文描述"` → `form.description`，
  // 提交链路已通 ⇒ **不新增落库字段**）。它是**推理产物**（来源 = 深通道那枚「解读」标记）⇒ 低可信度，
  // 页面据 `recognizedFields` 挂徽标提醒复核。
  // 🔴 **有值才写键**：空 / 缺失时键**不出现**（绝不写空串）—— 那会覆盖商家自己写的描述
  //    （`ProductForm` 的落值是合并式 `setForm(prev => ({...prev, ...initialData}))`，键不在即不动）。
  // 🔴 **不 trim**：富文本是 HTML 片段，逐字落值；`trim() === ''` 只用来判「有没有值」。
  const description = pickField(fields, 'description')?.value
  if (typeof description === 'string' && description.trim() !== '') {
    initialData.description = description
    recognizedFields.push('description')
  }

  // 规格属性：表单内部英文 key（weight / material / function / craft / style / pattern），
  // 提交时由 ProductForm 转中文落库。键集**不在这里再写一份** —— 真值 = `SPEC_EN_TO_CN`
  // （issue #7528：写死的两键会让「功能 / 风格 / 花型」认出来也进不了表单，且没有任何东西会红）。
  const specifications: Record<string, string> = {}
  for (const key of Object.keys(SPEC_EN_TO_CN)) {
    const v = valueOf(fields, key)
    if (v) {
      specifications[key] = v
      recognizedFields.push(key)
    }
  }
  if (Object.keys(specifications).length > 0) {
    initialData.specifications = specifications
  }

  // 颜色是**清单**字段（内核按顿号给一串）⇒ 拆成多行；塞成一格会被 30 字符输入框削断（issue #6354）
  const colorNames = colorNamesOf(valueOf(fields, 'color'))
  // 门幅**同样是清单字段**（issue #6403）：图上一串「2.8米和3.2米」逐根拆开，
  // 不再当标量（改前整串因 `Number(...)` 为 NaN 被丢 ⇒ 页面「规格尺寸 (0)」）
  const doorWidths = doorWidthsOf(valueOf(fields, 'door_width'))
  const colors: ProductColor[] = colorNames.map((colorName) => ({ id: nextTempId(), colorName }))
  if (colors.length > 0) {
    initialData.colors = colors
    recognizedFields.push('color')
  }
  if (doorWidths.length > 0) {
    initialData.doorWidths = doorWidths
    recognizedFields.push('door_width')
  }
  if (colors.length > 0 || doorWidths.length > 0) {
    // 与 SkuMatrix 每次改动走同一条路径：矩阵行 = 颜色 × 门幅（价格/库存留 0，由商家填）
    initialData.skus = rebuildSkus(colors, doorWidths, [])
  }

  return { initialData, recognizedFields }
}

/** 订单侧**当前值**（判断「这个字段是不是还空着」的依据） */
export interface OrderPrefillCurrent {
  customerName: string
  customerPhone: string
  customerAddress: string
  remark: string
}

export interface OrderPrefill {
  /** 缺省 = **不改这个字段**（键不出现即不动） */
  customerName?: string
  customerPhone?: string
  customerAddress?: string
  remark?: string
  /**
   * **帘宽 / 帘高**（米；issue #5349）—— 推导链的**原始输入**，进的是明细行的宽 / 高。
   * `undefined` = 没识别到 / 认不出（**不填**，不做任何默认）。
   * ⚠️ 落点是**哪一行**由 {@link sizeTargetLineIndex} 定（只填空尺寸行）——
   * 本函数不碰行状态，"不覆盖已填尺寸"由页面按那个纯函数执行。
   */
  curtainWidth?: number
  curtainHeight?: number
  /**
   * **客户写明的工艺要求**（issue #5794）—— 用户口径：「如果用户是根据图片下单的，就需要根据
   * 图中客户要求来决定工艺规格和加工项选择了，**不能选错**」。
   *
   * 三格都是**结构化值**（不是一段自由文本）：自由文本进不了勾选控件（同 #5349 的教训）。
   * `undefined` / 空数组 = 没识别到 / 认不出（**不填**，也不猜一档）。
   */
  openCount?: number
  style?: string
  processingItemNames?: string[]
  /** 实际预填的**页面字段名**（`customerName` / `curtain_width` / …），供 `recognized-marker-*` 徽标 */
  recognizedFields: string[]
}

/**
 * 打开方式原文 → 开数（`1`~`4`）；认不出 / 表外档 ⇒ `undefined`（**不填，也不猜一档**）。
 *
 * 与内核 `recognizer._normalise_open_count` **同一份口径**（内核是硬闸，这里是二次防御：
 * 深通道 / 别的产出方也可能给出这一格）。表外档（`5开`）**不猜**：页面 `openCount` 只吃
 * `1`~`4`（`lib/order-craft-fields.ts::OPEN_COUNT_OPTIONS`），填表外档 = 控件上一档都不选中。
 */
export function openCountOf(raw: string): number | undefined {
  const text = raw.trim()
  const byText: Record<string, number> = {
    单开: 1,
    一开: 1,
    双开: 2,
    两开: 2,
    二开: 2,
    三开: 3,
    四开: 4,
  }
  for (const [label, count] of Object.entries(byText)) {
    if (text.includes(label)) return count
  }
  const numbers = text.match(/\d+/g) ?? []
  if (numbers.length !== 1) return undefined
  const count = Number(numbers[0])
  return Number.isInteger(count) && count >= 1 && count <= 4 ? count : undefined
}

/** 款式原文 → `单色` / `拼色`；认不出 ⇒ `undefined`（含「拼」优先判拼色，与内核同口径） */
export function styleOf(raw: string): string | undefined {
  const text = raw.trim()
  if (text.includes('拼')) return '拼色'
  if (['单色', '素色', '纯色'].some((word) => text.includes(word))) return '单色'
  return undefined
}

/**
 * **目录改名的别名表在 `lib/order-craft-fields.ts`**（`CRAFT_ITEM_NAME_ALIASES` / `craftItemKeyOf`）
 * —— 页面侧的「按名字找加工项」用的是**同一份**表（两边各写一份 = 同一真值两处口径，
 * 本仓反复复发的形态）。这里只消费它。
 */

/**
 * 加工项原文 → 目录名清单（顿号 / 逗号 / 分号 / 斜杠 / 空白分隔，去重 + 归一到**规范 key**）。
 *
 * ⚠️ **目录里没有的名字原样保留**（页面按目录逐名匹配，匹配不上的**只提示、不勾选**）——
 * 这里"纠正"一个名字就等于替客户改需求。
 * 唯一例外 = {@link craftItemKeyOf} 里登记的**改名别名**（V139：`韩折` ⇒ `韩褶`）——
 * 归一后页面按同一个 key 匹配目录，因此老目录里的「韩折」照样能勾上。
 */
export function processingItemNamesOf(raw: string): string[] {
  const names = raw
    .split(/[、,，;；/／\s]+/)
    .map((name) => name.trim())
    .filter((name) => name !== '')
    .map((name) => craftItemKeyOf(name))
  return Array.from(new Set(names))
}

/** 明细/数量 —— 尺寸之外的明细信息**不进 lineItems**（要选真 SKU，超出本包范围）⇒ 拼一行进备注 */
const ORDER_DETAIL_KEYS = ['items', 'quantity'] as const

/**
 * **推导链输入 → 识别字段键**的接线登记（issue #5349）—— 键名真值锚在识别内核
 * `backend/ai-agent-service/app/vision/targets.py` 的 `DERIVATION_INPUT_KEYS`
 * （由 `tests/unit/lib/image-recognize-derivation-equivalence.test.ts` 的「类级元守卫」逐条钉住：
 * 两端改名漂移 ⇒ 红；声明了却没接线 ⇒ 红）。
 *
 * 左边 = `OrderLineItem` 上**推导入参**的键（`orders/new/page.tsx::calcInputOf` 读的就是它们），
 * 右边 = 识别响应的字段键。**识别只提供输入，推导照旧跑在页面 / 算料引擎** ——
 * 本文件不得出现任何推导（判据 2，机械判据见同一个测试文件的扫描判据）。
 */
export const ORDER_DERIVATION_INPUT_KEYS = {
  width: 'curtain_width',
  height: 'curtain_height',
} as const

/**
 * 尺寸值 → 数（米）。**只收能直接进数字框的值**：非数 / 非正 ⇒ `undefined`（不填，交给商家手填）。
 *
 * 为什么必须在这里拦（而不是"交给数字框兜底"）：`Number('2.8米')` 是 `NaN` ⇒
 * 宽或高成了 `NaN` ⇒ 推导链 fail-closed **静默不发试算**（页面看着格子填上了、实际一个推导项都不产出）。
 * 与商品侧门幅的 `normalizedDoorWidth` 同一口径（只收数字，不编维度）。
 */
function metersOf(fields: RecognizedField[], key: string): number | undefined {
  const raw = valueOf(fields, key)
  if (raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/**
 * 尺寸预填**落到哪一行**（issue #5349）—— 纯函数半边（与 `craft-calc-request.ts::craftCalcParamsOf`
 * 拆出页面同一条理由：判据要能脱离 5000 行的建单页断言）。
 *
 * 规则：**第一行「宽与高都还空着」的行**（`null` = 还没填）；没有这样的行 ⇒ `-1`（一行都不动）。
 * ⚠️ **不覆盖**：一行只要已经填了宽**或**高，就是「这一行已经有尺寸主张」⇒ 跳过它
 * （把识别值塞进已有尺寸的行 = 用图上尺寸覆盖商家敲进去的数 ⇒ 米数错 ⇒ 钱错）。
 * ⚠️ **边界（有意保守）**：只剩一行「填了宽、缺高」时不补高（会落到 `-1`）—— 宁可少填一格，
 * 也不赌"识别出来的高属于哪一行"。
 */
export function sizeTargetLineIndex(
  lines: ReadonlyArray<{ width: number | null; height: number | null }>,
): number {
  return lines.findIndex((line) => line.width === null && line.height === null)
}

/**
 * 订单侧映射。
 *
 * 🔴 **只在字段当前为空时才填**（不覆盖用户已输入的内容）：订单侧填错收货信息
 * = 货发到错的人手上 ⇒ 「宁可不填」优于「覆盖」；填过的字段配 `[图片识别]` 徽标提醒复核。
 * `customer_phone` **原样使用**（内核已归一为 11 位）。
 * `items` / `quantity` **不动 lineItems**，拼一行 `[图片识别] 商品明细：…；数量：…` 追加进备注
 * （已有同一行则不重复追加）；**帘宽 / 帘高**（issue #5349）按
 * {@link ORDER_DERIVATION_INPUT_KEYS} 映射成**数**回传，落点见 {@link sizeTargetLineIndex}。
 */
export function buildOrderPrefill(
  fields: RecognizedField[],
  current: OrderPrefillCurrent,
): OrderPrefill {
  const prefill: OrderPrefill = { recognizedFields: [] }

  const fillBlank = (
    responseKey: string,
    pageKey: 'customerName' | 'customerPhone' | 'customerAddress',
    currentValue: string,
  ) => {
    const v = valueOf(fields, responseKey)
    if (!v || currentValue.trim() !== '') return
    prefill[pageKey] = v
    prefill.recognizedFields.push(pageKey)
  }

  fillBlank('customer_name', 'customerName', current.customerName)
  fillBlank('customer_phone', 'customerPhone', current.customerPhone)
  fillBlank('customer_address', 'customerAddress', current.customerAddress)

  // 尺寸（推导链的原始输入，issue #5349）：**只回传能被页面数字框直接吃下的数**
  // —— 认不出 / 非数 ⇒ 该键不出现（不填 0、不填默认值：缺输入时推导链自己会 fail-closed）
  const curtainWidth = metersOf(fields, ORDER_DERIVATION_INPUT_KEYS.width)
  if (curtainWidth !== undefined) {
    prefill.curtainWidth = curtainWidth
    prefill.recognizedFields.push(ORDER_DERIVATION_INPUT_KEYS.width)
  }
  const curtainHeight = metersOf(fields, ORDER_DERIVATION_INPUT_KEYS.height)
  if (curtainHeight !== undefined) {
    prefill.curtainHeight = curtainHeight
    prefill.recognizedFields.push(ORDER_DERIVATION_INPUT_KEYS.height)
  }

  // **客户写明的工艺要求**（issue #5794）：打开方式 / 款式 / 加工项 —— 用户口径「根据图中客户要求
  // 来决定工艺规格和加工项选择了，**不能选错**」。三格都只认**结构化值**（认不出 ⇒ 该键不出现，
  // 页面据此**一格都不动**）；工艺 / 加工项的**选中动作**在页面侧（本文件不碰任何推导，判据 2）。
  const openCount = openCountOf(valueOf(fields, 'open_count'))
  if (openCount !== undefined) {
    prefill.openCount = openCount
    prefill.recognizedFields.push('open_count')
  }
  const style = styleOf(valueOf(fields, 'style'))
  if (style !== undefined) {
    prefill.style = style
    prefill.recognizedFields.push('style')
  }
  const processingItemNames = processingItemNamesOf(valueOf(fields, 'processing_items'))
  if (processingItemNames.length > 0) {
    prefill.processingItemNames = processingItemNames
    prefill.recognizedFields.push('processing_items')
  }

  // 明细 / 数量：标签取响应里的 `label`（口径由内核给，前端不另写一份文案）
  const parts: string[] = []
  for (const key of ORDER_DETAIL_KEYS) {
    const hit = pickField(fields, key)
    if (hit && typeof hit.value === 'string') {
      parts.push(`${hit.label || key}：${hit.value.trim()}`)
    }
  }
  if (parts.length > 0) {
    const line = `${RECOGNIZE_SOURCE_TAG} ${parts.join('；')}`
    if (!current.remark.includes(line)) {
      prefill.remark = current.remark.trim() ? `${current.remark.trimEnd()}\n${line}` : line
      prefill.recognizedFields.push('remark')
    }
  }

  // 图上写明的整单备注（issue #9688 D-4）：与明细摘要**分开一行**（不覆盖商家自己写的备注）
  const imageRemark = valueOf(fields, 'remark')
  if (imageRemark) {
    const line = `${RECOGNIZE_SOURCE_TAG} 备注：${imageRemark}`
    if (!current.remark.includes(line)) {
      prefill.remark = prefill.remark
        ? `${prefill.remark}\n${line}`
        : current.remark.trim()
          ? `${current.remark.trimEnd()}\n${line}`
          : line
      prefill.recognizedFields.push('remark')
    }
  }

  return prefill
}