// case_ids: PG-082, PG-086, PG-099, MC-181
//
// 工人端 H5 质检写请求幂等（issue #10328）—— 驱动**真实装配层**（createApp + 假 DOM + fetch 替身）。
//
// 本文件钉住三件事（每条都能单独变红）：
//   ① 质检写请求（记返工 / 复检通过）都带 `X-Client-Request-Id`，且**发出前**未确认提交落盘；
//   ② 纯网络失败后刷新重开页面，同输入重试**复用同一个键**（服务端回放，不新增质检单）；
//   ③ 服务端答复过（成功或业务错误）清键；输入变化换新键；共用设备不跨工人复用。
import test from 'node:test'
import assert from 'node:assert/strict'

import { createApi, STORAGE_KEY } from '../src/api.mjs'
import { createApp, PENDING_QUALITY_REQUEST_KEY } from '../src/app.mjs'

const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = (...args) => {
  const t = realSetTimeout(...args)
  t.unref?.()
  return t
}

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
      tag, attrs, dataset, value: '', listeners: {},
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
  reindex()
  const docClasses = new Set()
  return {
    get visibilityState() { return 'visible' },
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
    async fire(id, type = 'click') {
      const el = byId.get(id)
      if (!el) throw new Error(`元素 #${id} 不在当前屏上`)
      for (const fn of el.listeners[type] ?? []) await fn()
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r))
    },
    get html() { return html },
  }
}

function memStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

const SESSION = { sessionId: 'sess-1', workerId: 'w-1', workerNo: 'A017', workerName: '张三', idleMinutes: 15 }
const VIEW = {
  set_no: 'JG-001',
  position: { order_item_id: 'item-1', position_name: '布艺遮光帘A 米白' },
  operation: { operation_id: 'op-1', logical_name: '车缝', qty: 2, unit: '套', unit_price: 1.5 },
  completed: false,
  rework_records: [],
}
const REASONS = [
  { code: 'fabric_stain', label: '布面污渍' },
  { code: 'stitching_defect', label: '走线不良' },
]

function routeFetch(routes) {
  const calls = []
  const fn = async (url, init = {}) => {
    const call = {
      url, method: init.method ?? 'GET',
      body: init.body ? JSON.parse(init.body) : null,
      headers: init.headers ?? {},
    }
    calls.push(call)
    const key = Object.keys(routes).find((k) => url.includes(k))
    const r = (key ? routes[key] : { status: 500, body: { success: false, error: { message: `未路由：${url}` } } })
    const resp = typeof r === 'function' ? r(call) : r
    return { ok: resp.status >= 200 && resp.status < 300, status: resp.status, json: async () => resp.body }
  }
  fn.calls = calls
  return fn
}

const ok = (data) => ({ status: 200, body: { success: true, data } })

function boot({ f, storage, reason = '右帘下摆', code = 'fabric_stain', doc = fakeDom() }) {
  const api = createApi({ fetchImpl: f, storage, baseUrl: '' })
  const app = createApp({ doc, api, location: 'https://app.migaozn.com/w/', storage, terminal: null })
  app.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
  app.dispatch({ type: 'pages', pages: ['report', 'inspect'] })
  app.dispatch({ type: 'resolved', view: VIEW })
  app.dispatch({ type: 'qualityLoaded', latest: null, records: [], reasons: REASONS })
  app.dispatch({ type: 'qualityFormOpen' })
  app.dispatch({ type: 'qualityReasonSelected', code })
  const input = doc.getElementById('wh5-quality-reason')
  if (input) input.value = reason
  return { doc, app }
}

