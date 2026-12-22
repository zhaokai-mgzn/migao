// case_ids: PG-018, BM-006, DF-017, BM-086, BM-084, BM-085
//
// 工人端 H5 报工页 —— **扫码完成主闭环**（issue #4792）。
//
// 本文件是「工人页改走 `POST /api/worker/production/scan/complete`」这条改动的**唯一**机械判据，
// 且**驱动真实装配层**（`createApp` + 假 DOM + fetch 替身）：断言的是**页面实际发出的请求**
// （URL / body / 请求头），不是「api.mjs 里有没有某个方法」。
//
// 🔴 为什么必须走真实装配层：本单要治的病正是「页面调的是哪个端点」——
//   改前页面 POST `/orders/{orderId}/operations/{operationId}/report`（URL 强制带 operationId、
//   **不带 token**）⇒ 防呆④（非本部位码）/ 防呆⑤（工序必须确定）/ 一次事务 / `done_at` 全都不生效。
//   只测纯函数（reduce/renderPage）**测不出这件事**：端点写死在 `app.mjs` 的事件处理器里。
//
// 零依赖（不引 jsdom/happy-dom）：假 DOM 只实现本页真正用到的那几个 API（最少代码阶梯）。
//
// 七条硬约束（每条都有对应断言，每条都能红）：
//   ① 默认提交 **body 只带 token** ⇒ 哪道工序由**系统**定（防呆⑤；客户端不再定工序）；
//   ② 一键改（`alternatives`）才带 `operation_id` ⇒ 归属由**服务端**校验（防呆④）；
//   ③ 幂等键：**同一屏复用同一个键**（重试 = 回放，不重复计件）；成功换屏 ⇒ 换新键；
//   ④ 回执驱动一屏：`set_completed` / `next_operation` ⇒ 接着做下一道 / 本套完工（不再重复提交）；
//   ⑤ 旧码（`granularity:"order"`）⇒ 未选定前**一个写请求都不发**；选完套 + 部位后
//      **能报工**（issue #4794 收口：body 带 `set_id` + `order_item_id`，仍**不带** `operation_id`）；
//   ⑥ 未登录 ⇒ 无【开工】按钮，且硬点也**不发请求**（fail-closed）；
//   ⑦ 工序未确定（`operation == null`）⇒ 页面**不崩**且不出现报工按钮。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createApi, STORAGE_KEY } from '../src/api.mjs'
import { createApp, PENDING_REQUEST_KEY, PENDING_REWORK_REQUEST_KEY } from '../src/app.mjs'

// 本页用 `setTimeout` 做「闲置登出」定时器（15 分钟）。生产里它由 `app.destroy()` 清掉，
// 但**断言失败**的用例会在 destroy 之前抛 ⇒ 定时器留在事件循环 ⇒ `node --test` 不退出
// （红证根本跑不出来 —— 这是测试基础设施的坑，不是被测逻辑的）。测试侧把定时器一律 unref：
// 只保证进程能退，不改被测语义（`clearTimeout` 对 unref 的定时器照常有效）。
const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = (...args) => {
  const t = realSetTimeout(...args)
  t.unref?.()
  return t
}

// ============================================================ 假 DOM（只实现本页用到的 API）

/**
 * 造一个假 `document`。
 *
 * 本页真正用到的 DOM API 只有：`getElementById` / `querySelectorAll`（三个选择器）/
 * `addEventListener('visibilitychange')` / `root.innerHTML = …` / `input.value` / `el.dataset`。
 * ⇒ 不需要 jsdom（最少代码阶梯：原生特性优先，不引依赖）。
 */
function fakeDom() {
  let html = ''
  const byId = new Map()
  let all = []
  const docListeners = new Map()

  const parseAttrs = (raw) => {
    const attrs = {}
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*"([^"]*)")?/g
    let m
    while ((m = re.exec(raw))) attrs[m[1]] = m[2] ?? ''
    return attrs
  }

  const mkEl = (tag, attrs) => {
    const dataset = {}
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v
    }
    return {
      tag,
      attrs,
      dataset,
      value: '',
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn) },
      classList: { contains: (c) => (attrs.class ?? '').split(/\s+/).includes(c) },
    }
  }

  const root = {
    get innerHTML() { return html },
    set innerHTML(v) { html = v; reindex() },
  }

  function reindex() {
    byId.clear()
    all = []
    const tagRe = /<([a-zA-Z][\w-]*)((?:"[^"]*"|[^>"])*)>/g
    let m
    while ((m = tagRe.exec(html))) {
      const el = mkEl(m[1], parseAttrs(m[2]))
      all.push(el)
      if (el.attrs.id) byId.set(el.attrs.id, el)
    }
    byId.set('worker-h5-root', root)
  }

  const matches = (el, sel) => {
    const classPart = sel.match(/^\.([\w-]+)/)
    if (classPart && !el.classList.contains(classPart[1])) return false
    const attrPart = sel.match(/\[([\w-]+)\]/)
    if (attrPart && !(attrPart[1] in el.attrs)) return false
    return true
  }

  reindex() // 初始就挂上 #worker-h5-root（index.html 里那个 `<main id="worker-h5-root">`）

  const docClasses = new Set()

  return {
    get visibilityState() { return 'visible' },
    // 打印装配层会读 doc.defaultView.print / setTimeout 与 documentElement.classList
    defaultView: {},
    documentElement: {
      classList: {
        add: (c) => docClasses.add(c),
        remove: (c) => docClasses.delete(c),
        contains: (c) => docClasses.has(c),
      },
    },
    getElementById: (id) => byId.get(id),
    querySelectorAll: (sel) => all.filter((el) => matches(el, sel)),
    addEventListener(type, fn) { (docListeners.get(type) ?? docListeners.set(type, []).get(type)).push(fn) },
    removeEventListener(type, fn) {
      const l = docListeners.get(type) ?? []
      const i = l.indexOf(fn)
      if (i >= 0) l.splice(i, 1)
    },
    /**
     * 发一个 **document 级**事件（`visibilitychange` 这类）。
     *
     * 🔴 本页的接线是 `() => { void checkAlive() }` —— 处理器**立刻返回**，请求在后台飞
     * ⇒ 只 `await fn()` 会在请求落地/重渲染**之前**就返回（判据会假绿/假红）。
     * 这里把微任务排空到位（等元素/等请求，不定长 sleep）。
     */
    async fireDoc(type) {
      for (const fn of docListeners.get(type) ?? []) await fn()
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))
    },
    /** 点某个元素（跑它当前挂着的处理器；处理器是 async ⇒ 必须 await）。 */
    async fire(id, type = 'click') {
      const el = byId.get(id)
      if (!el) throw new Error(`元素 #${id} 不在当前屏上（渲染里没出现它）`)
      for (const fn of el.listeners[type] ?? []) await fn()
    },
    get html() { return html },
  }
}

// ============================================================ 替身：storage / fetch

function memStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

const SESSION = { sessionId: 'sess-1', workerId: 'w-1', workerNo: 'A017', workerName: '张三', idleMinutes: 15 }

/** 路由式 fetch 替身：按 URL 子串命中，记录每一次调用（URL / method / body / 请求头）。 */
function routeFetch(routes) {
  const calls = []
  const fn = async (url, init = {}) => {
    const call = { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null, headers: init.headers ?? {} }
    calls.push(call)
    const key = Object.keys(routes).find((k) => url.includes(k))
    const r = (key ? routes[key] : { status: 500, body: { success: false, error: { message: `未路由：${url}` } } })
    const resp = typeof r === 'function' ? r(call) : r
    return { ok: resp.status >= 200 && resp.status < 300, status: resp.status, json: async () => resp.body }
  }
  fn.calls = calls
  return fn
}

// ============================================================ 服务端形状（逐字照 ProductionScanService / ProductionScanCompleteService）

/** 新码（套 × 部位）：本部位只剩布帘「定型」这一道待做。 */
const CLOTH_VIEW = {
  granularity: 'set_position',
  order_id: 'o-1',
  processing_order_no: 'JG20260920001',
  set_no: 14,
  set_index: 13,
  position: { order_item_id: 'oi-cloth', position_kind: '布帘', position_name: '布帘' },
  operation: {
    operation_id: 'op-cloth', logical_name: '定型', position: '布帘', unit: '米', qty: 11,
    unit_price: 3.5, status: 'pending', determined_by: 'only', rerouted: false,
  },
  // 唯一待做 ⇒ operation 一定有值，没有候选（issue #9851）
  alternatives: [],
  set_progress: { total: 3, done: 1, percent: 33 },
  // 本套工序明细（issue #4967 交付物 2；逐字照 ProductionScanService#setOverview 的形状）
  set_overview: {
    set_no: 14,
    set_index: 13,
    positions: [
      {
        order_item_id: 'oi-cloth',
        position_kind: '布帘',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-cloth', logical_name: '定型', position: '布帘', qty: 11, unit: '米', unit_price: 3.5, status: 'pending', done_qty: 0, workers: [] },
          { operation_id: 'op-cloth-3', logical_name: '打卷', position: '布帘', qty: 1, unit: '套', unit_price: null, status: 'pending', done_qty: 0, workers: [] },
        ],
      },
      {
        order_item_id: 'oi-gauze',
        position_kind: '纱帘',
        position_name: '纱帘',
        operations: [
          { operation_id: 'op-gauze', logical_name: '定型', position: '纱帘', qty: 4, unit: '米', unit_price: 2, status: 'done', done_qty: 4, workers: ['李四'], reported_at: '2026-12-20T14:20:00+08:00' },
        ],
      },
    ],
  },
  completed: false,
  completed_at: null,
  needs_selection: [],
}

