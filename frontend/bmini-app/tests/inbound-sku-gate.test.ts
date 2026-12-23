// case_ids: BM-017, BM-052
/**
 * **SKU 匹配门禁 / 不确定不预填 / 卷数·卷长口径**（issue #5052 P3；设计 §6.3 / §6.4，验收判据 2 / 3；
 * 口径改判见 issue #6812）
 *
 * | # | 判据 | 红证（怎么让它单独变红） |
 * |---|---|---|
 * | C1 | **零命中 ⇒ 不落库、不建品、不建 SKU**：门禁返回 `none`，且提交闸拒绝 | 允许无 sku 提交 ⇒ 红 |
 * | C2 | **不确定不预填**：`degraded` / `requiresManualEntry` / 零命中 ⇒ 品名/色号/**卷长**留空 + 可行动提示（卷数恒为默认 `1`） | 降级也预填 ⇒ 红 |
 * | C3 | **多命中由工人消歧**：不替工人挑（不返回 matched） | 自动取第一条 ⇒ 红 |
 * | C4 | 端侧**只拦结构上不可能成功**的（缺 SKU / 缺**卷长** / 未确认）；数值口径唯一真值在服务端，端侧不重写 | 端侧另写一套数值规则 ⇒ 红（源码面） |
 * | C5 | 「不自动建品」在端侧是**结构事实**：入库模块里不存在任何建品 / 建 SKU 的调用 | 加一个 `POST /api/admin/products` ⇒ 红 |
 * | C6 | **口径改判（#6812）**：识别到的 `quantityMeters` 落进**卷长**、**卷数恒 '1'** | 米数仍填「数量」⇒ 红（`quantity==='1'` / `rollLengthM==='60.5'` 两条断言同时红） |
 */
import fs from 'fs'
import path from 'path'
import {
  AMBIGUOUS_SKU_MESSAGE,
  FIELD_NOT_RECOGNIZED,
  NO_SKU_MATCH_MESSAGE,
  checkDraftInput,
  evaluateSkuGate,
  prefillFromRecognize,
  recognizedFieldRows,
  skuChoiceText,
  type PrefillResult,
  type RecognizeLike,
} from '../src/utils/inbound/recognizeGate'
import { INBOUND_PAGE_SCOPE_FILES } from '../src/utils/inbound/gaps'
import { BMINI_ROOT } from './helpers/h5PlatformLists'

// skuId 的出参形态是**字符串**（雪花号 > 2^53，issue #6340）⇒ 端侧类型与语料都是 string
const SINGLE = { skuId: '9', productId: 'p1', productName: '遮光布', skuCode: 'MG-1001', colorName: '米白' }
const OTHER = { skuId: '10', productId: 'p2', productName: '遮光布', skuCode: 'MG-1002', colorName: '米白' }

/**
 * 与 C2 同口径的纯判定（注入式红证用）。
 * 注意第 3 格是 **`rollLengthM`**（issue #6812 起「数量」= 卷数，卷数恒为默认 `1`
 * ⇒ 它**不参与**"不预填"判定：留 `'1'` 是默认值，不是预填了识别结果）。
 */
function prefillProblems(response: RecognizeLike, out: PrefillResult): string[] {
  const mustBeBlank =
    !!response.degraded || !!response.requiresManualEntry || (response.skuMatches || []).length === 0
  const problems: string[] = []
  if (mustBeBlank && (out.productName || out.colorName || out.rollLengthM)) {
    problems.push('不确定 / 零命中却预填了候选')
  }
  if (mustBeBlank && out.prefillUsed) problems.push('不确定 / 零命中却标了 prefillUsed')
  if (!out.notice.trim()) problems.push('没有给工人任何说明（静默）')
  return problems
}

