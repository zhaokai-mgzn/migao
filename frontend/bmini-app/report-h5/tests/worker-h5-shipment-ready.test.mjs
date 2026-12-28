// case_ids: PG-018, BM-006, DF-017, WH-013
//
// 工人端 H5 **发货页**（issue #7761）：全完工待发货列表 + 50mm × 70mm 发货联（整套出库单，issue #7786）。
//
// 用户 2026-10-25 逐字：「发货工人要能看到全部完结的订单列表，即订单内的多套窗帘全完工的数据。
// 支持工人对完工的订单进行发货标签打印，包含客户的收货信息，走哪个物流/快递方式和公司」。
//
// 本文件的判据（每条都能单独变红）：
//   ① **筛选不在前端**：服务端给几行就渲染几行；**半完工行不得被前端补成「全完工」**，
//      也不得被前端偷偷丢掉（丢掉 = 出了事看不出是谁改的口径）；
//   ② **标签行清单是唯一真值**：行序 + 缺值 `—` + 不印两遍「客户」+ 物流类型**不回退「快递」**；
//   ③ **纸型只有一个来源**：`SHIP_LABEL_PAGE_SIZE` 必须逐字等于介质矩阵 `print-media.json`
//      的 `label-50x70.pageSize`，且 `@page` **只在** `ship-label.css` 出现（类级守卫：
//      混进共用的 styles.css ⇒ 报工页也被印成 50×70）；
//   ④ **打印只有一个调用点**：点「打印标签」才调 `window.print()`，且**只调一次**；
//      没打开预览时点不到打印（不出现「点一下打两张」）；
//   ⑤ 未登录（401）⇒ 显式回落登录页；读面失败**不冒充空态**（「没有单」≠「读不到」）；
//   ⑥ **纸长按内容撑开**（issue #7776）：`shipLabelLengthMm`/`shipLabelPageRule` 上取整 + 夹在
//      `[70,150]mm`、宽度恒 50mm；预览打开与点打印都按**当前**纸面重量 ⇒ 屏幕上看到的纸 = 打出来的纸；
//      🔴 终端 PRINT_HOOK 只读**第一个** @page ⇒ 还必须同步改写既有规则（`syncFirstPageRule`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  SHIP_LABEL_MAX_LENGTH_MM,
  SHIP_LABEL_MEDIA_ID,
  SHIP_LABEL_MIN_LENGTH_MM,
  SHIP_LABEL_MISSING,
  SHIP_LABEL_PAGE_SIZE,
  SHIP_LABEL_WIDTH_MM,
  buildShipLabelRows,
  renderFinishedCurtains,
  renderOrderSets,
  renderReadyOrders,
  renderShipLabel,
  outboundOrderIdFromSearch,
  renderOutboundOrderDetail,
  shipLabelLengthMm,
  shipLabelPageRule,
  syncFirstPageRule,
} from '../src/shipment.mjs'
import { CLIENT_REQUEST_ID_HEADER, createApi, SESSION_HEADER, STORAGE_KEY } from '../src/api.mjs'
import { createShipmentApp, SHIPMENT_LOGIN_HREF } from '../src/shipment-app.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const H5_SRC = path.join(HERE, '..', 'src')
const PRINT_MEDIA = path.join(HERE, '..', '..', '..', 'admin-web', 'src', 'lib', 'print-media.json')

/** 服务端列表行夹具（**全部套已完工**；字段面 = `WorkerShipmentReadyService.rowView`）。 */
const READY_ROW = {
  order_id: 'o-1',
  order_no: '0901-000084',
  status: 'producing',
  status_label: '生产中',
  created_at: '2026-09-01T10:00:00+08:00',
  customer_name: '肖风伟',
  customer_phone: '13849944707',
  customer_address: '洛阳市涧西区某某路 18 号 3 单元 502',
  logistics_type: 'logistics',
  logistics_type_label: '物流专线',
  logistics_company: '四季安',
  total_sets: 3,
  completed_sets: 3,
  processing_order_no: 'JG-20260901-001',
  remark: '样品货款 600 元',
  finished_curtains: [
    {
      set_no: '1',
      set_index: 1,
      product_name: '布帘',
      inbound_no: 'RK-20261218-0001',
      bin_code: 'A-01-03',
    },
    {
      set_no: '2',
      set_index: 2,
      product_name: '纱帘',
      inbound_no: null,
      bin_code: 'B-02-01',
    },
  ],
}

/** 老实说：这一行**不该**由服务端下发（半完工），夹具里放它是为了钉住「前端不自己补算」。 */
const HALF_ROW = { ...READY_ROW, order_id: 'o-2', order_no: '0901-000085', total_sets: 3, completed_sets: 1 }

// ── ① 列表：服务端说什么就渲染什么（前端不筛、不补算） ─────────────────────────────

test('出库单预览详情：展示本单全部成品帘的入库标签号与仓位号（缺值印 —）', () => {
  const html = renderFinishedCurtains(READY_ROW)
  assert.match(html, /id="wh5-curtains"/)
  assert.match(html, /成品帘详情/)
  assert.match(html, /第 1 套 · 布帘/)
  assert.match(html, /入库标签号：RK-20261218-0001/)
  assert.match(html, /仓位号：A-01-03/)
  assert.match(html, /第 2 套 · 纱帘/)
  assert.match(html, /入库标签号：—/)
  assert.match(html, /仓位号：B-02-01/)
})

test('🔴 #10438 详情把余料带回 / 绑带与成品帘一起列出来（统一打包不落件）', () => {
  const html = renderFinishedCurtains({
    ...READY_ROW,
    finished_curtains: [
      {
        set_no: '1', set_index: 1, piece_kind: 'part', product_name: '布帘',
        inbound_no: 'RK-1', bin_code: 'A-01',
      },
      {
        set_no: '1', set_index: 1, piece_kind: 'option', option_name: '余料带回', product_name: null,
        inbound_no: 'RK-2', bin_code: 'A-02',
      },
      {
        set_no: '1', set_index: 1, piece_kind: 'option', option_name: '绑带', product_name: null,
        inbound_no: 'RK-3', bin_code: 'A-03',
      },
    ],
  })
  assert.match(html, /第 1 套 · 余料带回/)
  assert.match(html, /第 1 套 · 绑带/)
  assert.match(html, /入库标签号：RK-2/)
  assert.match(html, /仓位号：A-03/)
})

test('打印纸面仍只有订单粒度：不印成品帘入库标签号 / 仓位号明细', () => {
  const label = renderShipLabel(READY_ROW)
  assert.ok(!label.includes('RK-20261218-0001'))
  assert.ok(!label.includes('A-01-03'))
  const rows = buildShipLabelRows(READY_ROW)
  assert.ok(!rows.some((row) => row.label === '入库标签号' || row.label === '仓位号'))
})