/** 未绑定 + 多道待做（issue #9851）：operation=null，alternatives 是**全部**待做候选。 */
const MULTI_VIEW = {
  ...CLOTH_VIEW,
  operation: null,
  alternatives: [
    { operation_id: 'op-cloth', logical_name: '定型', position: '布帘', qty: 11, unit: '米' },
    { operation_id: 'op-cloth-2', logical_name: '打卷', position: '布帘', qty: 11, unit: '米' },
  ],
}

/** 工人显式选定之后的解析结果（`determined_by:"picked"`）；alternatives 是剩余候选。 */
const PICKED_VIEW = {
  ...CLOTH_VIEW,
  operation: { ...CLOTH_VIEW.operation, operation_id: 'op-cloth-2', logical_name: '打卷', determined_by: 'picked' },
  alternatives: [
    { operation_id: 'op-cloth', logical_name: '定型', position: '布帘', qty: 11, unit: '米' },
  ],
}

/** 旧码降级形态（逐字照 `ProductionScanService.degradedView`）。 */
const DEGRADED_VIEW = {
  granularity: 'order',
  order_id: 'o-1',
  processing_order_no: 'JG20260920001',
  set_no: null,
  set_index: null,
  position: null,
  operation: null,
  alternatives: [],
  set_progress: null,
  completed: null,
  completed_at: null,
  needs_selection: ['set', 'position'],
  selections: [
    { set_id: 'set-1', set_no: 1, set_index: 0, positions: [{ order_item_id: 'oi-1', position_name: '布帘' }] },
    { set_id: 'set-2', set_no: 2, set_index: 1, positions: [{ order_item_id: 'oi-2', position_name: '纱帘' }] },
  ],
}

/** 旧码 + 工人选了（第 2 套 · 纱帘）⇒ 服务端**重新解析**出的部位级视图（逐字照 `setPositionView`）。 */
const LEGACY_RESOLVED_VIEW = {
  ...CLOTH_VIEW,
  set_no: 2,
  set_index: 1,
  position: { order_item_id: 'oi-2', position_kind: '纱帘', position_name: '纱帘' },
  operation: { ...CLOTH_VIEW.operation, operation_id: 'op-gauze', logical_name: '定型' },
  alternatives: [],
  needs_selection: [],
}

/** 回执（逐字照 `applyReport` 的键 + 切片② 追加的键）。 */
const receipt = (over = {}) => ({
  status: 200,
  body: {
    success: true,
    data: {
      operation_id: 'op-cloth', done_qty: 11, status: 'done', order_completed: false,
      worker_id: 'w-1', worker_name: '张三', identity_source: 'server_session',
      set_no: 14, position: { order_item_id: 'oi-cloth', position_name: '布帘' }, rerouted: false,
      set_progress: { total: 3, done: 2, percent: 66 }, set_completed: false,
      next_operation: { operation_id: 'op-cloth-2', logical_name: '打卷', position: '布帘', qty: 11, unit: '米' },
      next_alternatives: [],
      ...over,
    },
  },
})

const resolveOk = (data) => ({ status: 200, body: { success: true, data } })

// ============================================================ 装配一个已登录的页面

/**
 * 装配一个已登录的页面。
 *
 * `storage` 可注入 ⇒ 能让「同一台设备上的两次页面装载」共享同一份 localStorage
 * （= 工人刷新页面：**新页面实例、`state` 全丢**，只有 storage 活下来）—— ⑧ 的判据靠它。
 */
function bootPage({ doc, f, loggedIn = true, storage = memStorage(loggedIn ? { [STORAGE_KEY]: JSON.stringify(SESSION) } : {}) }) {
  const api = createApi({ fetchImpl: f, storage, baseUrl: '' })
  // 本机能力（**第三轴**，issue #8609）：本文件判的是**报工与标签打印**（数据面），
  // 所以把本机固定成"能力都在"的设备（裁高机链路 + 标签机）；缺省 fail-closed 的行为
  // 由 `frontend/bmini-app/report-h5/tests/worker-h5-8609-capabilities.test.mjs` 单独钉住。
  const terminal = {
    capabilities: { 'scan.hid': true, 'scan.camera': false, 'cut.link': 'serial:COM3', 'print.label': 'ble', 'update.channel': 'apk' },
  }
  const app = createApp({ doc, api, location: 'https://app.migaozn.com/w/', storage, terminal })
  // issue #7845：页面里的手输短码框已撤 ⇒ 单测走装配层暴露的 `app.scan(code)`（与扫码落地 `?t=` 同一条 doScan）。
  doc.app = app
  app.dispatch({ type: 'worker', worker: loggedIn ? { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } : null })
  return app
}

// 扫一次码（程序化入口，issue #7845：手输框已撤；与 URL 落地 `?t=` 完全同一条 `doScan`）。
async function scan(doc, code) {
  await doc.app.scan(code)
}

/** 点一个**没有 id** 的元素（部位/一键改这类按钮只有 data-*）。 */
async function fireEl(el) {
  assert.ok(el, '要点的元素不在当前屏上')
  for (const fn of el.listeners.click ?? []) await fn()
}

/**
 * 等某个条件成立（**等元素/等请求，不定长 sleep**）。
 *
 * 一键改的接线是 `() => { void doScan(...) }`（app.mjs）—— 处理器立刻返回，解析请求在后台飞，
 * 所以点完必须等它落地才能断言（定长 sleep 在慢机器上会假红，在快机器上白等）。
 */
async function waitFor(pred, label) {
  for (let i = 0; i < 50; i += 1) {
    if (pred()) return
    await new Promise((r) => setImmediate(r))
  }
  throw new Error(`等「${label}」超时`)
}

// ============================================================ ① 主路径：走 scan/complete，body 只带 token

test('🔴 ① 扫新码 ⇒ 点【开工】⇒ POST /api/worker/production/scan/complete，body **只带 token**（工序由系统定 = 防呆⑤）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  // 一屏就绪：显示码给出的套号/部位/工序 + 【开工】（issue #4967 改判后的按钮文案）
  assert.match(doc.html, /第\s*14\s*套/)
  assert.match(doc.html, /布帘/)
  assert.match(doc.html, /定型/)

  await doc.fire('wh5-report')

  const posts = f.calls.filter((c) => c.method === 'POST')
  assert.equal(posts.length, 1, '点一次【开工】只能发**一个**写请求')
  assert.match(posts[0].url, /\/api\/worker\/production\/scan\/complete$/)
  // 🔴 本单的核心：URL 里**没有** orderId/operationId（改前 `/orders/{orderId}/operations/{operationId}/report` 有）
  assert.ok(!posts[0].url.includes('/report'), '工人页不得再走 /report（那条路径不带 token）')
  // 🔴 默认 body **只带 token**：工序由**服务端**确定（防呆⑤），数量由服务端取「剩余应做」
  assert.deepEqual(posts[0].body, { token: 'tok-cloth' })
  assert.equal(posts[0].headers['X-Worker-Session-Id'], 'sess-1')
  assert.ok(posts[0].headers['X-Client-Request-Id'], '写请求必须带幂等键')
  app.destroy()
})

test('① 登录态是计件归属的唯一根：写请求 body **不含** worker_id / worker_name / unit_price / factor', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  const body = f.calls.find((c) => c.method === 'POST').body
  for (const forbidden of ['worker_id', 'worker_name', 'unit_price', 'factor', 'set_id', 'order_item_id']) {
    assert.ok(!(forbidden in body), `写请求 body 不得携带 ${forbidden}`)
  }
  app.destroy()
})

// ============================================================ ② 一键改：才带 operation_id（归属由服务端校验）

test('🔴 ② 多道待做显式选一道（alternatives）⇒ 才带 operation_id（防呆④ 的归属校验在**服务端**，不在前端）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': (call) =>
      call.url.includes('operation_id=op-cloth-2') ? resolveOk(PICKED_VIEW) : resolveOk(MULTI_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  // 多道待做 ⇒ 系统不猜；工人显式点打卷（一键改）
  const pick = doc.querySelectorAll('.wh5-op-choice[data-operation-id]')
    .find((el) => el.dataset.operationId === 'op-cloth-2')
  await fireEl(pick)
  // 接线是 `void doScan(...)` ⇒ 等**新的一屏**落地（等元素，不定长 sleep）。
  // ⚠️ 判据必须是「打卷 · 布帘」这种**只在新的主屏上**才有的串：候选 chip 里
  // 本来就有「打卷」（逻辑名）⇒ 拿它当判据会立刻通过（假绿）。
  await waitFor(() => doc.html.includes('打卷 · 布帘'), '一键改后的一屏')
  assert.equal(f.calls.filter((c) => c.method === 'GET').length, 2, '一键改 = 再解析一次（GET /scan?operation_id=…）')

  await doc.fire('wh5-report')
  const posts = f.calls.filter((c) => c.method === 'POST')
  assert.equal(posts.length, 1)
  // 显式指定 ⇒ 带 operation_id；服务端会校验它属不属于本次扫码的部位（不属于 ⇒ 422，零写入）
  assert.deepEqual(posts[0].body, { token: 'tok-cloth', operation_id: 'op-cloth-2' })
  app.destroy()
})

