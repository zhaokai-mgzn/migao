# 打印介质矩阵（单据 = 内容，介质 = 参数）

> **状态**：已落地（issue #5651，2026-09-26）。本文是**设计真值源**：新单据先回答
> 「介质是哪一种」，再谈版式。
> **真值源（机器可读）**：`frontend/admin-web/src/lib/print-media.json` +
> `frontend/admin-web/src/lib/print-media.ts`；判据 = `tests/unit_ci_workflows/test_print_media_matrix_guard.py`。

## 1. 为什么要有这一层

2026-09-26 用户展示客户**现行四张单据**，MIGAO 只有两种半：

| # | 单据 | 介质 | MIGAO 落地 |
|---|---|---|---|
| 1 | 水洗唛 | 特殊标签 | ✅ `components/production/TaskCardPrint.tsx`（#4964 → #5646 改判 50×60 → 2026-10-25 加长到 50×70 → #7816 固定 50×150 → **2026-10-27（#7948）固定 50×110 → 2026-10-27 晚（#7960）固定 50×119、正文 11pt、二维码离底 ≥ 6mm**） |
| 2 | 报价单 | A4 | ✅ `components/orders/QuotationDoc.tsx`（#4965） |
| 3 | **加工单** | A4 | ✅ **本单新增** `components/orders/ProcessingDoc.tsx` |
| 4 | **销售单** | **三联纸** | ✅ **本单新增** `components/orders/SalesDoc.tsx`（针式/连续纸/压感复写 = 全仓此前**零支持**） |
| — | 发货单（MIGAO 自有） | A4 | ⛔ **已退场**（issue #7902，2026-10-27 用户裁定「移除发货单打印」「统一到销售单上打印」）：纸、组件、发货页/发货记录页的打印入口一并撤下；仓库改用销售单 |

不显式分层时的实际后果：新单据**再抄一份 A4 模板**，抄出来的 `@page` 与字段映射
**没有任何东西**会拦住它漂移 —— 纸面尺寸错 = 打废纸；字段错 = 账实不符。两者都不出声。

## 2. 介质矩阵

| 介质 id | 打印技术 | `@page` | 连续走纸 | 复写份数 | 版面预算（正文基准） | 实测状态 |
|---|---|---|---|---|---|---|
| `a4` | 激光 / 喷墨（浏览器 `window.print()`） | `size: A4; margin: 0`（版面内缩 12mm 走容器 padding，issue #7309） | 否 | 1 | 9pt（= 既有 12px 口径） | 已实测（既有单据在用） |
| `label-50x140` | 热敏 / 热转印（BLE 直打，通道归 #5052） | `size: 50mm 150mm; margin: 0`（整幅出图，纸边即版心）；🔴 **纸型固定**（issue #10534 底部 +1cm；前版 #7979，2026-10-28 用户逐字「这样尺寸就能缩小到50*140」）—— 曾在 #7979 作废 #7816 的 150mm 与 #7776 的「纸长按内容撑开」；#7960 的 119mm 仍作废；#10534 以「底部 +1cm」恢复 150mm；**上留白 15mm / 下净空 25mm**（顶部 = 抬头首行距纸边；底部 = 码下沿距底部虚线；系统打印 `padding: 15mm 1.2mm 25mm` / 位图 `WASH_LABEL_TOP_BLANK_MM` + `WASH_LABEL_BOTTOM_CLEARANCE_MM`）；**二维码紧挨正文**（只隔 0.5mm 块距） | 否 | 1 | **11pt**（2026-10-27 客户要求 <120mm + 用户「字体小一号」；抬头 14pt） | **已实测（纸宽侧）**（#5646：容器 49.998mm 宽、正文右边界 48.799mm；点阵 150mm × 8 dots/mm = 1200px。150mm 扣掉上 15mm / 下 25mm ⇒ 可用 110mm，满字段 15 行 = 102.18mm（余 7.82mm ≈ 1.6 行），17 行起裁 ⇒ 文字块被裁、码永不被裁，见 §2 下方） |
| `label-50x110-option` | 热敏 / 热转印（BLE 直打，通道归 #5052） | `size: 50mm 120mm; margin: 0`（整幅出图，纸边即版心）；🔴 **水洗唛「专属唛」专用短纸**（issue #8107 立 50×100 → **#8163 改 50×80** → **#10437 补字段后回到 50×110；#10534 底部 +1cm 后 50×120**）；与 `label-50x140` **同一台机、同一条 50mm 卷**，只有纸长不同 ⇒ 同一份出纸里靠 CSS **命名页** `@page wash-label-option` 并存。⛔ **不复用 `label-50x80`**（入库标签、`measurement = pending-field-measurement`：把水洗唛挂到待实测介质上会削弱几何证据）；旧 id `label-50x100` / `label-50x80-option` 已**退场** | 否 | 1 | **11pt**（同 `label-50x140`；抬头 14pt / 专属唛副标题 **16pt 加粗**、只印语义名 `余料带回` / `绑带`） | **已实测（纸宽侧同 `label-50x140`）**（点阵 120mm × 8 dots/mm = 960px；**留白取 8/18**：原来的上下各 15mm 是 140mm 纸的口径，50×80 时若仍按 15/15 就装不下内容 ⇒ 必然静默裁行；#10437 纸长回到 110mm，留白仍为 8/8；#10534 后改为 8/18；可用 120 − 8 − 18 = 94mm，抬头块 12.7mm（14pt + 16pt），满字段 **10 行** + 二维码 = 81.44mm ≤ 94mm（余 12.56mm），整张 ≈ 107.44mm ≤ 120mm，工艺折 1 行 = 86.10mm 仍装得下。预算真值两处：`wash-label-metrics.ts` 文件头 + `TaskCardPrint.tsx` 的【专属唛预算】段） |
| `label-50x70` | 热敏 / 热转印（**工人端发货标签**，通道归 #7761/#7786） | `size: 50mm 70mm; margin: 0`（整幅出图）；🔴 **纸长按内容撑开**：宽度固定 50mm、长度由 `frontend/bmini-app/report-h5/src/shipment.mjs` 的 `shipLabelLengthMm()` 按纸面内容算（70mm = **最短**，上限 150mm，issue #7776 仍对发货标签有效） | 否 | 1 | 9pt | **已实测**（#5646 纸宽侧；2026-10-25 纸长 60→70mm；点阵 560px = 最短 70mm） |
| `continuous-241x140` | **针式点阵 + 连续纸 + 压感复写**（销售单系统打印自 issue #10567 起**回到 HTML `window.print()` 通道**，与其它单据一致；纸型自 issue #9868 起**可选**，默认本介质 / 可切 A4，见 §2.4） | `size: 241mm 140mm; margin: 0`（版面内缩 6mm 12mm 走容器 padding，2026-10-25）；`@page` 由 `printPageRule(media)` 从本行生成 | **是** | **3**（纸承担） | 9pt（**通用下限**，待实测） | 🚧 **待现场实测**（见 §5；含「边距 0 + 容器内缩」的真机对齐） |