describe('已选货号的人读展示（issue #10096）', () => {
  it('按「货号 / 颜色 / 门幅」展示；缺的字段明说未填；未选明说还没选', () => {
    expect(
      skuChoiceText({ skuId: '9', productCode: '2659', skuCode: '2659-08-28', colorName: '月落雾灰', doorWidth: '2.8' }),
    ).toBe('货号 2659 · 颜色 月落雾灰 · 门幅 2.8')
    // 老回执没有 productCode 时退回规格编码兜底（不显示成「未填」）
    expect(skuChoiceText({ skuId: '9', skuCode: 'MG-1', colorName: null, doorWidth: null })).toContain('货号 MG-1')
    expect(skuChoiceText({ skuId: '9', skuCode: 'MG-1', colorName: null, doorWidth: null })).toContain('颜色 未填')
    expect(skuChoiceText({ skuId: '9', skuCode: 'MG-1', colorName: null, doorWidth: null })).toContain('门幅 未填')
    expect(skuChoiceText(null)).toBe('还没选货号')
  })
})

describe('SKU 匹配门禁与预填口径', () => {
  it('C1 零命中 ⇒ none（拒绝入库，文案说清"不会自动建品"）', () => {
    const gate = evaluateSkuGate([])
    expect(gate.kind).toBe('none')
    if (gate.kind === 'none') {
      expect(gate.message).toBe(NO_SKU_MATCH_MESSAGE)
      expect(gate.message).toContain('不会自动建品')
    }
    // null / undefined 同样按零命中处置（服务端也可能不下发该键）
    expect(evaluateSkuGate(null).kind).toBe('none')
    expect(evaluateSkuGate(undefined).kind).toBe('none')
  })

  it('C1 零命中时提交闸拒绝（没有 skuId 就没有入库）', () => {
    const check = checkDraftInput({ productId: null, skuId: null, quantity: '1', rollLengthM: '60.5', confirmed: true })
    expect(check.ok).toBe(false)
    expect(check.message).toContain('不会自动建品')
    // 只有 productId 没有 skuId（库存权威在 SKU 级）也不放行
    const half = checkDraftInput({ productId: 'p1', skuId: null, quantity: '1', rollLengthM: '60.5', confirmed: true })
    expect(half.ok).toBe(false)
  })

  it('C3 多命中 ⇒ ambiguous（工人消歧，端侧不挑第一条）', () => {
    const gate = evaluateSkuGate([SINGLE, OTHER])
    expect(gate.kind).toBe('ambiguous')
    if (gate.kind === 'ambiguous') {
      expect(gate.matches).toHaveLength(2)
      expect(gate.message).toBe(AMBIGUOUS_SKU_MESSAGE)
      expect(gate.message).toContain('不替你挑')
    }
  })

  it('C2 degraded ⇒ 三格全空（品名/色号/卷长）+ 卷数是默认 1 + 提示人工录入（不编造）', () => {
    const response: RecognizeLike = {
      path: 'vision',
      degraded: true,
      requiresManualEntry: true,
      productName: '遮光布',
      colorName: '米白',
      quantityMeters: '60.5',
      skuMatches: [SINGLE],
      message: '识别不确定，请手工录入',
    }
    const out = prefillFromRecognize(response)
    expect(out.prefillUsed).toBe(false)
    expect([out.productName, out.colorName, out.rollLengthM]).toEqual(['', '', ''])
    expect(out.quantity).toBe('1')
    expect(out.notice).toContain('手工录入')
  })

  it('C2 requiresManualEntry（即使没标 degraded）⇒ 同样不预填', () => {
    const out = prefillFromRecognize({
      requiresManualEntry: true,
      productName: '遮光布',
      colorName: '米白',
      skuMatches: [SINGLE],
    })
    expect(out.prefillUsed).toBe(false)
    expect(out.productName).toBe('')
  })

  it('C2 零命中（未标降级）⇒ 不预填（否则工人一点确认就落一个假 SKU）', () => {
    const out = prefillFromRecognize({
      productName: '遮光布',
      colorName: '米白',
      quantityMeters: '60.5',
      skuMatches: [],
    })
    expect(out.prefillUsed).toBe(false)
    expect(out.productName).toBe('')
    expect(out.gate.kind).toBe('none')
  })

  it('C2 🔴 红证：让降级分支也预填 ⇒ 同一个判定函数必判红', () => {
    const degraded: RecognizeLike = { degraded: true, productName: '遮光布', skuMatches: [SINGLE] }
    const correct = prefillFromRecognize(degraded)
    expect(prefillProblems(degraded, correct)).toEqual([])
    // 注入：降级却预填
    expect(prefillProblems(degraded, { ...correct, prefillUsed: true, productName: '遮光布' })).not.toEqual([])
  })

  it('C2 🔴 红证：降级时把识别到的米数预填进「卷长」⇒ 同一判定必判红（#6812 新口径的靶心）', () => {
    const degraded: RecognizeLike = {
      degraded: true,
      productName: '遮光布',
      quantityMeters: '60.5',
      skuMatches: [SINGLE],
    }
    const out = prefillFromRecognize(degraded)
    expect(out.rollLengthM).toBe('')
    expect(prefillProblems(degraded, out)).toEqual([])
    // 注入：降级却把米数预填进卷长（旧口径的形态：识别结果照样往输入框塞）
    expect(prefillProblems(degraded, { ...out, rollLengthM: '60.5' })).not.toEqual([])
  })

  it('C6 识别到的米数落进**卷长**、卷数恒为 `1`（#6812 口径改判的靶心）', () => {
    const res: RecognizeLike = {
      path: 'barcode_decode',
      barcode: 'MG-1001',
      skuMatches: [SINGLE],
      productName: '遮光布',
      colorName: '米白',
      quantityMeters: '60.5',
      message: '条码命中已有货号，请核对后填写米数。',
    }
    const out = prefillFromRecognize(res)
    expect(out.rollLengthM).toBe('60.5')
    expect(out.quantity).toBe('1')
    // 反向：识别不到米数 ⇒ 卷长留空（不许在端侧"猜"一个卷长），卷数仍是默认 1
    const noMeters = prefillFromRecognize({ skuMatches: [SINGLE], productName: '遮光布' })
    expect(noMeters.rollLengthM).toBe('')
    expect(noMeters.prefillUsed).toBe(true)
    expect(noMeters.quantity).toBe('1')
  })

  it('唯一命中 ⇒ 预填（供工人核对），且提示「请核对」而非「已入库」', () => {
    const out = prefillFromRecognize({
      path: 'barcode_decode',
      barcode: 'MG-1001',
      skuMatches: [SINGLE],
      productName: '遮光布',
      colorName: '米白',
      quantityMeters: '60.5',
      message: '条码命中已有货号，请核对后填写米数。',
    })
    expect(out.prefillUsed).toBe(true)
    expect(out.productName).toBe('遮光布')
    expect(out.gate.kind).toBe('matched')
    expect(out.notice).toContain('核对')
  })

  it('C4 端侧只拦"结构上不可能成功"的：缺 SKU / 缺卷长 / 未确认', () => {
    const base = { productId: 'p1', skuId: '9', confirmed: true }
    expect(checkDraftInput({ ...base, quantity: '1', rollLengthM: '67.2' }).ok).toBe(true)
    for (const empty of ['', '   ']) {
      const check = checkDraftInput({ ...base, quantity: '1', rollLengthM: empty })
      expect(check.ok).toBe(false)
      expect(check.message).toContain('请填写卷长')
    }
    expect(checkDraftInput({ productId: null, skuId: null, quantity: '1', rollLengthM: '67.2', confirmed: true }).ok).toBe(false)
    expect(checkDraftInput({ ...base, quantity: '1', rollLengthM: '67.2', confirmed: false }).ok).toBe(false)
  })

  it('C4 数值口径**不在端侧重写**（服务端是唯一真值：卷数为正整数 / 卷长 > 0 且最多 2 位小数 / 米数 0.1 粒度）', () => {
    const code = fs
      .readFileSync(path.join(BMINI_ROOT, 'src/utils/inbound/recognizeGate.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    // 端侧不许出现数值判定（小数位、正负、下限）—— 那就是第二份口径，迟早与服务端漂移
    for (const pattern of [/Number\(/, /parseFloat/, /\\\\d\+\\\\.\\\\d/, /toFixed/, /\*\s*10\b/]) {
      expect({ pattern: String(pattern), hit: pattern.test(code) }).toEqual({ pattern: String(pattern), hit: false })
    }
    // 也不许把服务端的规则文案抄一份（文案唯一生成处 = 服务端 400/422 的 message）
    expect(code).not.toContain('最多 1 位小数（库存按')
  })

  it('C4 未勾选「我确认」⇒ 不提交（§6.5 不做免确认）', () => {
    const check = checkDraftInput({ productId: 'p1', skuId: '9', quantity: '1', rollLengthM: '67.2', confirmed: false })
    expect(check.ok).toBe(false)
    expect(check.message).toContain('我确认')
  })

  it('C5 「不自动建品」是结构事实：入库射程内没有任何建品 / 建 SKU / 改库存的调用', () => {
    const forbidden = [
      /\/api\/admin\/products/,
      /\/api\/admin\/skus/,
      /createProduct\s*\(/,
      /createSku\s*\(/,
      /stock\/adjust/,
    ]
    const offenders: string[] = []
    for (const rel of INBOUND_PAGE_SCOPE_FILES) {
      const code = fs
        .readFileSync(path.join(BMINI_ROOT, rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
      for (const pattern of forbidden) {
        if (pattern.test(code)) offenders.push(`${rel} → ${pattern}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('C5 建草稿的请求体里没有"任意调整"字段（结构上不可表达）', () => {
    const service = fs.readFileSync(path.join(BMINI_ROOT, 'src/services/workerInboundService.ts'), 'utf8')
    const requestBlock = service.slice(
      service.indexOf('export interface InboundDraftRequest'),
      service.indexOf('function toResponse'),
    )
    for (const key of ['adjustment', 'delta', 'setStock', 'operator', 'tenantId']) {
      expect({ key, present: new RegExp(`\\b${key}\\b`).test(requestBlock) }).toEqual({ key, present: false })
    }
    // 反向对照：卷长必须在契约里（否则"透了但没声明"会被上一条判据掩盖）
    expect(requestBlock).toContain('rollLengthM')
  })
})

/**
 * 逐格识别结果（issue #7759）：服务端一直在回 `fields`，而端侧**原来根本不读它**
 * ⇒ 工人只看到「没有匹配到货号」，看不到「系统把这一格读成了什么」，既不能自查也不能转述。
 */
describe('逐格识别结果上屏（服务端 fields）', () => {
  it('C7 fields ⇒ 逐格展示行；没认出来的那格明说要自己填；无 fields ⇒ 空表（不造行）', () => {
    const rows = recognizedFieldRows({
      fields: [
        { key: 'model_no', label: '型号 / 货号', value: '2659-4' },
        { key: 'color_name', label: '色号', value: '2659-4绵绵奶咖' },
        { key: 'barcode', label: '条码原文', value: null },
      ],
    })
    expect(rows.map((row) => [row.key, row.text])).toEqual([
      ['model_no', '2659-4'],
      ['color_name', '2659-4绵绵奶咖'],
      // 空值 ⇒ 明说「要自己填」，不是静默空白（静默 = 工人以为系统没这一格）
      ['barcode', FIELD_NOT_RECOGNIZED],
    ])
    // 中文名用服务端给的 label（不在端侧再写一份字段名表）
    expect(rows[0].label).toBe('型号 / 货号')
    // 服务端没回字段表（老回执 / 解码路径）⇒ 不渲染空段
    expect(recognizedFieldRows(null)).toEqual([])
    expect(recognizedFieldRows({})).toEqual([])
    expect(recognizedFieldRows({ fields: [] })).toEqual([])
  })

  it('C8 逐格结果是**只读展示**：它不成为预填的旁路（零命中仍全空）', () => {
    const out = prefillFromRecognize({
      degraded: false,
      requiresManualEntry: true,
      skuMatches: [],
      fields: [{ key: 'model_no', label: '型号 / 货号', value: '2659-4' }],
      // 服务端零命中时下发的就是这句（页面上屏的是它，端侧不另写一份）
      message: NO_SKU_MATCH_MESSAGE,
    })
    expect(out.prefillUsed).toBe(false)
    // 逐格结果只用来**展示**：即便 fields 里有值，零命中时三格仍全空（不给旁路）
    expect([out.productName, out.colorName, out.rollLengthM]).toEqual(['', '', ''])
    expect(out.notice).toBe(NO_SKU_MATCH_MESSAGE)
  })
})
