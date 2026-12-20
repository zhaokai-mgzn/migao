/**
 * 订单侧「**明细条目 → 匹配候选 → 用户选品 → 建订单行**」（issue #5345）—— 纯函数，不碰 React、不发请求。
 *
 * ## 它补的是哪一段
 * 包 1（#5321）交付时登记的未实装项：识别到的**商品明细只进备注、不建订单行** ⇒ 商家仍要照着手打一遍。
 * 缺的链路是「识别 + 给候选 + **人选** + 建行」，**不是**「识别即建行」（那是猜商品）。
 *
 * ## 四条铁律（都有机械判据，见 `tests/unit/lib/order-line-match.test.ts`）
 * 1. 🔴 **不猜商品**：匹配不到 ⇒ 只剩「都不是」；未选 / 选「都不是」/ 选了**没给过该条目**的商品
 *    ⇒ **一行都不建**（`buildableChoices` 是唯一放行口，判据 1）。
 * 2. 🔴 **不落库**：本模块零写端点调用 —— 它只产出**订单行的补丁**，「提交」永远是人的动作（判据 4）。
 * 3. 🔴 **门幅（`fabric_width`）不在这里**：唯一来源是**所选 SKU** 的 `doorWidth`
 *    （页面经 `parseDoorWidth` 取后随试算下发，issue #4877/#5349）—— 本面出现门幅标识符即红（判据 5）。
 * 4. 🔴 **单价只来自目录 / SKU**：图上写的价（`priceHint`）只作**复核提示**展示，
 *    绝不进 `unitPrice`（判据 6）。
 *
 * ⚠️ **候选理由必须用户读得到**（判据 2）：相似度用「重合 N/M 字」这种可核对的说法，
 * 不写「AI 推荐」这类黑箱文案；规格 / 分类命中逐条列出。
 */
import type { RecognizedField } from './api'

/**
 * 建行面**消费**的识别字段键 —— 与识别内核 `backend/ai-agent-service/app/vision/targets.py`
 * 的 order 字段表逐字对齐（元守卫见测试文件的「类级元守卫」组：改名漂移 / 多读一个键 / 私吞
 * 价格·门幅类键 ⇒ 红）。
 */
export const LINE_PATH_FIELD_KEYS = {
  items: 'items',
  quantity: 'quantity',
} as const

/**
 * 「**参考字段**」的键（issue #6529）—— 图上抄到、但内核**没采纳**的原文（置信度不足）。
 *
 * 它们的去向**不是表单**（一个字都不写），而是「按名称**查目录** ⇒ 给候选 ⇒ 商家点选」：
 * 读错的明细只变成一次检索词，而整格丢掉 ⇒ 商家连「图上写的型号在目录里查不到」都听不到。
 * 真值锚 = 识别内核 `backend/ai-agent-service/app/vision/targets.py::REFERENCE_KEYS`
 * （类级守卫见 `tests/unit/lib/order-line-match.test.ts`：两端键集不等 ⇒ 红）。
 */
export const REFERENCE_ONLY_FIELD_KEYS = ['items'] as const

/** 「都不是」的**选项 id**（与真商品 id 不可能撞：商品 id 是数字串 / uuid） */
export const NO_MATCH_CHOICE = '__none__'

/** 「都不是」的**用户可见文案**（判据 1：人永远有"都不对"这个出口） */
export const NO_MATCH_LABEL = '都不是'

/** 明细分隔符：识别内核把 `items` 定义成「商品名称清单，多个用顿号分隔」 */
const ENTRY_SPLIT = /[、，,;；\n]/
/** 图上写的价（`120元` / `120 块` / `120元/米`）—— **只作提示**，不进单价（判据 6） */
const PRICE_HINT = /(\d+(?:\.\d+)?)\s*(?:元|块)(?:\s*\/\s*(?:米|m|件|套|个|幅))?/
/** 带单位的量（`8米` / `2件`）—— 只用于**从匹配文本里剔除**，不用于逐条认数量 */
const QUANTITY_TOKEN = /(\d+(?:\.\d+)?)\s*(?:米|m|件|套|个|幅)/g
/** 候选条数上限（给用户挑的清单要短；排序见 `matchLineCandidates`） */
const CANDIDATE_LIMIT = 3