🔴 **整张矩阵的 `@page` 上下边距都必须是 0**（issue #7309 立口径 → **2026-10-25 收口到全矩阵**；
用户 2026-10-19 逐字「我建议拿掉打印的页头和页脚」；2026-10-25 逐字「刚才发现打印预览的所有单子，
水洗唛都带了打印页头和页脚，你把所有打印的功能都检查一遍，移除掉」+「我希望做到**即使勾着也不要
打印出页眉和页脚**」）：
Chrome 把自己的页眉页脚（版式日期 / 文档标题 / 页面 URL / 页码）**画在 `@page` 的页边距里** ——
实测（Chromium 1243 = Chrome 14x，A4）：`8.7mm` 不画、`8.8mm` 画、`12mm` 画（= 改前值）。
⇒ 边距 0 时**没有可画之处**，页眉页脚必然不出（不依赖那条未文档化的阈值）；
反过来，**只要边距不是 0，就有一条被画出来的路** —— 所以三联纸原来的 `6mm 12mm`（靠「6mm 小于
8.7mm」侥幸）也在 2026-10-25 改成 **0 + `contentInset: 6mm 12mm`**。
版面内缩是**真值**，登记在 `contentInset`，由单据容器的 `padding` 承担；
`box-decoration-break: clone` 让**第 2 页起**也重复这段内缩（实测：不 clone 时 `padding-top`
不重复 ⇒ 内容贴到纸边）。可用版面逐值不变（A4 = 186 × 273mm、三联纸 = 217 × 128mm）。
判据 = `print-media.ts::browserChromeMarginProblems`（**非 0 即红**，`BROWSER_CHROME_MARGIN_MM`
只作历史说明）+ `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 C10。

🔴 **工人端发货标签（issue #7761，2026-10-25）是第 6 份可打印单据**，介质 = DP235S 的 50mm 卷纸
`label-50x70`：内容 = 订单号 / 收货人 / 电话 / 地址 / 物流方式 / 物流公司 / 套数 / 备注。
🔴 **水洗唛自 issue #8107 起一张纸两种纸型（两种纸长 = 两种标签纸）**：
**常规唛** = `label-50x140`（50mm × 150mm / 15 行，货号行仍印 `colorName`；2026-12-22 用户裁定保持原样）；**专属唛**（余料带回 / 绑带）
= `label-50x110-option`（50mm × 120mm / **10 行**：客户 / 安装小区 / 安装位置 / 套序 / 货号 / 颜色 / 门幅 / 宽高 / 工艺 / 特殊选项 + 二维码；
副标题 = 语义名 `余料带回` / `绑带`（16pt 加粗，2026-10-29 去 `成品定制` 前缀））。
两者**同一次出纸**：文档级 `@page`（`printPageRule('label-50x140')`）管常规唛，
**命名页** `@page wash-label-option`（`printNamedPageRule('wash-label-option', 'label-50x110-option')`）
管专属唛，容器 `.task-card-label--option { height: 120mm; padding: 8mm 1.2mm 18mm; page: wash-label-option; }`
（宽度 / 字号 / 二维码与基类同值；纸高、留白与命名页专属 —— 常规唛仍是 `150mm` + `15mm 1.2mm 25mm`，
**一个字都不动**）。实测（Chromium，`page.pdf({preferCSSPageSize:true})`）：
同一次出纸接受混合页高，逐页 MediaBox 与两份纸型一致 —— 读数见
`acceptance/2026-10-30-8163-option-label-80/README.md`（**不是真机热敏打印读数**，真机仍需人核对）。
判据 = `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 C13（两种纸都在射程、双向对称）
+ `test_wash_label_geometry_guard.py` 的 G8~G11（专属唛高 / 命名页 / 专属预算可复算）。

⚠️ **两张纸自 issue #7816 起已分开，不要合并**：
- **水洗唛** = `label-50x140`（**固定** 50mm × 150mm，正文 11pt）—— #10534 后为 150mm；2026-10-28 用户逐字
  「这样尺寸就能缩小到50*140」（#7960 的 119mm 仍作废；#7816 的 150mm 曾在 #7979 作废，现由 #10534 恢复）；「多的30要添加到顶部和
  底部虚线下处各15，顶部需要让最顶端的字体上面留白15」⇒ **上留白 15mm / 下净空 25mm**（顶部 = 抬头首行距纸边，
  系统打印 = `.task-card-label` 的 `padding-top: 15mm`、位图 = `WASH_LABEL_TOP_BLANK_MM`；
  底部 = 码下沿距底部虚线，`padding-bottom: 25mm` / `WASH_LABEL_BOTTOM_CLEARANCE_MM`，两条通道同一组常量）；
  「二维码紧挨文字排版，当前留白太多」⇒ 码**紧挨正文**（正文末行之下只隔 0.5mm 块距，不再空两行）。
  可用高度 = 150 − 15（上）− 25（下）= **110mm**；满字段 15 行 = 102.18mm（余 7.82mm）刚好装下、有折行即裁 ⇒ **文字块被裁、
  二维码永不被裁**（溢出由打印预览的纸面自检逐张报出，不静默）。
  纸面内容 = `frontend/admin-web/src/lib/wash-label-content.ts`（单一真值；两条通道同读）：
  `单号(加工单号) / 客户 / 安装小区 / 安装位置 / 第N套共M套 / 货号(值=颜色内容) / 帘种 / 门幅 / 用料 / 宽高 /
  加工方式(含加工费组合项，无前缀) / 褶法 / 特殊选项 / 备注 / 布料批次`
  —— issue #7833（2026-10-26）：行格式 `A: B`、褶法 `韩褶公式 52折`、**折行印全文**（无省略号）、
  底部一条虚线；issue #7839（同批后续）：单号去 `JG-` 前缀（只改纸面显示，系统编号不变）、顶部虚线移除；
  issue #7856：`安装小区` / `安装位置` 进纸面；**issue #7872（2026-10-26）**：「颜色」行的**文案改「货号」**
  （值仍是 `colorName`，一字不动）、**末行新增「布料批次」**（值 = 快照 `batchNo`，未指派印 `—`）。
- **发货标签** = `label-50x70`（50mm 宽**连续卷**，纸长按内容撑开 70~150mm，正文 9pt）——
  由 `frontend/bmini-app/report-h5/src/shipment.mjs` 的 `shipLabelLengthMm()` / `shipLabelPageRule()` 现算，
  守卫 `frontend/bmini-app/report-h5/tests/worker-h5-shipment-ready.test.mjs` 逐值比对 `pageSize` 与 `lengthMm`。
⇒ 改任一边都要看另一边；把水洗唛改回 `label-50x70` = 把「长度不足」带回来（旧的 `label-50x110` 已退场）（守卫
`tests/unit_ci_workflows/test_wash_label_geometry_guard.py` 会红）。

## 2.1 打印入口唯一化与打印流水（issue #7902）

**一处入口**：所有纸都从**销售订单详情页**的打印层出（报价单 / 销售单 / 加工单=面料单 / 水洗唛）。
其余页面（发货页、发货记录页、加工单生产明细页）**不再持有** 打印入口 —— 同一份纸两处可打，
必然出现「两套状态各打一份」与「谁是最新那张」的争论。

- **派单闸门**：加工单 / 面料单 / 水洗唛 只在该订单**已有作业单**时出现（`processing_orders` 是派单产物）；
  面料单（`order_kind='outbound'`）没有水洗唛（issue #7891）。
- **联合打印** = 勾选 + 逐张引导：四份纸的介质不同（241×140 三联 / A4 / 50×119 标签），
  物理上必须一张一张换纸；浏览器也不保证 `window.print()` 连打不丢对话框 ⇒ **不自动连打**。