test('🔴 ②-c 未绑定 + 多道待做 ⇒ **不自动报工**、不出报工按钮、屏上出选择器列全部候选（issue #9851）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(MULTI_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  // 给后台微任务一个机会（若真发了自动报工就是 bug）
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))

  assert.deepEqual(f.calls.filter((c) => c.method === 'POST'), [],
    '多道待做未选定 ⇒ 系统不得按顺序猜一道自动记账（猜错 = 计件记到别人头上）')
  assert.ok(!/id="wh5-report"/.test(doc.html), '工序未确定 ⇒ 不得出现报工按钮（防呆⑤）')
  assert.match(doc.html, /id="wh5-op-picker"/, '多道待做 ⇒ 屏上要出选择器让工人选一道')
  assert.match(doc.html, /本件还有几道待做：点哪道就领哪道/, '未绑定工人的选择器文案')
  assert.match(doc.html, /data-operation-id="op-cloth"[^>]*>定型</)
  assert.match(doc.html, /data-operation-id="op-cloth-2"[^>]*>打卷</)
  assert.ok(!/id="wh5-no-operation"/.test(doc.html), '有候选可选的屏上不得说「没有待做工序」')
  assert.equal(doc.html.includes('id="wh5-worker-operation"'), false, '未绑定 ⇒ 不出「你的工序」一行')
  app.destroy()
})

test('🔴 ②-b 点**当前已选中**那道工序 ⇒ 一个请求都不发（选择器不是"再查一次"的开关）', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(PICKED_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  const gets = () => f.calls.filter((c) => c.method === 'GET').length
  const before = gets()

  const on = doc.querySelectorAll('.wh5-op-choice[data-operation-id]').find((el) => el.classList.contains('is-on'))
  assert.ok(on, '当前选中那道必须在选择器里（带 is-on）')
  await fireEl(on)
  assert.equal(gets(), before, '点已选中的那道 ⇒ 不重发解析请求（也不该换屏）')
  assert.match(doc.html, /id="wh5-op-picker"/, '选择器照旧在屏上')
  app.destroy()
})

// ============================================================ ③ 幂等键

test('🔴 ③-a 报返工断网后重试：同输入复用同一个请求键（issue #10315）', async () => {
  const doc = fakeDom()
  let reworkAttempts = 0
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk({ ...CLOTH_VIEW, rework_records: [] }),
    '/api/worker/production/rework': () => {
      reworkAttempts += 1
      if (reworkAttempts === 1) throw new Error('网络断开')
      return { status: 200, body: { success: true, data: { rework_no: 'RG1', operation_name: '定型', qty: 1, done_qty: 0, status: 'draft', order_completed: false } } }
    },
  })
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })
  const app = bootPage({ doc, f, storage })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-rework-action')
  doc.getElementById('wh5-rework-reason').value = '布面污渍'
  await doc.fire('wh5-rework-submit')
  await waitFor(() => f.calls.filter((c) => c.url.includes('/rework')).length === 1, '第一次返工请求')
  await waitFor(() => doc.getElementById('wh5-rework-form-error'), '返工失败提示')
  const firstKey = f.calls.find((c) => c.url.includes('/rework')).headers['X-Client-Request-Id']
  assert.ok(firstKey, '返工写请求必须带幂等键')

  doc.getElementById('wh5-rework-reason').value = '布面污渍'
  await doc.fire('wh5-rework-submit')
  await waitFor(() => f.calls.filter((c) => c.url.includes('/rework')).length === 2, '第二次返工请求')
  const secondKey = f.calls.filter((c) => c.url.includes('/rework'))[1].headers['X-Client-Request-Id']
  assert.equal(secondKey, firstKey, '断网后同一原因重试必须复用同一个键')
  await waitFor(() => storage.getItem(PENDING_REWORK_REQUEST_KEY) === null, '成功后清掉返工 pending')
  app.destroy()
})

test('🔴 ③ 幂等：同一屏重试**复用同一个** X-Client-Request-Id（重试=回放，绝不重复计件）', async () => {
  const doc = fakeDom()
  let attempt = 0
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': () => {
      attempt += 1
      // 第一次：服务端 500（网络/后端抖动）⇒ 工人再点一次
      return attempt === 1 ? { status: 500, body: { success: false, error: { message: '服务端开小差' } } } : receipt()
    },
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  await doc.fire('wh5-report')
  await doc.fire('wh5-report')

  const posts = f.calls.filter((c) => c.method === 'POST')
  assert.equal(posts.length, 2, '两次点击 = 两次请求（页面不静默重试）')
  assert.equal(posts[0].headers['X-Client-Request-Id'], posts[1].headers['X-Client-Request-Id'],
    '🔴 同一屏重试必须复用同一个幂等键 —— 每次点击新造一个键 = 一次重试就是第二笔报工（静默重复计件）')
  app.destroy()
})

test('③ 成功后屏换成下一道 ⇒ 下一次提交是**新**幂等键（同一次扫码只算一次，下一道是新的一笔）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')
  await doc.fire('wh5-report')

  const posts = f.calls.filter((c) => c.method === 'POST')
  assert.equal(posts.length, 2)
  assert.notEqual(posts[0].headers['X-Client-Request-Id'], posts[1].headers['X-Client-Request-Id'],
    '下一道是新的一笔 ⇒ 必须是新键（否则第二道会被回放成「已报过」）')
  app.destroy()
})

test('🔴 ③ 回放（replayed:true）⇒ 页面如实告诉工人「没有新增计件」，不谎报一笔新报工', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt({ replayed: true }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  assert.match(doc.html, /没有新增计件/, 'replayed ⇒ 必须显式告知（否则工人以为报了两次）')
  app.destroy()
})

// ============================================================ ④ 回执驱动一屏

test('🔴 ④ 回执 `next_operation` ⇒ 屏上换成下一道（工人接着做，不必重扫）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  assert.match(doc.html, /打卷/, '回执里的「下一道」必须上屏')
  assert.match(doc.html, /id="wh5-report"/, '还有下一道 ⇒ 仍可报工')
  app.destroy()
})

test('🔴 ④-b 回执 `next_alternatives` 多道待报 ⇒ 屏上出选择器让工人选，不假装已定下一道（issue #9851）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt({
      set_completed: false,
      next_operation: null,
      next_alternatives: [
        { operation_id: 'op-cloth', logical_name: '定型', position: '布帘', qty: 11, unit: '米' },
        { operation_id: 'op-cloth-2', logical_name: '打卷', position: '布帘', qty: 11, unit: '米' },
      ],
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  assert.match(doc.html, /已报工 · 请在屏上选接下来要报的工序/, '多道待报 ⇒ 文案必须让工人显式选，不得编「下一道」')
  assert.match(doc.html, /id="wh5-op-picker"/, '回执后的多道候选必须上屏可选')
  assert.match(doc.html, /本件还有几道待做：点哪道就领哪道/, '未绑定工人的选择器文案')
  assert.match(doc.html, /data-operation-id="op-cloth"[^>]*>定型</)
  assert.match(doc.html, /data-operation-id="op-cloth-2"[^>]*>打卷</)
  assert.ok(!/id="wh5-report"/.test(doc.html), '还没选工序 ⇒ 不得出现报工按钮')
  assert.ok(!/待报工序：/.test(doc.html), '多道待报时不得谎报某一道是「待报工序」')
  app.destroy()
})

test('🔴 ④ 回执 `set_completed:true` ⇒ 显示本套工序都已报工，且【开工】按钮消失（不再重复提交）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt({ set_completed: true, next_operation: null }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  assert.match(doc.html, /本套工序都已报工/, '本套没有待领工序 ⇒ 必须显式告知')
  assert.ok(!/id="wh5-report"/.test(doc.html), '本套工序都已报工 ⇒ 不得再出现开工按钮')
  app.destroy()
})

// ============================================================ ⑤ 旧码：选完套 + 部位 ⇒ 能报工（issue #4794）

test('🔴 ⑤ 旧码：未选定前**一个写请求都不发**（不硬塞 set_id/order_item_id、不退回客户端定工序的 /report）', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(DEGRADED_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'JG20260920001')

  assert.match(doc.html, /选套/, '旧码仍必须让工人显式选套')
  assert.ok(!/id="wh5-report"/.test(doc.html), '旧码未选定 ⇒ 不得出现报工按钮')
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 0, '未选定 ⇒ 一个写请求都不许发')
  app.destroy()
})

test('🔴 ⑤ 旧码端到端：扫码 ⇒ 选套 ⇒ 选部位 ⇒ **报工成功**（一次事务；改前停在这一屏，无路可走）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    // 旧码：无选择的解析 ⇒ 降级形态；带（套 + 部位）的解析 ⇒ 部位级视图（服务端推断工序）
    '/api/worker/production/scan?': (call) =>
      call.url.includes('set_id=set-2') && call.url.includes('order_item_id=oi-2')
        ? resolveOk(LEGACY_RESOLVED_VIEW)
        : resolveOk(DEGRADED_VIEW),
    '/api/worker/production/scan/complete': receipt({
      set_no: 2, position: { order_item_id: 'oi-2', position_name: '纱帘' },
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'JG20260920001')

  // 两跳都是工人显式动作：选套 ⇒ 出现该套的部位；选部位 ⇒ 重新解析 ⇒ 可报工
  await fireEl(doc.querySelectorAll('[data-set-id]')[1])
  await fireEl(doc.querySelectorAll('[data-order-item-id]')[0])
  await waitFor(() => doc.html.includes('id="wh5-report"'), '旧码选完套 + 部位后的报工按钮')

  const gets = f.calls.filter((c) => c.method === 'GET')
  assert.equal(gets.length, 2, '选完部位必须**再解析一次**（服务端按 (码, 套, 部位) 推断工序）')
  assert.match(gets[1].url, /[?&]set_id=set-2(&|$)/, '重新解析必须把 set_id 交给服务端（前端不猜套）')
  assert.match(gets[1].url, /[?&]order_item_id=oi-2(&|$)/, '重新解析必须把 order_item_id 交给服务端')

  await doc.fire('wh5-report')

  const posts = f.calls.filter((c) => c.method === 'POST')
  assert.equal(posts.length, 1, '点一次【开工】= 一个写请求（一次事务由服务端保证）')
  assert.match(posts[0].url, /\/api\/worker\/production\/scan\/complete$/)
  assert.ok(!posts[0].url.includes('/report'), '不得退回客户端定工序的 /report')
  // 🔴 旧码收口：body 带（套 + 部位）⇒ 服务端重解析**同一部位**；
  // **不带** operation_id ⇒ 工序仍由**服务端**确定（防呆⑤ 在旧码路径同样成立）
  assert.deepEqual(posts[0].body, { token: 'JG20260920001', set_id: 'set-2', order_item_id: 'oi-2' })
  assert.ok(!('operation_id' in posts[0].body), '旧码默认路径不得由客户端定工序（防呆⑤）')
  assert.ok(!('worker_id' in posts[0].body), '身份仍只来自 X-Worker-Session-Id')
  assert.match(doc.html, /已报工/, '报工成功必须给回执文案（#4967 语义 +#6868 统一口径后）')
  app.destroy()
})