/**
 * 图上那一行的原文若与所选商品名**不同**（如带房间前缀「客厅 星空全遮光窗帘」），
 * 返回要留在行部位备注里的文案（#9688 D-3）；否则 `undefined`（不乱写备注）。
 */
export function originalLineRemarkOf(entryName: string, pickedName: string): string | undefined {
  const a = String(entryName ?? '').trim()
  const b = String(pickedName ?? '').trim()
  return a && a !== b ? `图上：${a}` : undefined
}

/** 取「有值」字段的值（空值 / 缺字段 ⇒ `''`；口径同 `image-recognize.ts`） */
function valueOf(fields: RecognizedField[], key: string): string {
  const hit = (fields || []).find((f) => f.key === key)
  return hit && typeof hit.value === 'string' ? hit.value.trim() : ''
}

/** 正数才收（`8米` / `8` ⇒ 8；`若干` / `0` ⇒ `null`：**不猜**） */
function positiveNumber(raw: string): number | null {
  const m = raw.match(/\d+(?:\.\d+)?/)
  if (!m) return null
  const value = Number(m[0])
  return Number.isFinite(value) && value > 0 ? value : null
}

/** 明细条目（**图上抄来的原文**）：名称 + 数量 + 图上写的价（提示用） */
export interface DetailEntry {
  /** 条目原文（一字不差，展示给商家核对） */
  name: string
  /**
   * 这一行图上写明的**帘宽 / 帘高**（米；issue #9677）—— 只有多行单（`line_items`）才有；
   * `null` = 没写 / 看不清（**不猜**：方向不明时内核已把两格都留空）。
   */
  width: number | null
  height: number | null
  /** 数量：**只有整张图只有一条明细时**才敢认（多条明细 + 一个数量 = 无从对应 ⇒ `null`，不猜） */
  quantity: number | null
  /** 图上写的价（如 `120元`）—— **复核提示**，绝不进单价（判据 6） */
  priceHint: string | null
  /**
   * **未采纳的参考条目**（issue #6529）：名称取自内核的 `reference`（图上抄到、但置信度不足
   * 没被采纳）。⇒ 数量一律 `null`（把已采纳的数量配到一个没核实的名称上就是猜）；
   * 它照旧进候选面板，商家据此听到「图上写的型号在目录里查不到」。
   */
  referenceOnly?: boolean
}

/**
 * 识别字段 ⇒ 明细条目（N 条 ⇒ N 个候选待选，判据 1）。
 *
 * ⚠️ 数量**不逐条猜**：多条明细时 `quantity` 一律为 `null`（⇒ 建行按 1，由商家在行上核对）。
 * 逐条从名称里抠数字看似聪明，但 `2.8米` 可能是宽、`8米` 可能是量、`120元` 是价 —— 认错就是钱错。
 */
/** 多行单的一行（与 ai-agent `line_items` / 前端 `PageFillLineItem` 同形；只在结构上依赖） */
export interface RecognizedLineItem {
  name: string
  quantity?: string | null
  width?: string | null
  height?: string | null
}

