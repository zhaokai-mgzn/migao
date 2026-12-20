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

test('入库标签字号加大：正文 12pt、标签栏 18mm，纸长按内容撑开（50mm 连续卷）', () => {
  const css = readFileSync(new URL('../src/wash-label.css', import.meta.url), 'utf8')
  assert.match(css, /\.wh5-fl-row\s*\{[^}]*font-size:\s*12pt/, '入库标签正文必须 ≥ 12pt')
  assert.match(css, /\.wh5-fl-k\s*\{[^}]*flex:\s*0 0 18mm/, '标签栏必须加宽到 18mm（四字标签不折行）')
  assert.match(app, /shipLabelLengthMm/, '入库标签纸长按内容撑开（复用 50×70 同一套量高口径）')
  assert.match(app, /shipLabelPageRule/, '打印前按内容高度更新 @page（纸长与纸面同一个数）')
  assert.match(app, /wh5-wash-label-page-size/, '动态 @page 注入节点必须稳定复用')
})