- **打印流水**（`print_logs`，V201）：`doc_type` / `doc_title`（打印当时的纸面名快照）/ `media_id` /
  `sheets` / `channel`（browser / ble）/ `batch_id+batch_index+batch_size`（联合打印批次）/
  `order_status`（当时的订单状态）/ `status`（fired / failed）+ `fail_reason` / 操作人快照 / 客户端 IP。
  它是**外部事实表**（纸出没出来服务端不知道）⇒ 只登记「已发起 + 结果」，不存业务对象副本。
  **查看入口在打印预览表头**（issue #7964，用户 2026-10-28 逐字「打印流水应该放到打印预览界面上……
  不要放到订单明细中」）：点开在本层内看，订单明细页**不再常驻**流水区块；流水视图打开时纸面退场，
  它**不会随纸印出去**。
  订单列表的「已打印」= 该表 `status='fired'` 行的**一次批量聚合**（`printedAt` / `printCount` /
  `printedDocTypes`），不是前端本地状态。

**四条技术要点（三联纸，实现前必读）**

1. 🔴 **复写是纸的特性，不是软件的事** —— 一次打印即复写三份 ⇒ 软件**只渲染一页**。
   `carbonCopies: 3` 描述的是**纸**，**不是**渲染次数（渲三遍 = 打三张、复写九份）。
   判据：`SalesDoc.test.tsx` 断言 DOM 里**只有一份** `.sales-sheet`。
2. **`@page` 按连续纸尺寸**：用户裁定 `241mm × 140mm`（两等分）⇒ `@page { size: 241mm 140mm; … }`。
   两等分纸的**单联实际高度**需现场核对，**不许**照 A4 比例硬套。
3. **针打字号独立预算**：针打 180dpi 量级，A4 的 6pt 量级上去会糊 ⇒ 三联纸**不复用** A4 的字号；
   矩阵按介质给 `minFontPt`，单据只读它、不自己定字号。
4. **走纸与页边距**：连续纸靠**走纸孔**定位 ⇒ 容器按纸固定高度 + `overflow: hidden`
   （高度 = `printUsableHeightMm()` = 页长 − 上下边距；`241×140` + `6mm 12mm` ⇒ **128mm**）——
   内容超高会打到**下一联**，属「纸面与账目对不上」的一种形态，**不许**靠浏览器自然分页兜。

## 2.2 打印机引导与本机登记（issue #7957）

客户的一台电脑往往连着**多台打印机**（A4 激光 / 针式连续纸 / 标签机各一台），而浏览器打印的边界是硬的：

- `window.print()` **没有**「指定打印机」参数；系统打印对话框是原生窗口，JS 既不能预选、也**读不到**用户最后选了哪台
  （`beforeprint` / `afterprint` 不带打印机信息）⇒ **「自动分发到三台打印机」浏览器做不到**，需要本地打印代理（另单评估）。

因此本层只做两件**真实可做**的事（`frontend/admin-web/src/lib/print-printer.ts`）：

| 纸型 id | 通用打印机类型（引导文案） |
|---|---|
| `a4` | A4 激光打印机 |
| `continuous-241x140` | 针式打印机（连续纸） |
| `label-50x140` / `label-50x70` / `label-50x80` | 标签打印机 |

1. **纸型 → 打印机类型**：打印预览表头与「联合打印」进度行显示该纸型该选哪类机器（不编具体型号）；
2. **本机登记**：商家可一次性登记「这台电脑的该纸型打印机叫什么」（`localStorage`，**按纸型隔离**，不落服务端 ——
   打印机是机器外设事实，不是租户配置）；之后显示「打印机：HP LaserJet M404」并给「更改」。
   未登记 ⇒ 只显示通用类型 + 「登记本机名称」。

🔴 判据（会红）：`frontend/admin-web/tests/unit/lib/print-printer.test.ts`（类型映射 / 按纸型隔离 / 空名清除 / localStorage 抛错不崩）
+ `frontend/admin-web/tests/unit/components/PrintDocPreview.test.tsx` 的「打印机引导与本机登记」五条。

## 2.3 销售单改走 PDF 通道（issue #9864，2026-12-15）——**已于 2026-12-26 由 issue #10567 撤销**

> 🔴 **现状（2026-12-26，issue #10567）**：用户逐字「为什么销售单打印会先弹出图中的页面，而其他单据不需要，我希望销售单和其他单据一样」⇒ 撤销 PDF 通道，销售单回到与其它单据相同的 HTML 打印通道（`requestPrint` → `window.print()`，直接弹浏览器打印框，没有中间 PDF 标签页）。`lib/pdf-print.ts` 与 `printSalesPdf` 已删除。下面保留 2026-12-15 的历史口径。

**用户裁定（2026-12-15 10:53 +08，逐字）**：「选选择B，另外，格式不对指的是销售单不是打印A4，
而是那种两联针式打印机」。

**为什么改（本机实测证据）**：

- 2026-10-25 起介质矩阵把 `@page { margin: 0 }` 写进全部浏览器打印介质来压掉 Chrome 页眉页脚
  （#7309 / #7753）。**新版 Chrome（158）已失效**：CDP `Page.printToPDF`
  （`displayHeaderFooter: true` = 打印对话框「页眉和页脚」勾着，`preferCSSPageSize: true`）实测
  `@page { size: 241mm 140mm; margin: 0 }` 仍画出页眉页脚，且盖在内容上层（CSS margin-box
  `content: ""` 压不住；白色遮罩也盖不住 —— 浏览器画在最上层）。Chrome 158 打印网页时
  `headerFooter` 默认 = **true**（`chrome://print` 读到）。
- **打印 PDF 时不一样**：Chrome 打印 PDF 的预览里 `headerFooter = false`
  （`getSettingValue('headerFooter')` 读到 false），不会加 URL / 日期 / 页码；且 PDF 自带纸张尺寸
  （241×140mm），不会再退回 A4。

**实现（最小完整链路）**：

1. `frontend/admin-web/src/lib/pdf-print.ts`：零新依赖，手写极简单页 PDF
   （Catalog / Pages / Page / XObject 图片 / 内容流 / xref）。预览纸框截图 PNG 经 canvas 转 JPEG
   走 `/DCTDecode`，图片铺满整页；`buildPdfFromPngBlob(png, media)` 内部调 `printPageBoxMm(media)`
   ⇒ **`MediaBox` 只从介质矩阵取**（`241mm → 683.15pt`、`140mm → 396.85pt`，72/25.4；本文件不写纸型字面量）。
2. `frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx`：`printDoc(target)` 里
   `target === 'sales'` 走 `printSalesPdf()`（**不再调 `requestPrint` / `window.print()`**）：
   - **点击同步阶段**先 `window.open('', '_blank')` 拿窗口（避开弹窗拦截），再异步
     `captureNodeToPngBlob([data-print-paper], { scale: 3 })`（同一份预览 `SalesDoc`，241×140mm ⇒
     约 2733×1587）→ `buildPdfFromPngBlob` → `pdfWindow.location.href = blobURL`；
   - 弹窗被拦 / 空白窗被关 ⇒ `downloadBlob` 降级下载 PDF + toast 指引（**不静默失败**）；
   - objectURL **不立刻 revoke**（60s 后释放，避免用户的新标签页还在加载就被释放）；
   - 仍走 `recordPrintLogs([target])` 记打印流水（PDF 路径也留痕）；toast 文案是
     「已在新标签页打开销售单 PDF，点右上角打印即可（不会带网址/日期页眉页脚）」—— **不是**「打印成功」。