test('列表渲染服务端给的行：每单一行，套数只显示订单套数（不显示各套完工进度）', () => {
  const html = renderReadyOrders({ items: [READY_ROW, HALF_ROW], scan: { limit: 200, truncated: false } })
  assert.match(html, /id="wh5-ready-0"/)
  assert.match(html, /id="wh5-ready-1"/, '前端把服务端给的第二行丢了（等于在前端重筛选）')
  assert.match(html, /3 套/)
  assert.ok(!html.includes('全完工'), '列表不得展示各套完工结论')
  assert.ok(!html.includes('1/3 套'), '列表不得展示各套完工进度')
  assert.match(html, /待出库 2 单/, '计数取服务端给的 items.length')
})

test('空列表 = 可行动空态（不是空白、不是「加载中」）', () => {
  const html = renderReadyOrders({ items: [], scan: { limit: 200, truncated: false } })
  assert.match(html, /id="wh5-ready-empty"/)
  assert.match(html, /全部成品打包入库后/, '空态要告诉工人「怎么才会有单」，不是只说「没有」')
  assert.ok(!html.includes('wh5-ready-0'), '空态不得再渲染行')
  // 真机读数 2026-11-01：0 单时那句「（全部套已完工）」自相矛盾 —— 括号是**结论**，没有单就没有指代对象
  assert.match(html, /待出库 0 单/, '计数照旧要说')
  assert.ok(!html.includes('全部套已完工'), '0 单时不得再下「全部套已完工」的结论')
})

test('截断显式（不静默少显示）', () => {
  const html = renderReadyOrders({ items: [READY_ROW], scan: { limit: 200, truncated: true } })
  assert.match(html, /id="wh5-ready-truncated"/)
  assert.match(html, /200/, '把上限也说出来，工人知道「不是只有这一单」')
})

test('地址折行而不是省略（省略 = 工人不知道发去哪）', () => {
  const html = renderReadyOrders({ items: [READY_ROW] })
  assert.match(html, /洛阳市涧西区某某路 18 号 3 单元 502/)
  assert.ok(!/line-clamp|truncate/.test(html), '列表里的地址不得带截断类')
})

// ── ② 发货联：行清单是唯一真值 ─────────────────────────────────────────────────

test('标签行序与字段面：订单号 / 收货人 / 电话 / 地址 / 物流类型 / 物流公司 / 下单日期 / 套数 / 备注', () => {
  const rows = buildShipLabelRows(READY_ROW)
  assert.deepEqual(rows.map((r) => r.label),
    ['订单号', '收货人', '电话', '地址', '物流类型', '物流公司', '下单日期', '套数', '备注'])
  assert.equal(rows[0].value, '0901-000084')
  assert.equal(rows[1].value, '肖风伟')
  assert.equal(rows[2].value, '13849944707')
  assert.equal(rows[4].value, '物流专线', '物流类型取服务端展示名（express/logistics 这类内部键不得上纸）')
  // 术语（issue #8080）：这一栏是「物流类型」（快递 / 物流专线）。商家后台的「物流方式」专指
  // `shippingMethod`（物流发货 / 无需物流）—— 负控：把 label 改回「物流方式」⇒ 上面 deepEqual 与本行都红。
  assert.ok(!rows.some((r) => r.label === '物流方式'), '「物流方式」是发货方式的专名，两端不得共用一个词')
  assert.equal(rows[5].value, '四季安')
  assert.equal(rows[6].value, '2026-09-01', '下单日期 = 服务端 created_at 按业务时区的 YYYY-MM-DD（issue #7786）')
  assert.equal(rows[7].value, '3 套')
  // 🔴 信息不重复：客户 = 收货人（同一列），不得印两遍（§31 P2）
  assert.equal(rows.filter((r) => r.value === '肖风伟').length, 1, '「客户」与「收货人」是同一列，印两遍只是白吃版面')
  assert.ok(!rows.some((r) => r.label === '客户'), '不得再有「客户」行')
})

test('帘种 / 安装小区 / 安装位置：有值就印、缺值整行不印（issue #7856），且排在地址之后', () => {
  const rows = buildShipLabelRows({
    ...READY_ROW,
    curtain_types: '布帘/纱帘',
    install_community: '春江花园 3栋2单元',
    install_rooms: '主卧/阳台',
  })
  const keys = rows.map((r) => r.key)
  // 随货标识紧跟在「地址」之后、物流之前（拣货的人先认地址，再认装到哪户哪扇窗）
  assert.equal(keys.indexOf('curtain_types'), keys.indexOf('customer_address') + 1)
  assert.equal(keys.indexOf('install_community'), keys.indexOf('curtain_types') + 1)
  assert.equal(keys.indexOf('install_rooms'), keys.indexOf('install_community') + 1)
  assert.equal(rows.find((r) => r.key === 'curtain_types').value, '布帘/纱帘')
  assert.equal(rows.find((r) => r.key === 'install_community').value, '春江花园 3栋2单元')
  assert.equal(rows.find((r) => r.key === 'install_rooms').value, '主卧/阳台')
  assert.equal(rows.find((r) => r.key === 'install_rooms').multiline, true, '安装位置可能多扇窗 ⇒ 允许折行')

  // 🔴 缺值（存量单 / C 端先空后补）= 整行不印，不印 `—` 白吃 50mm 版心
  const blank = buildShipLabelRows({ ...READY_ROW, curtain_types: '', install_community: null, install_rooms: '  ' })
  assert.ok(!blank.some((r) => r.key === 'curtain_types'))
  assert.ok(!blank.some((r) => r.key === 'install_community'))
  assert.ok(!blank.some((r) => r.key === 'install_rooms'))
})

test('缺值不编造：null / 空串 ⇒ `—`，且物流类型**不回退「快递」**', () => {
  const rows = buildShipLabelRows({
    order_no: '0901-000086', customer_name: '', customer_phone: null,
    customer_address: '   ', logistics_type: null, logistics_type_label: null,
    logistics_company: null, total_sets: 2, completed_sets: 2, remark: null,
  })
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  assert.equal(byKey.consignee, SHIP_LABEL_MISSING)
  assert.equal(byKey.customer_phone, SHIP_LABEL_MISSING)
  assert.equal(byKey.customer_address, SHIP_LABEL_MISSING)
  assert.equal(byKey.logistics_type, SHIP_LABEL_MISSING, '未采集的物流类型不得被猜成「快递」（那会把物流专线发成快递）')
  assert.equal(byKey.logistics_company, SHIP_LABEL_MISSING)
  assert.ok(!rows.some((r) => r.key === 'remark'), '备注为空 ⇒ 整行不渲染（不留空行）')
  assert.ok(!rows.some((r) => r.value === '0' || r.value === 'undefined'), '缺值不得印成 0 / undefined')
})

