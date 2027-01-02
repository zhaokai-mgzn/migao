/**
 * 水洗唛**版面度量**的单一真值（issue #7776 建立 → #7816 固定纸型 → 2026-10-27 50×119/11pt
 * → **2026-10-28（issue #7979）纸型 50×140、顶部留白 15mm、二维码紧挨正文**
 * → **2026-12-25（issue #10534）所有水洗唛底部额外 +1cm：常规 50×150（上 15 / 下 25）、专属唛 50×120（上 8 / 下 18）**
 * → **2027-01-02（issue #11083）超长时自适应加长：150 / 120 是基准纸长，内容超出按 `washLabelPaperHeightMm` 向上取整 1mm**）。
 *
 * ## 历次用户裁定的关系（别把前一次读成"仍然有效"）
 *
 * - 2026-10-25（#7776）：「字体太小了，可以把长度延长些，因为长度可以无限长……上下两头留白太多了」
 *   ⇒ 当版把纸长做成**按内容撑开**（夹在 70~150mm）。
 * - 2026-10-26（#7816）：「水洗唛长度不足，设置为打印50*150」「字体还是太小，可以再大一点」
 *   ⇒ 纸型固定 50mm × 150mm，正文字号 9pt → 12pt。
 * - 2026-10-27（#7960）：「客户要求小于120mm」「要不字体小一号？」⇒ 纸型 50mm × 119mm、正文 12pt → 11pt。
 * - **2026-10-28（#7979，现行）**：「水洗唛还是要调整到50*150，当前是50*120，多的30要添加到顶部和
 *   底部虚线下处各15，顶部需要让最顶端的字体上面留白15」+「二维码紧挨文字排版，当前留白太多，
 *   这样尺寸就能缩小到50*140」⇒ 纸型 **50mm × 140mm**；**顶部留白 15mm**（最顶端的字 = 纸面抬头
 *   首行，距纸边 15mm）；**二维码紧挨正文**（正文末行之下只留 0.5mm 块间距，不再空两行）；
 *   **码下沿距纸边（底部虚线）15mm**。
 *   ⇒ 纸长只有一个来源：介质矩阵 `label-50x140.pageBoxMm` / `pageSize`（本文件不写第二份）。
 *
 * ## 单一真值纪律（本模块是什么、不是什么）
 *
 * - **是**：字号 / 行高 / 左右内边距 / 顶部留白 / 底部净空 / 块间距 / 二维码边长的**唯一一份** TS 常量 ——
 *   画布通道（`wash-label.ts`）与系统打印通道（`TaskCardPrint.tsx` 的 CSS / Tailwind 字号）都从这里取。
 * - **不是**：内容真值（印什么、行序 = `lib/wash-label-content.ts`）、也不是纸型真值（`lib/print-media.json`）。
 * - CSS 与 TS 两份字面量的一致性由 `tests/unit/lib/label-print/wash-label-metrics.test.ts` 钉住
 *   （它**解析组件源码**逐值比对）—— 改 CSS 不改这里 ⇒ 红。
 *
 * ## 字号取值理由（50mm 宽的物理约束）
 *
 * 版心宽 = 50 − 2 × 1.2 = **47.6mm**；11pt 汉字 ≈ 3.88mm ⇒ 每行约 **12.3 个汉字**（12pt 时代是 11.2 个）。
 * 150mm 扣掉**上留白 15mm / 下净空 25mm** ⇒ 可用高度 = 150 − 15 − 25 = **110mm**
 * ⇒ 满字段 15 行 = 抬头块 10.16 + 块距 0.5 + 正文 69.85 + 块距 0.5 + 二维码 21.17 = **102.18mm ≤ 110mm**
 * （余 7.82mm ≈ 1.6 行）；17 行 = 111.49mm > 110mm ⇒ **超出基准纸长，纸长自动加长**（issue #11083；
 * 不再裁文字块；二维码离纸边恒 ≥ 25mm；预算账见 `TaskCardPrint.tsx`）。
 *
 * 专属唛（余料带回 / 绑带，issue #8002 → **#8107** → **#10437**）的抬头副标题 = **16pt 加粗**、且**只印语义名**
 * （`余料带回` / `绑带`，无 `成品定制` 前缀）⇒ 抬头块 10.16 → **12.7mm**（14pt 5.93 + 16pt 6.77）；
 * 专属唛自 issue #10437 补字段后印在 **50×120mm** 短纸、**10 行**（预算见下节），常规唛仍是 150mm / 15 行。
 *
 * ## 专属唛的**短纸**预算（issue #8107 立 → #8163 收到 50×80 → **#10437 回到 50×110**）—— 可复算
 *
 * 用户逐字（#8107）「余料带回和绑带的水洗唛打印功能中…保留货号，门幅，宽高，工艺和特殊选项 + 二维码即可」
 * 「把长度再缩减一些，能放下以上信息即可」⇒ 专属唛曾只印 **5 行**；
 * 2026-12-22（#10437，用户逐字「再补充客户信息，套信息，安装小区/位置，货号，颜色，门幅…顺序和成品帘的水洗唛保持一致」）
 * 补 **客户 / 安装小区 / 安装位置 / 套序 / 货号 / 颜色** 后共 **10 行**（`WASH_LABEL_OPTION_ROW_KEYS`）
 * ⇒ 50×80（可用 64mm）装不下 81.44mm，纸型回到 **`label-50x110-option`**（**常规唛仍是 50×150 / 15 行，一字不动**）。
 * 副标题只印语义名且字号 16pt 加粗（见 {@link WASH_LABEL_OPTION_SUBTITLE_FONT_PT}）。
 *
 * ## 专属唛留白（#10534 后为 8/18；常规唛为 15/25）
 *
 * 原来上下各 15mm 是 140mm 纸的口径（2026-10-28「多的30要添加到顶部和底部虚线下处各15」）；#10534 底部再 +1cm。
 * 50×80 时若仍按 15/15，可用只剩 50mm < 内容 58.15mm ⇒ **必然静默裁行**；#10437 恢复到 110mm、#10534 到 120mm 后
 * 沿用专属唛的 {@link WASH_LABEL_OPTION_TOP_BLANK_MM} / {@link WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM}
 * = **8mm / 18mm**（系统打印 = `.task-card-label--option` 的 `padding: 8mm 1.2mm 18mm`，画布通道按
 * `input.media` 取 —— 两条通道同一个数）。**常规唛的 15/25 一个字都不动**（负控：改它 ⇒ 判据必红）。
 *
 * 预算（同一组常量，所以下面每个数都能从本文件与介质矩阵复算）：
 * 可用 = 120 − 8（{@link WASH_LABEL_OPTION_TOP_BLANK_MM}）− 18（{@link WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM}）
 * = **94mm**；抬头块 = 14pt + **16pt**，行高 1.2 ⇒ **12.7mm**；
 * 每行 = 11pt × 1.2 ⇒ **4.6567mm**；块距 0.5（{@link WASH_LABEL_BLOCK_GAP_MM}）× 2；
 * 二维码 = 80 CSS px ⇒ **21.17mm**。
 * 满字段 10 行 = 12.7 + 0.5 + 10 × 4.6567 + 0.5 + 21.17 = **81.44mm ≤ 94mm**（余 12.56mm ≈ 2.7 行）
 * ⇒ 整张 ≈ 8 + 81.44 + 18 = **107.44mm ≤ 120mm**；工艺折 1 行 = **86.10mm ≤ 94mm** 仍装得下，
 * 两条行都折 = 90.75mm ≤ 94mm（第三条 95.41mm > 94mm ⇒ 裁尾部文字），**码永不被裁**。
 * 真值副本只在这一段注释里；纸面几何与预算的**判据**在 `test_wash_label_geometry_guard.py` 的 G8~G11。
 */