// ============================================================ ⑥ 未登录：fail-closed

test('🔴 ⑥ 未登录 ⇒ 无【开工】按钮；即使硬点也不发任何请求（不降级 body 口径）', async () => {
  const doc = fakeDom()
  const f = routeFetch({})
  const app = bootPage({ doc, f, loggedIn: false })

  assert.ok(!/id="wh5-report"/.test(doc.html), '未登录不得出现报工按钮')
  // 页面根本没有该元素 ⇒ 「点它」这件事不可能发生（fail-closed 的第一道闸）
  await assert.rejects(() => doc.fire('wh5-report'), /不在当前屏上/)
  assert.equal(f.calls.length, 0, '未登录 ⇒ 一个请求都不发')
  app.destroy()
})

test('🔴 ⑥ 未登录 + 已有解析结果 ⇒ completeByScan 仍被拒且**一个请求都不发**（页面闸不是唯一闸）', async () => {
  const f = routeFetch({})
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: '' })
  await assert.rejects(() => api.completeByScan({ token: 'tok-cloth' }), /登录/)
  assert.equal(f.calls.length, 0)
})

// ============================================================ ⑦ 工序未确定：不崩、不可报工

test('🔴 ⑦ 工序未确定（operation == null 且未完工）⇒ 页面不崩且不出现报工按钮', () => {
  const doc = fakeDom()
  const f = routeFetch({})
  const app = bootPage({ doc, f })
  app.dispatch({
    type: 'resolved',
    view: { ...CLOTH_VIEW, operation: null, alternatives: [], completed: false, needs_selection: [] },
  })
  assert.ok(!/id="wh5-report"/.test(doc.html), '工序未确定不得出现报工按钮（防呆⑤）')
  // issue #7845：底部「重扫」按钮已按用户口径撤下 ⇒ 判据换成「屏上把为什么不能报说清了」（不是死屏）
  assert.match(doc.html, /id="wh5-no-operation"/, '页面必须仍可用并把原因说清（改前这里 TypeError：mainView 直接读 operation.unit_price）')
  assert.match(doc.html, /这道工序还没确定，先找车间主管确认由谁做（现在不会记账）/, '无候选且未绑定 ⇒ 如实说明工序未确定（不得记账）')
  app.destroy()
})

test('🔴 ⑦ 扫到「本套工序都已报工」的新码（completed=true, operation=null）⇒ 不崩 + 显式告知', () => {
  const doc = fakeDom()
  const f = routeFetch({})
  const app = bootPage({ doc, f })
  app.dispatch({
    type: 'resolved',
    view: { ...CLOTH_VIEW, operation: null, alternatives: [], completed: true, needs_selection: [] },
  })
  assert.match(doc.html, /本套工序都已报工/)
  assert.ok(!/id="wh5-report"/.test(doc.html))
  app.destroy()
})

// ============================================================ ⑨ 按套展示工序细节（issue #4967 交付物 2）

/**
 * 判据（每条都能红）：
 *   ① 扫码后屏上出现**本套工序明细**（本套 → 部位 → 工序：逻辑名 / 应做数量+单位 / 单价 / 状态 / 已报数量）；
 *   ② 已完成的那道**也在**（工人要看到「这一套还有哪几道没做」⇒ 不能只列待做）；
 *   ③ `unit_price` 为 `null` ⇒ 显式「未定价」（≠ 0 元，V90 / #4696）；
 *   ④ 🔴 **缺值不渲染**：`set_overview` 缺失 / `positions` 为空 ⇒ 整块不出现
 *      （绝不渲染「undefined 米 / ¥NaN」这种假数据）。
 */
test('🔴 ⑨ 扫码后按套展示工序细节：本套各部位的工序明细（逻辑名/应做+单位/状态/已报/报工人）', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(CLOTH_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  assert.match(doc.html, /id="wh5-set-overview"/, '扫码后必须出现本套工序明细块')
  // 本套两个部位
  assert.match(doc.html, /布帘/)
  assert.match(doc.html, /纱帘/)
  // 待做的那道：逻辑名 + 应做数量+单位 + 状态 + 已报数量
  assert.match(doc.html, /定型/)
  assert.match(doc.html, /应做\s*11\.00\s*米/)
  assert.match(doc.html, /待报工/)
  assert.match(doc.html, /已报\s*0\.00\s*米/)
  // ② 已完成的那道**也在**（不是只列待做），且状态是「已报工」
  assert.match(doc.html, /已报\s*4\.00\s*米/, '已完成的那道必须也在清单里（工人要看「还有哪几道没做」）')
  assert.match(doc.html, /已报工/)
  // ③ 报工人（issue #10070）：只显示服务端给的 workers，没报工的工序不渲染该行
  assert.match(doc.html, /报工人：李四/, '已报工的那道必须显示是谁报的工')
  assert.equal((doc.html.match(/报工人：/g) ?? []).length, 1, '没有 workers 的工序不得渲染空「报工人」行')
  // ⑤ 报工时间（issue #10247）：最近一次正常报工的 reported_at ⇒ YYYY-MM-DD HH:mm；缺值不渲染
  assert.match(doc.html, /报工时间：2026-12-20 14:20/, '已报工的那道必须显示报工时间')
  assert.equal((doc.html.match(/报工时间：/g) ?? []).length, 1, '没有报工时间的工序不得渲染空行')
  // ④ 不展示计件单价（issue #10070）：有价 / 未定价都不渲染
  assert.ok(!/元\//.test(doc.html), '本套工序不得渲染计件单价')
  assert.ok(!/未定价/.test(doc.html), '也不得渲染「未定价」占位')
  app.destroy()
})

test('🔴 ⑨-b 报工页不展示计件单价：unit_price 为 null 的工序也不写「未定价」（issue #10070）', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(CLOTH_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  assert.ok(!/未定价/.test(doc.html), '工人报工页不得出现单价/未定价信息')
  assert.ok(!/0\.00\s*元\/套/.test(doc.html), '未定价不得被渲染成 0 元')
  app.destroy()
})

test('🔴 ⑨-e 报工人缺值 / 空数组 / 纯空白 ⇒ 不渲染「报工人」行（不摆空占位）', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(CLOTH_VIEW) })
  const app = bootPage({ doc, f })
  app.dispatch({
    type: 'resolved',
    view: {
      ...CLOTH_VIEW,
      set_overview: {
        set_no: 14,
        positions: [{
          order_item_id: 'oi-cloth',
          position_name: '布帘',
          operations: [
            { operation_id: 'op-a', logical_name: '定型', qty: 1, unit: '米', status: 'done', done_qty: 1 },
            { operation_id: 'op-b', logical_name: '打卷', qty: 1, unit: '套', status: 'done', done_qty: 1, workers: [] },
            { operation_id: 'op-c', logical_name: '装袋', qty: 1, unit: '套', status: 'done', done_qty: 1, workers: [' ', ''] },
          ],
        }],
      },
    },
  })
  assert.ok(!/报工人/.test(doc.html), '没有有效报工人 ⇒ 整行不渲染')
  assert.ok(!/undefined|NaN/.test(doc.html), '缺值不得渲染成 undefined / NaN')
  app.destroy()
})

test('🔴 ⑨-c 缺值不渲染：set_overview 缺失 / positions 为空 ⇒ 明细块一个字节都不出现', () => {
  const doc = fakeDom()
  const f = routeFetch({})
  const app = bootPage({ doc, f })

  // ① 整个键缺失（= 改前形态）
  const { set_overview: _drop, ...withoutOverview } = CLOTH_VIEW
  app.dispatch({ type: 'resolved', view: { ...withoutOverview, needs_selection: [] } })
  assert.ok(!/id="wh5-set-overview"/.test(doc.html), 'set_overview 缺失 ⇒ 不得渲染明细块')
  assert.ok(!/undefined/.test(doc.html), '缺值不得渲染成 undefined')

  // ② 键在但清单为空
  app.dispatch({ type: 'resolved', view: { ...CLOTH_VIEW, set_overview: { set_no: 14, positions: [] } } })
  assert.ok(!/id="wh5-set-overview"/.test(doc.html), 'positions 为空 ⇒ 不得渲染空壳明细块')

  // ③ 部位在但工序为空 / 工序缺 operation_id
  app.dispatch({
    type: 'resolved',
    view: { ...CLOTH_VIEW, set_overview: { set_no: 14, positions: [{ position_name: '布帘', operations: [] }] } },
  })
  assert.ok(!/id="wh5-set-overview"/.test(doc.html), '工序为空 ⇒ 不得渲染空壳明细块')
  assert.ok(!/NaN/.test(doc.html), '缺值不得渲染成 NaN')
  app.destroy()
})