test('下单日期按业务时区（Asia/Shanghai）出 YYYY-MM-DD：跨 UTC 日期的一天不得印成前一天', () => {
  // 2026-09-01T16:30:00Z = 上海 2026-09-02 00:30 ⇒ 纸面必须是 09-02；
  // 按 UTC / 按服务器本地时区切字符串都会印成 09-01（这就是本判据要钉住的那一类）。
  const rows = buildShipLabelRows({ ...READY_ROW, created_at: '2026-09-01T16:30:00Z' })
  assert.equal(rows.find((r) => r.key === 'order_date').value, '2026-09-02')
  // 反向对照：带 +08:00 偏移的同一时刻 ⇒ 仍是 09-02（不重复换算）
  const same = buildShipLabelRows({ ...READY_ROW, created_at: '2026-09-02T00:30:00+08:00' })
  assert.equal(same.find((r) => r.key === 'order_date').value, '2026-09-02')
})

test('下单日期缺值 / 坏值 ⇒ `—`（不猜今天、不印 Invalid Date）', () => {
  for (const bad of [null, undefined, '', '   ', 'not-a-date']) {
    const row = buildShipLabelRows({ ...READY_ROW, created_at: bad }).find((r) => r.key === 'order_date')
    assert.equal(row.value, SHIP_LABEL_MISSING, `created_at=${String(bad)} 时必须印 —`)
  }
})

test('套数只印订单总套数（不展示各套完工进度）', () => {
  const rows = buildShipLabelRows(HALF_ROW)
  assert.equal(rows.find((r) => r.key === 'sets').value, '3 套')
})

test('成品出库单 HTML：抬头 + 每行稳定 data-label-key（纸面判据按 key 取，不按文案）', () => {
  const html = renderShipLabel(READY_ROW)
  for (const key of ['order_no', 'consignee', 'customer_phone', 'customer_address',
    'logistics_type', 'logistics_company', 'order_date', 'sets', 'remark']) {
    assert.match(html, new RegExp(`data-label-key="${key}"`), `成品出库单缺 ${key} 行`)
  }
  assert.match(html, /id="wh5-ship-label"/)
  assert.match(html, /成品出库单/, '抬头缺失（纸上第一眼不知道这是什么单）')
  // issue #8632（2026-11-04 用户裁定「待发货单和发货标签都对应成品帘出库动作」）：
  // 这张纸按**出库**口径命名；旧名「发货联」「发货标签」都不得再上纸。
  assert.ok(!html.includes('发货联'), '旧抬头「发货联」必须退场（issue #8632 改判为成品出库单）')
  assert.ok(!html.includes('发货标签'), '更旧的抬头「发货标签」同样不得复活')
  assert.ok(!html.includes('express') && !html.includes('logistics"'), '内部键不得上纸')
})

test('issue #10311：点第一行，预览紧贴第一行；点第二行，预览移到第二行之后', () => {
  const preview = '<section id="preview">出库单预览</section>'
  const first = renderReadyOrders({ items: [READY_ROW, HALF_ROW] }, 'o-1', preview)
  const i0 = first.indexOf('id="wh5-ready-0"')
  const ip = first.indexOf('id="preview"')
  const i1 = first.indexOf('id="wh5-ready-1"')
  assert.ok(i0 >= 0 && ip > i0 && ip < i1, '第一行选中后，预览应插入 row-0 与 row-1 之间，不在列表末尾')

  const second = renderReadyOrders({ items: [READY_ROW, HALF_ROW] }, 'o-2', preview)
  const j1 = second.indexOf('id="wh5-ready-1"')
  const jp = second.indexOf('id="preview"')
  assert.ok(jp > j1, '第二行选中后，预览应在 row-1 之后')
  assert.equal((second.match(/id="preview"/g) || []).length, 1, '只有一个选中行预览')
})

test('列表行内动作叫「出库单」，纸面 = 整套出库单（一单一张，覆盖该订单全部套）', () => {
  const html = renderReadyOrders({ items: [READY_ROW] })
  assert.match(html, /id="wh5-label-0"[^>]*>出库单</, '行内动作要叫「出库单」（不是副标题名「成品出库单」）')
  assert.ok(!html.includes('>发货联<'), '旧动作名必须退场')
  assert.ok(!html.includes('>发货标签<'), '更旧的动作名不得复活')
  // 整套 = 纸面自己读得到「共 N 套」，不必回列表核对
  assert.match(renderShipLabel(READY_ROW), /3 套/)
})

// ── ③ 纸型：单一真值 + 类级守卫 ────────────────────────────────────────────────

test('纸型 = 50mm 宽连续卷纸 + **纸长按内容撑开**（issue #7776），宽 / 上下限与介质矩阵逐值一致', () => {
  // 用户 2026-10-25 逐字选了「复用现有 50mm × 70mm（DP235S 标签纸）」；同一天又裁定
  // 「字体太小了，可以把长度延长些，因为长度可以无限长……上下两头留白太多了」
  // ⇒ 70mm 降级为**最短**纸长（驱动里该登记的那档），实际纸长按纸面内容算。
  assert.equal(SHIP_LABEL_PAGE_SIZE, '50mm 70mm', '静态兜底纸型（ship-label.css）必须与矩阵同值')

  const matrix = JSON.parse(fs.readFileSync(PRINT_MEDIA, 'utf8'))
  const spec = (matrix.media ?? []).find((m) => m.id === SHIP_LABEL_MEDIA_ID)
  assert.ok(spec, `介质矩阵里没有 ${SHIP_LABEL_MEDIA_ID}（纸型凭空出现了）`)
  assert.equal(SHIP_LABEL_WIDTH_MM, spec.pageBoxMm.widthMm, '纸宽必须与矩阵同一份')
  assert.equal(SHIP_LABEL_MIN_LENGTH_MM, spec.lengthMm?.minMm ?? spec.pageBoxMm.heightMm,
    '最短纸长必须 = 矩阵的 lengthMm.minMm（缺省退回 pageBoxMm.heightMm）')
  assert.equal(SHIP_LABEL_MAX_LENGTH_MM, spec.lengthMm?.maxMm ?? SHIP_LABEL_MAX_LENGTH_MM,
    '最长纸长必须 = 矩阵的 lengthMm.maxMm')
  assert.equal(SHIP_LABEL_PAGE_SIZE, `50mm ${spec.pageBoxMm.heightMm}mm`, '静态兜底与矩阵 pageSize 同值')
})

test('纸长按内容撑开：上取整到 1mm、夹在 [70,150]mm（量不到 ⇒ 最短，绝不裁内容）', () => {
  // 1 CSS px = 25.4/96 mm：200px ≈ 52.9mm < 下限 ⇒ 70；400px ≈ 105.8mm ⇒ 106（上取整）
  assert.equal(shipLabelLengthMm(200), 70, '短内容不短于最短纸长')
  assert.equal(shipLabelLengthMm(400), 106)
  assert.equal(shipLabelLengthMm(0), 70, '量不到（0 / NaN）⇒ 最短纸长，不退化成 0')
  assert.equal(shipLabelLengthMm(Number.NaN), 70)
  assert.equal(shipLabelLengthMm(99999), 150, '超长内容夹在上限（纸不可能无限长）')
  // 正向对照：**不是**恒返回下限（写死 70 ⇒ 上面那条 106 必红）
  assert.notEqual(shipLabelLengthMm(400), 70)

  assert.equal(shipLabelPageRule(106), '@page { size: 50mm 106mm; margin: 0; }')
  assert.equal(shipLabelPageRule(10), '@page { size: 50mm 70mm; margin: 0; }', '非法值夹到最短纸长')
})