export function parseDetailEntries(
  fields: RecognizedField[],
  lineItems?: ReadonlyArray<RecognizedLineItem> | null,
): DetailEntry[] {
  // 多行单（issue #9677）：行级结构**优先于**扁平 `items` 串 —— 它带每行自己的数量 / 尺寸。
  // 没名字的行直接丢掉（内核已丢一次；这里是消费侧的第二道形状守卫）。
  const rows = (lineItems ?? []).filter(
    (row) => row && typeof row.name === 'string' && row.name.trim() !== '',
  )
  if (rows.length > 0) {
    return rows.map((row) => ({
      name: row.name.trim(),
      quantity: positiveNumber(String(row.quantity ?? '')),
      priceHint: priceHintOf(row.name),
      width: positiveNumber(String(row.width ?? '')),
      height: positiveNumber(String(row.height ?? '')),
    }))
  }

  const raw = valueOf(fields, 'items')
  // 未采纳的「参考」原文（issue #6529）：值**不采纳**（不填表、不进备注），但**照旧查目录** ——
  // 否则商家听不到「图上写的型号在目录里查不到」（同图生意管家会话说得出、页面却沉默）。
  const referenceOnly = raw === ''
  const text = raw || referenceOf(fields, 'items')
  if (text === '') return []
  const names = text
    .split(ENTRY_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s !== '')
  if (names.length === 0) return []
  // ⚠️ 参考条目不认数量：名称本身未被采纳 ⇒ `null`（建行按 1 + 面板提示核对，判据 1 同口径）
  const quantity =
    names.length === 1 && !referenceOnly ? positiveNumber(valueOf(fields, 'quantity')) : null
  return names.map((name) => ({
    name,
    quantity,
    priceHint: priceHintOf(name),
    width: null,
    height: null,
    ...(referenceOnly ? { referenceOnly: true } : {}),
  }))
}

/** 「参考」原文（`value` 为空时的 `reference`；口径 = 内核 `targets.py::REFERENCE_KEYS`） */
function referenceOf(fields: RecognizedField[], key: string): string {
  const hit = (fields || []).find(
    (f) => f.key === key && !(typeof f.value === 'string' && f.value.trim() !== ''),
  )
  const reference = hit?.reference
  return typeof reference === 'string' ? reference.trim() : ''
}

/** 条目原文里写的价（没有 ⇒ `null`，不编） */
export function priceHintOf(name: string): string | null {
  const m = name.match(PRICE_HINT)
  return m ? m[0] : null
}

/**
 * **货号归一**（issue #9665）：供应商 / 老系统写 `2659-4`，本系统存 `2659-04` —— 两者是
 * **同一个型号**。归一只做无损动作：小写 + 去分隔符 + 数字段去前导零；
 * **不**补零、**不**换分隔符（同识别内核「替 OCR 改字比不改更危险」的口径）。
 */
export function skuCodeKeyOf(skuCode: string | null | undefined): string {
  return String(skuCode ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((segment) => (/^\d+$/.test(segment) ? String(Number(segment)) : segment))
    .join('')
}

/** 检索关键词的分段符（空白 / 中英文标点）—— 与条目原文的顿号分隔**不是**同一件事 */
const KEYWORD_SEGMENT = /[\s,，、;；:：/\\|()（）\[\]【】{}<>《》·]+/
/** 纯数字 / 尺寸残留段（`2.8`、`6`）—— 查不出商品，只会把全量目录捞回来 */
const NUMERIC_SEGMENT = /^[\d.]+$/

/**
 * 识别条目 → 目录**检索关键词**（issue #9665）。按优先级返回（最多 2 个，页面依次试）。
 *
 * 为什么不能把条目原文直接当 keyword：图上写的是「雪尼尔遮光窗帘 客厅 6米」，而目录检索是
 * `name LIKE %kw% OR sku_code LIKE %kw%` —— 整串（含房间 / 数量）几乎必然 0 命中 ⇒
 * 面板只剩「都不是」，商家读到的是「目录里没有这个商品」（假否定）。
 *
 * 三条规则：
 * 1. **先剔**图上写的价（`120元/米`）与带单位的量（`6米`）—— 它们是复核提示 / 订单数量，
 *    不是商品标识（复用 {@link priceHintOf} 的同一份正则，不另写第二套）；
 * 2. 按空白 / 标点切成**语义段**，**最长段优先**（最可能是品名本体或型号）；
 * 3. 纯数字段丢掉（见 {@link NUMERIC_SEGMENT}）。
 * 干净条目（`2698-11` / `C31` / 单个品名）⇒ 只有一个关键词，与改前**逐字同口径**。
 */
export function searchKeywordsOf(name: string): string[] {
  const raw = String(name ?? '').trim()
  if (raw === '') return []
  const stripped = raw.replace(PRICE_HINT, ' ').replace(QUANTITY_TOKEN, ' ').trim()
  const cleaned = (stripped || raw)
    .replace(/\s+/g, ' ')
    .replace(/^[\s()（）\[\]【】]+|[\s()（）\[\]【】]+$/g, '')
    .trim()
  const segments = cleaned
    .split(KEYWORD_SEGMENT)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length >= 2 && !NUMERIC_SEGMENT.test(segment))
    .sort((a, b) => b.length - a.length)
  const keywords: string[] = []
  for (const keyword of [...segments, cleaned]) {
    if (keyword.length < 2 || keywords.includes(keyword)) continue
    keywords.push(keyword)
    if (keywords.length >= 2) break
  }
  return keywords
}

