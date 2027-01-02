// case_ids: UI-063, UI-128
// @vitest-environment jsdom

import { describe, it, expect } from 'vitest'
import matrix from '@/lib/print-media.json'
// 导出面本身就是契约面（issue #7816：「按内容撑开纸长」的两个出口已删除，见 ③b）
import * as mediaModule from '@/lib/print-media'
import {
  BROWSER_CHROME_MARGIN_MM,
  PRINT_MEDIA_IDS,
  PRINT_MEDIA_SPECS,
  browserChromeMarginProblems,
  isContinuousFeed,
  printBodyFontPt,
  printContentInsetCss,
  printContentInsetMm,
  printMediaSpec,
  printNamedPageRule,
  printPageBoxMm,
  printPageRule,
  printUsableBoxMm,
  printUsableHeightMm,
  type PrintMediaSpec,
} from '@/lib/print-media'

/**
 * 打印**介质矩阵**（issue #5651）—— 介质是**参数**，不是复制粘贴出来的页面。
 *
 * 断言的是**矩阵本身的机器可判形态**（真值源 = `src/lib/print-media.json`）：
 * ① id 字面量清单与 JSON 的 id 集**逐字一致**（只改一边 ⇒ 红：否则新增介质会
 *    「矩阵里有、类型上没有」，调用方只能 `as any` 绕过类型）；
 * ② 每种介质的 `@page` 规则由 `printPageRule()` **唯一生成**（单据不得自写 `@page size`）；
 * ③ **三联纸的待实测登记必须存在**（用户 2026-09-26 裁定 241mm × 140mm 两等分；
 *    真机参数本机拿不到 ⇒ 通用参数 + 显式登记，**不编造精确值**）；
 * ④ 连续走纸的单联可用高度算得出来（= 页长 − 上下边距）—— 它是「不许跨联」的版面预算。
 *
 * ⚠️ 判据只读矩阵与纯函数，不读组件：组件侧的「切介质不产生第二份映射」由
 * `tests/unit/components/SalesDoc.test.tsx` + `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 判。
 */