test('装配层：预览打开 / 点打印都按**当前**纸面定纸长（标签高度与 @page 同一个数）', async () => {
  const injected = []
  const label = { style: { height: '' }, scrollHeight: 400 }
  // 终端 PRINT_HOOK 只读样式表里的**第一个** @page（静态 50×70）⇒ 动态纸长必须改到它身上
  const pageRule = { type: 6, style: { size: '50mm 70mm' } }
  let injectedStyle = null  // 真 DOM：`getElementById('wh5-label-page-size')` 第 2 次起必须命中同一个节点
  const doc = {
    ...fakeDoc(),
    styleSheets: [{ cssRules: [pageRule] }],
    getElementById: (id) => {
      if (id === 'wh5-ship-label') return label
      if (id === 'wh5-label-page-size') return injectedStyle
      if (id === 'shipment-root') return doc._root
      return null
    },
    createElement: () => ({ id: '', textContent: '' }),
    head: {
      appendChild: (el) => {
        injected.push(el)
        injectedStyle = el
      },
    },
  }
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => ({ items: [READY_ROW] }),
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} } })
  await app.boot()
  doc._fire('#wh5-label-0')  // 打开预览 ⇒ 立刻定纸长
  assert.equal(label.style.height, '106mm', '预览纸面高度 = 量到内容换算的纸长')
  assert.equal(injected.at(-1)?.textContent, '@page { size: 50mm 106mm; margin: 0; }',
    '`@page` 必须跟着同一个数改（否则预览与纸上对不上）')
  assert.equal(pageRule.style.size, '50mm 106mm',
    '既有第一个 @page 规则也必须同步（终端只看它；追加的 <style> 在末尾，看不到）')
  const count = injected.length
  doc._fire('#wh5-label-print')  // 打印前重量一次（字体 / 缩放可能变）
  assert.equal(injected.length, count, '已注入的 style 复用，不重复 append')
  assert.equal(injected.at(-1)?.textContent, '@page { size: 50mm 106mm; margin: 0; }')
})

test('类级：`@page` 只在**页面专属**的标签样式里出现（混进共用的 styles.css ⇒ 其它页也被印成 50×70）', () => {
  // 🔴 去注释再扫：`styles.css` 里那句「`@page` 是文档级声明…」是**解释**，不是声明
  //    （不去注释 ⇒ 假红 —— 「引用即实例」这一族，见 migao-dev-flow §2.2）
  const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')
  const cssFiles = fs.readdirSync(H5_SRC).filter((f) => f.endsWith('.css'))
  const withPage = cssFiles.filter((f) => /@page/.test(stripComments(fs.readFileSync(path.join(H5_SRC, f), 'utf8')))).sort()
  assert.deepEqual(withPage, ['ship-label.css', 'wash-label.css'],
    `声明 @page 的文件必须是且只有两张页面专属纸面样式，实际：${withPage.join(', ') || '（无）'}`)
  const shipCss = fs.readFileSync(path.join(H5_SRC, 'ship-label.css'), 'utf8')
  assert.match(shipCss, /size:\s*50mm 70mm/, '发货标签纸的 @page 尺寸与介质矩阵不一致')
  assert.match(shipCss, /@media print/, '发货页缺打印态隔离（列表会被一起印出来）')
  assert.match(shipCss, /display:\s*none !important/, '打印隔离必须用 display:none（visibility 会留空白页）')
  const washCss = fs.readFileSync(path.join(H5_SRC, 'wash-label.css'), 'utf8')
  assert.match(washCss, /size:\s*50mm 70mm/, '入库标签纸的 @page 尺寸与介质矩阵不一致')
  assert.match(washCss, /display:\s*none !important/, '入库标签打印隔离必须用 display:none')

  // 页面专属：只被各自页面引入；共用页（machine / piecework / rework）一个都不引
  const H5_ROOT = path.join(HERE, '..')
  const htmlFiles = fs.readdirSync(H5_ROOT).filter((f) => f.endsWith('.html'))
  const references = (file) => new Set(
    [...fs.readFileSync(path.join(H5_ROOT, file), 'utf8').matchAll(/href="\.\/src\/([\w-]+\.css)"/g)].map((m) => m[1]),
  )
  for (const file of htmlFiles) {
    const refs = references(file)
    if (file === 'shipment.html') assert.equal(refs.has('ship-label.css'), true, `shipment.html 必须引入 ship-label.css`)
    else assert.equal(refs.has('ship-label.css'), false, `${file} 不得引入发货标签纸样式`)
    if (file === 'index.html') assert.equal(refs.has('wash-label.css'), true, 'index.html 必须引入入库标签纸样式')
    else assert.equal(refs.has('wash-label.css'), false, `${file} 不得引入入库标签纸样式`)
  }
})

test('类级：原发布集里的 worker-h5 页面都能加载到新页（同源静态路径）', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'shipment.html'), 'utf8')
  assert.match(html, /src="\.\/src\/shipment-app\.mjs"/)
  assert.match(html, /href="\.\/src\/styles\.css"/)
  assert.match(html, /href="\.\/src\/ship-label\.css"/)
})

// ── ④ API + 装配层：打印只有一个调用点 ─────────────────────────────────────────

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

function fakeDoc() {
  const handlers = new Map()
  const root = { _html: '' }
  Object.defineProperty(root, 'innerHTML', {
    get: () => root._html,
    set: (v) => { root._html = v; handlers.clear() },  // 真 DOM 里旧节点连同监听器一起被替换掉
  })
  const htmlClasses = new Set()
  return {
    documentElement: {
      classList: {
        add: (c) => htmlClasses.add(c),
        remove: (c) => htmlClasses.delete(c),
        contains: (c) => htmlClasses.has(c),
      },
    },
    getElementById: (id) => (id === 'shipment-root' ? root : null),
    querySelector: (sel) => ({
      addEventListener: (type, fn) => {
        const list = handlers.get(sel) ?? []
        list.push(fn)
        handlers.set(sel, list)
      },
    }),
    _root: root,
    _fire: (sel) => (handlers.get(sel) ?? []).forEach((fn) => fn({ preventDefault() {} })),
    _has: (sel) => handlers.has(sel),
  }
}

const LOGGED_IN = { [STORAGE_KEY]: JSON.stringify({ sessionId: 'sess-1', workerName: '张三' }) }