test('🔴 ⑨-d 领活回执也带本套明细（工人不必再请求一次就看得到「还有哪几道没做」）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt({ set_overview: CLOTH_VIEW.set_overview }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  assert.match(doc.html, /id="wh5-set-overview"/, '领活成功后本套明细必须仍在屏上（回执也带它）')
  app.destroy()
})

// ============================================================ ⑩ 部位级备注（issue #5685）

/**
 * 判据（每条都能红 —— 红证：删掉 `overviewView` 里 `${positionRemark(p)}` 那一行 ⇒ ⑩ 三红）：
 *   ① 有备注 ⇒ 在**该部位自己**的标题下渲染「部位备注：<原文>」（工人手机上一眼看得到「这个数字怎么来的」）；
 *   ② 🔴 **缺值不渲染**：`null` / 缺键 / 空串 / 纯空白 ⇒ 「部位备注」四个字**一个字节都不出现**
 *      （绝不渲染「部位备注：undefined / null」这种假数据，也不留空行）；
 *   ③ 长备注不破版：**全文**进 DOM（不截断成省略号）+ 样式允许折行、无 nowrap/ellipsis/line-clamp。
 *
 * 为什么钉在**装配层**（真实页面渲染）而不是只测纯函数：备注是**部位级**的键
 * （`set_overview.positions[].remark`）—— 落到别的位置（或落到全屏唯一的那行）就是给错人看，
 * 工人照着别人的公式下料。故判据取「该部位标题 → 备注」的**相邻**关系。
 */
const REMARK_VIEW = {
  ...CLOTH_VIEW,
  set_overview: {
    ...CLOTH_VIEW.set_overview,
    positions: [
      { ...CLOTH_VIEW.set_overview.positions[0], remark: '公式--48个折' },
      { ...CLOTH_VIEW.set_overview.positions[1], remark: null },
    ],
  },
}

test('🔴 ⑩ 部位级备注（issue #5685）：渲染在**该部位**标题下，形如「部位备注：公式--48个折」', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(REMARK_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  // ① 逐字上屏，且**紧跟它自己那个部位**的标题（不是别的部位、也不是全屏随便一处）
  assert.match(
    doc.html,
    /wh5-ov-pos-name">布帘<\/div>\s*<p class="wh5-ov-remark">部位备注：公式--48个折<\/p>/,
    '备注必须紧跟**它自己那个部位**的标题',
  )
  // ② 纱帘的 remark 是 null ⇒ 不得多出一行「部位备注」（全屏恰好一次）
  assert.equal(doc.html.split('部位备注').length - 1, 1, 'remark 为 null 的部位不得渲染「部位备注」行')
  assert.match(doc.html, /纱帘/, '部位本身照常在（缺备注不影响既有渲染）')

  // ③ 商家自由文本一律转义（备注进 innerHTML ⇒ 不转义就是注入面）
  app.dispatch({
    type: 'resolved',
    view: {
      ...CLOTH_VIEW,
      needs_selection: [],
      set_overview: {
        ...CLOTH_VIEW.set_overview,
        positions: [{ ...CLOTH_VIEW.set_overview.positions[0], remark: '<b>粗</b> & "引号"' }],
      },
    },
  })
  assert.match(doc.html, /部位备注：&lt;b&gt;粗&lt;\/b&gt; &amp; &quot;引号&quot;/, '备注必须转义后渲染')
  assert.ok(!/<b>粗<\/b>/.test(doc.html), '备注里的标签不得当成 HTML 渲染')
  app.destroy()
})

test('🔴 ⑩-b 缺值不渲染：remark 为 null / undefined / 缺键 / 空串 / 纯空白 ⇒ 「部位备注」一个字节都不出现', () => {
  const doc = fakeDom()
  const app = bootPage({ doc, f: routeFetch({}) })
  const cloth = CLOTH_VIEW.set_overview.positions[0]
  const { remark: _drop, ...withoutKey } = cloth
  for (const p of [
    { ...cloth, remark: null },
    { ...cloth, remark: undefined },
    withoutKey,
    { ...cloth, remark: '' },
    { ...cloth, remark: '   ' },
  ]) {
    app.dispatch({
      type: 'resolved',
      view: { ...CLOTH_VIEW, needs_selection: [], set_overview: { ...CLOTH_VIEW.set_overview, positions: [p] } },
    })
    assert.ok(!/部位备注/.test(doc.html), `remark=${JSON.stringify(p.remark)} ⇒ 不得渲染「部位备注」行（缺值不造值）`)
    assert.ok(!/undefined/.test(doc.html), '缺值不得渲染成 undefined')
    assert.ok(!/null/.test(doc.html), '缺值不得渲染成 null')
  }
  app.destroy()
})