/** 纸面行的类型（引真值模块的类型，避免本文件另立一套键名） */
import type { WashLabelRowKey } from '@/lib/wash-label-content'

/** 标签本体**左 / 右**内边距（mm）—— 与 `.task-card-label { padding: 15mm 1.2mm 25mm }` 的左右值同一口径；
 *  上沿是「顶部留白」（见 `WASH_LABEL_TOP_BLANK_MM`）、下沿是「底部净空」（见 `WASH_LABEL_BOTTOM_CLEARANCE_MM`） */
export const WASH_LABEL_PADDING_MM = 1.2
/**
 * **顶部留白**（mm）：最顶端的字（纸面抬头首行）上方必须空出的高度，**从纸边起算**。
 *
 * 用户 2026-10-28 逐字「顶部需要让最顶端的字体上面留白15」。
 * 🔴 系统打印 = `.task-card-label` 的 `padding-top: 15mm`；画布通道 = `wash-label.ts` 的 `topBlank`
 * （两条通道同一数值，改一处另一处会红）。
 * ⚠️ 这是**常规唛（150mm 纸）**的口径；专属唛（50×120 短纸）用
 * {@link WASH_LABEL_OPTION_TOP_BLANK_MM}（8mm，issue #8163 沿用）—— 两个值互不覆盖。
 */