3. `SalesDoc` 的 HTML 打印死代码清理（issue #9864）：不再 portal、不再 `@page` / `@media print` /
   `data-print-target` / `print-doc`；**预览 inline 实例与 `[data-print-paper]` 保留**。
   其它单据（报价单 / 加工单 / 水洗唛）**本次不动**，仍在既有 HTML 打印通道。
4. 守卫同步（不是放宽）：
   - 新增 `tests/unit_ci_workflows/test_sales_print_pdf_channel.py`（R1~R5：sales 路由提前 return 不落
     `requestPrint` / 同步 `window.open` + 降级下载 / SalesDoc 无 HTML 打印死代码 / PDF 生成器纸型来自矩阵 /
     其它 target 仍走唯一 `window.print()` 入口，含注入式红证）；
   - `test_print_single_doc_on_paper.py`、`test_print_media_matrix_guard.py`（C1/C3 下限 4→3 + C14）、
     `test_print_doc_convention_guard.py`（门户式 4→3，销售单仍由 C6/C7 的 `PAYMENT_QR_SCOPE` 覆盖）
     同步登记；`declaration_gate_registry.json` 的 `PORTALED_PRINT_DOCS` 冻结成员/下界同步 4→3。
   - 单测：`frontend/admin-web/tests/unit/lib/pdf-print.test.ts`（MediaBox / 页数 1 / 图片对象 / xref 自洽）、
     `frontend/admin-web/tests/unit/pages/order-detail.test.tsx`（sales 不调 `window.print`、
     开新窗 / 拦截降级下载 / 生成失败关闭空白窗 / 其它 target 仍调 `window.print`）。

**未核实 / 真机待确认（本单不声称已验证）**：

- 针式机 180dpi 的实际打印效果（PDF 位图在点阵机上的清晰度）与用户实际「按哪半张打」；
- 驱动里是否需登记自定义纸型 241×140（PDF 自带纸张尺寸，但驱动仍可能按自己的纸型缩放/切纸）；
- PDF 打印时的上下/左右偏移（预览纸框的 6mm 12mm 内缩已烘进截图图像，MediaBox 无边距）；
- Chrome PDF 预览的「实际大小 / 适合页面」默认值与两联 140mm 撕线对齐。

## 2.4 销售单纸型可选：针式连续纸 241×140（默认）/ A4（issue #9868，2026-12-15）

**用户裁定（2026-12-15，逐字）**：「现在销售单不是走A4纸打印了吧，这种应该让用户可以选择打印格式比较好，
万一其他客户想打印A4纸张呢」；同日补充：「搞个默认格式，然后可以切换就行了」「切换后就变成了默认格式」。

**形态**：

- 销售单预览层（`PrintDocPreview`）出现「纸型」选择器（radiogroup，两个中文人话选项：
  **针式连续纸 241×140** / **A4**；不露介质 id），随时可来回切；其它单据（报价单 / 加工单 / 水洗唛）
  **不出现**选择器、行为逐字不变。
- **默认 = 介质矩阵登记的销售单介质**（`PRINT_TARGET_SPECS.sales.media` = `continuous-241x140`）。
- **切换后即成为新的默认**：本机 `localStorage` 记住（键 `migao.print.sales-media`，沿用
  `print-printer.ts` 的 `migao.print.` 前缀；**不落服务端** —— 纸型是这台机器的外设事实）；
  没有记录 / 坏值 / localStorage 不可用 ⇒ 回落 241×140，不崩。
- **三处 media 同源**（`OrderDetail` 的 `salesMedia` 一处持有）：① 预览纸框 + 单据标签行读数
  ② 预览里的 `SalesDoc`（`media={salesMedia}`，inline）③ 页级打印实例的 `SalesDoc`
  （`media={salesMedia}`，`@page` 由 `printPageRule(media)` 生成）——issue #10567 起与其它单据同通道；
  打印流水 `mediaId` 也跟当前选择。
- **A4 与 241×140 都走 HTML 打印通道**（issue #10567）：`@page` 由介质矩阵 `printPageRule(media)`
  生成（A4 ⇒ `@page { size: A4; margin: 0; }`）；`SalesDoc` 在非连续纸下**不再固定高度 /
  `overflow:hidden`**，预览不裁内容，超出由既有纸面自检如实报（`measureSheets`）。
- 联合打印（`batch`）里的销售单也遵守当前选择的 `salesMedia`。
- 通用预览层只提供槽（`mediaOptions` / `onMediaChange` / `mediaOf`），**不写死销售单业务**。

**判据**：

- 单测：`frontend/admin-web/tests/unit/components/PrintDocPreview.test.tsx`（选择器可访问性 / 只渲染调用方给的选项 /
  A4 纸框 210×297mm / `mediaOf` 标签读数）、`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`
  （默认 241×140；切 A4 后预览纸框 / `SalesDoc` / 单据标签 / `@page` / 流水同步；重挂载后
  A4 成为默认；坏值回落；其它 target 无选择器；联合打印遵守选择）、
  `frontend/admin-web/tests/unit/lib/sales-print-media.test.ts`（本机偏好读写 / 坏值 / 抛错不崩）。
- 真实 Chrome e2e：`tests/e2e/specs/orders/print-preview.spec.ts` 的「①-4」（切 A4 ⇒ 纸框 210×297mm +
  `@page { size: A4; margin: 0; }`；刷新后 A4 仍是默认；切回 241×140 ⇒ `@page { size: 241mm 140mm; margin: 0; }`）。
- 类级守卫：`tests/unit_ci_workflows/test_sales_print_media_choice.py`（M1~M7 含注入式红证：
  页级 / 预览 SalesDoc 不跟选择走 / 预览 SalesDoc 不传 media / `@page` 不来自矩阵 / A4 仍被连续纸定高裁剪 ⇒ 红）。

## 3. 分层（三层，别混）

