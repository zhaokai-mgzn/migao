// case_ids: WH-007, WH-008
//
// 扫水洗唛 ⇒ 报工页「成品入库」卡片 + 入库标签（V197 / #7762 → issue #7845 语义改判）。
//
// 用户口径（2026-10-26 逐字）：「只有打包工序绑定了成品帘入库，如果是打包工人，那扫码后除了自动报工，
// 还需要生成成品入库单」「打包扫码报工时就需要确认质检结果和成品入库&打入库标签」。
// ⇒ 卡片从「成品出库」改为「成品入库」：质检结果 + 入库单号 + 仓位 + 打印入库标签；
//    **出库按钮撤下**（打包 = 入库；出库留给发货 / 商家侧，服务端写面保留）。
//
// 页面这一侧只负责**呈现与触发**，因此判据钉三件事：
//   ① 卡片内容**逐行来自服务端**（`label.rows` / `inbound_no` / `bin_code` / `quality`），前端不自拼业务字段；
//   ② 「打印入库标签」走**当前页抓屏隔离**（`@page 50mm 70mm` + `wh5-fi-printing`），不把报工页印上纸；
//   ③ 数据来自**报工回执** `finished_inbound`（不再多发一次读请求）；工人页**不再有出库**按钮 / API 调用。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { qrSvg } from '../src/qr.mjs'
import { initialState, renderPage, washLabelSheet } from '../src/render.mjs'

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const render = read('render.mjs')
const api = read('api.mjs')
const app = read('app.mjs')

test('成品入库卡片的每一行都来自服务端（label.rows / inbound_no / bin_code / quality），前端不拼订单字段', () => {
  const start = render.indexOf('function finishedInboundCard')
  assert.ok(start > 0, '缺少 finishedInboundCard')
  const card = render.slice(start, start + 2400)
  assert.match(card, /label\.rows/)
  assert.match(card, /data-label-key=/)
  assert.match(card, /w\.inbound_no/, '入库单号来自服务端（可对账）')
  assert.match(card, /w\.bin_code/, '仓位号来自服务端（与商家库存页同一口径）')
  assert.match(card, /w\.quality/, '质检结论来自服务端（打包工人要核对的那一项）')
  assert.doesNotMatch(card, /short_code|wh5-fl-code/, '卡片不再显示短码（issue #8673；卡片与标签纸面都不显示）')
  // 前端不得自己读这些业务字段拼标签（唯一来源是服务端 rows）
  assert.doesNotMatch(card, /order_no|customer_name|sku_code/)
})

test('🔴 #10690 已发货件（finished_inbound.shipped=true）⇒ 只读「已出库」卡，不出现成品入库标题/质检/标签行/打印', () => {
  const shipped = {
    already: true,
    shipped: true,
    bin_code: 'A-02',
    inbound_no: 'RK-261227-033',
    label: { rows: [{ label: '品名', value: '余料带回' }] },
    quality: { result: 'pass' },
  }
  const state = {
    ...initialState(),
    worker: { workerName: '张师傅', workerNo: 'W-001', idleMinutes: 43200 },
    pages: ['report'],
    mode: 'main',
    view: {
      granularity: 'set_position',
      set_no: 2,
      position: { order_item_id: 'oi-1', position_name: '布帘' },
      operation: null,
      alternatives: [],
      needs_selection: [],
      completed: true,
    },
    finishedInbound: shipped,
    terminal: { capabilities: { 'print.label': 'ble' } },
  }
  const html = renderPage(state)
  assert.match(html, /已出库/, '必须明确显示只读已出库态')
  assert.doesNotMatch(html, /成品入库/, '已出库卡不得再出现「成品入库」标题')
  assert.doesNotMatch(html, /wh5-fi-print/, '不得渲染打印入库标签按钮')
  assert.doesNotMatch(html, /wh5-fi-quality/, '不得显示质检行')
  assert.doesNotMatch(html, /wh5-fl-rows/, '不得显示标签行')
  assert.doesNotMatch(html, /wh5-wash-label-sheet/, '不得生成入库标签纸面')
  assert.equal(washLabelSheet(shipped), '', '已发货件不再生成可打印纸面')
})