test('① 网络失败后刷新重开页面：同输入重试复用同一个 X-Client-Request-Id（服务端回放，不新增质检单）', async () => {
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })

  // 第一次：发出请求时传输层失败（服务端到底有没有落库，前端不知道）
  const firstDoc = fakeDom()
  const f1 = routeFetch({
    '/api/worker/quality/inspections': () => { throw new TypeError('Failed to fetch') },
  })
  const first = (() => {
    const api = createApi({ fetchImpl: f1, storage, baseUrl: '' })
    const app = createApp({ doc: firstDoc, api, location: 'https://app.migaozn.com/w/', storage, terminal: null })
    app.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
    app.dispatch({ type: 'pages', pages: ['report', 'inspect'] })
    app.dispatch({ type: 'resolved', view: VIEW })
    app.dispatch({ type: 'qualityLoaded', latest: null, records: [], reasons: REASONS })
    app.dispatch({ type: 'qualityFormOpen' })
    app.dispatch({ type: 'qualityReasonSelected', code: 'fabric_stain' })
    firstDoc.getElementById('wh5-quality-reason').value = '右帘下摆'
    return app
  })()
  await firstDoc.fire('wh5-quality-submit')

  const firstPosts = f1.calls.filter((c) => c.method === 'POST')
  assert.equal(firstPosts.length, 1, '点一次提交 = 一次请求（不静默重试）')
  const firstKey = firstPosts[0].headers['X-Client-Request-Id']
  assert.ok(firstKey, '质检写请求必须带幂等键')
  const saved = JSON.parse(storage.getItem(PENDING_QUALITY_REQUEST_KEY) ?? 'null')
  assert.equal(saved?.requestId, firstKey, '🔴 未确认提交必须落盘（否则刷新后无据可查）')
  assert.equal(saved?.workerId, 'w-1', '落盘记录必须绑工人')
  assert.equal(storage.getItem(PENDING_QUALITY_REQUEST_KEY) != null, true)
  first.destroy()

  // 第二次：刷新/重开页面（新实例、state 全丢），同样输入再提交
  const f2 = routeFetch({
    '/api/worker/quality/inspections': ok({ id: 'qi-1', result: 'rework' }),
    '/api/worker/quality/latest': ok({ order_item_id: 'item-1', latest: null, records: [] }),
  })
  const { doc: doc2, app: app2 } = boot({ f: f2, storage })
  await doc2.fire('wh5-quality-submit')

  const secondPosts = f2.calls.filter((c) => c.method === 'POST')
  assert.equal(secondPosts.length, 1)
  assert.equal(secondPosts[0].headers['X-Client-Request-Id'], firstKey,
    '🔴 刷新后同输入重试必须复用同一个键（换键 = 服务端当成新质检单，重复计件）')
  assert.equal(storage.getItem(PENDING_QUALITY_REQUEST_KEY), null, '服务端已答复 ⇒ 未确认记录必须清掉')
  app2.destroy()
})

test('② 输入变化（原因/补充说明）⇒ 换新键（不同输入不是同一次质检）', async () => {
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })
  const failure = () => { throw new TypeError('Failed to fetch') }
  const firstDoc = fakeDom()
  const f1 = routeFetch({ '/api/worker/quality/inspections': failure })
  const api1 = createApi({ fetchImpl: f1, storage, baseUrl: '' })
  const app1 = createApp({ doc: firstDoc, api: api1, location: 'https://app.migaozn.com/w/', storage, terminal: null })
  app1.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
  app1.dispatch({ type: 'pages', pages: ['report', 'inspect'] })
  app1.dispatch({ type: 'resolved', view: VIEW })
  app1.dispatch({ type: 'qualityLoaded', latest: null, records: [], reasons: REASONS })
  app1.dispatch({ type: 'qualityFormOpen' })
  app1.dispatch({ type: 'qualityReasonSelected', code: 'fabric_stain' })
  firstDoc.getElementById('wh5-quality-reason').value = '右帘下摆'
  await firstDoc.fire('wh5-quality-submit')
  const firstKey = f1.calls.find((c) => c.method === 'POST').headers['X-Client-Request-Id']
  app1.destroy()

  const doc2 = fakeDom()
  const f2 = routeFetch({ '/api/worker/quality/inspections': failure })
  const api2 = createApi({ fetchImpl: f2, storage, baseUrl: '' })
  const app2 = createApp({ doc: doc2, api: api2, location: 'https://app.migaozn.com/w/', storage, terminal: null })
  app2.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
  app2.dispatch({ type: 'pages', pages: ['report', 'inspect'] })
  app2.dispatch({ type: 'resolved', view: VIEW })
  app2.dispatch({ type: 'qualityLoaded', latest: null, records: [], reasons: REASONS })
  app2.dispatch({ type: 'qualityFormOpen' })
  app2.dispatch({ type: 'qualityReasonSelected', code: 'stitching_defect' })
  doc2.getElementById('wh5-quality-reason').value = '右帘下摆'
  await doc2.fire('wh5-quality-submit')
  const secondKey = f2.calls.find((c) => c.method === 'POST').headers['X-Client-Request-Id']
  assert.notEqual(secondKey, firstKey, '问题类型变了 ⇒ 新的一笔质检，必须换新键')
  app2.destroy()
})