| 层 | 是什么 | 落在哪 | 判据 |
|---|---|---|---|
| ① 内容 / 字段映射 | 这张单据**印什么**（列清单 + 取值口径） | 各 `*Doc.tsx`，每张**只有一份** | `test_print_media_matrix_guard.py` C5（列清单全仓**恰好一个文件**命中）+ **C7**（商品身份走 `lib/order-item-sku.ts` 的 `orderItemSku()`、物流方式走 `lib/logistics.ts` 的 `freightText()`） |
| ② 介质 | 印在**什么纸**上（尺寸 / 边距 / 技术 / 复写 / 字号） | `lib/print-media.json` + `.ts` | 同上 C2（单据 `@page` 与矩阵同源）、C4（待实测登记）、**C10**（纸面不带浏览器页眉页脚：**每一份**浏览器打印介质的 `@page` 上下边距必须为 0 + 内缩走 `contentInset` 与容器 padding） |
| ③ 打印隔离 | 一次只放**一份**单据上纸 | `body > *:not(.print-doc)`（#4983） | `test_print_doc_convention_guard.py` |
| ④ 打印入口 / 纸型唯一 | `window.print()` 只在 `lib/print-doc.ts`（且**目标提交后**才调用）；`@page` 只在「本次目标是本单据」时发表 | `lib/print-doc.ts` + 各 `*Doc.tsx` 的条件 `<style>` | `test_print_single_doc_on_paper.py`（C1 / C2 / C3） |
| ⑤ 打印前自检 + 截图 | 真尺寸纸框 + 溢出/页数 + 本次纸型；「打印」「复制截图」两个出口 | `components/orders/PrintDocPreview.tsx` + `lib/print-capture.ts` | `PrintDocPreview.test.tsx` + `tests/e2e/specs/orders/print-preview.spec.ts` |
| ⑥ 打印入口（商家可见面） | **一份单据只有一个入口**，且与订单状态**解耦**。<br>**订单详情页**只有一个「打印」（页面级，不在任何状态分支里），进来后在自检层顶部以**单据标签**选（销售单 / 报价单 / 发货单）—— 加工单（A4）**不在**这里（issue #7870）。<br>**加工单生产明细页**（`/processing-orders/{id}/production`）同样只有一个「打印」，单据标签 = **水洗唛 / 加工单**（加工单读订单详情 DTO，需 `order:detail`；无该码的岗位只有水洗唛）。先预览再出纸 | `OrderDetail.tsx` 的 `ORDER_PRINT_DOCS` + `processing-orders/[id]/production/page.tsx` 的 `printDocs`（各自**一处**声明）+ `PrintDocPreview.tsx` 的 `docs` / `onSelect` | `tests/unit_ci_workflows/test_order_print_entry_matrix.py`（G1~G8）+ `frontend/admin-web/tests/unit/pages/order-detail.test.tsx` + `frontend/admin-web/tests/unit/pages/processing-orders-production.test.tsx` |

🔴 **介质是参数，不是复制粘贴出来的页面**：同一份字段映射可以落不同介质 ⇒
`SalesDoc` 把介质做成 **prop**（缺省三联纸，可切 A4）。判据两条：
① 「切介质后逐格取值逐字相同」（`SalesDoc.test.tsx`）；
② 「列清单全仓唯一」（C5，复制一份映射 ⇒ 红）。

### 3.1 单据的字段映射（列清单 = 唯一真值，改动必须同批改本表 + C5 的钉住元组）

各单据组件里的 `*_DOC_COLUMNS` 常量（打印介质守卫 C5 逐字钉住同一串，**两处必须一致**）：

| 单据 | 列清单（有序） | 说明 |
|---|---|---|
| 加工单 / 面料单 | `帘种 / 货号 / 颜色 / 门幅 / 尺寸 / 加工项 / 褶法 / 用料 / 批号 / 备注` | 全部套共用一张 **10 列表**（`frontend/admin-web/src/components/orders/ProcessingDoc.tsx`；唯一表头、跨页重复；两型同版式，纸面标题按作业单两型给名；issue #10475 起由「每套一块表」改为单表）；🔴 纸面**不印**工序清单（issue #7274）；「品名」列与「工艺」行自 issue #7901 / #7909（用户 2026-10-27「面料单移除红框的行列」+「加工单也要移除」）退场；「尺寸」「褶法」自 issue #10166（用户 2026-12-19「水洗唛上面展示的信息，在单据上也需要展示出来」）随水洗唛同源取值口补回；「加工项」自 issue #9986 由每套块内补位行改为独立列（门幅之后、整格加粗，缺值该格为空）、issue #9988 列名由「加工费组合」改「加工项」；「帘种」自 issue #9989 加回并置首列；列头「数量」自 issue #10024 改「用料」（单位随行规则不变） |
| 销售单 | `帘种 / 货号 / 颜色 / 门幅 / 尺寸 / 褶法 / 数量 / 单位 / 单价 / 金额` | 三联纸单联 10 列表（`frontend/admin-web/src/components/orders/SalesDoc.tsx`）；「品名」列自 issue #7530 退场、「帘种」自 issue #7625 加入并自 issue #9979 置首列、「序号」列自 issue #9979 退场、「尺寸」「褶法」自 issue #10166 补齐 |

🔴 **费用展示口径统一（issue #10000，2026-12-16）**：报价单与销售单统一为「主加工费（数量 / 单位 / 单价 / 金额）+ 自定义加工费逐行明细」，主加工费 = `processingFee − 手工合计`，不双算；数量 / 单价取 `processingFeeDetail`，缺 detail 时数量回落商品数量、单价显式 `—`；加工单 / 面料单按用户同日确认**完全不印金额**，只保留加工项与数量。

🔴 **信息规整（issue #10006，2026-12-17）**：报价单自定义加工费并入主 9 列表的整行子行（`colSpan=9`，不再有独立 4 列表 / 独立标题）；销售单自定义行仍为主表内子行。三份单据表头的「安装小区 / 货运」并排同一行（缺安装小区时货运独占整行）；报价单备注收进表头表，汇总压成 1 行（优惠缺值不印）；销售单汇总压成 2 行（金额三栏一行 + 未采集缺口三栏一行）。字段、列清单、金额口径均不变。

🔴 **安装信息上纸（issue #10005，2026-12-16）**：三份正文单据（报价单 / 销售单 / 加工单含面料单）统一展示「安装小区」（订单级，表头地址之后，缺值不印空行）与「安装位置」（件级，商品行 / 套内明细行，缺值不印空行）；取值统一走 `frontend/admin-web/src/lib/install-info.ts` 的 `installCommunityText()` / `installRoomText()`。安装小区与收货地址是两个事实，不合并；加工单优先取加工单快照 `installRoom`，缺快照回落订单行。水洗唛等标签已由 issue #7856 覆盖，此次补的是正文单据。

