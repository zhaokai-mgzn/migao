// case_ids: PP-011
/**
 * 水洗唛**版面度量 × 组件 CSS** 一致性 + 固定纸型判据（issue #7776 建立 → **#7816 改判**）。
 *
 * 为什么要有这一条（实测形态，不是假想）：字号 / 内边距 / 二维码尺寸在**三个地方**各存在一份 ——
 * ① `lib/label-print/wash-label-metrics.ts`（TS：画布通道 + 打印通道读它）；
 * ② `components/production/TaskCardPrint.tsx` 里那段 CSS / Tailwind 字号（系统打印）；
 * ③ 介质矩阵 `label-50x140`（固定纸型 50mm × 150mm）。
 * 改一处不改另一处**不会报错**，只会让两条通道画得不一样。⇒ 本文件**解析组件源码**逐值比对。
 *
 * 2026-10-26（issue #7816）改判：纸长**不再按内容撑开**（作废 #7776 的动态纸长），
 * 正文 9pt → 12pt、二维码 45 → 80 CSS px、短码退场 ⇒ 本文件同步删掉动态纸长那几条判据，
 * 换成「固定纸型 + 新字号 + 二维码居中」的可红断言。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  printDotGeometry,
  printNamedPageRule,
  printNamedPageRuleForLength,
  printPageBoxMm,
  printPageRule,
} from '@/lib/print-media'
import {
  WASH_LABEL_BODY_FONT_PT,
  WASH_LABEL_BOTTOM_CLEARANCE_MM,
  WASH_LABEL_COMPANY_FONT_PT,
  WASH_LABEL_COMPANY_SUBTITLE_FONT_PT,
  WASH_LABEL_BLOCK_GAP_MM,
  WASH_LABEL_EMPHASIS_ROW_KEYS,
  WASH_LABEL_LINE_HEIGHT,
  WASH_LABEL_OPTION_SUBTITLE_FONT_PT,
  WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM,
  WASH_LABEL_OPTION_TOP_BLANK_MM,
  WASH_LABEL_PADDING_MM,
  WASH_LABEL_QR_CSS_PX,
  WASH_LABEL_QR_PLACEHOLDER_FONT_PT,
  WASH_LABEL_QR_PLACEHOLDER_MM,
  WASH_LABEL_TOP_BLANK_MM,
  washLabelPaperHeightMm,
} from '@/lib/label-print/wash-label-metrics'

const COMPONENT = resolve(process.cwd(), 'src/components/production/TaskCardPrint.tsx')
const source = readFileSync(COMPONENT, 'utf-8')

/** 从组件源码里取 `.task-card-label { … }` 那段 CSS */
function labelCss(): string {
  const match = /\.task-card-label\s*\{([^}]*)\}/.exec(source)
  // 取不到就**抛**（不用 `not.toBeNull()` 这类弱断言：门禁会判凑数断言）；
  // 这段 CSS 是纸面几何的落点，取不到 = 判据无从取值，必须响而不是静默通过
  if (!match?.[1]) throw new Error('找不到 `.task-card-label { … }` —— 判据无从取值（不得静默通过）')
  return match[1]
}

const css = labelCss()