test('API：列表走 GET /api/worker/shipment/orders（身份只由会话头带）', async () => {
  const seen = []
  const api = createApi({
    storage: memoryStorage(LOGGED_IN),
    fetchImpl: async (url, init = {}) => {
      seen.push({ url, init })
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [READY_ROW] } }) }
    },
  })
  const data = await api.listReadyShipments()
  assert.equal(data.items.length, 1)
  assert.match(seen[0].url, /\/api\/worker\/shipment\/orders$/)
  assert.equal(seen[0].init?.method ?? 'GET', 'GET')
  assert.equal(seen[0].init.headers[SESSION_HEADER], 'sess-1')
})

test('API：整单出库完成走 POST /api/worker/shipment/orders/{id}/outbound-complete（会话头 + 幂等头）', async () => {
  const seen = []
  const api = createApi({
    storage: memoryStorage(LOGGED_IN),
    fetchImpl: async (url, init = {}) => {
      seen.push({ url, init })
      return { ok: true, status: 200, json: async () => ({ success: true, data: { status: 'shipped' } }) }
    },
  })
  await api.completeOutboundOrder('o-1', 'req-1')
  assert.match(seen[0].url, /\/api\/worker\/shipment\/orders\/o-1\/outbound-complete$/)
  assert.equal(seen[0].init?.method, 'POST')
  assert.equal(seen[0].init.headers[SESSION_HEADER], 'sess-1')
  assert.equal(seen[0].init.headers[CLIENT_REQUEST_ID_HEADER], 'req-1')
})

test('装配层：成品出库单预览的「出库完成」→ 先确认 → 调端点 → 重读列表（该单消失）', async () => {
  let listCalls = 0
  let completed = null
  let requestId = null
  const confirmMessages = []
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    listReadyShipments: async () => {
      listCalls += 1
      return {
        items: listCalls === 1 ? [READY_ROW] : [],
        scan: { limit: 200, truncated: false },
      }
    },
    completeOutboundOrder: async (id, rid) => {
      completed = id
      requestId = rid
      return { status: 'shipped' }
    },
  }
  const app = createShipmentApp({
    doc,
    api,
    win: { print: () => {}, confirm: (message) => { confirmMessages.push(message); return true } },
  })
  await app.boot()
  doc._fire('#wh5-label-0')
  assert.match(doc._root.innerHTML, /id="wh5-label-complete"/)
  doc._fire('#wh5-label-complete')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(confirmMessages.length, 1, '不可逆出库必须先弹一次确认')
  assert.match(confirmMessages[0], /0901-000084/, '确认框要念出订单号，防选错单')
  assert.match(confirmMessages[0], /不可撤销/, '必须说明不可撤销')
  assert.equal(completed, 'o-1')
  assert.match(String(requestId), /^outbound-/, '出库完成必须带幂等键')
  assert.equal(app.labelOrderId, null)
  assert.equal(listCalls, 2)
  assert.ok(!doc._root.innerHTML.includes('id="wh5-ship-label"'))
  assert.match(doc._root.innerHTML, /id="wh5-ready-notice"[^>]*>订单 0901-000084 已出库完成/, '成功后要有结果提示，不能只让单据消失')
})

test('装配层：出库完成确认框点取消 ⇒ 零请求，预览仍在', async () => {
  let completed = 0
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    listReadyShipments: async () => ({ items: [READY_ROW], scan: { limit: 200, truncated: false } }),
    completeOutboundOrder: async () => {
      completed += 1
      return { status: 'shipped' }
    },
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {}, confirm: () => false } })
  await app.boot()
  doc._fire('#wh5-label-0')
  doc._fire('#wh5-label-complete')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(completed, 0, '取消确认不得发出出库请求')
  assert.match(doc._root.innerHTML, /id="wh5-ship-label"/, '取消后预览必须还在')
})

test('装配层：列表 → 点「发货联」才出纸面 → 点「打印发货联」只调一次 window.print()', async () => {
  let printed = 0
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    listReadyShipments: async () => ({ items: [READY_ROW], scan: { limit: 200, truncated: false } }),
  }
  const app = createShipmentApp({ doc, api, win: { print: () => { printed += 1 } } })
  await app.boot()

  assert.match(doc._root.innerHTML, /0901-000084/)
  assert.ok(!doc._root.innerHTML.includes('id="wh5-ship-label"'), '没点开就不该有纸面（否则一进页就能打印）')
  assert.equal(printed, 0)

  doc._fire('#wh5-label-0')
  assert.equal(app.labelOrderId, 'o-1')
  assert.match(doc._root.innerHTML, /id="wh5-ship-label"/)
  assert.match(doc._root.innerHTML, /id="wh5-curtains"/, '预览里要展示成品帘详情')
  assert.match(doc._root.innerHTML, /RK-20261218-0001/)

  doc._fire('#wh5-label-print')
  assert.equal(printed, 1, '打印必须恰好一次（两次 = 两张纸 / 两张标签）')

  doc._fire('#wh5-label-close')
  assert.equal(app.labelOrderId, null, '关闭后纸面不再挂在版面上')
  assert.ok(!doc._root.innerHTML.includes('id="wh5-ship-label"'))
})

test('打印那一刻**只留纸面**（终端打印 = 抓屏，抓到列表/卡片边框就会印在纸上）', async () => {
  let printed = 0
  let classAtPrint = null
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    listReadyShipments: async () => ({ items: [READY_ROW], scan: { limit: 200, truncated: false } }),
  }
  const app = createShipmentApp({
    doc,
    api,
    win: {
      print: () => {
        printed += 1
        classAtPrint = doc.documentElement.classList.contains('wh5-printing')
      },
      // 真机上撤 class 走 window.setTimeout(1200)；测试里注入「立刻执行」的替身，好断言收尾
      setTimeout: (fn) => { fn() },
    },
  })
  await app.boot()
  doc._fire('#wh5-label-0')
  doc._fire('#wh5-label-print')

  assert.equal(printed, 1, '打印必须恰好一次')
  assert.equal(classAtPrint, true,
    '调 win.print() 时必须已套上 wh5-printing —— 终端抓的是**屏幕**，不隔离就会把列表/卡片边框印到纸上')
  assert.equal(doc.documentElement.classList.contains('wh5-printing'), false,
    '抓屏结束后必须撤掉 class，否则页面停在「只有纸面」的状态')
})