test('🔴 ⑩-c 长备注窄屏不破版：全文进 DOM（不截断成省略号）+ 样式可折行、无 nowrap/ellipsis/line-clamp', async () => {
  const doc = fakeDom()
  // 真实形态：中文说明 + 一长串**无空格**的编号（窄屏最容易溢出/被截断的那种）
  const LONG = '公式--48个折：用料=窗宽2.8×2倍褶÷门幅1.5=3.73米，取整4米，再按48个折均分（编号ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz）'
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk({
      ...CLOTH_VIEW,
      set_overview: {
        ...CLOTH_VIEW.set_overview,
        positions: [{ ...CLOTH_VIEW.set_overview.positions[0], remark: LONG }],
      },
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  assert.ok(doc.html.includes(LONG), '长备注必须**全文**进 DOM（截断即工人看不到完整依据）')
  assert.equal(doc.html.split(LONG).length - 1, 1, '长备注不得被拆成多段/重复渲染')
  assert.ok(!/部位备注：[^<]*…/.test(doc.html), '不得把长备注截断成省略号')

  // 样式面（真正的破版源头在 CSS）：必须能折行/断词，且不得用 nowrap / 省略号 / 行数钳制掩盖
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const block = css.match(/\.wh5-ov-remark\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(block, '.wh5-ov-remark 必须有样式声明（无样式 ⇒ 长串会溢出窄屏）')
  assert.match(block, /overflow-wrap:\s*anywhere|word-break:\s*break-word/, '长备注必须能换行/断词')
  assert.ok(!/nowrap|ellipsis|line-clamp/.test(block), '不得用 nowrap / 省略号 / 行数钳制掩盖长备注')
  app.destroy()
})

// ============================================================ ⑪ 精裁输出清单（issue #5693）

/**
 * 判据（每条都能红 —— 红证：删掉 `render.mjs` 的 `${cutPlanView(v)}` 两行 ⇒ ⑪ 三红；
 *   删掉 `batch` 那一行 ⇒ ④ 红）：
 *   ① 有清单 ⇒ 逐条上屏，形如「裁 6.15 米 × 2 片」+ 用料米数 + 该部位的组件；
 *   ② 🔴 **缺值不渲染假数据**：`panel_count` / `panel_length_m` 为 null ⇒ 显式留空（`—`），
 *      屏上**不得**出现 `裁 0.00 米 × 0 片` / `… × 1 片` 这类由 null 折出来的假数字；
 *      缺值原因（`missing_reason`）必须可见；
 *   ③ `cut_plan` 缺失 / null / 空数组 / 非数组 ⇒ 整块（`wh5-cut-plan`）**一个字节都不出现**；
 *   ④ **派工指定批次**（issue #6754）：指派过的行屏上要看到批次号（`批次 PC-…`）；
 *      未指派（`null`）⇒ 这一格**不出现**（不摆「批次 —」空占位，也不拿别的值顶）。
 *
 * 为什么钉在**装配层**（真实页面渲染 `doc.html`）：清单是「给裁床照着裁」的数字 ——
 * 渲染成假数字就是裁错料；而块的位置/存在性只有真实渲染路径才判得出。
 */
const CUT_PLAN_VIEW = {
  ...CLOTH_VIEW,
  set_overview: {
    ...CLOTH_VIEW.set_overview,
    cut_plan: [
      {
        order_item_id: 'oi-cloth', position_kind: '布帘', position_name: '布艺遮光帘A',
        component: '主布', batch_no: 'PC-20261008-0003', batch_meters: 12.3, fabric_meters: 12.3,
        panel_count: 2, panel_length_m: 6.15, remark: null, missing_reason: null,
      },
      {
        order_item_id: 'oi-gauze', position_kind: '纱帘', position_name: '纱帘-白',
        component: '纱', batch_no: null, batch_meters: null, fabric_meters: null, panel_count: null,
        panel_length_m: null, remark: null,
        missing_reason: '这行还没算出用料米数：先在订单行补上窗宽 / 窗高与加工类型，算料出数后这里就有了',
      },
    ],
  },
}

test('🔴 ⑪ 精裁输出清单（issue #5693）：逐条渲染「裁 6.15 米 × 2 片」+ 用料；缺值显式留空', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(CUT_PLAN_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  assert.match(doc.html, /id="wh5-cut-plan"/, '有清单 ⇒ 整块必须在屏上')
  assert.match(doc.html, /裁 6\.15 米 × 2 片/, '「裁多长 × 几片」逐字上屏（米 / 片）')
  assert.match(doc.html, /用料 12\.30 米/, '用料米数显示口径与商家端一致（toFixed(2)）')
  assert.match(doc.html, /布艺遮光帘A · 主布/, '该部位的组件要跟着部位名一起出现')
  // ④ 派工指定批次（issue #6754）：裁床据此知道去哪一批拿料；未指派的那一行**不摆空占位**
  assert.match(doc.html, /批次 PC-20261008-0003/, '指派过的行 ⇒ 批次号上屏')
  // ⑤ 从该批裁多少布（issue #7722）：与批次号同一份取数（台账净额）
  assert.match(doc.html, /批次 PC-20261008-0003 · 裁 12\.30 米/,
    '裁哪一批 + 这一批裁多少米，两个数都要在屏上')
  assert.ok(!/批次 —/.test(doc.html), '未指派 ⇒ 这一格不出现（不拿 — 顶、不造值）')

  assert.match(doc.html, /裁 —/, '算不出来 ⇒ 显式留空（—），不留半截数据')
  assert.ok(!/裁 0\.00 米 × 0 片/.test(doc.html), '不得把 null 折成 0 冒充')
  assert.ok(!/裁 0\.00 米 × 1 片/.test(doc.html), '不得把 null 折成 1 片冒充')
  assert.match(doc.html, /还没算出用料米数/, '缺值原因必须可见（缺什么要说得出来）')

  // 样式面（真正的破版源头在 CSS）：行必须能折行/断词（长部位名 + 长缺值原因在窄屏上会溢出）
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const rowBlock = css.match(/\.wh5-cut-row\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(rowBlock, '.wh5-cut-row 必须有样式声明（无样式 ⇒ 长串会溢出窄屏）')
  assert.match(rowBlock, /overflow-wrap:\s*anywhere|word-break:\s*break-word/, '清单行必须能换行/断词')
  assert.ok(!/nowrap|ellipsis|line-clamp/.test(rowBlock), '不得用 nowrap / 省略号 / 行数钳制掩盖长串')
  assert.ok(/\.wh5-cut-size\s*\{[^}]*font-weight:\s*(bold|[6-9]00)/.test(css), '「裁多长 × 几片」必须是加粗大字（车间要一眼看清）')
  app.destroy()
})

test('🔴 ⑪-b 清单缺失 / null / 空数组 / 非数组 ⇒ 整块一个字节都不出现（不渲染空壳）', async () => {
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(CLOTH_VIEW) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  assert.ok(!/wh5-cut-plan/.test(doc.html), '响应没有 cut_plan 键 ⇒ 不得出现清单块')
  assert.ok(!/精裁输出/.test(doc.html), '连标题都不该出现')

  for (const cutPlan of [null, undefined, [], 'x', 0]) {
    app.dispatch({
      type: 'resolved',
      view: {
        ...CLOTH_VIEW,
        needs_selection: [],
        set_overview: { ...CLOTH_VIEW.set_overview, cut_plan: cutPlan },
      },
    })
    assert.ok(!/wh5-cut-plan/.test(doc.html), `cut_plan=${JSON.stringify(cutPlan)} ⇒ 不得渲染清单块`)
  }
  app.destroy()
})

// ============================================================ 静态红线：工人页唯一写入口

test('🔴 静态红线：页面源码里**没有** /report 写入口（唯一写入口 = scan/complete）', () => {
  const src = ['src/app.mjs', 'src/api.mjs', 'src/render.mjs']
    .map((p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'))
    .join('\n')
  // 判据形态：看**代码**（剥掉注释行）—— 注释里「提到」/report（本单要讲清分工）不算
  // （与 case_ids 声明同族口径：正文提及 ≠ 声明）。
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
  assert.ok(!/\/report/.test(code), '工人页不得再有 /report 写路径（它不带 token ⇒ 防呆④⑤ 不生效）')
  assert.ok(!/api\.report\(/.test(code), 'api.report 已下线（唯一写入口 = completeByScan）')
  assert.match(code, /\/api\/worker\/production\/scan\/complete/, '写入口必须是 scan/complete')
})

// ============================================================ ⑧ 幂等键跨刷新（issue #4814）

/**
 * 与 ③ 的分工：③ 判「**同一屏**重试复用同一个键」（内存里就够）；
 * ⑧ 判「**刷新/重开页面**（`state` 全丢）后重扫同一张码，仍然复用同一个键」。
 *
 * 🔴 为什么必须有 ⑧：断网是车间常态（设计 §9.3 D5）。改前刷新后键就没了 ⇒ 服务端把重扫当成
 * **新的一次报工**；而重扫时「待做工序」已推进到下一道 ⇒ 那一笔满额计件记在**没做的活**上
 * （ProductionScanCompleteServiceTest 有对应的服务端读数：换键 ⇒ 第二行 work_log）。
 */
test('🔴 ⑧ 断网（响应丢失）后**刷新重扫**同一张码 ⇒ 复用同一个幂等键（服务端回放，绝不二次记账）', async () => {
  // 同一台设备的 localStorage：`state` 会随刷新丢失，storage 不会
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })

  // ── 第一次装载：解析成功；点【开工】时**传输层失败**（服务端到底落没落库，前端无从得知）
  const doc1 = fakeDom()
  const f1 = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': () => { throw new TypeError('Failed to fetch') },
  })
  const app1 = bootPage({ doc: doc1, f: f1, storage })
  await scan(doc1, 'tok-cloth')
  await doc1.fire('wh5-report')

  const firstPosts = f1.calls.filter((c) => c.method === 'POST')
  assert.equal(firstPosts.length, 1, '点一次【开工】= 一次请求（页面不静默重试）')
  const firstKey = firstPosts[0].headers['X-Client-Request-Id']
  assert.ok(firstKey, '写请求必须带幂等键')
  const saved = JSON.parse(storage.getItem(PENDING_REQUEST_KEY) ?? 'null')
  assert.equal(saved?.requestId, firstKey, '🔴 未确认提交必须落盘（不落盘 ⇒ 刷新后无据可查、只能换新键）')
  assert.equal(saved?.token, 'tok-cloth', '落盘的记录必须绑**这张码**')
  app1.destroy()

  // ── 第二次装载 = 工人刷新/重开页面：新页面实例、`state` 全丢（`__requestId` 随之消失）
  const doc2 = fakeDom()
  const f2 = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt({ replayed: true }),
  })
  const app2 = bootPage({ doc: doc2, f: f2, storage })
  await scan(doc2, 'tok-cloth')
  assert.match(doc2.html, /上次提交/, '重扫时必须告诉工人「重扫是安全的」（否则他不知道这一下会不会再记一笔）')

  await doc2.fire('wh5-report')
  const secondPosts = f2.calls.filter((c) => c.method === 'POST')
  assert.equal(secondPosts.length, 1)
  assert.equal(secondPosts[0].headers['X-Client-Request-Id'], firstKey,
    '🔴 刷新/重开后重扫同一张码必须复用**同一个**键 —— 换新键 = 服务端当成新报工（多记一笔计件）')
  assert.match(doc2.html, /没有新增计件/, '回执必须如实告诉工人这一笔没有新增计件')
  app2.destroy()
})

test('🔴 ⑧ 成功之后**不得**复用旧键（复用 = 下一道被服务端回放掉 ⇒ 静默漏计件）', async () => {
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f, storage })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')   // 第一次：服务端已答复（成功）⇒ 这一笔有结论了
  await doc.fire('wh5-report')   // 屏上已是回执给的「下一道」= 新的一笔

  const keys = f.calls.filter((c) => c.method === 'POST').map((c) => c.headers['X-Client-Request-Id'])
  assert.equal(keys.length, 2)
  assert.notEqual(keys[0], keys[1],
    '🔴 成功之后必须换新键（复用 ⇒ 下一道被回放成「已报过」= 工人的活白干）')
  assert.equal(storage.getItem(PENDING_REQUEST_KEY), null, '服务端已答复 ⇒ 未确认记录必须清掉')
  app.destroy()
})

test('🔴 ⑧ 共用 PAD：另一个工人不得复用上一个人的未确认键（否则本人的活被回放成「已报过」）', async () => {
  const storage = memStorage({
    [STORAGE_KEY]: JSON.stringify(SESSION), // 现在这台设备上是 w-1（张三）
    [PENDING_REQUEST_KEY]: JSON.stringify({ token: 'tok-cloth', workerId: 'w-9', requestId: 'key-of-w-9' }),
  })
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f, storage })
  await scan(doc, 'tok-cloth')
  await doc.fire('wh5-report')

  const key = f.calls.find((c) => c.method === 'POST')?.headers['X-Client-Request-Id']
  assert.notEqual(key, 'key-of-w-9',
    '🔴 未确认记录必须绑**工人**：跨人复用的键会让第二个人的报工被回放成第一个人那次（漏记计件）')
  app.destroy()
})

// ============================================================ ⑨ 设备级预设：机台那台屏落到裁高页
//
// issue #6635（用户 2026-10-10 裁定 = 设备级）：本机被钉在裁高页 ⇒ 登录成功后**换页走人**；
// 🔴 只在**已登录**后换（机台页没有登录面 —— 未登录换过去 = 把人关在门外），
// 且 `?page=report&keep=1`（机台页的「去报工页」）是**逃生门**（只本次，不改预设）。

const LOGIN_ROUTE = {
  '/api/worker/login': {
    status: 200,
    body: {
      success: true,
      data: { session_id: 'sess-1', worker_id: 'w-1', worker_no: 'A017', worker_name: '张三', idle_minutes: 30 },
    },
  },
  '/api/worker/me': {
    status: 200,
    body: { success: true, data: { worker_id: 'w-1', worker_name: '张三', pages: ['report', 'cut_calc'] } },
  },
}

/** 在指定 URL 上登录一次，返回「被 replace 到的 URL 列表」。 */
async function loginAndCollectNav(href, storage) {
  const doc = fakeDom()
  const f = routeFetch(LOGIN_ROUTE)
  const nav = []
  const api = createApi({ fetchImpl: f, storage, baseUrl: '' })
  const app = createApp({ doc, api, location: { href, replace: (url) => nav.push(url) }, storage })
  app.dispatch({ type: 'notice', notice: null }) // 绑一次事件（装配层在 draw() 里 bind）
  doc.getElementById('wh5-worker-no').value = 'A017'
  doc.getElementById('wh5-pin').value = '1234'
  await doc.fire('wh5-login')
  app.destroy()
  return nav
}