describe('打印介质矩阵（issue #5651）', () => {
  it('① id 字面量清单与 JSON 的 id 集逐字一致（只改一边 ⇒ 红）', () => {
    const fromJson = matrix.media.map((m) => m.id).sort()
    expect([...PRINT_MEDIA_IDS].sort()).toEqual(fromJson)
    // 反空跑：矩阵被清空/缩到 <3 ⇒ 本判据会空跑通过
    expect(fromJson.length).toBeGreaterThanOrEqual(3)
  })

  it('② 六种介质都在册，且技术/复写/连续走纸口径与 issue #5651 的矩阵表一致', () => {
    expect(matrix.media.map((m) => m.id)).toEqual([
      'a4',
      // 2026-10-27（issue #7948，用户逐字「把水洗唛的尺寸改成50*110，现在偏长了」）：
      // 水洗唛介质 id 保持 `label-50x140`（历史 id 兼容；#10534 后实际纸型 50×150）；
      // 🔴 `label-50x70` **仍在册** —— 它只服务**工人端成品出库单**（#7761/#7786，
      // `frontend/bmini-app/report-h5/src/shipment.mjs` 逐字指它），仍是「纸长按内容撑开」的那张纸。
      'label-50x140',
      // 🔴 2026-10-29（issue #8107）立、2026-10-30（#8163）100 → 80、**2026-12-22（#10437）补字段后回到 110**：
      // 水洗唛**专属唛**（余料带回 / 绑带，10 行 + 二维码）的短纸型 —— 与 `label-50x140` 是同一台机、
      // 同一条 50mm 卷，只有纸长不同（两种纸长 = 两种标签纸）。id 不复用 `label-50x80`（入库标签、待实测）
      'label-50x110-option',
      'label-50x70',
      'label-50x80',
      'continuous-241x140',
    ])
    const a4 = printMediaSpec('a4')
    expect(a4.technology).toBe('laser-inkjet')
    expect(a4.continuousFeed).toBe(false)
    expect(a4.carbonCopies).toBe(1)
    const label = printMediaSpec('label-50x140')
    expect(label.technology).toBe('thermal-transfer')
    // 🔴 **纸型固定 50mm × 150mm**（2026-10-28 用户逐字「这样尺寸就能缩小到50*140」；#7960 的 119mm 作废）
    expect(label.pageSize).toBe('50mm 150mm')
    // 正文下限 11pt（2026-10-26 由 9pt 抬到 12pt，2026-10-27 晚「小一号」再收到 11pt）
    expect(label.minFontPt).toBe(11)
    // 🔴 动态纸长的字段**已删除**：矩阵里再长出 `lengthMm` ⇒ 纸型就有了第二份真值（#7776 回潮）⇒ 判红
    expect(Object.keys(label)).not.toContain('lengthMm')
    // 点阵口径：纸长 150mm ⇒ 1200px；纸宽 50mm ⇒ 400px，被打印头 48mm 钳到头宽
    // （逐值用**派生关系**断言，不在判据里抄第二份像素字面量 —— bmini 守卫 C2b 会判红）
    const labelDots = label.dotGeometry?.dotsPerMm as number
    expect(label.dotGeometry?.dpi).toBe(203)
    expect(labelDots).toBe(8)
    expect(label.dotGeometry?.widthPx).toBe(labelDots * 50)
    expect(label.dotGeometry?.heightPx).toBe(labelDots * 150)
    expect(label.dotGeometry?.heightPx).toBe(1200)
    expect(label.dotGeometry?.headWidthPx).toBe(labelDots * 48)
    // 有效打宽 = min(纸宽, 打印头宽)：50mm 纸 > 48mm 头 ⇒ 出图必须按头宽（右侧约 2mm 打不到）
    expect(label.dotGeometry?.effectiveWidthPx).toBe(labelDots * 48)
    // 成品出库单（工人端，issue #7761/#7786）仍是 `label-50x70`：纸长按内容撑开（矩阵仍登记 lengthMm）
    const ship = printMediaSpec('label-50x70')
    expect(ship.pageSize).toBe('50mm 70mm')
    expect(ship.lengthMm?.minMm).toBe(70)
    expect(ship.lengthMm?.maxMm).toBe(150)
    // 🔴 专属唛短纸（issue #8107 → #10437）：50mm × 120mm / 11pt / 已实测（不留待实测项）——
    // 与 label-50x140 **同设备口径、只有纸长不同**（同一台 DP235S、同一条 50mm 卷）
    const option = printMediaSpec('label-50x110-option')
    expect(option.pageSize).toBe('50mm 120mm')
    expect(option.pageMargin).toBe('0')
    expect(option.minFontPt).toBe(11)
    expect(option.measurement).toBe('measured')
    // 🔴 issue #8145：#10437 补 10 行后 note 里的**垂直预算读数**必须与现行口径逐值一致。
    expect(option.note).toContain('16pt')
    expect(option.note).toContain('12.7mm')
    expect(option.note).toContain('81.44mm')
    // 🔴 issue #10534：纸长 120 ⇒ 留白 8/18（可用 94mm），整张 ≈ 8 + 81.44 + 18 = 107.44mm ≤ 120mm
    expect(option.note).toContain('107.44mm')
    expect(option.note).toContain('94mm')
    expect(option.note).toContain('8mm')
    // 留白为什么是 8/18：原来的上下各 15mm 是 140mm 纸的口径 —— note 写明了，否则下一个人只会看到「怎么变 8 了」
    expect(option.note).toContain('140mm 纸')
    // 过期读数不得残留
    expect(option.note).not.toContain('11.01mm')
    expect(option.note).not.toContain('56.46mm')
    expect(option.note).not.toContain('86.5mm')
    expect(option.note).not.toContain('88.15mm')
    expect(option.pendingMeasurements).toEqual([])
    expect(option.pageBoxMm).toEqual({ widthMm: 50, heightMm: 120 })
    const optionDots = option.dotGeometry?.dotsPerMm as number
    expect(optionDots).toBe(labelDots) // 同一台机器 ⇒ 同一份 dpi / dots-per-mm
    expect(option.dotGeometry?.dpi).toBe(label.dotGeometry?.dpi)
    expect(option.dotGeometry?.headWidthPx).toBe(label.dotGeometry?.headWidthPx)
    expect(option.dotGeometry?.widthPx).toBe(optionDots * 50)
    // 纸长 120mm ⇒ 960px（与 150mm 那张的 1200px 只差纸长）
    expect(option.dotGeometry?.heightPx).toBe(optionDots * 120)
    expect(option.dotGeometry?.heightPx).toBe(960)
    expect(option.dotGeometry?.heightPx).not.toBe(label.dotGeometry?.heightPx)
    expect(option.dotGeometry?.effectiveWidthPx).toBe(optionDots * 48)
    // note 必须写清「专属唛专用短纸」+ 垂直预算（下一个读它的人要能复算）
    expect(option.note).toContain('专属唛专用短纸')
    // 🔴 退场即红：旧介质不得残留在矩阵里（否则「只登记在用介质」这条就形同虚设）
    // @ts-expect-error 故意传已退场的 id
    expect(() => printMediaSpec('label-50x100')).toThrow(/未知打印介质/)
    // @ts-expect-error 故意传已退场的 id（#10437 由 50×80 回到 50×110；#10534 现为 50×120）
    expect(() => printMediaSpec('label-50x80-option')).toThrow(/未知打印介质/)
    // 入库标签 50×80（issue #7820，2026-10-26 用户裁定改尺寸 / 去品名 / 加入库日期 / 码到底部）：
    // 纸型 + 点阵口径同源在矩阵里，**待实测**（真机参数未核实）
    const inbound = printMediaSpec('label-50x80')
    expect(inbound.pageSize).toBe('50mm 80mm')
    expect(inbound.measurement).toBe('pending-field-measurement')
    expect(inbound.pendingMeasurements.length).toBeGreaterThanOrEqual(3)
    expect(inbound.dotGeometry?.dpi).toBe(203)
    // 🔴 逐值一致性用**派生关系**断言（`8 dots/mm × 50mm = 纸宽像素`），不在这里再抄一份
    //    400/384/640 字面量 —— 那会变成「同一物理口径的第二份字面量」（bmini 侧的守卫会判红）
    const dots = inbound.dotGeometry?.dotsPerMm as number
    expect(dots).toBe(8)
    expect(inbound.dotGeometry?.widthPx).toBe(dots * 50)
    expect(inbound.dotGeometry?.heightPx).toBe(dots * 80)
    expect(inbound.dotGeometry?.headWidthPx).toBe(dots * 48)
    // 有效打宽 = min(纸宽, 打印头宽)：50mm 纸 > 48mm 头 ⇒ 取头宽（右侧约 2mm 打不到）
    expect(inbound.dotGeometry?.effectiveWidthPx).toBe(Math.min(dots * 50, dots * 48))
    const tri = printMediaSpec('continuous-241x140')
    expect(tri.technology).toBe('dot-matrix')
    expect(tri.continuousFeed).toBe(true)
    // 🔴 复写是**纸**的特性：一次打印即复写三份 ⇒ 软件只渲染一页（见 SalesDoc 的 DOM 判据）
    expect(tri.carbonCopies).toBe(3)
  })

  it('③ @page 规则由 printPageRule 唯一生成（三联纸 = 241mm 140mm，用户 2026-09-26 裁定）', () => {
    // issue #7309：A4 的 `@page` 边距**必须是 0** —— 浏览器（Chrome）把自己的页眉页脚
    // （版式日期 / 文档标题 / 页面 URL / 页码）画在 `@page` 的页边距里，够大就照画
    // （实测阈值见 `BROWSER_CHROME_MARGIN_MM`）；0 边距 = 没有可画的边距 = 必然不出。
    // 版面内缩（12mm）改由单据容器 padding 承担，见 ⑤ 那一组。
    expect(printPageRule('a4')).toBe('@page { size: A4; margin: 0; }')
    // 🔴 水洗唛纸型**固定 50mm × 150mm / 正文 11pt**（2026-10-27 用户裁定「客户要求小于120mm」）：逐字钉 `@page` ——
    //    改回 `50mm 150mm` / `50mm 70mm`、或再出现"按内容撑开"的纸长 ⇒ 必红
    expect(printPageRule('label-50x140')).toBe('@page { size: 50mm 150mm; margin: 0; }')
    // 2026-10-25 收口：三联纸也改成 0 边距（8.7mm 是未文档化分界，6mm 不该拿去赌）
    expect(printPageRule('continuous-241x140')).toBe('@page { size: 241mm 140mm; margin: 0; }')
  })

  it('🔴 ③b 旧「纸长按内容撑开」未命名出口已删除；超长加长走**命名页**出口（issue #7816 → #11083）', () => {
    // 动态纸长时代：`printPageRuleForLength(mm)` 与 `printLengthRangeMm()` 从矩阵的 `lengthMm` 取范围。
    // #7816 作废后这两个出口**不存在**；#11083 只在**命名页**上按实测加长（宽 / 边距仍取矩阵），
    // 不再恢复文档级按内容撑开 —— 导出面就是契约面：旧出口长回来 ⇒ 本判据必红。
    expect(Object.keys(mediaModule)).not.toContain('printPageRuleForLength')
    expect(Object.keys(mediaModule)).not.toContain('printLengthRangeMm')
    expect(Object.keys(mediaModule)).toContain('printNamedPageRuleForLength')
    expect(mediaModule.printNamedPageRuleForLength('wash-label-auto-0', 'label-50x140', 161)).toBe(
      '@page wash-label-auto-0 { size: 50mm 161mm; margin: 0; }',
    )
    // 反空跑：同一个模块的导出面**确实**读得到（否则上面两条会因读错模块而假绿）
    expect(typeof mediaModule.printPageRule).toBe('function')
    expect(mediaModule.PRINT_MEDIA_IDS).toContain('label-50x140')
    // 成品出库单的介质仍在册（两张纸不合并：一张固定 50×150、一张连续卷按内容撑开）
    expect(mediaModule.PRINT_MEDIA_IDS).toContain('label-50x70')
    const ship = printMediaSpec('label-50x70')
    expect(ship.pageSize).toBe('50mm 70mm')
    expect(ship.lengthMm).toEqual({ mode: 'content', minMm: 70, maxMm: 150, why: expect.any(String) })
  })

  it('未知介质直接抛错（静默回落 = 把三联纸打成 A4 而不出声）', () => {
    // @ts-expect-error 故意传非法 id：必须抛，不许静默回落
    expect(() => printPageRule('a3')).toThrow(/未知打印介质/)
  })

  it('🔴 ③·命名页：printNamedPageRule 是同一份纸型的第二个出口（尺寸仍只从矩阵取，issue #8107）', () => {
    // 同一份打印任务里两种纸高并存：常规唛吃文档级 `@page`（50mm 150mm），
    // 专属唛吃**命名页** `@page wash-label-option`（50mm 120mm，#10534）—— 两处都不许自写纸型字面量。
    expect(printNamedPageRule('wash-label-option', 'label-50x110-option')).toBe(
      '@page wash-label-option { size: 50mm 120mm; margin: 0; }',
    )
    // 逐字对齐矩阵（改矩阵不跟着改 ⇒ 这里红）
    const spec = printMediaSpec('label-50x110-option')
    expect(printNamedPageRule('wash-label-option', 'label-50x110-option')).toContain(`size: ${spec.pageSize}`)
    expect(printNamedPageRule('wash-label-option', 'label-50x110-option')).toContain(`margin: ${spec.pageMargin}`)
    // 命名页与文档级页**指两张不同的纸**（合并成一张 = 专属唛又回到 140mm）
    expect(printPageRule('label-50x110-option')).toBe('@page { size: 50mm 120mm; margin: 0; }')
    expect(printPageBoxMm('label-50x110-option')).toEqual({ widthMm: 50, heightMm: 120 })
    expect(printUsableHeightMm('label-50x110-option')).toBe(120)
    // 未知介质/名字不许静默通过：介质未登记 ⇒ 抛错
    // @ts-expect-error 故意传非法 id
    expect(() => printNamedPageRule('x', 'label-50x999')).toThrow(/未知打印介质/)
  })

  it('🔴 ③ 三联纸的**待实测**登记必须存在（红证：删掉 pendingMeasurements ⇒ 必红）', () => {
    const tri = printMediaSpec('continuous-241x140')
    expect(tri.measurement).toBe('pending-field-measurement')
    // 真机参数（走纸长度 / 边距 / 每行行高 / 最小字号）本机拿不到 ⇒ 逐项登记，不许留白
    expect(tri.pendingMeasurements.length).toBeGreaterThanOrEqual(3)
    for (const item of tri.pendingMeasurements) {
      expect(item.trim().length).toBeGreaterThan(5)
    }
    const joined = tri.pendingMeasurements.join('\n')
    for (const keyword of ['走纸长度', '边距', '行高', '字号']) {
      expect(joined).toContain(keyword)
    }
    // 有实测读数的介质则**不许**留待实测项（否则「待实测」会退化成永久标签）
    for (const id of ['a4', 'label-50x140', 'label-50x110-option'] as const) {
      expect(printMediaSpec(id).measurement).toBe('measured')
      expect(printMediaSpec(id).pendingMeasurements).toEqual([])
    }
  })

  it('④ 判据可红：删掉待实测登记 / 写坏 pageSize ⇒ 同一个判定函数必须判红', () => {
    /** 与守卫同口径的最小判定（注入式红证用；真实判定在 test_print_media_matrix_guard.py） */
    const problems = (spec: PrintMediaSpec): string[] => {
      const out: string[] = []
      if (spec.measurement !== 'measured' && spec.pendingMeasurements.length === 0) {
        out.push(`${spec.id}: 待实测介质没有登记待实测清单`)
      }
      if (!/^(A4|[0-9.]+mm( [0-9.]+mm)?)$/.test(spec.pageSize)) {
        out.push(`${spec.id}: pageSize 不是合法 CSS 尺寸：${spec.pageSize}`)
      }
      return out
    }
    const real = structuredClone(PRINT_MEDIA_SPECS['continuous-241x140']) as PrintMediaSpec
    expect(problems(real)).toEqual([])
    const noRegistry: PrintMediaSpec = { ...real, pendingMeasurements: [] }
    expect(problems(noRegistry)).not.toEqual([]) // 删掉登记 ⇒ 红
    const badSize: PrintMediaSpec = { ...real, pageSize: '241 x 140' }
    expect(problems(badSize)).not.toEqual([]) // 写坏纸型 ⇒ 红
  })

  it('④ 单联可用高度 = 页长 − 上下边距（连续纸「不许跨联」的版面预算）', () => {
    expect(printUsableHeightMm('continuous-241x140')).toBe(128)
    // 纸的整幅 mm 尺寸 = 矩阵的 `pageBoxMm`（`pageSize` 是 CSS 值，`A4` 解析不出 mm）
    expect(printPageBoxMm('a4')).toEqual({ widthMm: 210, heightMm: 297 })
    expect(printPageBoxMm('continuous-241x140')).toEqual({ widthMm: 241, heightMm: 140 })
    // 水洗唛：纸型固定 50mm × 150mm / 正文 11pt（2026-10-27 用户裁定）—— 纸的整幅 mm 尺寸与 `@page` 指**同一张纸**
    expect(printPageBoxMm('label-50x140')).toEqual({ widthMm: 50, heightMm: 150 })
    expect(printUsableHeightMm('a4')).toBe(273) // 297 − 12×2（命名纸型不再返回 null）
    expect(printUsableHeightMm('label-50x140')).toBe(150) // 标签无边距（纸边即版心）
    expect(printContentInsetMm('continuous-241x140')).toEqual({ xMm: 12, yMm: 6 })
    expect(printUsableBoxMm('continuous-241x140')).toEqual({ widthMm: 217, heightMm: 128 })
    expect(isContinuousFeed('continuous-241x140')).toBe(true)
    expect(isContinuousFeed('a4')).toBe(false)
    // 针打**不复用** A4 的字号预算（A4 的 6pt 量级在针打上会糊）
    expect(printBodyFontPt('continuous-241x140')).toBeGreaterThanOrEqual(printBodyFontPt('a4'))
    // 水洗唛正文下限 = **11pt**（issue #7816：9pt → 12pt；2026-10-27 晚再收到 11pt，客户要求「小于120mm」+ 用户「字体小一号」）
    expect(printBodyFontPt('label-50x140')).toBe(11)
  })

  it('④b 除水洗唛外三份单据正文加大：A4 / 三联纸 9pt → 11pt，水洗唛保持 11pt（issue #10107）', () => {
    // 用户 2026-12-18 逐字：「除了水洗唛，其他单据的字体都需要增大」
    // 正文基准由介质矩阵给（`minFontPt`）—— 报价单 / 加工单读 a4，销售单读 continuous-241x140
    expect(printBodyFontPt('a4')).toBe(11)
    expect(printBodyFontPt('continuous-241x140')).toBe(11)
    // 负控：水洗唛（含专属唛短纸）一个字都不动
    expect(printBodyFontPt('label-50x140')).toBe(11)
    expect(printBodyFontPt('label-50x110-option')).toBe(11)
    // 红证：把 A4 改回 9pt（修前口径）⇒ 上面的断言当场红
    const before = structuredClone(PRINT_MEDIA_SPECS.a4) as PrintMediaSpec
    expect({ ...before, minFontPt: 9 }.minFontPt).not.toBe(printBodyFontPt('a4'))
  })

  it('⑤ 纸面不带**浏览器页眉页脚**：全矩阵 @page 边距为 0，版面内缩改由单据容器承担（issue #7309 → 2026-10-25 收口）', () => {
    // 用户 2026-10-19 逐字「我建议拿掉打印的页头和页脚」（附打印成品截图：顶部 `2026/10/19 10:52` +
    // `生意管家 - AI经营管理平台`，底部订单 URL + `1/1`）—— 那四样**都不是我们画的内容**，
    // 是 Chrome 的打印页眉页脚。
    expect(printPageRule('a4')).toBe('@page { size: A4; margin: 0; }')
    // 版面内缩是**真值**（12mm）：改由单据容器 padding 承担，纸面观感与改前逐毫米一致
    expect(printContentInsetCss('a4')).toBe('12mm')
    expect(printContentInsetMm('a4')).toEqual({ xMm: 12, yMm: 12 })
    // 🔴 可用版面与改前**逐值不变**（210−24 × 297−24）：抑制页眉页脚**不许**动版面，
    // 也不许动纸面自检的判据面（`PrintDocPreview` 读的就是这两个函数）
    expect(printUsableBoxMm('a4')).toEqual({ widthMm: 186, heightMm: 273 })
    // 🔴 2026-10-25 收口（用户逐字「我希望做到即使勾着也不要打印出页眉和页脚」）：
    //    **所有**浏览器打印的介质 `@page` 边距都必须是 0 —— 三联纸原值 6mm 是「比实测下限 8.7mm 小」
    //    才侥幸没画，那是一条**未文档化**的分界，不该拿纸面去赌。
    expect(printPageRule('continuous-241x140')).toBe('@page { size: 241mm 140mm; margin: 0; }')
    // 三联纸的版面内缩 6mm 12mm 改由容器 padding 承担；**可用版面逐值不变**（241−24 × 140−12）
    expect(printContentInsetCss('continuous-241x140')).toBe('6mm 12mm')
    expect(printContentInsetMm('continuous-241x140')).toEqual({ xMm: 12, yMm: 6 })
    expect(printUsableBoxMm('continuous-241x140')).toEqual({ widthMm: 217, heightMm: 128 })
    // 热敏标签：整幅出图（纸边即版心）⇒ 无边距也无内缩；纸型固定 50mm × 150mm / 正文 11pt（issue #7960）
    expect(printPageRule('label-50x140')).toBe('@page { size: 50mm 150mm; margin: 0; }')
    expect(printContentInsetCss('label-50x140')).toBe('0')
    // 可用版面 = 整幅纸（50 × 110）：标签没有 `@page` 边距，也没有容器内缩
    expect(printUsableBoxMm('label-50x140')).toEqual({ widthMm: 50, heightMm: 150 })
  })

  it('⑤ 类级元守卫：矩阵里任何介质都不许落进「浏览器会画页眉页脚」的页边距区间', () => {
    const offenders = matrix.media.flatMap((spec) =>
      browserChromeMarginProblems(spec as PrintMediaSpec)
    )
    expect(offenders).toEqual([])
    // 反空跑：扫描面必须真有介质
    expect(matrix.media.length).toBeGreaterThanOrEqual(3)

    // ── 判别力自证（内存注入，不碰真文件）：修前形态必须判红、修后形态必须判绿 ──
    const before: PrintMediaSpec = {
      ...(printMediaSpec('a4') as PrintMediaSpec),
      pageMargin: '12mm',
      contentInset: undefined,
    }
    expect(browserChromeMarginProblems(before).length).toBeGreaterThan(0)
    // ① 页边距 0 但**没登记内缩** ⇒ 内容贴纸边（打印机不可打区会裁掉）⇒ 红
    const noInset: PrintMediaSpec = { ...before, pageMargin: '0' }
    expect(browserChromeMarginProblems(noInset).length).toBeGreaterThan(0)
    // ② 内缩与 @page 边距叠加（双重内缩，版面悄悄变窄）⇒ 红
    const doubled: PrintMediaSpec = {
      ...(printMediaSpec('a4') as PrintMediaSpec),
      pageMargin: '12mm',
      contentInset: '12mm',
    }
    expect(browserChromeMarginProblems(doubled).length).toBeGreaterThan(0)
    // ③ 🔴 2026-10-25 收紧后的**新**判别力：**任何非 0 的上下边距**都必红 —— 包括 8.7mm 以下的
    //    「小边距」（改前 6mm 是放过的；那正是「三联纸仍带着边距」活下来的口子）
    const small: PrintMediaSpec = {
      ...(printMediaSpec('continuous-241x140') as PrintMediaSpec),
      pageMargin: '6mm 12mm',
      contentInset: undefined,
    }
    expect(browserChromeMarginProblems(small).length).toBeGreaterThan(0)
    // ④ 历史阈值仍登记着（只作说明与回归锚点：实测 8.7mm 不画 / 8.8mm 画）
    expect(BROWSER_CHROME_MARGIN_MM).toBe(8.7)
  })
})
