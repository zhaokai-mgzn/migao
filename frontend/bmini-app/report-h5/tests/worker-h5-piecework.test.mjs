// case_ids: PG-018, BM-006, DF-017
//
// 工人端 H5「我的计件 / 计件明细」页（issue #6767；issue #10162 起含每天明细）—— **纯逻辑**。
//
// 🔴 为什么这一页的判据必须钉在「渲染结果读的是**服务端**给的数」上：
//    涉钱面最危险的形态是**第二份求和**（端侧自己 Σ records[].amount / lines[].amount）——
//    它与服务端「同一份聚合」平时看着一样，一旦口径分叉（返工扣减 / 改价 / 未定价）就**不会变红**。
//    故本文件所有金额断言都用**刻意不自洽**的夹具（逐笔之和 ≠ 服务端 amount_total）：
//    页面渲染服务端的 `amount_total` 才绿；改成 Σrecords ⇒ 当场红。
//
// 三条纪律（与后端同一份口径，前端不是「另一套」）：
//   ① **只读**：本页没有任何写动作（无确认 / 无锁定 / 无结算入口）；
//   ② **未定价 ≠ 0 元**：`unpriced` 只出「N 道未定价（未计入合计）」+ 逐条工序 + 件数，
//      **绝不**印 ¥0.00、绝不计入合计；
//   ③ **身份与期间都在服务端**：本页不显示也不发送 worker_id / worker_name（身份由
//      `X-Worker-Session-Id` 解），日期边界（今天 / 本月 / 上月）由服务端给（前端不推算）。

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createApi, SESSION_HEADER, STORAGE_KEY } from '../src/api.mjs'
import {
  emptyHint,
  formatYuan,
  PIECEWORK_UNREADABLE,
  pieceworkView,
  renderPiecework,
  UNPRICED_NOTICE,
} from '../src/piecework.mjs'
import { createPieceworkApp, monthFromLocation, rangeFromLocation } from '../src/piecework-app.mjs'

/** 服务端读数夹具（刻意让逐笔之和 5.04 ≠ amount_total 7.20；qty_by_unit 之和 12 ≠ qty_total 30）。 */
const VIEW = {
  worker_name: '张三',
  period: '2026-10',
  range: 'this_month',
  start_date: '2026-10-01',
  end_date: '2026-10-31',
  amount_total: 7.2,
  qty_total: 30,
  qty_by_unit: [
    { unit: '米', qty: 10 },
    { unit: '套', qty: 2 },
  ],
  records: [
    {
      id: 'rec-1',
      date: '2026-10-09',
      created_at: '2026-10-09T09:30:00+08:00',
      order_no: '1215-02374-3',
      customer_name: '小丽',
      processing_order_no: 'JG-20261009-0001',
      operation: '精裁-布',
      logical_name: '精裁',
      position: '布帘',
      qty: 7.6,
      unit: '米',
      amount: 3.04,
    },
    {
      id: 'rec-2',
      date: '2026-10-09',
      created_at: '2026-10-09T10:05:00+08:00',
      order_no: '1215-02374-4',
      customer_name: '王五',
      processing_order_no: 'JG-20261009-0002',
      operation: '打包',
      logical_name: '打包',
      position: '布帘',
      qty: 2,
      unit: '套',
      amount: 2,
    },
  ],
  lines: [
    { operation: '精裁-布', logical_name: '精裁', position: '布帘', qty: 10, amount: 1.2 },
    { operation: '精裁-纱', logical_name: '精裁', position: '纱帘', qty: 10, amount: 1.4 },
    { operation: '质检', logical_name: '质检', position: null, qty: 10, amount: 2.4 },
  ],
  unpriced: {
    qty: 5,
    operations: [{ operation: '车被-布', logical_name: '车被', qty: 5 }],
    hint: '请在「企业基础设置 → 工序单价」里定价',
  },
  prev_period: '2026-09',
  next_period: null,
  can_prev: true,
  can_next: false,
}

test('🔴 合计金额**逐值渲染服务端读数**（端侧自己求和 ⇒ 红）', () => {
  const html = renderPiecework(VIEW)
  assert.match(html, /id="wh5-piecework-total"[^>]*>¥7\.20</, '合计必须是服务端的 amount_total（7.20）')
  // 红证：Σrecords.amount = 5.04 —— 若页面改成自己求和，这里就会印 ¥5.04（与下面这条相反）
  assert.ok(!html.includes('¥5.04'), '页面自己 Σ records[].amount（5.04）⇒ 第二份求和实现，红')
  assert.match(html, /id="wh5-piecework-qty"[^>]*>共 10 米、2 套</, '数量必须来自服务端 qty_by_unit')
  assert.ok(!html.includes('共 30 件'), 'qty_total 是跨单位混合值，不得用它冒充「多少米、多少套」')
})