test('🔴 ⑨ 本机钉在裁高页 ⇒ 登录成功后换到 `/w/machine.html`（机台那台屏不必再点）', async () => {
  const nav = await loginAndCollectNav('https://app.migaozn.com/w/', memStorage({ 'migao:worker-h5:home': 'cut_calc' }))
  assert.deepEqual(nav, ['./machine.html'], '钉在裁高页的机台屏：登录成功后就该换过去')
})

test('🔴 ⑨ 逃生门 `?page=report&keep=1` ⇒ 登录后**不换页**（机台屏临时报普通工）', async () => {
  const nav = await loginAndCollectNav(
    'https://app.migaozn.com/w/?page=report&keep=1',
    memStorage({ 'migao:worker-h5:home': 'cut_calc' }),
  )
  assert.deepEqual(nav, [], 'keep=1 是只本次 ⇒ 不得把人换到裁高页')
})

test('🔴 ⑨ 没钉过的本机（工人手机）⇒ 登录后留在报工页', async () => {
  const nav = await loginAndCollectNav('https://app.migaozn.com/w/', memStorage())
  assert.deepEqual(nav, [], '普通工人手机不得被带进机台页')
})

// ══════════════════════════════════════════════════════════════════════════════
// 🔴 后台对账（`checkAlive`）：请求有界 + 失败不进报工卡（issue #6642）
//
// 线上日志实测（2026-10-10 08:12:10，SWAS `migao-deploy-nginx-1`）：
//   同一条工人 session 在 ~4 秒里打出 **92 个请求**（15–23 req/s），被 `worker_sess`
//   （rate=2r/s burst=60）拒了 4 条 —— 被拒的只有 `GET /api/worker/me` 与
//   `GET /api/worker/production/current-worker` 两个**读面**（写面 `/scan`、`/scan/complete` 一次没被拒），
//   而 `current-worker` 的失败走了 `fail()` ⇒ 用户截图那行红字「请求失败（HTTP 429）」出现在**报工卡**里。
//
// 两条独立病、两条判据（都能红）：
//   ⑩ 可见性事件风暴 ⇒ 对账请求**有界**（单飞 + 节流），不再放大成 15–23 req/s；
//   ⑪ 对账失败（非 401）⇒ **不得**占用报工卡错误位，只给一句"不影响报工"的提示；401（身份面）一字不动。

test('🔴 ⑩ 可见性事件风暴 ⇒ 对账请求有界（一次事件风暴只允许一轮），不再放大成 15–23 req/s', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/current-worker': { status: 200, body: { success: true, data: { worker_no: 'A017', worker_name: '张三' } } },
    '/api/worker/me': { status: 200, body: { success: true, data: { worker_id: 'w-1', worker_name: '张三', pages: ['report', 'cut_calc'] } } },
  })
  bootPage({ doc, f })

  // 一轮 checkAlive = 2 个请求（current-worker + /me）。线上那次是 ~18 轮 ⇒ 36 个请求。
  for (let i = 0; i < 20; i += 1) await doc.fireDoc('visibilitychange')

  const calls = f.calls.filter((c) => c.url.includes('/api/worker/'))
  assert.equal(
    calls.length,
    2,
    `20 次可见性事件打出了 ${calls.length} 个对账请求（应恰好 1 轮 = 2 个）—— ` +
      '单飞/节流缺一个，风暴就会原样放大到服务端并被 worker_sess 限流（#6642 线上实测 15–23 req/s）',
  )
})

test('🔴 ⑪ 对账失败（429）⇒ 不进报工卡错误位，只给「不影响报工」的提示', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/current-worker': { status: 429, body: { success: false, error: { message: '请求失败（HTTP 429）' } } },
    '/api/worker/me': { status: 200, body: { success: true, data: { worker_id: 'w-1', worker_name: '张三', pages: ['report'] } } },
  })
  bootPage({ doc, f })
  await scan(doc, 'tok-cloth') // 前提：报工卡在屏上（线上那次正是卡在屏上时报的红字）
  assert.match(doc.html, /wh5-report/, '前提没满足：报工卡不在屏上')

  await doc.fireDoc('visibilitychange')
  // 🔴 红证：改前 `checkAlive` 的非 401 失败走 `fail()` ⇒ 这两条断言当场红（= 用户截图那一行红字）
  assert.equal(doc.html.includes('请求失败'), false, '后台对账的 429 被渲成了报工卡错误（用户截图里的正是这一行）')
  assert.equal(doc.html.includes('wh5-error'), false, '后台对账失败不得占用报工卡的错误位')
  assert.ok(doc.html.includes('不影响报工'), '应当给一句"不影响报工"的提示（fail-open 同族的读面降级）')
})

test('🔴 ⑪ 对账失败（401 = 身份面）⇒ 仍回落未登录，一字不动', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/current-worker': { status: 401, body: { success: false, error: { code: 'SESSION_EXPIRED', message: '登录已过期' } } },
    '/api/worker/me': { status: 200, body: { success: true, data: { worker_id: 'w-1', worker_name: '张三', pages: ['report'] } } },
  })
  bootPage({ doc, f })

  await doc.fireDoc('visibilitychange')
  assert.equal(doc.html.includes('wh5-login'), true, '401 ⇒ 应回落未登录屏（登录按钮在）')
  assert.equal(doc.html.includes('wh5-current-worker'), false, '401 ⇒ 不得继续显示已登录的工人')
})

// ============================================================ ⑫ 扫码即自动报工（issue #7845）

/**
 * 用户 2026-10-26 逐字：「现在还是不能扫码直接报工」。
 *
 * 判据钉三件事：① **绑定工序**的工人扫到码 ⇒ 不用点按钮就**恰好一次** `POST /scan/complete`；
 * ② 没绑定的工人（`determined_by ≠ worker`）⇒ **零**自动写（防「把推断出的下一道当这一道记」）；
 * ③ 刷新 / 再扫同一张码（这道已报过 ⇒ `operation=null`）⇒ **零**自动写（不重复计件）。
 */

/** 工人档案绑定了这道工序的解析结果（issue #7749：`determined_by="worker"`、无候选）。 */
const BOUND_VIEW = {
  ...CLOTH_VIEW,
  operation: { ...CLOTH_VIEW.operation, operation_id: 'op-pack', logical_name: '打包', determined_by: 'worker' },
  alternatives: [],
}

/** 打包回执里的「成品入库」块（issue #7845；逐字照 `FinishedGoodsService#inboundView`）。 */
const INBOUND = {
  already: false,
  inbound_no: 'RK202610260001',
  bin_code: 'A-01',
  quality: null,
  label: {
    short_code: 'ABCD1234',
    qr_value: 'https://app.migaozn.com/b/report/shipment.html?order=order-1',
    rows: [
      { label: '订单编号', value: '0901-00084' },
      { label: '套数', value: '第3套/共5套' },
      { label: '打包区域', value: 'A-01' },
    ],
  },
}

test('🔴 ⑫ 扫码即报工：绑定工序的工人扫到码 ⇒ 自动 POST 一次（不必点按钮），屏上说「已自动报工」', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(BOUND_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await waitFor(() => f.calls.some((c) => c.method === 'POST'), '自动报工的 POST')

  const posts = f.calls.filter((c) => c.method === 'POST')
  assert.equal(posts.length, 1, '扫一次 = 恰好自动报一次（不是两次、也不是零次）')
  assert.deepEqual(posts[0].body, { token: 'tok-cloth' }, '自动报的 body 与手点【报工】逐字一致（只带 token）')
  assert.ok(posts[0].headers['X-Client-Request-Id'], '自动报也必须带幂等键（重试=回放）')
  await waitFor(() => /已自动报工/.test(doc.html), '自动报工的结论文案')
  app.destroy()
})

test('🔴 ⑫-a 自动报工回执后**不许**说「本件没有这道工序」（2026-11-01 商米 V2s 真机：说反了）', async () => {
  // 现场读数：绑定「韩褶」的工人扫码 ⇒ 服务端已记上这一笔（回读 done / 张师傅），
  // 而同一屏写着「你的工序是「韩褶」：本件没有这道工序，不用报工。」——只有刷新才恢复。
  // 根因：afterComplete 只清 operation、不改 worker_operation_state ⇒ 渲染层落到 absent 分支。
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk({ ...BOUND_VIEW, worker_operation: '打包', worker_operation_state: null }),
    // 回执没有下一道 ⇒ 屏上回到「无工序卡」形态，这句话才会被渲染出来
    '/api/worker/production/scan/complete': receipt({ next_operation: null }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await waitFor(() => /已自动报工/.test(doc.html), '自动报工回执')
  assert.doesNotMatch(doc.html, /没有这道工序/, '计件已经记上了，不许说「本件没有这道工序」')
  assert.match(doc.html, /本件的这道已经做完/, '要说成「已经做完」')
  app.destroy()
})

test('🔴 ⑫-b 未绑定工序（determined_by≠worker）⇒ **零**自动写（推断出的下一道不等于本次做的活）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  // 给后台微任务一个机会（若真发了就是 bug）
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))
  assert.deepEqual(f.calls.filter((c) => c.method === 'POST'), [], '未绑定 ⇒ 停在屏上等工人手点【报工】')
  assert.match(doc.html, /id="wh5-report"/, '未绑定 ⇒ 【报工】按钮照旧在（改前行为一字不变）')
  app.destroy()
})

test('🔴 ⑫-c 再扫同一张码（这道已报过 ⇒ operation=null）⇒ **零**自动写（刷新/重复落地不重复计件）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk({ ...BOUND_VIEW, operation: null, completed: true }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))
  assert.deepEqual(f.calls.filter((c) => c.method === 'POST'), [], '已报过的码不得再自动报（否则刷新一次 = 多一笔计件）')
  assert.match(doc.html, /本套工序都已报工/, '如实告知这一套都报完了')
  app.destroy()
})

