// case_ids: BM-006, BM-082
//
// 工人端 H5 报工页 —— 旧「正常 / 返工 / 报废」三态选择器已移除（issue #10213）。
//
// 用户裁定：不需要这三个按钮（Taro + 终端 H5 两端都移除），报工一律按正常提交。
// 本文件保留为**反向守卫**：屏上不得再出现 `#wh5-work-type` / `[data-work-type]`，
// 报工请求体仍只带 token（默认正常路径逐字节不变）；后端 `work_type` 契约不动。
import test from 'node:test'
import assert from 'node:assert/strict'

import { createApi, STORAGE_KEY } from '../src/api.mjs'
import { createApp } from '../src/app.mjs'

// 本页用 `setTimeout` 做「闲置登出」定时器（15 分钟）。生产里它由 `app.destroy()` 清掉，
// 但**断言失败**的用例会在 destroy 之前抛 ⇒ 定时器留在事件循环 ⇒ `node --test` 不退出
// （红证根本跑不出来 —— 这是测试基础设施的坑，不是被测逻辑的）。测试侧把定时器一律 unref。
// （与 tests/worker-h5-scan-complete.test.mjs **同一把**处理，本文件不另创一套。）
const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = (...args) => {
  const t = realSetTimeout(...args)
  t.unref?.()
  return t
}

// ============================================================ 假 DOM（只实现本页用到的 API）

/**
 * 造一个假 `document`（与 tests/worker-h5-scan-complete.test.mjs 逐字同款的最小实现）。
 *
 * 本页真正用到的 DOM API 只有：`getElementById` / `querySelectorAll` / `root.innerHTML = …` /
 * `dataset` / `classList` —— 不需要 jsdom（最少代码阶梯：原生特性优先，不引依赖）。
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

  reindex() // 初始就挂上 `#worker-h5-root`（index.html 里那个 `<main id="worker-h5-root">`）

  return {
    get visibilityState() { return 'visible' },
    getElementById: (id) => byId.get(id),
    querySelectorAll: (sel) => all.filter((el) => matches(el, sel)),
    addEventListener(type, fn) { (docListeners.get(type) ?? docListeners.set(type, []).get(type)).push(fn) },
    removeEventListener() {},
    /** 点某个**有 id** 的元素（处理器是 async ⇒ 必须 await）。 */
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
    // 🔴 允许路由值是 **async**（⑥ 用「扣住应答」模拟弱网下的「提交在飞」）——
    //    不 await 的话 `resp` 是个 Promise，`resp.status` = undefined ⇒ 请求会**立刻失败**，
    //    判据就变成对着错误形态断言（实测踩过）。
    const resp = typeof r === 'function' ? await r(call) : r
    return { ok: resp.status >= 200 && resp.status < 300, status: resp.status, json: async () => resp.body }
  }
  fn.calls = calls
  return fn
}

// ============================================================ 服务端形状（逐字照 ProductionScanService）

/** 新码（套 × 部位）：本部位只剩布帘「定型」这一道待做（11 米）。 */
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
  alternatives: [],
  set_progress: { total: 3, done: 1, percent: 33 },
  completed: false,
  completed_at: null,
  needs_selection: [],
}

/** 回执（逐字照 `applyScanComplete` 的键）。 */
const receipt = (over = {}) => ({
  status: 200,
  body: {
    success: true,
    data: {
      operation_id: 'op-cloth', done_qty: 11, status: 'done', order_completed: false,
      set_no: 14, position: { order_item_id: 'oi-cloth', position_name: '布帘' },
      set_progress: { total: 3, done: 2, percent: 66 }, set_completed: false,
      next_operation: { operation_id: 'op-cloth-2', logical_name: '打卷', position: '布帘', qty: 11, unit: '米' },
      next_alternatives: [],
      ...over,
    },
  },
})

const resolveOk = (data) => ({ status: 200, body: { success: true, data } })

/** 装配一个已登录的页面（与 tests/worker-h5-scan-complete.test.mjs 同一把）。 */
function bootPage({ doc, f }) {
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })
  const api = createApi({ fetchImpl: f, storage, baseUrl: '' })
  const app = createApp({ doc, api, location: 'https://app.migaozn.com/w/', storage })
  // issue #7845：页面里的手输短码框已撤 ⇒ 单测走装配层暴露的 `app.scan(code)`（与扫码落地 `?t=` 同一条 doScan）。
  doc.app = app
  app.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
  return app
}

// 扫一次码（程序化入口，issue #7845：手输框已撤；与 URL 落地 `?t=` 完全同一条 `doScan`）。
async function scan(doc, code) {
  await doc.app.scan(code)
}

/** 拼一次 POST 的完整调用（**只看写请求**；解析面是 GET，混进来会让"发了几次"失真）。 */
const posts = (f) => f.calls.filter((c) => c.method === 'POST')

// ============================================================ 三态按钮反向守卫（issue #10213）

test('🔴 报工屏不再出现「正常/返工/报废」三态按钮；点报工仍只发 token（默认正常）', async () => {
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/production/scan?': resolveOk(CLOTH_VIEW),
    '/api/worker/production/scan/complete': receipt(),
  })
  const app = bootPage({ doc, f })
  await scan(doc, 'tok-cloth')

  assert.equal(doc.html.includes('id="wh5-work-type"'), false, '不得再出现报工三态选择器容器')
  assert.equal(doc.querySelectorAll('[data-work-type]').length, 0, '不得再出现三态按钮')
  assert.ok(!/>正常<\/button>|>返工<\/button>|>报废<\/button>/.test(doc.html), '三个旧按钮文案不得回到屏上')

  await doc.fire('wh5-report')
  const [call] = posts(f)
  assert.equal(posts(f).length, 1, '点一次【报工】= 一次请求')
  assert.ok(!('work_type' in call.body), '不再由工人选三态 ⇒ 请求体不送 work_type')
  assert.ok(!('qualified_qty' in call.body), '…也不送 qualified_qty')
  assert.deepEqual(Object.keys(call.body).sort(), ['token'], '默认正常路径逐字节不变：只有 token')
  app.destroy()
})
