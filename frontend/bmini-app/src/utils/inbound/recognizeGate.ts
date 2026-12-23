/**
 * 识别结果的**门禁与前填口径**（issue #5052 P3；设计 §6.3 / §6.4）
 *
 * 服务端已经守住了两条红线（`WorkerInboundService.recognize`：零命中不建品、降级不预填）。
 * 前端这一层的职责是**不许在后面把它拆掉**：
 *
 * | 判据 | 端侧的坏形态（本模块要防的） |
 * |---|---|
 * | §6.3 零命中 ⇒ 拒绝入库、不自动建品 | 页面拿不到 `skuId` 却仍允许提交 ⇒ 或者更坏：**自己造一个产品** |
 * | §6.3 多命中 ⇒ 工人消歧 | 页面**替工人挑第一个**（"猜"就是这里发生的） |
 * | §6.4 不确定 ⇒ 不预填 | 页面把降级文案里的品名/色号塞进输入框，工人直接点确认 ⇒ 账上多一个假 SKU |
 *
 * ⚠️ 「不自动建品」在端侧是**结构事实**：本文件与 `services/workerInboundService.ts` 里
 * **不存在**任何建商品 / 建 SKU 的端点调用（守卫扫源码面；新增一个 ⇒ 红）。
 *
 * ⚠️ 数量口径**不在端侧重写**（照实登记；issue #6812 起**数量 = 卷数**、**卷长 = 每卷米数**，
 * 入库米数 = 卷数 × 卷长）：真值 = 服务端（卷数为**正整数**、卷长 `> 0` 且最多 2 位小数、
 * 乘积必须是 0.1 米的整数倍；缺卷长 / 非整数卷数 ⇒ 422 带可行动文案）⇒ 端侧只做
 * 「填没填」这一层，**既不换算乘积、也不做数值判定**，服务端 400/422 的文案**原样上屏**
 * （理由见 `./truth` 文件头的 TS6059 实测）。
 */

/** 命中的既有 SKU（读面 = `WorkerInboundSkuMatch`） */
export interface SkuMatch {
  /** 雪花号 id —— 服务端**有意**序列化成 JSON 字符串（> 2^53）⇒ 端侧原样透传，禁止 Number() */
  skuId: string
  productId?: string | null
  productName?: string | null
  /** 商品货号（`products.sku_code`，例 2659）—— 「货号」展示这一格（issue #10096） */
  productCode?: string | null
  /** 规格编码（`product_skus.sku_code`，例 2659-04-28）—— 只作为 productCode 缺失时的兜底 */
  skuCode?: string | null
  colorName?: string | null
  doorWidth?: string | null
  stock?: number | string | null
}

/**
 * 已选货号的人读文案（2026-12-18，issue #10096）：操作员看不懂裸 SKU 编码
 * 「2659-08-28」，改按「货号 / 颜色 / 门幅」三个可核对的字段展示；
 * 缺的字段明说「未填」，不静默省略（少一格会让工人以为系统没这一项）。
 */
export function skuChoiceText(match: SkuMatch | null | undefined): string {
  if (!match) return '还没选货号'
  const code = match.productCode || match.skuCode || '未填'
  return `货号 ${code} · 颜色 ${match.colorName || '未填'} · 门幅 ${match.doorWidth || '未填'}`
}

/** 零命中时给工人看的话（**可行动**：说清「系统不会自动建品」+ 三条出路） */
export const NO_SKU_MATCH_MESSAGE =
  '这个识别结果在系统里没有对应的货号/色号，不能入库（系统不会自动建品）。可以按货号或色名搜一下已有货号，或核对标签是否拍清楚，或让文员先建档。'

/** 多命中时给工人看的话（**不许替他猜**） */
export const AMBIGUOUS_SKU_MESSAGE = '识别到多个可能的货号/色号，请自己核对实物后选一个（系统不替你挑）。'

export type SkuGateOutcome =
  | { kind: 'matched'; match: SkuMatch }
  | { kind: 'ambiguous'; matches: SkuMatch[]; message: string }
  | { kind: 'none'; message: string }

/**
 * SKU 匹配门禁（§6.3）。
 *
 * - **1 条** ⇒ `matched`（可预选，但页面仍要让工人核对 —— 裁定 4「AI 识别 + 人工确认」）；
 * - **多条** ⇒ `ambiguous`（工人消歧；**服务端与前端都不许猜**）；
 * - **0 条** ⇒ `none`（拒绝入库；**不建品、不建 SKU、不落台账**）。
 */