test('🔴 ⑫-d 裁剪批次没填 ⇒ **零**自动写（服务端必 422，先让工人把批次填上）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk({
      ...BOUND_VIEW,
      operation: { ...BOUND_VIEW.operation, logical_name: '裁剪' },
      batch_required: true,
      batch_no: null,
      batch_candidates: [],
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))
  assert.deepEqual(f.calls.filter((c) => c.method === 'POST'), [], '要批次却没填 ⇒ 一个写请求都不发')
  assert.match(doc.html, /id="wh5-batch-input"/, '批次输入框照旧在（工人填完再点【报工】）')
  app.destroy()
})

test('🔴 ⑫-d′ 裁剪有分配批次也不自动报：先展示分配/实际批次与候选，工人确认后点【报工】才提交', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk({
      ...BOUND_VIEW,
      operation: { ...BOUND_VIEW.operation, logical_name: '裁剪' },
      batch_required: true,
      batch_no: 'PC-ASSIGNED',
      batch_candidates: [
        { batch_no: 'PC-ASSIGNED', remaining_meters: 12, enough: true },
        { batch_no: 'PC-OTHER', remaining_meters: 1.5, enough: false },
      ],
      set_overview: {
        set_no: 14,
        positions: [
          {
            order_item_id: 'oi-cloth',
            position_name: '布帘',
            product_name: '遮光窗帘',
            color_name: '米白',
            operations: [
              { operation_id: 'op-cloth', logical_name: '裁剪', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
            ],
          },
        ],
      },
    }),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))
  assert.deepEqual(f.calls.filter((c) => c.method === 'POST'), [], '有分配批次也不得自动写（必须确认实际裁剪批次）')
  assert.match(doc.html, /id="wh5-batch-input"/, '实际裁剪批次输入框要在')
  assert.match(doc.html, /id="wh5-batch-input"[^>]*value="PC-ASSIGNED"/, '默认带出分配批次')
  assert.match(doc.html, /id="wh5-batch-candidates"/, '候选批次要可点选')
  assert.match(doc.html, /data-batch-no="PC-OTHER"/, '另一批候选可点')
  assert.match(doc.html, /id="wh5-report"/, '必须由工人手点【报工】确认')
  assert.ok(doc.html.indexOf('id="wh5-batch"') < doc.html.indexOf('本部位生产信息'),
    '批次确认区块必须在「本部位生产信息」之前，工人第一屏可见（issue #10223）')
  app.destroy()
})

test('🔴 ⑫-e 打包工序自动报工 ⇒ 屏上出「成品入库」卡（质检结果 / 入库单号 / 仓位 / 打印入库标签），**没有**出库按钮', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(BOUND_VIEW),
    '/api/worker/production/scan/complete': receipt({
      set_completed: true,
      next_operation: null,
      finished_inbound: { ...INBOUND, quality: { result: 'rework', reason: '布面污渍' } },
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await waitFor(() => /id="wh5-finished-inbound"/.test(doc.html), '成品入库卡')

  assert.match(doc.html, /成品入库 · 仓位 A-01/, '卡片要给出仓位（与商家库存页同一口径）')
  assert.match(doc.html, /入库单 RK202610260001/, '卡片要给出入库单号（可对账）')
  assert.match(doc.html, /质检：已记做工返工（原因：布面污渍）/, '打包工人要能核对质检结论（用户 2026-10-26 口径）')
  assert.match(doc.html, /id="wh5-fi-print"/, '要有「打印入库标签」入口')
  assert.match(doc.html, /订单编号/, '标签逐行来自服务端 label.rows（前端不拼）')
  assert.equal(/id="wh5-fl-out"/.test(doc.html), false, '出库按钮已按用户口径撤下（打包 = 入库）')
  assert.equal(/出库/.test(doc.html), false, '工人页不再出现「出库」字样')
  app.destroy()
})

test('🔴 ⑫-e2 入库标签打印走**当前页抓屏隔离**（不碰 window.open；WebView 禁多窗口也能打）', async () => {
  const doc = fakeDom()
  // 终端 PRINT_HOOK 只读样式表里**第一个** @page（静态 50×70）⇒ 动态纸长必须改到它身上
  const pageRule = { type: 6, style: { size: '50mm 70mm' } }
  const sheet = { style: { height: '' }, scrollHeight: 400 }
  const baseGet = doc.getElementById
  doc.styleSheets = [{ cssRules: [pageRule] }]
  doc.getElementById = (id) => (id === 'wh5-wash-label-sheet' ? sheet : baseGet(id))
  let printed = 0
  let classAtPrint = false
  doc.defaultView = {
    open: () => { throw new Error('禁止走 window.open（终端 WebView 不允许多窗口）') },
    print: () => {
      printed += 1
      classAtPrint = doc.documentElement.classList.contains('wh5-fi-printing')
    },
    setTimeout: (fn) => { fn() },
  }
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(BOUND_VIEW),
    '/api/worker/production/scan/complete': receipt({
      set_completed: true,
      next_operation: null,
      finished_inbound: INBOUND,
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await waitFor(() => /id="wh5-finished-inbound"/.test(doc.html), '成品入库卡')

  assert.match(doc.html, /id="wh5-wash-label-sheet"/, '版面里要有独立标签纸面（只在打印一瞬显示）')
  await doc.fire('wh5-fi-print')

  assert.equal(printed, 1, '必须调用当前页 win.print() 恰好一次')
  assert.equal(classAtPrint, true,
    '调 win.print() 时必须已套上 wh5-fi-printing —— 终端打印 = 抓屏，不隔离会把卡片/页头印到纸上')
  assert.equal(doc.documentElement.classList.contains('wh5-fi-printing'), false,
    '抓屏结束后必须撤掉 class，否则页面停在「只有标签」的状态')
  assert.equal(sheet.style.height, '106mm', '纸面高度按内容量高结果（400px ⇒ 106mm）')
  assert.equal(pageRule.style.size, '50mm 106mm',
    '既有第一个 @page 规则必须同步成同一个纸长 —— 终端只看它，追加的 <style> 看不懂')
  app.destroy()
})

test('🔴 ⑫-f 质检无记录 ⇒ 卡片写「正常」（合格是默认态，不写「未检」吓人）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(BOUND_VIEW),
    '/api/worker/production/scan/complete': receipt({
      set_completed: true, next_operation: null, finished_inbound: INBOUND,
    }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  await waitFor(() => /id="wh5-finished-inbound"/.test(doc.html), '成品入库卡')
  assert.match(doc.html, /质检：正常/, '无记录 = 正常（与质检块的默认口径同一份）')
  app.destroy()
})

// ============================================================ ⑩/⑪ 报工后本套工序刷新 + 报工时间时区（issue #10337 F-05/F-06）

test('🔴 ⑩ 报工回执携带最新 set_overview ⇒ 「本套工序」行立即刷新为已报工（issue #10337 F-05）', async () => {
  const doc = fakeDom()
  const updatedOverview = {
    set_no: 14, set_index: 13,
    positions: [
      { order_item_id: 'oi-cloth', position_kind: '布帘', position_name: '布帘', operations: [
        { operation_id: 'op-cloth', logical_name: '定型', position: '布帘', qty: 11, unit: '米', unit_price: 3.5, status: 'done', done_qty: 11, workers: ['张三'], reported_at: '2026-12-21T11:32:00+08:00' },
        { operation_id: 'op-cloth-3', logical_name: '打卷', position: '布帘', qty: 1, unit: '套', unit_price: null, status: 'pending', done_qty: 0, workers: [] },
      ] },
    ],
  }
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt({ set_overview: updatedOverview, set_completed: false, next_operation: { operation_id: 'op-cloth-3', logical_name: '打卷', position: '布帘', qty: 1, unit: '套' }, set_progress: { total: 3, done: 2, percent: 66 } }),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  // 报工前：本套工序行是 pending
  assert.match(doc.html, /待报工/)
  await doc.fire('wh5-report')
  // 报工后：本套工序行必须用回执里的最新 set_overview（已报 11.00 米 / 报工人 张三），
  // 不能页头说「本套工序都已报工」而列表行还停在「待报工 / 已报 0」
  assert.match(doc.html, /已报\s*11\.00\s*米/, '报工后本套工序行必须刷新为已报 11.00 米')
  assert.match(doc.html, /报工人：张三/, '报工后本套工序行必须显示报工人')
  assert.match(doc.html, /报工时间：2026-12-21 11:32/, '报工后本套工序行必须显示报工时间')
  app.destroy()
})

test('🔴 ⑪ 报工时间为 UTC（…Z）时按业务时区 Asia/Shanghai 落文本（issue #10337 F-06）', async () => {
  const doc = fakeDom()
  const view = {
    ...CLOTH_VIEW,
    set_overview: {
      set_no: 14, set_index: 13,
      positions: [
        { order_item_id: 'oi-gauze', position_kind: '纱帘', position_name: '纱帘', operations: [
          { operation_id: 'op-gauze', logical_name: '定型', position: '纱帘', qty: 4, unit: '米', unit_price: 2, status: 'done', done_qty: 4, workers: ['李四'], reported_at: '2026-12-21T03:32:00Z' },
        ] },
      ],
    },
  }
  const f = routeFetch({ '/api/worker/production/scan?': resolveOk(view) })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')
  assert.match(doc.html, /报工时间：2026-12-21 11:32/, 'UTC 03:32 必须显示为本地 11:32，不得显示 UTC 03:32')
  app.destroy()
})