/** 匹配用的文本：**剔除图上写的价与带单位的量**，只留名称本体（否则「120元米」也参与相似度） */
function matchText(name: string): string {
  return name
    .replace(PRICE_HINT, ' ')
    .replace(QUANTITY_TOKEN, ' ')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]/g, '')
}

/** 候选商品（结构最小面 —— 目录列表 / 商品详情都满足它，不绑死某个 DTO） */
export interface LineCatalogProduct {
  id: string
  name: string
  /**
   * 货号 / 型号（`products.sku_code`）—— 目录的**第三个身份键**（issue #9665）。
   * 图上手写单里最常见的恰恰是型号（`2659-4`），只比商品名会把它判成「目录里没有」。
   */
  skuCode?: string | null
  specifications?: Record<string, string>
  categoryName?: string
}

export interface LineCandidate {
  productId: string
  productName: string
  /** 排序分（越大越靠前）；「都不是」恒为 0 且排在末位 */
  score: number
  /** **用户读得到**的理由（判据 2）：名称相似度 + 规格 / 分类命中 */
  reason: string
}

/** 名称相似度：字符重合（Jaccard）—— 中文商品名没有空格可切词，重合率是商家能核对的说法 */
function nameSimilarity(a: string, b: string): { score: number; common: number; union: number } {
  const setA = new Set(a)
  const setB = new Set(b)
  let common = 0
  for (const ch of setA) if (setB.has(ch)) common += 1
  const union = setA.size + setB.size - common
  return { score: union === 0 ? 0 : common / union, common, union }
}

/**
 * **货号命中**（issue #9665）：型号是目录的身份键，与名称 / 规格 / 分类并列。
 *
 * 为什么需要它：图上写 `2659-4` 时后端按 `sku_code` 能查到商品，但候选打分只比商品名
 * （内部商品名是「奶油风纯色遮光窗帘」）⇒ 零重合 ⇒ 商家看到的仍是「目录里没有」。
 * ⚠️ **短货号不参与**（`28` / `1` 会把半个目录拽进来）：归一后 ≥3 位才比对。
 */
function skuHits(entryName: string, product: LineCatalogProduct): string[] {
  const entryKey = matchText(entryName)
  const code = skuCodeKeyOf(product.skuCode)
  if (code.length < 3 || entryKey.length < 3) return []
  if (!entryKey.includes(code) && !code.includes(entryKey)) return []
  return [`货号命中：${String(product.skuCode).trim()}`]
}

/** 规格 / 分类命中（条目名里出现了目录里登记的那个值 ⇒ 说明商家写的就是它） */
function specHits(entryName: string, product: LineCatalogProduct): string[] {
  const hits: string[] = []
  for (const [key, value] of Object.entries(product.specifications ?? {})) {
    const v = String(value ?? '').trim()
    if (v.length >= 2 && entryName.includes(v)) hits.push(`规格命中：${key}「${v}」`)
  }
  const category = String(product.categoryName ?? '').trim()
  if (category.length >= 2 && entryName.includes(category)) hits.push(`分类命中：${category}`)
  return hits
}