🔴 **2026-10-24（issue #7625）「组件」退场 + 四张单据统一加「帘种」**：用户逐字
「不要组件这一列，另外给所有打印预览表格都加一列用来区分是布帘还是纱帘」⇒ 报价单 / 加工单删掉
`组件` 列，四张纸面（报价单 / 加工单 / 发货单 / 销售单）的明细表都加 `帘种` 列（值 `布帘` / `纱帘`，
布料单印占位）。取值口 = `frontend/admin-web/src/lib/order-item-sku.ts` 的 `orderItemCurtainType()`
（`curtainType` 显式声明 → `componentRole` 受控枚举 → 布料单空串 → 缺省布帘，与后端
`ProcessingOrderService.COMPONENT_ROLE_POSITIONS` 同一张映射）；判据 = 四份单据测试的列清单断言 +
`tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 C5。

🔴 **2026-10-27（issue #7891）加工项绑商品 + 扫码报工码迁到加工单 + 作业单纸面按两型命名**：

1. **加工项绑商品**（用户逐字「发货单的加工项需要和商品绑定，比如如果是成品帘，一览展示商品，
   商品下面是加工项，展示内容参考水洗唛的那种格式，还有特殊选项也要放上去，都放在加工项那一栏里面」；
   同一条还点了「销售单和报价单都缺了加工项」）：
   - 销售单（以及已退场的发货单）在**商品行下方**印一行子行；报价单自 issue #9981（用户 2026-12-16
     逐字「把帘种放到第一列,加工项作为一列展示，放置到尺寸后面」）起改为**独立「加工项」列**放在
     「尺寸」之后，列清单 = `帘种 / 货号 / 颜色 / 门幅 / 尺寸 / 加工项 / 用料(米) / 单价(元/米) / 小计`
     （issue #10024 起「数量(米)」改「用料(米)」）
     （9 列），加工项子行退场。报价单「加工项」列用 `processingPaperColumn()`：**只留加工项名称**
     （`定型、韩褶`，不带「各 6.3」这类数量），特殊选项同格但另起一行（`特殊选项：拼2次-布`，
     issue #10004），整格加粗（用户 2026-12-16 补充裁定）；销售单子行仍是水洗唛式 `标签 值`：
     `加工项：定型、韩褶 各 6.3` / `特殊选项：拼2次-布` 两行（特殊选项与加工项**同栏但另起一行**）；
   - 发货单原来表外那条独立「加工项（数量：米）」区**退场**（不绑商品 = 与商品行对不上）；
     加工费合计仍印（口径不变 = 行级落库 `processingFee` 求和）；
   - 文案**单一构建器** = `frontend/admin-web/src/lib/processing-item-text.ts`（`processingItemsText` 从
     `frontend/admin-web/src/lib/processing-item-text.ts`（原在已退场的 ShipmentDoc）里）；特殊选项取
     `frontend/admin-web/src/lib/craft-display.ts::craftSpecRows()` 的同一份格式化。
     布料行没有 `processingInfo` ⇒ 销售单不出子行、报价单该格为空（不印占位）。
2. **扫码报工码从销售单迁到加工单**（用户逐字「把销售单左上角的扫码报工二维码迁移到加工单打印上，
   这样设计才是合理的」）：加工单表头左上角印 `processingOrder.scan_url` 的二维码（= `{base}/o/{短码}`，
   服务端 302 到工人报工页 `/b/report/`），码旁只留**竖排**「扫码报工」（短码不上纸，issue #7608 口径不变）；
   **缺码不画假码**（无 `scan_url` ⇒ 整块不出现，不回落作业单号）。销售单纸面**不再有**该块。
   🔴 **2026-12-18（issue #10087）用户裁定「要不直接移除掉加工单上的扫码报工二维码」**：上面这条「迁到加工单」作废 —— 加工单与销售单纸面**都不印**扫码报工码（有 `scan_url` 也不出现）；判据改为反向（`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx` + `tests/e2e/specs/orders/print-preview.spec.ts` ⑤）。
   🔴 **2026-12-23（issue #10453）用户要求恢复为「整单裁剪码」**：只成品帘加工单表头左上角印 `processingOrder.scan_url`（路径 `/s/b/{加工单短码}`，微信 `/s/` 规则进小程序批量裁剪页），码旁曾加竖排标签「扫码裁剪」（issue #10719 起移除文字标签，只留码）；面料单仍不印、无 `scan_url` 不画假码、短码不上纸；判据见 `docs/design/order-level-qr-cutting.md`。
3. **作业单纸面标题按两型**（用户 2026-10-27 裁定「入口统一叫作业单；面料单就叫面料单，不要叫裁剪单」）：
   成品帘（`processing`）⇒「加工单」；面料单（`outbound`）⇒「面料单」；
   真值 = `frontend/admin-web/src/lib/processing-order.ts` 的 `WORK_ORDER_DOC_TITLES` /
   `workOrderDocTitleOf()`。面料单**不再提供水洗唛打印入口**（用户逐字「面料单不能打印水洗唛，
   应该打印加工单」）。
4. **加工单「工艺」按水洗唛形态分行**（同日追加，用户逐字「加工单打印的工艺也参考水洗唛上的
   加工和特殊选项的展示方式」+ 真机截图红框指向那一整串长句）：每套块的那一格改为水洗唛式多行
   `标签 值` —— `加工方式`（复用 `frontend/admin-web/src/lib/wash-label-content.ts::washLabelCraftMode()`）
   + `特殊选项` 独立一行（`washLabelSpecialOptions()`，无值不渲染）+ 其余工艺规格逐行
   （顺序沿用 `craftSpecRows()`）。**不新增列**：`PROCESSING_DOC_COLUMNS` 仍是 C5 的唯一真值。

判据 = `frontend/admin-web/tests/unit/components/` 下 SalesDoc / QuotationDoc / ProcessingDoc
四份测试 ＋ 类级守卫 `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 C9 / C11 / C12；
用例登记 = UI-134（码）· UI-138（加工项绑商品）· UI-139（两型命名 / 面料单不印水洗唛）·
UI-140（加工单工艺按水洗唛形态）。

🔴 **2026-10-14（issue #6901）「数量(米)」→「数量」**：列名不能写死单位 —— `quantity` 的单位随行
（快照行 `unit` 可能是米 / 件 / 套）。同一行的**列名与值**都出自
`frontend/admin-web/src/lib/order-item-sku.ts::orderItemQuantity()`：有单位 ⇒ 印 `用料(米)`，
**没采集到单位 ⇒ 只印 `用料`**（不编「米」）。
🔴 **2026-12-17（issue #10024）列名「数量」→「用料」**（用户逐字「报价单和加工单上的数量改成用料」）：
加工单 / 面料单的 `PROCESSING_DOC_COLUMNS` 与 C5 元组同步为 `用料`，报价单第 7 列表头改 `用料(米)`；
只改列头文案，取值 / 单位随行 / 列宽 / 金额口径均不变，销售单 / 发货单不改。

🔴 **2026-10-18（issue #7274）工序块从纸面移除**：用户逐字「工序细节不用在打印单上，移除掉工序相关的
表格信息」⇒ `ProcessingDoc` 的 `operations` prop 与 `工序 / 名称 / 应做 / 状态` 子表**整块退场**
（issue #6901 曾是它的来由）。工序清单仍在**屏幕**上的加工单块
（`frontend/admin-web/src/components/orders/ProcessingOrderBlock.tsx`）与「复制全部」文本、以及工人扫码面呈现；
读面 `GET /api/admin/production/orders/{id}/operations` 与显示名口径
`frontend/admin-web/src/lib/operation-display.ts::operationDisplayName()` **不变**。
判据 = `test_print_media_matrix_guard.py` 的 C8（把工序接回纸面 ⇒ 红）。


## 4. 字段缺口（**如实登记，不编数**）

> 🔴 **2026-10-14（issue #6869）列清单重做**：用户逐字「缺了商品 sku 的信息」「货运 express · 顺丰速运，
> 不要用英文」「报价单展示部位是啥意思」⇒ 三张单据（报价单 / 销售单 / 加工单）与发货单的商品明细
> 统一改成「**品名 / 货号 / 颜色 / 门幅**」四件套（取值口 = `lib/order-item-sku.ts` 的 `orderItemSku()`），
> 「部位」列退场（issue #4521 移除录入面后它对普通订单恒空，只有纱帘行有值 —— 该信息并入「工艺：…」行）。
> ⚠️ 根因**不是**漏列：原先读的 `item.productCode` / `item.color` / `item.specification` **都不在
> `OrderItemResponse` 里**（真字段 = `skuCode` + `processingInfo.colorName/doorWidth/remark`），
> 所以那些列在真单上恒空 —— 该形态的类级守卫 = 本文件的判据 **C7**。

客户实证制式里有、而 MIGAO **今天没有口径**的栏位 —— 纸面以**显式标注**呈现
（`—` / 「未采集」），**绝不**印 `0.00` 或空串（印 0 = 把「没有这个数」画成「余额为零」）：