test('CSS 守卫：`html.wh5-printing` 必须沿纸面祖先链逐层只留纸面（不得把祖先一起藏掉 → 白纸）', () => {
  const css = fs.readFileSync(path.join(H5_SRC, 'styles.css'), 'utf8')
  // 结构前提（issue #10274 起）：纸面挂在选中行下的 li.wh5-ready-preview 里，不再是 #shipment-root 的直接子元素
  const html = renderReadyOrders(
    { items: [READY_ROW] },
    'o-1',
    '<section class="wh5-label-sheet" id="wh5-ship-label-sheet"><div id="wh5-ship-label">纸面</div></section>',
  )
  assert.match(
    html,
    /<li class="wh5-ready-preview" id="wh5-ready-preview-item"><section[^>]*id="wh5-ship-label-sheet"/,
    '纸面须仍挂在 li.wh5-ready-preview 内（选中的那行下面）',
  )
  // 旧结构假设（#shipment-root 只留 #wh5-ship-label-sheet）会把 #wh5-ready-orders 整块 display:none
  // ⇒ 纸面这个后代一起不可见 ⇒ 终端抓屏抓到白页 ⇒ 打印白纸（2026-12-27 手持标签机真机）
  assert.doesNotMatch(
    css,
    /html\.wh5-printing #shipment-root > \*:not\(#wh5-ship-label-sheet\)/,
    '旧选择器会把纸面祖先 #wh5-ready-orders 整块藏掉（白纸根因）',
  )
  assert.match(css, /html\.wh5-printing #shipment-root > \*:not\(#wh5-ready-orders\)/, '缺 #shipment-root 层隔离')
  assert.match(css, /html\.wh5-printing #wh5-ready-orders > \*:not\(\.wh5-ready-list\)/, '缺 #wh5-ready-orders 层隔离')
  assert.match(css, /html\.wh5-printing #wh5-ready-orders \.wh5-ready-list > \*:not\(\.wh5-ready-preview\)/, '缺列表层隔离')
  assert.match(css, /html\.wh5-printing \.wh5-ready-preview > \*:not\(#wh5-ship-label-sheet\)/, '缺预览行层隔离')
  assert.match(css, /html\.wh5-printing #wh5-ship-label-sheet \{/, '缺纸面钉在视口左上角的规则')
  assert.match(css, /display: none !important/, '必须用 display:none（visibility 会留下空白版面）')
})

test('装配层：401 ⇒ 显式回落登录页（不按上一个人的身份发货）', async () => {
  const doc = fakeDoc()
  const api = {
    sessionId: () => null,
    currentWorker: async () => { throw new Error('不该被调用') },
    listReadyShipments: async () => { throw new Error('不该被调用') },
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} } })
  await app.boot()
  assert.match(doc._root.innerHTML, /id="wh5-shipment-login-required"/)
  assert.match(doc._root.innerHTML, new RegExp(`href="${SHIPMENT_LOGIN_HREF}"`))
})

test('装配层：读面失败**不冒充空态**（「没有单」≠「读不到」）', async () => {
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => { throw new Error('网络超时，请再按一次') },
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} } })
  await app.boot()
  assert.match(doc._root.innerHTML, /id="wh5-shipment-error"/)
  assert.match(doc._root.innerHTML, /网络超时/)
  assert.ok(!doc._root.innerHTML.includes('id="wh5-ready-empty"'), '读失败不得渲染「暂无全部完工的订单」')
  assert.match(doc._root.innerHTML, /id="wh5-shipment-retry"/)
})

// ── 纸面可读性（2026-11-01 商米 V2s 真机验收）──────────────────────────────────
// 现场读数两处：
//   ① `订单号 20261101275210…` —— 17 位单号被 nowrap + ellipsis 截断（对单/查件时等于没印）；
//   ② `物流类` / `型` 折成两行 —— 字号 2026-10-25 从 8pt 提到 11pt（#7776）后，12mm 栏宽
//      放不下四个字（11pt ≈ 3.9mm/字）。
// 期望：订单号行可折行、订单号永不被省略号吃掉；标签栏宽 ≥ 16mm。
test('收货人 / 物流公司长名称也不得被省略号截断（长姓名、长公司名要印全）', () => {
  const rows = buildShipLabelRows(READY_ROW)
  assert.equal(rows.find((r) => r.key === 'consignee').multiline, true, '收货人可能较长 ⇒ 允许折行')
  assert.equal(rows.find((r) => r.key === 'logistics_company').multiline, true, '物流公司可能较长 ⇒ 允许折行')
})

test('订单号不得被省略号截断（真机：印成 20261101275210…）', () => {
  const row = buildShipLabelRows(READY_ROW).find((r) => r.key === 'order_no')
  assert.equal(row.multiline, true, '订单号行必须带 multiline（否则 nowrap+ellipsis 截断 17 位单号）')
  assert.match(
    renderShipLabel(READY_ROW),
    /class="wh5-label-row wh5-label-row-wrap" data-label-key="order_no"/,
    '订单号行要渲染成可折行形态',
  )
})

test('出库单字号 ≥ 12pt、栏宽跟随字号（4.5em）且 nowrap（四字标签永不折行）', () => {
  // 注释里有 `flex: 0 0 12mm` / 历史字号读数 ⇒ 先剥注释再取规则（避免读成"已修"）
  const css = fs.readFileSync(path.join(H5_SRC, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rowRule = /\.wh5-label-row\s*\{[^}]*\}/.exec(css)
  assert.ok(rowRule, 'styles.css 里找不到 .wh5-label-row 规则')
  const size = /font-size:\s*([\d.]+)pt/.exec(rowRule[0])
  assert.ok(size, '.wh5-label-row 必须声明 pt 字号')
  assert.ok(Number(size[1]) >= 12, `正文只有 ${size[1]}pt：出库单字号需要加大到 ≥ 12pt`)
  const rule = /\.wh5-label-key\s*\{[^}]*\}/.exec(css)
  assert.ok(rule, 'styles.css 里找不到 .wh5-label-key 规则')
  const basis = /flex:\s*0 0 ([\d.]+)em/.exec(rule[0])
  assert.ok(basis, '.wh5-label-key 必须用 flex: 0 0 <em> 定栏宽（跟随字号）')
  assert.ok(
    Number(basis[1]) >= 4.5,
    `栏宽只有 ${basis[1]}em：12pt 真机四字标签会折行（「物流类/型」）`,
  )
  assert.match(rule[0], /white-space:\s*nowrap/, '标签栏必须 nowrap')
})

test('终端 PRINT_HOOK 只读第一个 @page：syncFirstPageRule 改写既有规则（不改写⇒内容被压回 70mm）', () => {
  const rule = { type: 6, style: { size: '50mm 70mm' } }
  assert.equal(syncFirstPageRule({ styleSheets: [{ cssRules: [rule] }] }, 106), true)
  assert.equal(rule.style.size, '50mm 106mm', '第一个 @page 的纸长必须被改成量高结果')
  assert.equal(syncFirstPageRule({ styleSheets: [{ cssRules: [rule] }] }, 10), true)
  assert.equal(rule.style.size, '50mm 70mm', '纸长仍然夹在 [70,150]mm')
  assert.equal(syncFirstPageRule({ styleSheets: [{ cssRules: [] }] }, 106), false, '没有 @page ⇒ 返回 false 走兜底注入')
  assert.equal(syncFirstPageRule(null, 106), false)

  // 老 WebView：style.size 赋值被静默忽略 ⇒ 整条规则替换（deleteRule + insertRule），仍落在第一个
  const ops = []
  const oldStyle = { get size() { return '50mm 70mm' }, set size(_v) {} }
  const oldSheet = {
    cssRules: [{ type: 6, style: oldStyle }],
    deleteRule: (j) => ops.push(['delete', j]),
    insertRule: (text, j) => ops.push(['insert', j, text]),
  }
  assert.equal(syncFirstPageRule({ styleSheets: [oldSheet] }, 106), true)
  assert.deepEqual(ops, [['delete', 0], ['insert', 0, '@page { size: 50mm 106mm; margin: 0; }']])
})