test('成品入库失败回执在工人屏上显示（issue #10365）', () => {
  assert.match(api, /finishedInboundError:/, 'API 必须映射 finished_inbound_error')
  assert.match(render, /finishedInboundErrorCard/, '页面必须有入库失败提示卡')
  assert.match(render, /finishedInboundError/, '失败原因必须进状态')
  assert.match(app, /finishedInboundError: \(r\.finishedInboundError/, '报工成功回执必须带失败原因')
  assert.equal((render.match(/\$\{finishedInboundErrorCard\(state\)\}/g) || []).length, 2, '两个报工视图各渲染一次（防重复插入）')
})

test('打印走当前页抓屏隔离：@page 50mm × 70mm，纸面只含标签行（不印短码，issue #8673）', () => {
  const start = render.indexOf('export function washLabelSheet')
  assert.ok(start > 0, '缺少 washLabelSheet')
  const body = render.slice(start, render.indexOf('export function renderPage'))
  assert.match(body, /label\.rows/)
  assert.doesNotMatch(body, /label\.short_code|class="code"/, '成品入库标签纸面不再印短码')
  // 纸面元素只含标签行，不改写整个页面
  assert.match(body, /id="wh5-wash-label-sheet"/)
  // 终端 PagePrinter 用 [data-print-root] 找纸面（真机 2026-12-18：「没有找到可打印的标签」）
  assert.match(body, /data-print-root/, '纸面必须带终端抓屏根标记 data-print-root')
  const css = readFileSync(new URL('../src/wash-label.css', import.meta.url), 'utf8')
  assert.match(css, /@page\s*\{\s*size:\s*50mm 70mm;\s*margin:\s*0;\s*\}/, '缺少 50×70 纸型声明')
  assert.match(css, /html\.wh5-fi-printing #worker-h5-root > \*:not\(#wh5-wash-label-sheet\)/, '缺「只留纸面」隔离规则')
  assert.match(css, /html\.wh5-fi-printing #wh5-wash-label-sheet \{/, '缺纸面钉在视口左上角的规则')
  assert.match(css, /display: none !important/, '必须用 display:none（visibility 会留下空白版面）')
  assert.match(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /wash-label\.css/, '报工页必须引入标签纸样式')
})

test('打印实现不依赖 window.open（终端 WebView 禁止多窗口）', () => {
  assert.doesNotMatch(app, /win\.open\(/, '入库标签打印必须走当前页，不得再弹新窗口')
  assert.match(app, /wh5-fi-printing/, '打印必须套抓屏隔离 class')
})

test('数据来自报工回执 finished_inbound；工人页**不再有**出库按钮 / 出库请求', () => {
  // ① 回执 → 状态（api 映射 + 装配层两个入口）
  assert.match(api, /finishedInbound: \(data\.finished_inbound != null \? data\.finished_inbound : null\)/)
  assert.match(app, /finishedInbound:[\s\S]{0,160}r\.finishedInbound/)
  assert.match(app, /finishedInbound: \(view\.finished_inbound != null \? view\.finished_inbound : null\)/)
  // ② 出库按钮 / 出库调用已撤（用户 2026-10-26 裁定：打包 = 入库）
  assert.doesNotMatch(render, /wh5-fl-out/)
  assert.doesNotMatch(api, /request\('\/api\/worker\/stock\/finished-outbound'/, '页面不再发这条出库请求（注释里保留端点说明不算）')
  assert.doesNotMatch(app, /issueWashLabel/)
  // ③ 打印按钮接在入库卡上（数据源 = finishedInbound.label）
  assert.match(app, /on\('wh5-fi-print', printWashLabel\)/)
  assert.match(app, /const w = state\.finishedInbound/)
})

test('入库标签字号加大：正文 12pt、标签栏跟随字号（4.5em）且永不折行，纸长按内容撑开（50mm 连续卷）', () => {
  const css = readFileSync(new URL('../src/wash-label.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(css, /\.wh5-fl-row\s*\{[^}]*font-size:\s*12pt/, '入库标签正文必须 ≥ 12pt')
  const key = /\.wh5-fl-k\s*\{[^}]*\}/.exec(css)
  assert.ok(key, 'wash-label.css 里找不到 .wh5-fl-k 规则')
  assert.match(key[0], /flex:\s*0 0 4\.5em/, '标签栏宽必须跟随字号（4.5em），真机 12pt 四字不折行')
  assert.match(key[0], /white-space:\s*nowrap/, '标签栏必须 nowrap（折行会把纸面撑高）')
  const val = /\.wh5-fl-v\s*\{[^}]*\}/.exec(css)
  assert.ok(val, 'wash-label.css 里找不到 .wh5-fl-v 规则')
  assert.match(val[0], /overflow-wrap:\s*anywhere/, '值放不下必须换行印全文')
  assert.doesNotMatch(val[0], /text-overflow:\s*ellipsis/, '值不得截断缩略（用户 2026-12-20 明确要求）')
  assert.doesNotMatch(val[0], /white-space:\s*nowrap/, '值不得 nowrap（否则超宽被截）')
  assert.match(app, /shipLabelLengthMm/, '入库标签纸长按内容撑开（复用 50×70 同一套量高口径）')
  assert.match(app, /shipLabelPageRule/, '打印前按内容高度更新 @page（纸长与纸面同一个数）')
  assert.match(app, /wh5-wash-label-page-size/, '动态 @page 注入节点必须稳定复用')
  assert.match(app, /syncFirstPageRule/, '终端 PRINT_HOOK 只读第一个 @page ⇒ 必须同步改写既有 @page 规则')
})

test('入库标签底部居中二维码：取服务端 qr_value（出库页面码，不是水洗唛报工码）；缺码不画假码', () => {
  const withQr = washLabelSheet({
    label: {
      qr_value: 'https://app.migaozn.com/b/report/shipment.html?order=order-1',
      rows: [{ label: '订单编号', value: '20261219015346001' }],
    },
  })
  assert.match(withQr, /class="wh5-fl-qr"/, '纸面必须有二维码块（底部居中）')
  assert.match(withQr, /<svg[^>]*viewBox=/, '二维码必须是可打印的矢量位图（不依赖外网图片）')
  assert.match(withQr, /<\/svg><\/div>\s*<\/section>/, '二维码必须排在标签行之后、纸面底部')
  const css = readFileSync(new URL('../src/wash-label.css', import.meta.url), 'utf8')
  assert.match(css, /\.wh5-fl-qr\s*\{[^}]*justify-content:\s*center/, '二维码必须水平居中')

  const other = washLabelSheet({
    label: { qr_value: 'https://app.migaozn.com/b/report/shipment.html?order=order-2', rows: [{ label: '订单编号', value: '1' }] },
  })
  assert.notEqual(other, withQr, '二维码内容必须来自服务端 qr_value（换码 ⇒ 换图）')
  assert.doesNotMatch(withQr, /\/s\/ABCD1234/, '二维码不得再指向水洗唛报工短链')
  assert.equal(qrSvg(''), '', '缺码不画假码')
  assert.equal(qrSvg(null), '', '缺码不画假码')
  assert.doesNotMatch(washLabelSheet({ label: { rows: [{ label: '订单编号', value: '1' }] } }), /wh5-fl-qr/, '没有 qr_value 不渲染空位/假码')
})

test('issue #10714 入库标签分类标题（服务端 label.title）+ 套数行加黑加粗', () => {
  const html = washLabelSheet({
    label: {
      title: '余料带回入库单',
      rows: [
        { label: '订单编号', value: '20261219015346001' },
        { label: '套数', value: '第2套/共5套' },
        { label: '尺寸', value: '3*2.7' },
      ],
    },
  })
  assert.match(html, /<div class="wh5-fl-title">余料带回入库单<\/div>/, '纸面顶部必须有分类标题（原样取服务端 label.title）')
  assert.ok(html.indexOf('wh5-fl-title') < html.indexOf('wh5-fl-rows'), '标题必须排在标签行之前')
  const rows = [...html.matchAll(/<div class="([^"]*)"><span class="wh5-fl-k">([^<]*)<\/span><span class="wh5-fl-v">([^<]*)<\/span><\/div>/g)]
  assert.equal(rows.length, 3, '三条标签行都渲染')
  const sets = rows.find((m) => m[2] === '套数')
  assert.ok(sets, '缺少套数行')
  assert.ok(sets[1].split(/\s+/).includes('wh5-fl-row-strong'), '套数行必须带加粗类')
  for (const m of rows) {
    if (m[2] === '套数') continue
    assert.equal(m[1].includes('wh5-fl-row-strong'), false, `非套数行不得加粗：${m[2]}`)
  }

  const css = readFileSync(new URL('../src/wash-label.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const strong = /\.wh5-fl-row-strong[^{]*\{[^}]*\}/.exec(css)
  assert.ok(strong, 'wash-label.css 里找不到 .wh5-fl-row-strong 规则')
  assert.match(strong[0], /font-weight:\s*[789]00/, '套数行必须加粗（font-weight ≥ 700）')
  assert.match(strong[0], /color:\s*#000/, '套数行必须纯黑')
  const titleRule = /\.wh5-fl-title[^{]*\{[^}]*\}/.exec(css)
  assert.ok(titleRule, 'wash-label.css 里找不到 .wh5-fl-title 规则')
  assert.match(titleRule[0], /font-weight:\s*[789]00/, '标题必须加粗')
  assert.match(titleRule[0], /color:\s*#000/, '标题必须纯黑')
  assert.match(titleRule[0], /text-align:\s*center/, '标题必须水平居中（issue #10717）')

  // 旧后端 / 缺 title ⇒ 不凭空造标题；标题只来自服务端（不按 piece_kind 端侧派生）
  const legacy = washLabelSheet({ label: { rows: [{ label: '套数', value: '第1套/共1套' }] } })
  assert.doesNotMatch(legacy, /wh5-fl-title/, '缺 title ⇒ 不渲染空标题')
})