test('🔴 未定价**显式列出**且不进合计（绝不印 0 元）', () => {
  const html = renderPiecework(VIEW)
  assert.match(html, /id="wh5-piecework-unpriced"/, '未定价必须有独立可见块（静默折 0 元 ⇒ 红）')
  assert.ok(html.includes(UNPRICED_NOTICE(1, 5)), '未定价要说清「几道 / 多少件 / 未计入合计」')
  assert.match(html, /未计入合计/, '必须显式说明「未计入合计」')
  assert.ok(html.includes('车被'), '未定价的工序名要逐条列出（否则工人不知道哪道没算钱）')
  assert.ok(!/id="wh5-piecework-unpriced"[\s\S]*?¥0\.00/.test(html), '未定价**绝不**印 ¥0.00')
})

test('⑧ 计件明细：按天分组 + 订单号 / 客户 / 工序 / 数量 + 单位 / 金额 + 报工详情入口', () => {
  const html = renderPiecework(VIEW)
  assert.match(html, /id="wh5-piecework-records"/, '计件明细要有稳定 id')
  assert.ok(html.includes('2026-10-09'), '明细按报工日期分组')
  assert.ok(html.includes('订单号 1215-02374-3'), '每条明细显示订单号')
  assert.ok(html.includes('客户 小丽'), '每条明细显示客户')
  assert.ok(html.includes('精裁 · 布帘'), '工序按「逻辑名 · 部位」渲染')
  assert.ok(html.includes('7.6 米'), '数量 + 单位来自服务端')
  assert.ok(html.includes('¥3.04'), '金额来自服务端逐笔')
  assert.ok(html.includes('href="./?t=JG-20261009-0001"'), '可点击查看该订单的报工详情')
  const count = (html.match(/class="wh5-piecework-record"/g) || []).length
  assert.equal(count, 2, '每笔一条明细')
})

test('⑦ 期间档位：今天 / 本月 / 上月三个按钮，当前档位高亮（日期边界只由服务端算）', () => {
  const html = renderPiecework(VIEW)
  assert.match(html, /id="wh5-piecework-range-today"[^>]*data-range="today"/, '今天按钮要在')
  assert.match(html, /id="wh5-piecework-range-this_month"[^>]*data-range="this_month"/, '本月按钮要在')
  assert.match(html, /id="wh5-piecework-range-last_month"[^>]*data-range="last_month"/, '上月按钮要在')
  assert.match(html, /class="wh5-piecework-range is-on" id="wh5-piecework-range-this_month"/, '服务端给 range=this_month ⇒ 本月高亮')
  const today = renderPiecework({ ...VIEW, range: 'today', start_date: '2026-10-16', end_date: '2026-10-16' })
  assert.match(today, /class="wh5-piecework-range is-on" id="wh5-piecework-range-today"/, 'range=today ⇒ 今天高亮')
  assert.ok(!/2026-09/.test(html), '前端不得自己推算上月（日期只认服务端给的 start/end）')
})

test('🔴 只读：本页没有写动作 / 结算入口', () => {
  const html = renderPiecework(VIEW)
  assert.ok(!/<form|type="submit"/.test(html), '只读页不得有表单/提交')
  assert.ok(!/结算|锁定|确认计件/.test(html), '不做结算 / 锁定 / 确认（口径第 5 条）')
})

test('身份与空态：不显示 / 不发送 worker_id；无读数时按期间如实说，不印 0 元', () => {
  const empty = renderPiecework({
    ...VIEW,
    range: 'today',
    start_date: '2026-10-16',
    end_date: '2026-10-16',
    amount_total: 0,
    qty_total: 0,
    qty_by_unit: [],
    records: [],
    lines: [],
    unpriced: { qty: 0, operations: [] },
  })
  assert.ok(empty.includes(emptyHint('today')), '空态按期间说人话（不印 ¥0.00 充当读数）')
  assert.ok(!/\bworker_id\b/.test(renderPiecework(VIEW)), '页面不得回显 / 携带 worker_id（身份只由会话解）')
})

test('读数形状校验：不是对象 / 缺 amount_total ⇒ 抛错（由装配层显式上屏，不静默当 0）', () => {
  assert.throws(() => pieceworkView(null), new RegExp(PIECEWORK_UNREADABLE))
  assert.throws(() => pieceworkView({ qty_total: 3 }), new RegExp(PIECEWORK_UNREADABLE))
})

test('formatYuan：两位小数 + 千分位；null / 缺值 ⇒ —（不印 0）', () => {
  assert.equal(formatYuan(7.2), '¥7.20')
  assert.equal(formatYuan(1234.5), '¥1,234.50')
  assert.equal(formatYuan(null), '—')
  assert.equal(formatYuan(undefined), '—')
})

// ── API 客户端 + 装配层（issue #6767 / #10162）────────────────────────────────────────────

/** 内存 localStorage 替身（与既有 worker-h5 测试同一写法）。 */
function memStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