test('入库标签二维码 → 出库页面：查询串取 order；不在待出库列表的单也能看订单详情/成品帘/仓位', async () => {
  assert.equal(outboundOrderIdFromSearch('?order=o-1'), 'o-1')
  assert.equal(outboundOrderIdFromSearch('?foo=1&order=o%2D2'), 'o-2')
  assert.equal(outboundOrderIdFromSearch(''), '')
  assert.equal(outboundOrderIdFromSearch('?foo=1'), '')

  const detail = renderOutboundOrderDetail({
    order_no: '0901-000084',
    customer_name: '张三',
    status_label: '生产中',
    total_sets: 2,
    completed_sets: 1,
    all_pieces_in_stock: false,
    finished_curtains: [
      { set_no: '1', product_name: '布帘', inbound_no: 'RK-001', bin_code: 'A-01' },
    ],
  })
  assert.match(detail, /0901-000084/)
  assert.match(detail, /已完成 1\/2 套/)
  assert.match(detail, /该订单尚未全部成品入库，暂不能出库/)
  assert.match(detail, /入库标签号：RK-001/)
  assert.match(detail, /仓位号：A-01/)

  // 不在待出库列表 ⇒ 走 outbound-view 详情
  const doc = fakeDoc()
  let detailCalls = 0
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => ({ items: [] }),
    readOutboundView: async (id) => {
      detailCalls += 1
      assert.equal(id, 'o-1')
      return {
        order_no: '0901-000084', customer_name: '张三', status_label: '生产中',
        total_sets: 2, completed_sets: 1, all_pieces_in_stock: false,
        finished_curtains: [{ set_no: '1', product_name: '布帘', inbound_no: 'RK-001', bin_code: 'A-01' }],
      }
    },
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} }, search: '?order=o-1' })
  await app.boot()
  assert.equal(detailCalls, 1)
  assert.match(doc._root.innerHTML, /id="wh5-outbound-detail"/)
  assert.match(doc._root.innerHTML, /仓位号：A-01/)
  assert.equal(app.labelOrderId, null)
})

test('扫码 ?order=... 命中待出库列表 ⇒ 自动打开该单成品出库单预览（成品帘详情含仓位）', async () => {
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => ({ items: [READY_ROW] }),
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} }, search: '?order=o-1' })
  await app.boot()
  assert.equal(app.labelOrderId, 'o-1')
  assert.match(doc._root.innerHTML, /id="wh5-ship-label"/)
  assert.match(doc._root.innerHTML, /id="wh5-curtains"/)
})

test('#10712 扫码 ?order=<订单号>（短内容二维码）命中待出库列表 ⇒ 按真实 order_id 自动打开预览', async () => {
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => ({ items: [READY_ROW] }),
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} }, search: '?order=0901-000084' })
  await app.boot()
  assert.equal(app.labelOrderId, 'o-1', '订单号命中时必须落到真实 order_id，标签预览才能找到这一行')
  assert.match(doc._root.innerHTML, /id="wh5-ship-label"/)
  assert.match(doc._root.innerHTML, /id="wh5-curtains"/)
})

test('#10712 扫码 ?order=<订单号> 不在待出库列表 ⇒ 出库详情仍把订单号传给 outbound-view', async () => {
  const doc = fakeDoc()
  let requested = null
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => ({ items: [] }),
    readOutboundView: async (key) => {
      requested = key
      return {
        order_no: '0901-000084', customer_name: '张三', status_label: '生产中',
        total_sets: 2, completed_sets: 1, all_pieces_in_stock: false,
        finished_curtains: [],
      }
    },
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} }, search: '?order=0901-000084' })
  await app.boot()
  assert.equal(requested, '0901-000084')
  assert.match(doc._root.innerHTML, /id="wh5-outbound-detail"/)
})

test('装配层：带 ?order= 出库完成后该单已不在待出库列表 ⇒ 显示成功 notice（不落出库详情/不显示暂不能出库）', async () => {
  for (const remaining of [[], [{ ...READY_ROW, order_id: 'o-9', order_no: '0901-000099' }]]) {
    let listCalls = 0
    let detailCalls = 0
    const doc = fakeDoc()
    const api = {
      sessionId: () => 'sess-1',
      currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
      listReadyShipments: async () => {
        listCalls += 1
        return {
          items: listCalls === 1 ? [READY_ROW] : remaining,
          scan: { limit: 200, truncated: false },
        }
      },
      completeOutboundOrder: async () => ({ status: 'shipped' }),
      readOutboundView: async () => { detailCalls += 1; throw new Error('出库完成后不得再打开未就绪详情') },
    }
    const app = createShipmentApp({
      doc,
      api,
      win: { print: () => {}, confirm: () => true },
      search: '?order=o-1',
    })
    await app.boot()
    assert.equal(app.labelOrderId, 'o-1', '深链命中待出库列表 ⇒ 自动打开该单预览')
    doc._fire('#wh5-label-complete')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(detailCalls, 0, '出库成功后不得再走 outbound-view 未就绪详情')
    assert.equal(listCalls, 2, '成功后要重读待出库列表')
    assert.equal(app.labelOrderId, null)
    assert.match(doc._root.innerHTML, /id="wh5-ready-notice"[^>]*>订单 0901-000084 已出库完成/, '成功提示必须可见')
    assert.ok(!doc._root.innerHTML.includes('id="wh5-outbound-detail"'), '不得落入出库详情')
    assert.ok(!doc._root.innerHTML.includes('暂不能出库'), '不得出现「暂不能出库」红字')
    assert.ok(!doc._root.innerHTML.includes('未完成'), '不得出现各套「未完成」')
    assert.match(doc._root.innerHTML, /id="wh5-ready-orders"/, '重读后的待出库列表照常显示')
    assert.equal(remaining.length > 0, doc._root.innerHTML.includes('id="wh5-ready-0"'), '列表行数取服务端返回')
  }
})