export const WASH_LABEL_TOP_BLANK_MM = 15
/**
 * **专属唛的顶部留白**（mm，issue #8163）—— **8mm**（#10534 后底部单独由 `WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM` = 18mm 管）。
 *
 * 为什么不是 15：那两个 15mm 是 140mm 纸的口径（2026-10-28「多的30要添加到顶部和底部虚线下处各15」）；#10534 只动底部 +10mm；
 * 50×80 时若仍按 15/15，可用只剩 50mm < 内容 58.15mm ⇒ **必然静默裁行**。
 * 🔴 系统打印 = `.task-card-label--option` 的 `padding-top: 8mm`；画布通道 = `wash-label.ts` 按
 * `input.media` 取；两条通道同一个数，改一处另一处会红。
 * ⛔ **不要**拿它去改常规唛的 `padding-top`。
 */
export const WASH_LABEL_OPTION_TOP_BLANK_MM = 8
/** 正文行高倍数 —— 与 `.task-card-label { line-height: 1.2 }` 同一口径 */
export const WASH_LABEL_LINE_HEIGHT = 1.2
/** 正文基准字号（pt）—— 与 `.task-card-label { font-size }` 同一口径（2026-10-26：9pt → 12pt；2026-10-27 晚：12pt → 11pt） */
export const WASH_LABEL_BODY_FONT_PT = 11
/** 纸面抬头「企业名」字号（pt）—— 与抬头块 `text-[14pt]` 同一口径 */
export const WASH_LABEL_COMPANY_FONT_PT = 14
/** 纸面抬头副标题（「成品定制」）字号（pt）—— 与抬头块副行 `text-[10pt]` 同一口径 */
export const WASH_LABEL_COMPANY_SUBTITLE_FONT_PT = 10
/**
 * **专属唛**（余料带回 / 绑带）抬头副标题的字号（pt）—— 与 `TaskCardPrint` 里该行的
 * `font-size`（位图通道 = 同一常量）**同一口径**。
 *
 * 用户 2026-10-28（issue #8002）：「只是需要标记清楚这个水洗唛是用于某个特殊选项的」⇒ 新增该行；
 * 2026-10-29（issue #8107 追加）：「洗水唛的副标题 成品定制.余料带回 改成余料带回，移除前面的
 * 成品定制，余料带回 /绑带字体**再加大加粗**」⇒ ① 文案去前缀（只印语义名，见
 * `wash-label-content.ts::washLabelSubtitle`）；② 字号 12pt → **16pt**（比企业名
 * {@link WASH_LABEL_COMPANY_FONT_PT} 14pt **还大一号** = 一眼看出这张纸是给哪个选项的）。
 *
 * 只影响专属唛：常规唛仍是 {@link WASH_LABEL_COMPANY_SUBTITLE_FONT_PT}（10pt / 常规字重）。
 *
 * 垂直预算（专属唛 = 50×120 短纸 / 10 行，issue #10437 + #10534）：抬头块 = 14pt（5.93mm）+ **16pt（6.77mm）= 12.7mm**
 * （行高 1.2）；整张 ≈ 8（上留白）+ 12.7 + 0.5 + 10 × 4.6567 + 0.5 + 21.17 + 18（下净空）
 * = **107.44mm ≤ 120mm**（可用 94mm、余 12.56mm ≈ 2.7 行 ⇒ 工艺折 1 行 = 86.10mm 仍装得下）。
 */
export const WASH_LABEL_OPTION_SUBTITLE_FONT_PT = 16
/**
 * 二维码边长（CSS px）—— 与 `QRCodeSVG size={80}` / `size={80}` 同一口径（1 CSS px = 1/96 英寸）。
 *
 * 2026-10-26 用户逐字「二维码可以放大一点」⇒ 45px（11.9mm）→ **80px（21.2mm）**，底部居中；
 * 同时**退场**「扫码报工」小字与人可读短码（用户逐字「移除扫码报工和短码文字」）。
 */