const LOGGED_IN = { [STORAGE_KEY]: JSON.stringify({ sessionId: 'sess-1', workerName: '张三' }) }

test('🔴 API：`readPiecework` 只带期间参数，**绝不**带 worker_id / worker_name（作用域只认会话）', async () => {
  const calls = []
  const api = createApi({
    storage: memStorage(LOGGED_IN),
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, init })
      return { ok: true, status: 200, json: async () => ({ success: true, data: VIEW }) }
    },
  })

  await api.readPiecework({})
  assert.equal(calls[0].url, '/api/worker/piecework', '缺省不带参数 ⇒ 服务端按业务当前自然月')
  assert.equal(calls[0].init.headers[SESSION_HEADER], 'sess-1', '身份只在请求头上')

  await api.readPiecework({ range: 'today' })
  assert.equal(calls[1].url, '/api/worker/piecework?range=today', '期间档位只传 range')

  await api.readPiecework({ month: '2026-09' })
  assert.equal(calls[2].url, '/api/worker/piecework?month=2026-09', '旧深链 month 仍可用')

  for (const call of calls) {
    // 红证：一旦前端开始传 `worker_id`（想冒领 / 想指定看谁），本断言当场红
    assert.ok(!/worker_id|worker_name/.test(call.url), `请求里带上了身份参数（作用域必须只认会话）：${call.url}`)
  }
})

test('装配层：`?month=` / `?range=` 深链只认合法值；非法值当缺省', () => {
  assert.equal(monthFromLocation('https://x/w/piecework.html?month=2026-09'), '2026-09')
  assert.equal(monthFromLocation('https://x/w/piecework.html'), '')
  assert.equal(monthFromLocation('https://x/w/piecework.html?month=2026-9'), '')
  assert.equal(monthFromLocation('https://x/w/piecework.html?month=../etc'), '')
  assert.equal(rangeFromLocation('https://x/w/piecework.html?range=today'), 'today')
  assert.equal(rangeFromLocation('https://x/w/piecework.html?range=last_month'), 'last_month')
  assert.equal(rangeFromLocation('https://x/w/piecework.html?range=this_month'), 'this_month')
  assert.equal(rangeFromLocation('https://x/w/piecework.html?range=last_week'), '')
  assert.equal(rangeFromLocation('https://x/w/piecework.html'), '')
})

/** 假 DOM：root + 三个期间按钮的 click handler 捕获（装配层只做接线）。 */
function fakeDoc() {
  const root = { innerHTML: '' }
  const handlers = {}
  const buttons = {}
  return {
    root,
    handlers,
    getElementById: (id) => (id === 'piecework-root' ? root : null),
    querySelector: (selector) => {
      const matched = /^#(wh5-piecework-range-(?:today|this_month|last_month))$/.exec(selector)
      if (!matched) return null
      const id = matched[1]
      if (!buttons[id]) {
        buttons[id] = {
          addEventListener: (type, fn) => {
            if (type === 'click') handlers[id] = fn
          },
        }
      }
      return buttons[id]
    },
  }
}

test('装配层：期间按钮点击 ⇒ 带 range 重新读取（不自己算日期、不传身份）', async () => {
  const doc = fakeDoc()
  const calls = []
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    readPiecework: async (p) => {
      calls.push(p)
      return VIEW
    },
  }
  const app = createPieceworkApp({ doc, api, location: 'https://x/w/piecework.html?range=today' })
  await app.boot()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].range, 'today', '首屏按 URL 里的 range 读取')
  assert.match(doc.root.innerHTML, /id="wh5-piecework-range-today"[^>]*data-range="today"/, '期间按钮渲染')
  assert.ok(typeof doc.handlers['wh5-piecework-range-last_month'] === 'function', '上月按钮已接线')
  doc.handlers['wh5-piecework-range-last_month']({ preventDefault() {} })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(calls.length, 2)
  assert.equal(calls[1].range, 'last_month', '点上月 ⇒ 只带 range=last_month')
  assert.equal(calls[1].month, undefined, '切档后不再携带旧 month')
  assert.ok(!/worker_id|worker_name/.test(JSON.stringify(calls)), '期间切换也不带身份参数')
})

test('装配层：401 ⇒ 显式回落登录页（不静默重试、不按上一个人的身份读钱）', async () => {
  const doc = fakeDoc()
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三' }),
    readPiecework: async () => {
      const err = new Error('登录已失效，请重新用工号 + PIN 登录')
      err.code = 'SESSION_EXPIRED'
      throw err
    },
  }
  const app = createPieceworkApp({ doc, api })
  await app.boot()
  assert.match(doc.root.innerHTML, /id="wh5-piecework-login-required"/, '401 必须显式说清并给登录出口')
  assert.match(doc.root.innerHTML, /href="\.\/"/, '登录出口是真链接')
})