test('出库详情：已 shipped / completed 订单显示只读已出库完成/已发货（不出现暂不能出库/未完成）', () => {
  const view = {
    order_no: '0901-000084',
    customer_name: '张三',
    status: 'shipped',
    status_label: '已发货',
    total_sets: 2,
    completed_sets: 2,
    all_pieces_in_stock: false,
    order_sets: [
      {
        set_no: 'PO-1-001', set_index: 1, all_in_stock: false,
        products: [{ product_name: '蜂巢帘', curtain_type: '布帘', in_stock: false }],
      },
      {
        set_no: 'PO-1-002', set_index: 2, all_in_stock: false,
        products: [{ product_name: '蜂巢帘', curtain_type: '纱帘', in_stock: false }],
      },
    ],
  }
  const html = renderOutboundOrderDetail(view)
  assert.match(html, /id="wh5-outbound-detail"/)
  assert.match(html, /状态：已发货/)
  assert.match(html, /id="wh5-outbound-shipped"[^>]*>[^<]*已出库完成/, '终态要有只读「已出库完成」提示')
  assert.doesNotMatch(html, /暂不能出库/)
  assert.ok(!html.includes('未完成'))
  assert.match(html, /第 1 套 · 已出库/)
  assert.match(html, /第 2 套 · 已出库/)
})

test('装配层：深链/刷新打开不在待出库列表的 shipped 订单 ⇒ 显示已出库完成只读详情', async () => {
  const doc = fakeDoc()
  let detailCalls = 0
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    listReadyShipments: async () => ({ items: [] }),
    readOutboundView: async () => {
      detailCalls += 1
      return {
        order_no: '0901-000084', customer_name: '张三',
        status: 'shipped', status_label: '已发货',
        total_sets: 2, completed_sets: 2, all_pieces_in_stock: false,
        order_sets: [{
          set_no: 'PO-1-001', set_index: 1, all_in_stock: false,
          products: [{ product_name: '蜂巢帘', curtain_type: '布帘', in_stock: false }],
        }],
      }
    },
  }
  const app = createShipmentApp({ doc, api, win: { print: () => {} }, search: '?order=o-1' })
  await app.boot()
  assert.equal(detailCalls, 1)
  assert.match(doc._root.innerHTML, /id="wh5-outbound-detail"/)
  assert.match(doc._root.innerHTML, /状态：已发货/)
  assert.match(doc._root.innerHTML, /id="wh5-outbound-shipped"[^>]*>[^<]*已出库完成/)
  assert.doesNotMatch(doc._root.innerHTML, /暂不能出库/)
  assert.ok(!doc._root.innerHTML.includes('未完成'))
})

test('类级守卫：出库详情/套数摘要的就绪判定不得只看在库——订单终态一律只读完成，未出库详情保持原样', () => {
  const terminalStates = [
    { status: 'shipped', status_label: '已发货' },
    { status: 'shipped' },
    { status_label: '已发货' },
    { status: 'completed', status_label: '已完成' },
    { status_label: '已完成' },
  ]
  const stockFlags = [
    { all_pieces_in_stock: false, all_in_stock: false, in_stock: false },
    { all_pieces_in_stock: true, all_in_stock: true, in_stock: true },
  ]
  for (const flags of stockFlags) {
    for (const state of terminalStates) {
      const view = {
        order_no: '0901-000084', customer_name: '张三',
        total_sets: 1, completed_sets: 1,
        all_pieces_in_stock: flags.all_pieces_in_stock,
        order_sets: [{
          set_no: 'PO-1-001', set_index: 1, all_in_stock: flags.all_in_stock,
          products: [{ product_name: '蜂巢帘', curtain_type: '布帘', in_stock: flags.in_stock }],
        }],
        ...state,
      }
      const label = JSON.stringify(state)
      const html = renderOutboundOrderDetail(view)
      assert.match(html, /已出库完成/, `终态 ${label} 必须显示只读已出库完成`)
      assert.doesNotMatch(html, /暂不能出库/, `终态 ${label} 不得出现暂不能出库`)
      assert.ok(!html.includes('未完成'), `终态 ${label} 不得出现未完成`)
    }
  }
  // 负控：未出库订单不得被误判成终态（未就绪红字与缺件/未完成必须保留）
  for (const state of [{ status: 'producing', status_label: '生产中' }, { status: 'packed', status_label: '已打包' }]) {
    const view = {
      order_no: '0901-000084', customer_name: '张三',
      total_sets: 1, completed_sets: 0,
      all_pieces_in_stock: false,
      order_sets: [{
        set_no: 'PO-1-001', set_index: 1, all_in_stock: false,
        products: [{ product_name: '蜂巢帘', curtain_type: '布帘', in_stock: false }],
      }],
      ...state,
    }
    const html = renderOutboundOrderDetail(view)
    assert.match(html, /该订单尚未全部成品入库，暂不能出库/, `${state.status_label} 未就绪红字必须保留`)
    assert.ok(html.includes('未完成'), `${state.status_label} 未就绪套必须仍显示未完成`)
    assert.doesNotMatch(html, /已出库完成/)
  }
})

test('出库详情：all_pieces_in_stock=true 时显示可出库（不出现暂不能出库）', async () => {
  const { renderOutboundOrderDetail } = await import('../src/shipment.mjs')
  const html = renderOutboundOrderDetail({
    order_no: '0901-000085',
    customer_name: '李四',
    status_label: '已打包',
    total_sets: 2,
    completed_sets: 2,
    all_pieces_in_stock: true,
    finished_curtains: [{ set_no: '1', product_name: '布帘', inbound_no: 'RK-002', bin_code: 'B-02' }],
  })
  assert.match(html, /已完成 2\/2 套/)
  assert.doesNotMatch(html, /暂不能出库/)
  assert.match(html, /仓位号：B-02/)
})

test('出库详情：订单套数商品摘要按套列出帘种 + 品名，未入库套也能看见', async () => {
  const html = renderOutboundOrderDetail({
    order_no: '0901-000086',
    customer_name: '王五',
    status_label: '生产中',
    total_sets: 2,
    completed_sets: 1,
    all_pieces_in_stock: false,
    order_sets: [
      {
        set_no: 'PO-1-001', set_index: 1, all_in_stock: true,
        products: [{ product_name: '蜂巢帘', curtain_type: '布帘', in_stock: true, inbound_no: 'RK-1', bin_code: 'A-01' }],
      },
      {
        set_no: 'PO-1-002', set_index: 2, all_in_stock: false,
        products: [{ product_name: '蜂巢帘', curtain_type: '纱帘', in_stock: false }],
      },
    ],
  })
  assert.match(html, /id="wh5-order-sets"/)
  assert.match(html, /第 1 套 · 已入库/)
  assert.match(html, /布帘 · 蜂巢帘 · 入库标签号：RK-1 · 仓位号：A-01/)
  assert.match(html, /第 2 套 · 未完成/)
  assert.match(html, /纱帘 · 蜂巢帘 · 未完成/)
  assert.doesNotMatch(html, /id="wh5-curtains"/)

  // 直接渲染函数同源：没有 order_sets 时返回空串（调用方回落到旧成品帘明细）
  assert.equal(renderOrderSets({ order_sets: [] }), '')
})