export function evaluateSkuGate(matches: SkuMatch[] | null | undefined): SkuGateOutcome {
  const list = Array.isArray(matches) ? matches.filter((m) => m && m.skuId !== undefined && m.skuId !== null) : []
  if (list.length === 0) return { kind: 'none', message: NO_SKU_MATCH_MESSAGE }
  if (list.length === 1) return { kind: 'matched', match: list[0] }
  return { kind: 'ambiguous', matches: list, message: AMBIGUOUS_SKU_MESSAGE }
}

/** 服务端识别字段表的一格（`WorkerInboundRecognizeResponse.fields` 原样透传，端侧不重建） */
export interface RecognizeField {
  /** 字段键（`model_no` / `product_name` / `color_name` / `quantity_meters` / `barcode`） */
  key?: string | null
  /** 中文名（页面上屏用这个，不用键） */
  label?: string | null
  /** 认出来的值；空 ⇒ 这一格没认出来，要工人自己填 */
  value?: string | null
  /** 留空理由（`value` 为空时由识别侧给） */
  reason?: string | null
}

/** 没认出来的格子给工人看的话（说清「要自己填」，不是「没有」） */
export const FIELD_NOT_RECOGNIZED = '没认出来（请自己填）'

/** 逐格结果的展示行（`{ key, label, text }`；`text` 已折好「没认出来」） */
export interface RecognizedFieldRow {
  key: string
  label: string
  text: string
}

/**
 * 识别回执 ⇒ **逐格结果**（issue #7759）。
 *
 * 服务端一直在回 `fields`（每格的值 + 来源 + 留空理由），而端侧原来**根本不读它** ——
 * 工人只看到「没有匹配到任何已有货号」，看不到「系统把这一格读成了什么」，
 * 于是既没法自查，也没法转述给文员。这里把它变成可上屏的行（**只读展示**：
 * 不参与预填、不改任何门禁判定 —— 预填仍由 `prefillFromRecognize` 按 §6.4 决定）。
 */
export function recognizedFieldRows(response: RecognizeLike | null | undefined): RecognizedFieldRow[] {
  const list = Array.isArray(response?.fields) ? (response?.fields as RecognizeField[]) : []
  const rows: RecognizedFieldRow[] = []
  for (const field of list) {
    if (!field || !field.key) continue
    const key = String(field.key)
    const text = String(field.value ?? '').trim()
    rows.push({ key, label: String(field.label || key), text: text || FIELD_NOT_RECOGNIZED })
  }
  return rows
}

/** 服务端识别回执里本页用到的字段（其余原样透传，不在端侧重算） */
export interface RecognizeLike {
  path?: string | null
  degraded?: boolean | null
  requiresManualEntry?: boolean | null
  barcode?: string | null
  productName?: string | null
  colorName?: string | null
  quantityMeters?: string | null
  /** 型号 / 货号候选（issue #7759；服务端用它做货号匹配，端侧只展示） */
  modelNo?: string | null
  /** 本次匹配**实际采用**的门幅（米）。数字真值在服务端，端侧不写第二份常量 */
  doorWidth?: string | null
  /** true ⇒ 标签**没印门幅**，本次按行业标准默认值取档（页面用陈述句说明，不做惊叹式提示） */
  doorWidthAssumed?: boolean | null
  skuMatches?: SkuMatch[] | null
  /** 逐格识别结果（`{ key, label, value, source, reason }`）—— 页面上屏用，见 `recognizedFieldRows` */
  fields?: RecognizeField[] | null
  message?: string | null
}

export interface PrefillResult {
  /** 是否**预填**了候选（false ⇒ 输入框留空，工人手输；卷数那格恒为默认 `1`，不算"预填"） */
  prefillUsed: boolean
  productName: string
  colorName: string
  /** 🔴 **卷数**（issue #6812 起「数量」= 卷数）—— **恒为默认 `'1'`**，端侧不预填别的卷数 */
  quantity: string
  /** 每卷米数（**识别到的 `quantityMeters` 填这里**，不再填"数量"）；空 = 工人手输 */
  rollLengthM: string
  /** 给工人看的说明（永远非空：说清本次是「已预填，请核对」还是「不确定，请手输」） */
  notice: string
  gate: SkuGateOutcome
}