| 单据 | 栏位 | 为什么是缺口（实测依据） | 纸面处置 |
|---|---|---|---|
| 加工单 | **制单人** | `Order` DTO 无该列（`OrderRemark.operator` 是备注操作人，不是制单人） | 「未采集」+ 脚注 |
| 加工单 | **批号** | ✅ **已落地，不再是缺口**（issue #5914）：`ProcessingOrderItem.batchNo` 存在且由 `stampAssignedBatches` 派工指派时写入；A4 加工单「批号」列与洗水唛「布料批次」末行（issue #7872）读**同一份**快照键 | 有值印真值；未指派 ⇒ `—`（`undefined` = 未指派 ≠「本系统没有这个字段」） |
| 销售单 | **上期余额 / 预存抵扣 / 账户余额** | `Order` 只有 `totalAmount` / `discountAmount` / `actualAmount`；`SystemSettings` 只有 `companyName` / `logo` / `notificationEnabled` / `code` —— **无余额面** | 「未采集」+ 脚注（含数字即判红） |
| 加工单 | **用料单位** | `OrderItem`（订单详情 DTO）**无** `unit` 键 ⇒ 纸面的单位只可能来自加工单**快照行** `unit`（issue #6901 起按行印） | 快照有 `unit` ⇒ 列名印 `用料(米)`；**没有 ⇒ 只印 `用料`**（不编「米」） |
| 销售单 | 单位 | `OrderItem` 无 `unit`；但 `quantity` 在本系统**恒为米**（发货单表头「数量(米)」、报价单「元/米」）⇒ 取**同一口径**，不算缺口 | 印「米」 |

## 5. 未核实项 / 待现场实测（**升级条件写死在这里**）

### 5.1 三联纸真机参数（`continuous-241x140`，`measurement = pending-field-measurement`）

| # | 待实测项 | 现在的通用值 | 实测后要改的地方 |
|---|---|---|---|
| 1 | 走纸长度 / 单联可用高度（撕线位置决定） | 页长 140mm（用户裁定「241mm × 140mm 两等分」） | `print-media.json` 的 `pageSize` + `pendingMeasurements` |
| 2 | 左 / 右边距（走纸孔带吃掉的可打印宽度） | 12mm | 同上 `pageMargin`。⚠️ **先核可打印宽度**：常见 24 针窄行机（80 列）最大打印宽度约 **203.2mm**，而 `241 − 12×2 = 217mm` 版心**大于**它 ⇒ 右侧可能被裁或被驱动缩放。现场量出实际可打印宽度后回填（若确为 203.2mm，左右边距应取 ≈19mm，并重算销售单的行高预算） |
| 3 | 上 / 下边距（撕线到首行、末行的留白） | 6mm | 同上 `pageMargin` |
| 4 | 每行行高（针打行距，与字号绑定） | 未定（随字号） | `print-media.json` + `SalesDoc` 的行高预算 |
| 5 | 最小可用字号 | **9pt（通用下限，不是实测值）** | 同上 `minFontPt` |

> ⛔ 表格里带数字的项**都是通用值**，不是量出来的读数。**不许**把推定值改写成实测值 ——
> 那会让下一个读它的人以为已经量过了。

### 5.2 现场核对清单（打印当天照着走）

1. 针打型号 + 驱动里的**自定义纸型**是否就是 `241mm × 140mm`（否则 `@page` 与驱动不一致 ⇒ 整体偏移）；
2. 装纸后**试打一张空白定位**，量左/上边距（连续纸的孔距与撕线会吃掉几 mm）；
3. 确认撕线正好落在**两联之间**（错位 = 复写联次串位）；
4. 走纸长度与「一联 140mm」是否一致（不一致 ⇒ 改 `pageSize` 并重跑判据）。

### 5.3 未核实（**取值口径存疑，已登记、未定论**）

- ~~**销售单「订货电话」**~~（**已关闭**，issue #9977，2026-12-16）：用户截图 + 逐字裁定该行改为
  **「货运」**，取 `freightText(order.logisticsType, order.logisticsCompany)`（与加工单 / 报价单
  **同一实现**，见 `frontend/admin-web/src/lib/logistics.ts`）；两项都缺 ⇒ 显式占位 `—`。
  销售单纸面不再出现「订货电话」，原「商户订货热线」未核实项随之关闭。

## 6. 与发货链的关系（**已接线**，2026-09-27 收口）

用户 2026-09-26 裁定销售单要「挂在发货链上」= 随货给客户的那张，数量与**实发**同源。

- **真值载体**：`order_shipment_items`（issue #5648 / PR #5664 拥有）——「这一单实际发了多少」的
  **唯一**真值载体；消费入口 = `OrderShipmentService.readShipment`，**不得另建第二份投影**
  （类级守卫：`tests/unit_ci_workflows/test_shipment_read_surface_guard.py` 的 C4 ——
  视图键 `"shipped_quantity"` 在 Java 主源里恰好命中一个文件）。
- **两个读面（本单补齐第二个）**：
  | 面 | 端点 | 准入 |
  |---|---|---|
  | 工人 | `GET /api/worker/shipment/orders/{orderId}` | 工人 session（`X-Worker-Session-Id`），零商家权限码 |
  | 管理 | `GET /api/admin/orders/{id}/shipments` | 商家 session，权限码 `order:list`（与同页详情读面同码） |
  两面**共用同一份** `readShipment` ⇒ 车间记的实发与桌面纸面的实发**逐字同源**；跨租户统一 404
  （与「订单不存在」逐字同形，不是 403）。
- **前端消费**：`SalesDoc` 的数量列由 `frontend/admin-web/src/lib/sales-shipment.ts` 的
  `resolveSalesQuantity` 单点判定，**四态各自可判**（已发货 = 实发 / 部分发货 = 已发行实发 + 未发行
  标「未发」/ 未发货 = 订单数量**并标明基准** / 读面没取到 = 显式标注，**不冒充「未发货」**）；
  ⛔ **永不印 0**（`0` = 「实发为零」，与「没有这个数」是两件事）；挂不到订单行的实发行**显式提示行数**。
- **仍未做的**（照实登记，不属本单）：`order_shipments` 的「谁生成 / 谁打印 / 发货前还是发货后」的
  **产品口径**由 #5648 侧承载（本单只补读面 + 纸面消费）；「补发第二张发货单时纸面怎么呈现」当前口径 =
  **实发合计**（`resolveSalesQuantity` 跨全部发货单累加），如现场要求逐单分列，需另立裁定。

## 7. 新增一份可打印单据的 SOP

1. **先回答「介质是哪一种」** —— 在 `print-media.json` 里选（不够用才加新介质，加则同时补
   `PRINT_MEDIA_IDS` 与待实测登记）；
2. 单据里用 `printPageRule('<介质id>')` 生成 `@page`（**不许**自写 `@page size`），并且**必须条件化**：
   `{printTarget === '<目标位>' && <style>{printPageRule('<介质id>')}</style>}` —— `@page` 是**文档级**规则，
   同页多份单据并存时**最后声明的那条赢**（实测点「打印发货单」曾按销售单的三联纸出纸 = 打废纸，issue #5914）；
   打印态的 `display: block` 规则同样要按 `[data-print-target='<目标位>']` 限定（否则非目标单据仍占版面 ⇒ 空白页）；
   纸面容器还要标 `data-print-sheet`（预览层的溢出/页数自检靠它量内容高度）；