test('③ 服务端答复 4xx ⇒ 清键（这一笔有结论，不等同网络失败）', async () => {
  const storage = memStorage({ [STORAGE_KEY]: JSON.stringify(SESSION) })
  const doc = fakeDom()
  const f = routeFetch({
    '/api/worker/quality/inspections': { status: 409, body: { success: false, error: { code: 'QUALITY_REWORK_PENDING', message: '这一件已记「做工返工」，正在等复检' } } },
  })
  const api = createApi({ fetchImpl: f, storage, baseUrl: '' })
  const app = createApp({ doc, api, location: 'https://app.migaozn.com/w/', storage, terminal: null })
  app.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
  app.dispatch({ type: 'pages', pages: ['report', 'inspect'] })
  app.dispatch({ type: 'resolved', view: VIEW })
  app.dispatch({ type: 'qualityLoaded', latest: null, records: [], reasons: REASONS })
  app.dispatch({ type: 'qualityFormOpen' })
  app.dispatch({ type: 'qualityReasonSelected', code: 'fabric_stain' })
  doc.getElementById('wh5-quality-reason').value = '右帘下摆'
  await doc.fire('wh5-quality-submit')

  assert.equal(storage.getItem(PENDING_QUALITY_REQUEST_KEY), null, '服务端答复过 ⇒ 清键')
  assert.match(doc.html, /正在等复检/, '服务端业务文案原样上屏')
  app.destroy()
})

test('④ 共用设备：另一个工人不得复用上一个人的未确认质检键', async () => {
  const storage = memStorage({
    [STORAGE_KEY]: JSON.stringify(SESSION),
    [PENDING_QUALITY_REQUEST_KEY]: JSON.stringify({
      workerId: 'w-9', requestId: 'key-of-w-9', fingerprint: JSON.stringify(['item-1', 'JG-001', 'rework', 'fabric_stain', '右帘下摆', false]),
    }),
  })
  const doc = fakeDom()
  const f = routeFetch({ '/api/worker/quality/inspections': { status: 500, body: { success: false } } })
  const api = createApi({ fetchImpl: f, storage, baseUrl: '' })
  const app = createApp({ doc, api, location: 'https://app.migaozn.com/w/', storage, terminal: null })
  app.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'A017', idleMinutes: 15 } })
  app.dispatch({ type: 'pages', pages: ['report', 'inspect'] })
  app.dispatch({ type: 'resolved', view: VIEW })
  app.dispatch({ type: 'qualityLoaded', latest: null, records: [], reasons: REASONS })
  app.dispatch({ type: 'qualityFormOpen' })
  app.dispatch({ type: 'qualityReasonSelected', code: 'fabric_stain' })
  doc.getElementById('wh5-quality-reason').value = '右帘下摆'
  await doc.fire('wh5-quality-submit')

  const key = f.calls.find((c) => c.method === 'POST')?.headers['X-Client-Request-Id']
  assert.notEqual(key, 'key-of-w-9', '跨工人复用会把他人的质检单回放给当前工人')
  app.destroy()
})
