// case_ids: BM-057
//
// 「记住密码」（issue #10785，用户 2026-12-28）：工人 H5 登录页（`/b/report/`，终端 WebView 同此页）——
// 勾选「记住密码」+ 登录成功 ⇒ 本机记住企业编码 / 工号 / PIN，下次打开自动预填并勾选；未勾选 ⇒ 清掉已记住的。
// 判定看**渲染出的表单**与**本地存储**（真装配层 `createApp` + 假 DOM + 假 fetch）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createApi } from '../src/api.mjs'
import { createApp } from '../src/app.mjs'

const REMEMBER_KEY = 'migao:worker-h5:remember'

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  }
}

function makeDom(rootId) {
  let html = ''
  const byId = new Map()
  let all = []
  const mkEl = (tag, attrs) => {
    const dataset = {}
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v
    }
    const el = {
      tag, attrs, dataset,
      value: tag === 'input' && attrs.value !== undefined ? attrs.value : '',
      checked: 'checked' in attrs,
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn) },
      classList: { contains: (c) => (attrs.class ?? '').split(/\s+/).includes(c) },
    }
    return el
  }
  const root = { get innerHTML() { return html }, set innerHTML(v) { html = v; reindex() } }
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*"([^"]*)")?/g
  function reindex() {
    byId.clear(); all = []
    const tagRe = /<([a-zA-Z][\w-]*)((?:"[^"]*"|[^>"])*)>/g
    let m
    while ((m = tagRe.exec(html))) {
      const attrs = {}
      attrRe.lastIndex = 0
      let a
      while ((a = attrRe.exec(m[2]))) attrs[a[1]] = a[2] ?? ''
      const el = mkEl(m[1], attrs)
      all.push(el)
      if (el.attrs.id) byId.set(el.attrs.id, el)
    }
    byId.set(rootId, root)
  }
  reindex()
  return {
    get html() { return html },
    get visibilityState() { return 'visible' },
    getElementById: (id) => byId.get(id),
    querySelector: (sel) => all.find((e) => e.attrs.id === sel.replace(/^#/, '')) ?? null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    async click(sel) {
      const el = byId.get(sel.replace(/^#/, ''))
      if (!el) throw new Error(`找不到可点元素：${sel}`)
      for (const fn of el.listeners.click ?? []) await fn({ preventDefault() {} })
      return el
    },
    setValue(id, v) {
      const el = byId.get(id)
      if (!el) throw new Error(`找不到 #${id}`)
      el.value = String(v)
    },
    setChecked(id, v) {
      const el = byId.get(id)
      if (!el) throw new Error(`找不到 #${id}`)
      el.checked = Boolean(v)
    },
  }
}

/** fetch 替身：登录可配成功 / 失败；其余端点回最小可用形状 */
function makeFetch(loginResponder) {
  let calls = 0
  const fn = async (url, init = {}) => {
    if (url.endsWith('/api/worker/login')) return loginResponder(++calls, init)
    if (url.endsWith('/api/worker/me')) return resp({ success: true, data: { worker_id: 'w1', worker_name: '张三', pages: ['report'] } })
    if (url.endsWith('/api/worker/production/current-worker')) return resp({ success: true, data: { worker_id: 'w1', worker_no: 'W007', worker_name: '张三' } })
    return resp({ success: true, data: {} })
  }
  return fn
}
const resp = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })
const loginOk = () => resp({ success: true, data: { session_id: 's-1', worker_id: 'w1', worker_no: 'W007', worker_name: '张三', idle_minutes: 43200 } })
const loginFail = () => resp({ success: false, error: { code: 'AUTH_FAILED', message: '工号或 PIN 不正确，请核对工号与 PIN 后重试' } }, 401)

function boot(storage, fetchImpl = makeFetch(loginOk)) {
  const doc = makeDom('worker-h5-root')
  const api = createApi({ storage, fetchImpl })
  const app = createApp({ doc, api, location: { href: 'https://app.migaozn.com/b/report/', replace() {} }, storage })
  app.dispatch({ type: 'notice', notice: null }) // 触发一次 draw ⇒ 登录页上屏 / 按钮挂上事件
  return { doc, app }
}

test('🔴 ① 登录页有「记住密码」勾选框；未记住过 ⇒ 不勾选、PIN 不预填', () => {
  const storage = makeStorage()
  const { doc, app } = boot(storage)
  try {
    assert.match(doc.html, /id="wh5-remember"[^>]*type="checkbox"/)
    assert.match(doc.html, /记住密码/)
    assert.ok(!/id="wh5-remember"[^>]*\bchecked\b/.test(doc.html), '未记住过 ⇒ 默认不勾选')
    assert.match(doc.html, /id="wh5-pin"[^>]*value=""/, '未记住过 ⇒ PIN 不预填')
  } finally { app.destroy() }
})

test('🔴 ② 勾选记住密码 + 登录成功 ⇒ 本地记住企业编码 / 工号 / PIN；再次打开自动预填并勾选', async () => {
  const storage = makeStorage()
  const { doc, app } = boot(storage)
  try {
    doc.setValue('wh5-enterprise-code', 'migao')
    doc.setValue('wh5-worker-no', 'W007')
    doc.setValue('wh5-pin', '246810')
    doc.setChecked('wh5-remember', true)
    await doc.click('#wh5-login')
    const saved = JSON.parse(storage.getItem(REMEMBER_KEY) ?? 'null')
    assert.deepEqual(saved, { enterpriseCode: 'migao', workerNo: 'W007', pin: '246810' })
  } finally { app.destroy() }

  const second = boot(storage)
  try {
    assert.match(second.doc.html, /id="wh5-enterprise-code"[^>]*value="migao"/)
    assert.match(second.doc.html, /id="wh5-worker-no"[^>]*value="W007"/)
    assert.match(second.doc.html, /id="wh5-pin"[^>]*value="246810"/)
    assert.match(second.doc.html, /id="wh5-remember"[^>]*\bchecked\b/, '记住过 ⇒ 默认勾选')
  } finally { second.app.destroy() }
})

test('🔴 ③ 未勾选记住密码 + 登录成功 ⇒ 清掉已记住的（不再免输）', async () => {
  const storage = makeStorage({ [REMEMBER_KEY]: JSON.stringify({ enterpriseCode: 'migao', workerNo: 'W007', pin: '246810' }) })
  const { doc, app } = boot(storage)
  try {
    // 预填来自记住值；取消勾选后登录成功
    doc.setChecked('wh5-remember', false)
    await doc.click('#wh5-login')
    assert.equal(storage.getItem(REMEMBER_KEY), null)
  } finally { app.destroy() }
})

test('🔴 ④ 登录失败不写、不清已记住的', async () => {
  const seed = JSON.stringify({ enterpriseCode: 'migao', workerNo: 'W007', pin: '246810' })
  const storage = makeStorage({ [REMEMBER_KEY]: seed })
  const { doc, app } = boot(storage, makeFetch(loginFail))
  try {
    doc.setValue('wh5-pin', 'wrong')
    doc.setChecked('wh5-remember', true)
    await doc.click('#wh5-login')
    assert.equal(storage.getItem(REMEMBER_KEY), seed, '失败不动已记住的凭据')
  } finally { app.destroy() }
})