describe('水洗唛版面度量：TS 单一真值 ⇄ 组件 CSS（改一处不改另一处 ⇒ 红）', () => {
  it('内边距 / 顶部留白 / 行高 / 正文字号：CSS 与 metrics 逐值一致', () => {
    // 🔴 上内边距 = 顶部留白（2026-10-28「顶部需要让最顶端的字体上面留白15」）、
    //    下内边距 = 码与底部虚线的净空（同批「多的30要添加到顶部和底部虚线下处各15」）
    //    —— 与画布通道读**同一组**常量，两条通道不会各写一份
    expect(css).toContain(
      `padding: ${WASH_LABEL_TOP_BLANK_MM}mm ${WASH_LABEL_PADDING_MM}mm ${WASH_LABEL_BOTTOM_CLEARANCE_MM}mm`,
    )
    // 两个 15mm 是**同一批裁定**的两个 15：改一个不改另一个 ⇒ 必红
    expect(WASH_LABEL_TOP_BLANK_MM).toBe(15)
    expect(WASH_LABEL_BOTTOM_CLEARANCE_MM).toBe(25)
    expect(css).toContain(`line-height: ${WASH_LABEL_LINE_HEIGHT}`)
    expect(css).toContain(`font-size: ${WASH_LABEL_BODY_FONT_PT}pt`)
    // 正向锚：字体确实比上一版（9pt）大 —— 用户 2026-10-26「字体还是太小，可以再大一点」
    expect(WASH_LABEL_BODY_FONT_PT).toBeGreaterThan(9)
  })

  it('基准纸型 50mm × 150mm：CSS 与介质矩阵逐值一致；超长时由同一份规则加长（issue #10534 / #11083）', () => {
    expect(css).toContain('width: 50mm')
    // 基准纸长写在 CSS 里；只有实测超出时才由条件行内 style + 动态命名页覆盖
    expect(css).toContain('height: 150mm')
    expect(source).toContain('washLabelPaperHeightMm')
    expect(source).toContain('printNamedPageRuleForLength(')
    // 唯一基准纸型写法：printPageRule('label-50x140')，不许自写 @page 字面量
    expect(source).toContain("printPageRule('label-50x140')")
    expect(source).not.toMatch(/@page\s*\{\s*size:/)
    expect(printPageRule('label-50x140')).toBe('@page { size: 50mm 150mm; margin: 0; }')
    expect(printPageBoxMm('label-50x140')).toEqual({ widthMm: 50, heightMm: 150 })
    // 点阵侧同一份基准纸：150mm × 8 dots/mm = 1200px（直连通道画布的基准高度）
    expect(printDotGeometry('label-50x140').heightPx).toBe(1200)
  })

  it('🔴 issue #11083：超长自适应加长的纸长规则（装得下保持基准 / 超出向上取整 1mm / 动态命名页）', () => {
    // 装得下 / 正好等于基准 ⇒ 保持基准（只加不减）
    expect(washLabelPaperHeightMm(150, 100)).toBe(150)
    expect(washLabelPaperHeightMm(150, 150)).toBe(150)
    expect(washLabelPaperHeightMm(120, 120)).toBe(120)
    // 超出 ⇒ 向上取整到 1mm（160.9 → 161；131.01 → 132）
    expect(washLabelPaperHeightMm(150, 160.9)).toBe(161)
    expect(washLabelPaperHeightMm(120, 130.9)).toBe(131)
    expect(washLabelPaperHeightMm(150, 150.01)).toBe(151)
    // 非法内容高 ⇒ 不编数字，回落基准
    expect(washLabelPaperHeightMm(150, Number.NaN)).toBe(150)
    // 动态命名页：宽度 / 边距从矩阵取，只有高度是实测加长值
    expect(printNamedPageRuleForLength('wash-label-auto-2', 'label-50x140', 161)).toBe(
      '@page wash-label-auto-2 { size: 50mm 161mm; margin: 0; }',
    )
    expect(printNamedPageRuleForLength('wash-label-auto-3', 'label-50x110-option', 131)).toBe(
      '@page wash-label-auto-3 { size: 50mm 131mm; margin: 0; }',
    )
    expect(() => printNamedPageRuleForLength('bad', 'label-50x140', 0)).toThrow(/正数/)
  })

  it('🔴 两种纸长同源（issue #8107 → #8163 → #10437）：专属唛容器 = 矩阵 `label-50x110-option`、命名 `@page` 与矩阵逐字一致（改一处 ⇒ 两处红）', () => {
    // ① 基类仍是 140mm —— 专属唛改版只发生在 `--option` 那个修饰类上
    expect(css).toContain('height: 150mm')
    expect(css).not.toContain('height: 100mm')
    const optionBlock = /\.task-card-label--option\s*\{([^}]*)\}/.exec(source)
    if (!optionBlock?.[1]) throw new Error('找不到 `.task-card-label--option { … }` —— 判据无从取值（不得静默通过）')
    // ② 专属唛容器高 == 介质矩阵的 `label-50x110-option` 高（只改 CSS 不改矩阵 ⇒ 红；反之亦然）
    expect(optionBlock[1]).toContain(`height: ${printPageBoxMm('label-50x110-option').heightMm}mm`)
    // 🔴 issue #8163：留白仍收窄在 8/8 —— 基类 15/15 一字不动（上一段的断言就是负控）
    expect(optionBlock[1]).toContain(
      `padding: ${WASH_LABEL_OPTION_TOP_BLANK_MM}mm ${WASH_LABEL_PADDING_MM}mm ${WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM}mm`,
    )
    expect(WASH_LABEL_OPTION_TOP_BLANK_MM).toBe(8)
    expect(WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM).toBe(18)
    // 专属唛的留白**不得**等于常规唛的 15（写回 15 ⇒ 专属唛预算失衡）
    expect(WASH_LABEL_OPTION_TOP_BLANK_MM).not.toBe(WASH_LABEL_TOP_BLANK_MM)
    expect(WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM).not.toBe(WASH_LABEL_BOTTOM_CLEARANCE_MM)
    // ③ 命名页名在 CSS 里（同一份打印任务里两种纸高并存）
    expect(optionBlock[1]).toContain('page: wash-label-option')
    // ④ 命名 `@page` 由 printNamedPageRule 从**矩阵**取，渲染器不自写 `@page` 字面量
    expect(source).toContain("printNamedPageRule('wash-label-option', 'label-50x110-option')")
    expect(printNamedPageRule('wash-label-option', 'label-50x110-option')).toBe(
      '@page wash-label-option { size: 50mm 120mm; margin: 0; }',
    )
    // ⑤ 位图通道读**同一份**介质（`input.media` ⇒ 矩阵），不写第二份纸长
    const bitmap = readFileSync(resolve(process.cwd(), 'src/lib/label-print/wash-label.ts'), 'utf-8')
    // 纸高与留白都从**同一个** `media` 变量取（issue #8163：两个数各自判来源 ⇒ 可能 50×80 纸 + 15/15 留白）
    expect(bitmap).toContain('const media = washLabelMediaOf(input)')
    expect(bitmap).toContain('printPageBoxMm(media)')
    // 🔴 留白也必须按同一张纸取（否则短纸仍按 15/15 排版 ⇒ 静默裁行）
    expect(bitmap).toContain('WASH_LABEL_OPTION_TOP_BLANK_MM')
    expect(bitmap).toContain('WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM')
    expect(printPageBoxMm('label-50x110-option')).toEqual({ widthMm: 50, heightMm: 120 })
    expect(printDotGeometry('label-50x110-option').heightPx).toBe(960)
  })

  it('🔴 所有水洗唛底部额外增加 1cm（issue #10534）：常规底 25mm，专属底 18mm', () => {
    // 纸长 / @page / 点阵高度由 print-media / wash-label / render 的用例各自钉住；
    // 本条只钉本次需求的「底部 +1cm」这一条，避免把同一读数抄第二份。
    expect(WASH_LABEL_BOTTOM_CLEARANCE_MM).toBe(25)
    expect(WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM).toBe(18)
  })

  it('🔴 加工项 = **加黑加粗**（两条通道同读一份常量；一方加粗一方不加 ⇒ 红；issue #7987）', () => {
    expect(WASH_LABEL_EMPHASIS_ROW_KEYS).toEqual(['craft'])
    // 系统打印：组件按该常量加 `font-bold`（写死行名 = 第二份真值 ⇒ 下面这条必红）
    expect(source).toContain("WASH_LABEL_EMPHASIS_ROW_KEYS.includes(row.key) && 'font-bold'")
    // 位图通道：同读该常量，绘制时加 `bold ` 字体前缀
    const bitmap = readFileSync(resolve(process.cwd(), 'src/lib/label-print/wash-label.ts'), 'utf-8')
    expect(bitmap).toContain('LABEL_EMPHASIS_ROW_KEYS')
    expect(bitmap).toContain("line.bold ? 'bold ' : ''")
  })

  it('抬头 / 二维码 / 占位框的字号与边长逐值一致', () => {
    expect(source).toContain(`text-[${WASH_LABEL_COMPANY_FONT_PT}pt] font-bold`)
    expect(source).toContain(`text-[${WASH_LABEL_COMPANY_SUBTITLE_FONT_PT}pt]`)
    // 🔴 专属唛（issue #8002 → #8107）的副标题 = **16pt** 加粗、常规唛 = 10pt 常规 —— 两条通道同读这一份常量
    expect(WASH_LABEL_OPTION_SUBTITLE_FONT_PT).toBe(16)
    expect(WASH_LABEL_OPTION_SUBTITLE_FONT_PT).toBeGreaterThan(WASH_LABEL_COMPANY_SUBTITLE_FONT_PT)
    // 「再加大加粗」（用户 2026-10-29）⇒ 比企业名 14pt **还大一号**
    expect(WASH_LABEL_OPTION_SUBTITLE_FONT_PT).toBeGreaterThan(WASH_LABEL_COMPANY_FONT_PT)
    // 🔴 字号**从 metrics 取**：组件里必须是模板取值，不许再写死 `12pt` / `16pt`
    //    （写成字面量 ⇒ 改常量不会跟着改 = 第二份真值）。
    //    ⚠️ 用行内 `fontSize` 而不是 Tailwind 任意值类：Tailwind v3 的候选提取是**静态**的，
    //    模板插值出来的 `text-[…pt]` **不会被生成** ⇒ 纸面会静默退回 11pt（「加大」失效且无人报错）。
    expect(source).toContain('fontSize: `${WASH_LABEL_OPTION_SUBTITLE_FONT_PT}pt`')
    expect(source).toContain('className="font-bold"')
    expect(source).not.toContain('text-[16pt]')
    expect(source).not.toContain('text-[12pt]')
    expect(source).toContain("optionLabel !== null")
    expect(source).toContain(`size={${WASH_LABEL_QR_CSS_PX}}`)
    expect(source).toContain(`h-[${WASH_LABEL_QR_PLACEHOLDER_MM}mm] w-[${WASH_LABEL_QR_PLACEHOLDER_MM}mm]`)
    expect(source).toContain(`text-[${WASH_LABEL_QR_PLACEHOLDER_FONT_PT}pt]`)
    // 二维码 80 CSS px = 21.17mm（用户「二维码可以放大一点」；旧值 45px）
    expect(WASH_LABEL_QR_CSS_PX).toBe(80)
  })

  it('二维码**紧挨正文**（只隔一个块距）且**不沉底**（离底部虚线 25mm）；「扫码报工」与短码文字已退场', () => {
    // 二维码行 = `mt-[<一个块距 mm>] … justify-center` —— 2026-10-28「二维码紧挨文字排版，当前留白太多」
    // （旧口径是「隔两行 9.31mm」，那 ≈9mm 正是纸长能从 150mm 收到 140mm 的来源）
    const gapMm = Number(WASH_LABEL_BLOCK_GAP_MM.toFixed(2))
    const qrRow = `mt-[${gapMm}mm] flex shrink-0 items-center justify-center`
    if (!source.includes(qrRow)) throw new Error(`找不到「二维码行 = ${qrRow}」—— 判据无从取值`)
    // 🔴 反向护栏：正文块**不得**再 `flex-1`（那会把码顶到纸底 = 用户说的「二维码沉底」）
    expect(source).not.toMatch(/min-h-0 flex-1 overflow-hidden/)
    // 🔴 反向护栏：不得再出现「两行」那个 9.31mm 的间距（改回去 ⇒ 纸长又得变长）
    expect(source).not.toContain('mt-[9.31mm]')
    // 纸底（底部虚线）之上必须留白 —— 2026-10-28 由 6mm 抬到 15mm（「底部…各15」）
    expect(WASH_LABEL_BOTTOM_CLEARANCE_MM).toBe(25)
    // 断言打在 **JSX 文本节点**上（文件头注释里会提到这个词，用裸子串会假红）
    expect(source).not.toMatch(/>\s*扫码报工\s*</)
    expect(source).not.toContain('task-card-label-short-code')
  })
})