export const WASH_LABEL_QR_CSS_PX = 80
/** 缺码时占位方框的边长（mm）—— 与 `h-[20mm] w-[20mm]` 同一口径（与二维码同量级） */
export const WASH_LABEL_QR_PLACEHOLDER_MM = 20
/** 占位框内文案字号（pt）—— 与 `text-[9pt]` 同一口径 */
export const WASH_LABEL_QR_PLACEHOLDER_FONT_PT = 9
/**
 * 块间距（mm）—— 抬头块 → 正文块、正文块 → 二维码**共用同一个值**（与 `mt-[0.5mm]` 同口径）。
 *
 * 🔴 二维码这一处 2026-10-28 由「隔两行（9.31mm）」改成本值（用户逐字「二维码紧挨文字排版，
 * 当前留白太多」）—— 码**紧挨正文**；两条通道同读这一个常量。
 */
export const WASH_LABEL_BLOCK_GAP_MM = 0.5
/**
 * 需要**加黑加粗**的纸面行（用户 2026-10-28 逐字「把加工项信息加黑加粗」）。
 *
 * 「加工项」= 加工方式那一行（`craft`，值形如 `韩褶 · 超高 · 倒幅 · 双开 · 定型`）——
 * 它是车间一眼要看的活：哪些附加项做了（超高 / 超宽 / 倒幅 / 定型…）。
 *
 * 🔴 **单一真值**：系统打印（`TaskCardPrint` 的 `font-bold`）与位图通道（`wash-label.ts` 的 `bold` 字体）
 * 都读这一份 —— 一方加粗一方不加 ⇒ 两条通道画得不一样，`wash-label-metrics.test.ts` 判红。
 */
export const WASH_LABEL_EMPHASIS_ROW_KEYS: readonly WashLabelRowKey[] = ['craft']

/**
 * 纸面下沿（底部虚线）之上必须留出的空白（mm）—— 二维码不得贴虚线
 * （用户 2026-10-26「要离底部虚线留空」；2026-10-27 再次逐字「二维码不能直接沉底，务必和底部留点距离」；
 * 2026-10-28 定值 **6mm → 15mm**；2026-12-25（issue #10534）底部额外 +1cm → **25mm**。
 * 🔴 **从纸边起算**：系统打印 = `.task-card-label` 的 `padding-bottom: 25mm`；
 * 画布通道 = `wash-label.ts` 的 `footerBottomMax = heightPx - 本值`（两条通道同一数值，改一处另一处会红）。
 */
export const WASH_LABEL_BOTTOM_CLEARANCE_MM = 25
/**
 * **专属唛的下净空**（mm，issue #8163）：二维码下沿距纸边（底部虚线）必须留出的空白 ——
 * 2026-12-25（issue #10534）在 8mm 基础上额外 +1cm → **18mm**（顶部仍 8mm）。
 * 🔴 系统打印 = `.task-card-label--option` 的 `padding-bottom: 18mm`；画布通道按 `input.media` 取。
 * ⛔ **不要**拿它去改常规唛的 `padding-bottom: 25mm`。
 */
export const WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM = 18

/**
 * **超长自适应加长**的纸长（issue #11083）—— 两条打印通道 + 预览共读这一个规则：
 * 内容装得下 ⇒ 保持基准纸长（常规 150 / 专属 120，与 #10534 逐字一致）；
 * 内容超出 ⇒ 纸长 = **内容高度向上取整到 1mm**（不加硬上限，用户 #7776 逐字「长度可以无限长，
 * 宁愿长点也要把字体和信息都呈现出来」）。只加不减，字号 / 行数 / 字段 / 留白都不动。
 *
 * @param baseHeightMm 该张自己的基准纸长（来自介质矩阵：`printPageBoxMm(media).heightMm`）
 * @param contentHeightMm 该张内容实测高度（含上下留白；系统打印 = DOM 实测，直连 = 画布版式算出的需求高）
 */
export function washLabelPaperHeightMm(baseHeightMm: number, contentHeightMm: number): number {
  if (!Number.isFinite(baseHeightMm) || baseHeightMm <= 0) return baseHeightMm
  if (!Number.isFinite(contentHeightMm) || contentHeightMm <= baseHeightMm) return baseHeightMm
  return Math.ceil(contentHeightMm)
}