3. 容器带 `-print-area` + 共享标记类 `print-doc`，隔离选择器**恰好** `body > *:not(.print-doc)`，
   `visibility` 防御**限定本单据的 `data-print-target`**（#4983 / #4965）；
4. 在 `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 `PRINT_DOCS` 登记
   （**未登记 ⇒ C3 判红**）；若该单据有列清单，登记进 `SINGLE_PROJECTION`；
5. 在 `lib/print-doc.ts` 的 `PRINT_TARGETS` 加 target（标题与介质的**唯一真值**），并在**它所属的那个页面**的
   **可打印清单**里登记（订单详情 = `OrderDetail.tsx` 的 `ORDER_PRINT_DOCS`；加工单生产明细 =
   `processing-orders/[id]/production/page.tsx` 的 `printDocs`）——
   🔴 **不要再加一个按钮**（issue #7544）：同页多份单据的入口是**页面级唯一那个「打印」**，
   加的是菜单里的一项；入口与订单状态无关（`closed` / `refund` 同样能补打），
   所以也不许把入口塞进任何一个 `status === …` 分支（判据 = `test_order_print_entry_matrix.py` 的 G2）；
6. 测试要带**红证**（把实现改坏 ⇒ 判据必红）；缺值/缺码/长名的处置见 §4 与
   `SalesDoc.test.tsx` / `ProcessingDoc.test.tsx` 的判据。

## 8. 打印前自检与截图（issue #5914）

浏览器自带的打印预览**答不了**三件事，所以打印前多一层「纸面自检」（Preview / `PrintDocPreview.tsx`）：

1. **内容会不会被裁** —— 销售单固定单联 128mm（`overflow: hidden`），实测明细较多时（旧版 **>6 行**；issue #10475 合并附加信息行后 8 行仍溢出、5 行装得下）即溢出，
   被裁掉的恰好是「本单应收 / 账户余额 / 页脚温馨提示」；自检量 `[data-print-sheet]` 的 `scrollHeight`
   报「超出 N mm」；
2. **本次是哪张纸** —— 非标纸型（241×140 / 50×70）在驱动里没登记自定义纸型时会有落差，自检把
   纸型与版心（mm）明写在标题行；
3. **这次到底打哪一份** —— 同页四份单据时，自检层只摆**本次那一份**；换一份不用退出重进：
   自检层顶部那排**单据标签**就是选择器（issue #7544，点标签只换预览、**不改这次的打印目标**，
   也不会因此出纸 —— 只有点「打印」才 `requestPrint`）。

两个出口：**打印**（走 `usePrintDoc().requestPrint()`，目标提交后才 `window.print()`）与
**复制截图**（`lib/print-capture.ts`：计算样式内联 → `SVG foreignObject` → canvas → PNG → 剪贴板；
剪贴板不可用 ⇒ 下载 PNG + 明示提示）。截图与打印**共用同一份单据组件** —— 不产生第二份字段映射
（守卫 C5 仍成立），预览实例用 `inline` 渲染且**不带** `data-print-target`，故打印媒体下不上纸。

## 9. 边界（本设计**不做**的事）

- ❌ 不改标签类（50×30 / 30×60 / 水洗码）的既有版式 —— 归 #4946 / #5052 / #5646；
- ❌ 不引入新的打印服务 / 中间件（浏览器打印 + 现场驱动配置是既定口径）；
- ❌ 不造金额/库存逻辑（金额一律复用服务端字段：`lib/order-amount.ts` + 订单字段）；
- ❌ 不做工人端页面、不做蓝牙打印通道。

## 10. 字段自定义与自适应版式（issue #10475，2026-12-24）

### 10.1 打印字段（租户级）
- 打印预览 → 打印设置 · 打印字段面板（`frontend/admin-web/src/components/settings/PrintFieldsPanel.tsx`，issue #10491 从企业信息页移入，仅 `system:manage` 可见写面）：按 **报价单 / 销售单 / 加工单 / 面料单** 逐项勾选（加工单与面料单为两份独立单据配置，issue #10554），收进默认折叠的「高级自定义」，可一键恢复推荐（平衡）；旧的自定义配置回显为「自定义」且不被覆盖。
- 存储：`tenant_print_fields`（租户主键一行，`config` 为 JSON 文本：`{ quotation: string[], sales: string[], processing: string[], fabric: string[] }`，迁移 V265）；读面 `GET /api/admin/print-fields`（order:view），写面 `PUT`（system:manage）。
- 字段 id 是稳定契约（`frontend/admin-web/src/lib/print-fields.ts` 的 `PRINT_FIELD_SCHEMA`，只许新增不许改名）；未配置 / 坏值 / 读失败 ⇒ 平衡默认（保留表头、明细列、安装位置、加工费 / 自定义加工费、金额汇总、页脚、收款码、套标题；去掉水洗唛补充、未采集字段说明）；未知字段丢弃；**明细列至少保留一列**（全关回落全部列）。
- 消费：四份单据组件经 `PrintFieldsProvider`（dashboard 布局 + 打印站页）读 `usePrintFields(doc)`；作业单两型按订单型取配置（成品帘 ⇒ `processing`、面料单 ⇒ `fabric`，issue #10554）；只控制「印不印」，不改金额 / 取值口径。

### 10.2 自适应版式
- 加工单：全部套共用一张表（唯一 `thead`，跨页 `table-header-group` 重复）；每套一个 `<tbody class="processing-set">`，套序标题行（含安装位置）+ 数据行 + 一条合并附加信息行（加工方式 / 特殊选项；套标题隐藏时安装位置留在附加信息行）。
- 报价单：**沿用旧系统制式**（用户 2026-12-24 给出现行「亿家纺织报价单」参照件：一页 8 套）——每套一段：`第N套/共M套 · 安装位置 · 本套金额` 标题行 + 一套一表（表头每套重复）+ 面料行 + 一条合并附加信息行；每套 `<colgroup>` 保持列宽。
- 销售单：商品行 + 一条合并详情行（安装位置 / 加工项 / 加工费 / 自定义加工费 / 水洗唛）；241×140 与 A4 介质共用同一结构。
- 套数 ≥8 ⇒ 根节点 `data-density="compact"`：收紧内边距 / 行高，表格字号为正文的 `0.9em`（A4 正文基准 11pt ⇒ 约 9.9pt，仍高于旧版 9pt 下限；标题保持正文基准），使「一行套标题 + 表头 + 面料行 + 一条附加信息行」的 10 套单页可排；销售单紧凑规则在 `app/globals.css`（其余两份单据在各自条件化 `<style>` 内，且同时作用于屏幕预览与打印）。
- 目标：A4 一页装下 10 套窗帘；超出时仍由 `PrintDocPreview` 的纸面自检如实报溢出，不静默裁切。
- 判据：`frontend/admin-web/tests/unit/components/PrintLayoutDensity.test.tsx`（UI-190）+ 三份单据单测；字段配置判据见 UI-189。

### 10.3 列清单一字未变
本次只改版式与可见性，不改既有列清单：`PROCESSING_DOC_COLUMNS`（10 列）与 `SALES_DOC_COLUMNS`（10 列）保持原序（C5 守卫继续逐字钉住）；报价单列清单同前（10 列）。