/**
 * 识别回执 ⇒ 表单初值（§6.4「不确定 = 不预填」）。
 *
 * 🔴 三条不预填的触发条件（任一命中 ⇒ **品名 / 色号 / 卷长三格全部留空**，只保留条码原文
 * 给工人对照；卷数那格仍是**默认 1**——它本来就有值，与"预填识别结果"是两件事）：
 * ① `degraded`（vision 降级 / 一格都没认出来）；② `requiresManualEntry`；③ **SKU 零命中**。
 * 红证：让降级分支也预填 ⇒ 判据必红。
 */
export function prefillFromRecognize(response: RecognizeLike | null | undefined): PrefillResult {
  const res = response || {}
  const gate = evaluateSkuGate(res.skuMatches)
  const blank = (): PrefillResult => ({
    prefillUsed: false,
    productName: '',
    colorName: '',
    quantity: '1',
    rollLengthM: '',
    notice: String(res.message || '').trim() || '识别不确定，请手工录入品名、色号与每卷米数（系统不猜、不编造）。',
    gate,
  })

  if (!res || res.degraded || res.requiresManualEntry || gate.kind === 'none') {
    return blank()
  }

  const match = gate.kind === 'matched' ? gate.match : null
  const productName = String(res.productName || match?.productName || '').trim()
  const colorName = String(res.colorName || match?.colorName || '').trim()
  // 识别到的米数 ⇒ **卷长**（issue #6812：语义从「入库米数」改成「每卷米数」；卷数不由识别结果决定）
  const rollLengthM = String(res.quantityMeters ?? '').trim()

  // 三格全空 = 没有可预填的内容 ⇒ 视作「不预填」（避免"预填了一个空表单"的假动作）
  if (!productName && !colorName && !rollLengthM) return blank()

  return {
    prefillUsed: true,
    productName,
    colorName,
    quantity: '1',
    rollLengthM,
    notice:
      gate.kind === 'ambiguous'
        ? AMBIGUOUS_SKU_MESSAGE
        : String(res.message || '').trim() || '已按识别结果预填，请核对实物后确认。',
    gate,
  }
}

/** 建草稿前的端侧闸（服务端仍会独立校验一遍 —— 端侧只是别让用户白填） */
export interface DraftInput {
  productId?: string | null
  /** 雪花号 id（字符串，原样回传；后端出参形态，issue #6340） */
  skuId?: string | null
  /** **卷数**（issue #6812 起「数量」= 卷数；页面默认 `'1'`） */
  quantity?: string | number | null
  /** **每卷米数**（issue #6812）—— 端侧只判「填没填」，数值口径（正整数卷数 / >0 且 ≤2 位小数 /
   * 乘积为 0.1 的整数倍）唯一真值在服务端，服务端 400/422 文案原样上屏 */
  rollLengthM?: string | number | null
  /** 工人是否已点过「我确认」（§6.5「不做免确认」） */
  confirmed?: boolean
}

export interface DraftCheck {
  ok: boolean
  message: string
}

/**
 * 建草稿的准入（**端侧只拦"结构上不可能成功"的那几种**）：
 * ① 必须已选**既有** SKU（零命中 ⇒ `evaluateSkuGate` 已拦；这里再兜一次结构性判断）；
 * ② **卷长必须填了**（issue #6812：识别不到米数时就是这格空着 ⇒ 端侧先拦，省一次 422）。
 * 数值口径（卷数正整数 / 卷长上限 / 米数粒度）由服务端判定，400/422 的文案原样上屏
 * —— 端侧不重写第二份口径、**也不在端侧算乘积**；
 * ③ 必须已人工确认（未确认 ⇒ 不提交；服务端另有 409）。
 */
export function checkDraftInput(input: DraftInput): DraftCheck {
  if (!input.productId || input.skuId === undefined || input.skuId === null) {
    return { ok: false, message: NO_SKU_MATCH_MESSAGE }
  }
  if (String(input.rollLengthM ?? '').trim() === '') {
    return { ok: false, message: '请填写卷长（米/卷），入库米数 = 卷数 × 卷长（系统会核对米数）' }
  }
  if (!input.confirmed) {
    return { ok: false, message: '请先核对实物并勾选「我确认」后再提交（过账不可撤销）' }
  }
  return { ok: true, message: '' }
}