/**
 * 明细条目 ⇒ **匹配候选**（按分排序、附理由、最多 {@link CANDIDATE_LIMIT} 条）。
 *
 * 分 = 名称重合率 + 包含加成 + 规格/分类命中加成；**零重合 ⇒ 不给候选**（宁可少给，也不编）。
 * ⚠️ 这里**只排序 + 解释**，不替用户拍板 —— 选品是人的动作（判据 1/7）。
 */
export function matchLineCandidates(
  entry: DetailEntry,
  catalog: ReadonlyArray<LineCatalogProduct>,
): LineCandidate[] {
  const entryText = matchText(entry.name)
  const scored: LineCandidate[] = []
  for (const product of catalog || []) {
    const productText = matchText(product.name)
    if (entryText === '' || productText === '') continue
    const { score: similarity, common, union } = nameSimilarity(entryText, productText)
    const contained = entryText.includes(productText) || productText.includes(entryText)
    // 货号命中排在理由最前：它是**最硬**的身份证据（图上写的就是这个型号），
    // 而名称重合率对「型号 vs 内部商品名」本来就量不出来。
    const hits = [...skuHits(entry.name, product), ...specHits(entry.name, product)]
    const skuHit = hits.length > 0 && hits[0].startsWith('货号命中')
    const score = similarity + (contained ? 0.35 : 0) + hits.length * 0.2 + (skuHit ? 0.6 : 0)
    if (score <= 0) continue // 一个字都不重合 ⇒ **不给候选**（不硬凑）
    const similarityText = contained
      ? `名称包含「${product.name}」`
      : `名称相似：与「${product.name}」重合 ${common}/${union} 字`
    scored.push({
      productId: product.id,
      productName: product.name,
      score,
      reason: [`${similarityText}（重合 ${common}/${union} 字）`, ...hits].join('；'),
    })
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.productName.localeCompare(b.productName) ||
        a.productId.localeCompare(b.productId),
    )
    .slice(0, CANDIDATE_LIMIT)
}

/** 「都不是」选项（**恒在末位**：匹不匹配得上都要给这个出口） */
export const NO_MATCH_OPTION: LineCandidate = {
  productId: NO_MATCH_CHOICE,
  productName: NO_MATCH_LABEL,
  score: 0,
  reason: '都不是 / 匹配不到 ⇒ 不建行（明细留在备注，可照旧手工选商品）',
}

/** 面板上真正渲染的选项 = 候选 + 「都不是」（顺序即显示顺序，判据 1） */
export function pickerOptionsFor(
  entry: DetailEntry,
  catalog: ReadonlyArray<LineCatalogProduct>,
): LineCandidate[] {
  return [...matchLineCandidates(entry, catalog), NO_MATCH_OPTION]
}

/** 用户在面板上做出的选择（`productId === NO_MATCH_CHOICE` ⇒ 明确放弃这条） */
export interface EntryChoice {
  entry: DetailEntry
  productId: string
}

/**
 * 选择集 ⇒ **可建的（条目, 商品）对** —— 建行的**唯一放行口**（判据 1/7）。
 *
 * 放行条件两条，缺一不可：
 * ① 不是「都不是」（用户没放弃）；
 * ② 该商品**在这一条目的候选里出现过**（页面不能替用户挑一个没给过他的商品 —— 那就是"猜商品"）。
 * ⚠️ 空选择集 ⇒ 空结果：**识别本身一行都不建**，建行必须经过「人选」这一步（判据 7）。
 */
export function buildableChoices(
  choices: ReadonlyArray<EntryChoice>,
  catalog: ReadonlyArray<LineCatalogProduct>,
): { entry: DetailEntry; product: LineCatalogProduct }[] {
  const built: { entry: DetailEntry; product: LineCatalogProduct }[] = []
  for (const choice of choices || []) {
    if (choice.productId === NO_MATCH_CHOICE) continue
    const product = (catalog || []).find((p) => p.id === choice.productId)
    if (!product) continue
    const offered = matchLineCandidates(choice.entry, catalog).some(
      (c) => c.productId === product.id,
    )
    if (!offered) continue
    built.push({ entry: choice.entry, product })
  }
  return built
}

/** 订单行上的 SKU（结构最小面：页面本地的 `OrderProductSku` 与 `types.ProductSku` 都满足它） */
export interface RecognizedLineSku {
  id: string
  colorId: string
  doorWidth?: string
  price: number
  stock?: number
}

/**
 * 建行**补丁**（喂给 `{...createEmptyLineItem(), product: 详情, ...patch}`）。
 *
 * 🔴 两个"不在这里"是**有意**的（判据 5/6）：
 * - **门幅**不在这里 —— 唯一来源是 `selectedSku.doorWidth`（页面经 `parseDoorWidth` 取）；
 * - **单价**只来自 `selectedSku.price`；图上写的价只出现在 `priceHint`（提示用）。
 * ⚠️ **不猜规格**：只有**唯一**规格时才定下颜色 / 门幅（⇒ 单价才有真值）；
 * 多规格 ⇒ `selectedSku: null` + `unitPrice: 0` + `note` 让商家去选（与 #4877「没有缺省门幅」同口径）。
 */
export interface RecognizedLinePatch {
  quantity: number
  unitPrice: number
  /** 这一行图上写明的帘宽 / 帘高（米）；`null` = 没写（不猜）—— 建行时直接落进行状态 */
  width: number | null
  height: number | null
  /** 尺寸徽标键（只有图上真的写了的维度才登记）—— 与手工填的尺寸区分开 */
  recognizedSizeKeys: string[]
  selectedColorId: string | null
  selectedSku: RecognizedLineSku | null
  /** 来源标记（判据 3）：识别建的行 ≠ 手填的行 —— 徽标口径 = `[图片识别]` */
  recognizedLine: true
  /** 图上写的价（**复核提示**，不进 `unitPrice`） */
  priceHint: string | null
  /** 需要商家注意的一句话（多规格 / 数量未能逐条对应） */
  note: string | null
}

export function recognizedLinePatchOf(
  entry: DetailEntry,
  skus: ReadonlyArray<RecognizedLineSku> | null | undefined,
): RecognizedLinePatch {
  const available = skus ?? []
  const sku = available.length === 1 ? available[0] : null
  const notes: string[] = []
  if (available.length > 1) {
    notes.push(`该商品有 ${available.length} 个规格（颜色 × 门幅）⇒ 系统不猜，请在行上选规格`)
  } else if (available.length === 0) {
    notes.push('该商品没有可用规格（颜色 × 门幅）⇒ 请在行上先补规格')
  }
  if (entry.quantity === null) notes.push('数量按 1 建行（图上数量未能逐条对应）—— 请核对')
  return {
    // 数量：识别只提供输入，**不猜**（多条明细时 `entry.quantity` 为 null ⇒ 1）
    quantity: entry.quantity ?? 1,
    // 尺寸（issue #9677）：只有该行图上写明了才落值；徽标与值同源（没值就不标）
    width: entry.width,
    height: entry.height,
    recognizedSizeKeys: [
      entry.width !== null ? 'curtain_width' : null,
      entry.height !== null ? 'curtain_height' : null,
    ].filter((key): key is string => key !== null),
    // 单价：**只来自所选 SKU**（判据 6）
    unitPrice: sku ? Number(sku.price) || 0 : 0,
    selectedColorId: sku ? sku.colorId : null,
    selectedSku: sku,
    recognizedLine: true,
    priceHint: entry.priceHint,
    note: notes.length > 0 ? notes.join('；') : null,
  }
}