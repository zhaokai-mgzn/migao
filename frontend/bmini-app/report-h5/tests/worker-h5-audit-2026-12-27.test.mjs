// case_ids: PG-018, BM-006, DF-017, BM-045, BM-061, PG-047, PG-098, MC-156, PG-082, PG-086, PG-099, PG-065, UI-137
//
// 工人端终端 H5（`/b/report/`）UI/UX 审计（issue #10604）—— W1~W19 的实例判据。
//
// 本文件只钉**可确定性复算**的那一部分（源码 / 纯函数 / 渲染结果 / CSS 规则）；需要真实
// 布局引擎的几何（390 / 1024 无横向溢出、触达高度）由本机 Chromium 探针与
// `worker-h5-flex-gap-guard.test.mjs`（类级守卫）共同覆盖，PR body 里记读数。
//
// 每条用例 = 一个审计发现（W#），红证见 PR body 的红→绿记录。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createApi, STORAGE_KEY } from '../src/api.mjs'
import { parseScanInput } from '../src/scan-input.mjs'
import { boot, createApp } from '../src/app.mjs'
import { initialState, PAGE_INSPECT, PAGE_REPORT, reduce, renderPage } from '../src/render.mjs'
import {
  initialMachineState,
  MACHINE_REWORK_REASONS,
  renderCalc,
  renderDetail,
  renderMachine,
  renderScan,
} from '../src/machine.mjs'
import { createMachineApp } from '../src/machine-app.mjs'
import { renderReworkForbidden, REWORK_FORBIDDEN } from '../src/rework.mjs'
import { createPieceworkApp } from '../src/piecework-app.mjs'
import { renderPiecework } from '../src/piecework.mjs'
import { buildShipLabelRows } from '../../shared/worker/shipment.mjs'
import { renderReadyOrders, renderShipLabel } from '../src/shipment.mjs'
import { createShipmentApp } from '../src/shipment-app.mjs'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const CSS = read('../src/styles.css')
const stripCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

// ══════════════════════════════════════════════════════════════════════════════
// CSS 规则解析（只问「有没有声明」，不问层叠优先级）
// ══════════════════════════════════════════════════════════════════════════════

function parseDecls(body) {
  const decls = {}
  for (const chunk of body.split(';')) {
    const at = chunk.indexOf(':')
    if (at < 0) continue
    const key = chunk.slice(0, at).trim().toLowerCase()
    const value = chunk.slice(at + 1).trim().replace(/\s+/g, ' ')
    if (key) decls[key] = value
  }
  return decls
}

function parseRules(css) {
  const src = stripCss(css)
  const out = []
  let buf = ''
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '{') {
      let depth = 1
      let j = i + 1
      while (j < src.length && depth > 0) {
        if (src[j] === '{') depth += 1
        else if (src[j] === '}') depth -= 1
        j += 1
      }
      const body = src.slice(i + 1, j - 1)
      const selector = buf.trim().replace(/\s+/g, ' ')
      if (selector.startsWith('@')) out.push(...parseRules(body))
      else if (selector) out.push({ selector, decls: parseDecls(body) })
      buf = ''
      i = j
      continue
    }
    if (ch === '}') {
      buf = ''
      i += 1
      continue
    }
    buf += ch
    i += 1
  }
  return out
}

const RULES = parseRules(CSS)

function declsOf(selector) {
  const out = {}
  for (const rule of RULES) {
    if (rule.selector.split(',').some((s) => s.trim() === selector)) Object.assign(out, rule.decls)
  }
  return out
}

function hasActive(selector) {
  return RULES.some((rule) => rule.selector.split(',').some((s) => s.trim() === `${selector}:active`)
    && Object.keys(rule.decls).some((k) => ['background', 'transform', 'color', 'border-color'].includes(k)))
}

/** `@media (min-width: 768px)` 等媒体块里的规则（展开 → 合并同选择器声明）。 */
function mediaDecls(mediaPrefix) {
  const src = stripCss(CSS)
  const merged = new Map()
  let idx = 0
  while (idx < src.length) {
    const at = src.indexOf(mediaPrefix, idx)
    if (at < 0) break
    const brace = src.indexOf('{', at)
    if (brace < 0) break
    let depth = 1
    let j = brace + 1
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth += 1
      else if (src[j] === '}') depth -= 1
      j += 1
    }
    const body = src.slice(brace + 1, j - 1)
    for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const sel of m[1].split(',').map((s) => s.trim())) {
        if (!sel) continue
        merged.set(sel, { ...(merged.get(sel) ?? {}), ...parseDecls(m[2]) })
      }
    }
    idx = j
  }
  return merged
}

// ══════════════════════════════════════════════════════════════════════════════
// 最小假 DOM（装配层用例用；与既有 worker-h5 测试同口径）
// ══════════════════════════════════════════════════════════════════════════════

function fakeDom(rootId) {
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
      tag, attrs, dataset, value: '', listeners: {}, style: {}, scrollHeight: 0, offsetHeight: 0,
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn) },
      classList: { contains: (c) => (attrs.class ?? '').split(/\s+/).includes(c) },
      disabled: 'disabled' in attrs,
      scrollIntoView() {},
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
    byId.set(rootId, root)
  }
  const matches = (el, sel) => {
    const idPart = sel.match(/^#([\w-]+)/)
    if (idPart) return el.attrs.id === idPart[1]
    const classPart = sel.match(/^\.([\w-]+)/)
    if (classPart) return el.classList.contains(classPart[1])
    const attrPart = sel.match(/^\[([\w-]+)\]$/)
    if (attrPart) return attrPart[1] in el.attrs
    return false
  }
  reindex()
  return {
    get html() { return html },
    get visibilityState() { return 'visible' },
    defaultView: {},
    head: { appendChild() {} },
    createElement: () => ({ style: {}, id: '', textContent: '' }),
    getElementById: (id) => byId.get(id),
    querySelectorAll: (sel) => all.filter((el) => matches(el, sel)),
    querySelector: (sel) => all.find((el) => matches(el, sel)) ?? null,
    addEventListener(type, fn) { (docListeners.get(type) ?? docListeners.set(type, []).get(type)).push(fn) },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) ?? []
      const i = list.indexOf(fn)
      if (i >= 0) list.splice(i, 1)
    },
    click(sel) {
      const el = sel.startsWith('#') ? byId.get(sel.slice(1)) : all.find((e) => matches(e, sel))
      if (!el) throw new Error(`假 DOM 里找不到元素：${sel}`)
      for (const fn of el.listeners.click ?? []) fn({ preventDefault() {} })
    },
    fire(id, type = 'click') {
      const el = byId.get(id)
      if (!el) throw new Error(`假 DOM 里找不到 #${id}`)
      for (const fn of el.listeners[type] ?? []) fn({ preventDefault() {} })
    },
    setValue(id, v) {
      const el = byId.get(id)
      if (!el) throw new Error(`假 DOM 里找不到 #${id}`)
      el.value = String(v)
      return el
    },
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

/** 机台页假 doc（装配层只用到 root / getElementById / querySelector / addEventListener）。 */
function machineDoc() {
  const listeners = new Map()
  const handlers = new Map()
  const root = { innerHTML: '' }
  return {
    root,
    get html() { return root.innerHTML },
    getElementById: (id) => (id === 'machine-root' ? root : null),
    querySelectorAll: () => [],
    querySelector: (sel) => ({ dataset: {}, addEventListener: (type, fn) => handlers.set(sel, [fn]) }),
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: () => {},
    click(sel) { for (const fn of handlers.get(sel) ?? []) fn() },
    type(text) {
      for (const ch of [...text, 'Enter']) {
        for (const fn of listeners.get('keydown') ?? []) fn({ key: ch, preventDefault() {} })
      }
    },
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const SESSION = JSON.stringify({ sessionId: 'sess-1', workerId: 'w-1', workerNo: 'W-001', workerName: '张师傅' })

const WORKER = { workerName: '张师傅', workerNo: 'W-001', idleMinutes: 43200 }
const VIEW = {
  set_no: 'JG-001',
  position: { order_item_id: 'item-1', position_name: '布帘' },
  operation: { operation_id: 'op-1', logical_name: '定型', qty: 2, unit: '米' },
  completed: false,
  rework_records: [],
}

function baseState(overrides = {}) {
  return { ...initialState(), ...overrides }
}

// ══════════════════════════════════════════════════════════════════════════════
// W1：质检读面的 reasons 必须在 API 层映射
// ══════════════════════════════════════════════════════════════════════════════

test('W1 质检读面（API 层）映射 reasons ⇒ reducer 喂表单出问题类型短语', async () => {
  const reasons = [{ code: 'fabric_stain', label: '布面污渍' }, { code: 'stitching_defect', label: '走线不良' }]
  const api = createApi({
    storage: memStorage({ [STORAGE_KEY]: SESSION }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { order_item_id: 'item-1', latest: null, records: [], reasons } }),
    }),
    baseUrl: '',
  })
  const d = await api.qualityLatest('item-1', 'JG-001')
  assert.deepEqual(d.reasons, reasons, 'qualityLatest 必须把服务端 reasons 透出（审计 W1：漏映射 ⇒ 表单永显「读取中」）')

  let s = reduce(baseState(), { type: 'worker', worker: WORKER })
  s = reduce(s, { type: 'pages', pages: [PAGE_REPORT, PAGE_INSPECT] })
  s = reduce(s, { type: 'resolved', view: VIEW })
  s = reduce(s, { type: 'qualityLoaded', latest: d.latest, records: d.records, reasons: d.reasons })
  s = reduce(s, { type: 'qualityFormOpen' })
  const html = renderPage(s)
  assert.match(html, /data-quality-reason="fabric_stain"[^>]*>布面污渍</, 'API 回来的 reasons 必须能渲染出问题类型')
  assert.equal(html.includes('wh5-quality-reasons-empty'), false, '不再停在「问题类型读取中…」')
})

test('W1 缺 reasons 键 ⇒ 归一到空数组（不 undefined）', async () => {
  const api = createApi({
    storage: memStorage({ [STORAGE_KEY]: SESSION }),
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: { order_item_id: 'item-1', latest: null, records: [] } }) }),
    baseUrl: '',
  })
  const d = await api.qualityLatest('item-1')
  assert.deepEqual(d.reasons, [])
})

// ══════════════════════════════════════════════════════════════════════════════
// W2：/b/report/ 页面路径不是码
// ══════════════════════════════════════════════════════════════════════════════

test('W2 /b/report/ 与页面路径不得被当成码；/s/<code> 与 /w/<token> 照旧', () => {
  assert.equal(parseScanInput('https://app.migaozn.com/b/report/'), '', '/b/report/ 末段 report 不是码')
  assert.equal(parseScanInput('https://app.migaozn.com/b/report/?page=report&keep=1'), '', '?page= 也不是码')
  assert.equal(parseScanInput('https://app.migaozn.com/b/report/machine.html'), '', '.html 页面不是码')
  assert.equal(parseScanInput('https://app.migaozn.com/w/machine.html'), '', '.html 页面不是码')
  assert.equal(parseScanInput('https://app.migaozn.com/w/piecework.html'), '', '.html 页面不是码')
  assert.equal(parseScanInput('https://app.migaozn.com/w/?page=cut_calc'), '', '设备预设路径不是码')
  // 反向（防恒真）：明确短链形态仍要取得到
  assert.equal(parseScanInput('https://app.migaozn.com/s/7K3M9QP2'), '7K3M9QP2', '/s/<code> 照旧')
  assert.equal(parseScanInput('https://app.migaozn.com/w/tok-abc'), 'tok-abc', '/w/<token> 照旧')
  assert.equal(parseScanInput('https://app.migaozn.com/b/report/?t=tok-1'), 'tok-1', 'query ?t= 照旧')
})

test('W2 已登录落在 /b/report/：boot 不把页面名当码（零解析请求、无假「订单不存在」）', async () => {
  const saved = { document: globalThis.document, localStorage: globalThis.localStorage, location: globalThis.location, fetch: globalThis.fetch }
  const scanCalls = []
  const fetchImpl = async (url) => {
    const path = String(url).split('?')[0]
    if (path === '/api/worker/production/scan' || path === '/api/worker/production/scan/complete') scanCalls.push(url)
    if (path === '/api/worker/production/current-worker') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { worker_id: 'w-1', worker_no: 'W-001', worker_name: '张师傅' } }) }
    }
    if (path === '/api/worker/me') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { worker_id: 'w-1', worker_name: '张师傅', pages: ['report'] } }) }
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) }
  }
  const root = { innerHTML: '' }
  const doc = { getElementById: (id) => (id === 'worker-h5-root' ? root : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} }
  const storage = memStorage({ [STORAGE_KEY]: SESSION })
  globalThis.document = doc
  globalThis.localStorage = storage
  globalThis.location = { href: 'https://app.migaozn.com/b/report/' }
  globalThis.fetch = fetchImpl
  let app = null
  try {
    app = await boot()
  } finally {
    Object.assign(globalThis, saved)
  }
  try {
    assert.deepEqual(scanCalls, [], '/b/report/ 不是码 ⇒ 不得发解析请求')
    assert.equal(root.innerHTML.includes('id="wh5-scan-hint"'), true, '仍是扫码指路')
    assert.equal(root.innerHTML.includes('id="wh5-error"'), false, '不得出现假错误（订单不存在）')
  } finally {
    app?.destroy()
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// W4：出库单「电话」行可折行（11 位号码不再被省略号截断）
// ══════════════════════════════════════════════════════════════════════════════

test('W4 出库单电话行 multiline + 纸面 DOM 带 wrap 类（单行省略规则只作用于非 wrap 行）', () => {
  const order = {
    order_no: 'SO-20260901-001', customer_name: '张三', customer_phone: '13900002636',
    customer_address: '洛阳市涧西区某某路 18 号', total_sets: 1,
  }
  const phone = buildShipLabelRows(order).find((r) => r.key === 'customer_phone')
  assert.equal(phone.value, '13900002636', '11 位号码必须完整进标签行')
  assert.equal(phone.multiline, true, '共享标签行模型：电话行必须允许折行（#10270 标签不截断口径）')
  const html = renderShipLabel(order)
  assert.match(html, /class="wh5-label-row wh5-label-row-wrap" data-label-key="customer_phone"/)
  assert.match(html, /<dd class="wh5-label-value">13900002636<\/dd>/, '号码全文在 DOM 里（不截断）')
  const css = stripCss(CSS)
  assert.match(css, /\.wh5-label-row:not\(\.wh5-label-row-wrap\)\s+\.wh5-label-value\s*\{[^}]*text-overflow:\s*ellipsis/, '单行截断只留给非 wrap 行')
})

// ══════════════════════════════════════════════════════════════════════════════
// W5：报返工原因行可换行（独立类），#10153 的 3 字 nowrap 守卫保留
// ══════════════════════════════════════════════════════════════════════════════

const POSITION = {
  order_item_id: 'it-1', position_kind: '布帘', position_name: '布帘', product_name: '全遮光布窗帘',
  width: 3.5, height: 2.7, craft: '韩褶', curtain_type: '布帘', cutting_mode: '定高买宽', fullness: 2,
  position_remark: '左窗', fabric_meters: 8.1, base: 2.7, cutting_height: 3.028,
  rounding: { mode: 'half_up', digits: 3 }, hits: [], misses: [], missing: [], missing_reason: null,
}

function machineScreen(overrides = {}) {
  return {
    ...initialMachineState(),
    mode: 'detail',
    worker: { workerName: '张三' },
    token: '7K3M9QP2',
    data: { order: { customer_name: '张女士', set_count: 1 }, positions: [POSITION], batch_required: false, batch_no: null },
    ...overrides,
  }
}

test('W5 报返工原因行用独立类换行；#10153 的 .wh5-machine__actions 3 字 nowrap 规则原样保留', () => {
  assert.match(declsOf('.wh5-machine__rework-actions')['flex-wrap'] ?? '', /wrap/, '报返工原因行必须允许换行')
  const open = renderMachine(machineScreen({ reworkOpen: true }))
  assert.match(open, /class="wh5-machine__actions wh5-machine__rework-actions"/, '原因行用独立类（不影响主/次按钮行）')
  for (const reason of MACHINE_REWORK_REASONS) {
    assert.ok(open.includes(`data-machine-rework-reason="${reason}"`), `原因按钮 ${reason} 在`)
  }
  const guarded = CSS.match(/\.wh5-machine__actions\s*>\s*\.wh5-machine__cta,\s*\.wh5-machine__actions\s*>\s*\.wh5-machine__back\s*\{([^}]*)\}/)
  assert.ok(guarded, '#10153 守卫规则必须还在')
  assert.match(guarded[1], /white-space:\s*nowrap/)
  assert.match(guarded[1], /flex:\s*0\s+0\s+auto/)
})

// ══════════════════════════════════════════════════════════════════════════════
// W6：PAD（≥768）覆盖
// ══════════════════════════════════════════════════════════════════════════════

test('W6 PAD ≥768：入口 / 质检原因 / 记录 / 规格 / 计件 / 批次标签 / 员工入口都有覆盖', () => {
  const pad = mediaDecls('@media (min-width: 768px)')
  const required = {
    '.wh5-entry': ['min-height', 'font-size'],
    '.wh5-q-reason-chip': ['min-height', 'font-size'],
    '.wh5-record-title': ['font-size'],
    '.wh5-record-time': ['font-size'],
    '.wh5-q-meta': ['font-size'],
    '.wh5-q-reason': ['font-size'],
    '.wh5-spec-row': ['font-size'],
    '.wh5-label': ['font-size'],
    '.wh5-piecework-detail': ['min-height', 'font-size'],
    '.wh5-piecework-day-title': ['font-size'],
    '.wh5-employee-entry': ['min-height'],
    '.wh5-employee-entry-title': ['font-size'],
    '.wh5-employee-entry-sub': ['font-size'],
  }
  const missing = []
  for (const [selector, props] of Object.entries(required)) {
    const decls = pad.get(selector) ?? {}
    for (const prop of props) if (!decls[prop]) missing.push(`${selector} ${prop}`)
  }
  assert.deepEqual(missing, [], `PAD 断点仍缺这些声明（审计 W6）：\n  ${missing.join('\n  ')}`)
  const entryHeight = Number.parseFloat(pad.get('.wh5-entry')?.['min-height'] ?? '0')
  assert.ok(entryHeight >= 88, `PAD 入口按钮高度 ${entryHeight}px < 88px（本模块口径）`)
})

// ══════════════════════════════════════════════════════════════════════════════
// W7：机台详情 / 计算器页头也有「切换工人」
// ══════════════════════════════════════════════════════════════════════════════

test('W7 机台详情屏与计算器屏头都常驻「切换工人」（有工人时）', () => {
  const detail = renderDetail(machineScreen())
  assert.match(detail, /id="wh5-machine-switch-worker"[^>]*>切换工人</, '详情屏头必须能切换工人（涉计件归属）')
  const calc = renderCalc(machineScreen({ mode: 'calc' }))
  assert.match(calc, /id="wh5-machine-switch-worker"[^>]*>切换工人</, '计算器屏头同样要能切换工人')
  // 未登录（没有工人）时不给「切换工人」（没有可切换的身份）
  assert.equal(renderScan({ ...initialMachineState(), worker: null }).includes('wh5-machine-switch-worker'), false)
})

test('W7 在详情屏点「切换工人」⇒ 清本机身份 + 回登录页', async () => {
  const doc = machineDoc()
  const storage = memStorage({ [STORAGE_KEY]: SESSION })
  const navigations = []
  const api = createApi({
    storage,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: {} }) }),
    baseUrl: '',
  })
  const app = createMachineApp({ doc, api, storage, location: { replace: (u) => navigations.push(u) } })
  app.dispatch({ type: 'worker', worker: { workerName: '张三' } })
  app.dispatch({ type: 'scanned', data: machineScreen().data, token: '7K3M9QP2' })
  assert.match(doc.root.innerHTML, /id="wh5-machine-switch-worker"/, '前置：详情屏上真的有控件')
  doc.click('#wh5-machine-switch-worker')
  await tick()
  assert.equal(api.worker(), null, '切换工人必须清本机身份')
  assert.deepEqual(navigations, ['./'], '换到登录页')
})

// ══════════════════════════════════════════════════════════════════════════════
// W8：表单说明在重绘（点 chip / 提交中 / 失败）后保留
// ══════════════════════════════════════════════════════════════════════════════

test('W8 质检表单：点问题类型 / 提交中 / 失败重绘后说明文本仍在', () => {
  let s = reduce(baseState(), { type: 'worker', worker: WORKER })
  s = reduce(s, { type: 'pages', pages: [PAGE_REPORT, PAGE_INSPECT] })
  s = reduce(s, { type: 'resolved', view: VIEW })
  s = reduce(s, { type: 'qualityLoaded', latest: null, records: [], reasons: [{ code: 'fabric_stain', label: '布面污渍' }] })
  s = reduce(s, { type: 'qualityFormOpen' })
  s = reduce(s, { type: 'qualityReasonText', text: '右帘下摆 10cm' })
  s = reduce(s, { type: 'qualityReasonSelected', code: 'fabric_stain' })
  assert.match(renderPage(s), /id="wh5-quality-reason"[^>]*>右帘下摆 10cm<\/textarea>/, '点问题类型（整页重绘）后说明不丢')
  s = reduce(s, { type: 'qualitySubmitting' })
  assert.match(renderPage(s), /id="wh5-quality-reason"[^>]*>右帘下摆 10cm<\/textarea>/, '提交中重绘后说明不丢')
  s = reduce(s, { type: 'qualityFormError', error: '服务端拒绝' })
  assert.match(renderPage(s), /id="wh5-quality-reason"[^>]*>右帘下摆 10cm<\/textarea>/, '失败重绘后说明不丢')
})

test('W8 返工表单：提交中 / 失败重绘后说明文本仍在', () => {
  let s = reduce(baseState(), { type: 'worker', worker: WORKER })
  s = reduce(s, { type: 'resolved', view: VIEW })
  s = reduce(s, { type: 'reworkFormOpen' })
  s = reduce(s, { type: 'reworkReasonText', text: '布面污渍' })
  s = reduce(s, { type: 'reworkSubmitting' })
  assert.match(renderPage(s), /id="wh5-rework-reason"[^>]*>布面污渍<\/textarea>/, '提交中重绘后返工说明不丢')
  s = reduce(s, { type: 'reworkFormError', error: '服务端拒绝' })
  assert.match(renderPage(s), /id="wh5-rework-reason"[^>]*>布面污渍<\/textarea>/, '失败重绘后返工说明不丢')
})

// ══════════════════════════════════════════════════════════════════════════════
// W9：扫码/自动报工文案说真
// ══════════════════════════════════════════════════════════════════════════════

test('W9 扫码指引：不承诺「扫到就自动报工不用点」；终端壳里不再写微信/相机', () => {
  const phone = renderPage({ ...baseState(), worker: WORKER, terminal: null }, null)
  assert.equal(phone.includes('不用再点按钮'), false, '不得再承诺「扫到就自动报工，不用再点按钮」')
  assert.match(phone, /通常/, '文案要留余地：通常自动报工')
  assert.match(phone, /核对批次|选工序/, '要说明需要核对批次/选工序时点【报工】')
  assert.match(phone, /【报工】|报工/, '要指明手点入口')
  // 终端壳（有桥）⇒ 扫码枪/水洗唛指引，而不是手机相机
  const shell = renderPage({ ...baseState(), worker: WORKER, terminal: { post() {} } }, null)
  assert.match(shell, /扫码枪/, '终端壳的扫码指引应是「扫码枪」')
  assert.equal(/微信扫一扫|手机相机/.test(shell), false, '终端上不得写微信扫一扫 / 手机相机')
})

// ══════════════════════════════════════════════════════════════════════════════
// W10：跨页入口 / 期间 tab / 问题类型 chip / 机台 tab·chip·hit 的 :active 反馈
// ══════════════════════════════════════════════════════════════════════════════

test('W10 缺 :active 反馈的控件逐个补上（显式规则，不合并选择器）', () => {
  const missing = ['.wh5-entry', '.wh5-piecework-range', '.wh5-q-reason-chip', '.wh5-q-choice',
    '.wh5-piecework-detail', '.wh5-machine__tab', '.wh5-machine__chip', '.wh5-machine__hit']
    .filter((sel) => !hasActive(sel))
  assert.deepEqual(missing, [], `这些控件仍没有按下反馈（审计 W10）：\n  ${missing.join('\n  ')}`)
  // 不变量：既有 4 个 :active 仍在
  for (const sel of ['.wh5-primary', '.wh5-ghost', '.wh5-choice', '.wh5-op-choice']) {
    assert.equal(hasActive(sel), true, `${sel} 既有的 :active 不得退场`)
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// W11：计件读失败 / 返工 403 的同页重试
// ══════════════════════════════════════════════════════════════════════════════

test('W11 计件读失败 ⇒ 有「重新读取」且点了会重新拉读数', async () => {
  const doc = fakeDom('piecework-root')
  let calls = 0
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    readPiecework: async () => {
      calls += 1
      if (calls === 1) throw new Error('读取失败，请重试')
      return { worker_name: '张三', period: '2026-10', amount_total: 7.2, qty_total: 0, records: [], lines: [{ operation: '精裁', logical_name: '精裁', position: '布帘', qty: 1, amount: 7.2 }], unpriced: { qty: 0, operations: [] } }
    },
  }
  const app = createPieceworkApp({ doc, api, location: 'https://x/w/piecework.html' })
  await app.boot()
  assert.match(doc.html, /id="wh5-piecework-error"/, '前置：读失败显式上屏')
  assert.match(doc.html, /id="wh5-piecework-retry"[^>]*>重新读取</, '读失败必须有同页重试')
  doc.click('#wh5-piecework-retry')
  await tick()
  assert.equal(calls, 2, '点重新读取必须真的再拉一次读数')
  assert.match(doc.html, /id="wh5-piecework-total"[^>]*>¥7\.20</, '重试成功后回到读数')
})

test('W11 返工 403 视图 ⇒ 有「重新读取」（权限刚开通时不用离开页面）', () => {
  const html = renderReworkForbidden()
  assert.match(html, /id="wh5-rework-retry"[^>]*>重新读取</, '403 也要给同页重试（审计 W11）')
  assert.match(html, /id="wh5-rework-forbidden"/, '仍然保留 403 的专属说明')
  assert.ok(html.includes(REWORK_FORBIDDEN), '403 文案不变')
  assert.match(html, /管理员/, '仍须说清找谁开通')
})

// ══════════════════════════════════════════════════════════════════════════════
// W12：机台错误文案按类型分流
// ══════════════════════════════════════════════════════════════════════════════

test('W12 未登录 / 登录失效 ⇒ 只给登录指引，不再让工人反复扫必然失败的码', () => {
  const auth = renderScan({
    ...initialMachineState(), mode: 'error', worker: null, errorKind: 'auth',
    error: '登录已失效：请先用工号 + PIN 登录本台设备，再扫码',
  })
  assert.equal(auth.includes('请重新扫一次水洗唛'), false, '认证态不得再提示重扫')
  assert.match(auth, /id="wh5-machine-login"/, '认证态必须给登录入口')
  assert.match(auth, /登录/)

  const code = renderScan({
    ...initialMachineState(), mode: 'error', worker: { workerName: '张三' },
    errorKind: 'code', error: '订单不存在',
  })
  assert.match(code, /请重新扫一次水洗唛/, '码本身无效才提示重扫')
})

test('W12 网络失败 ⇒ 明说网络 + 给重试按钮（不误报成码坏了）；装配层打上 errorKind', async () => {
  const doc = machineDoc()
  const storage = memStorage({ [STORAGE_KEY]: SESSION })
  const api = createApi({
    storage,
    fetchImpl: async () => { throw new TypeError('Failed to fetch') },
    baseUrl: '',
  })
  const app = createMachineApp({ doc, api, storage })
  app.dispatch({ type: 'worker', worker: { workerName: '张三' } })
  doc.type('TOK-1')
  await tick()
  assert.equal(app.state.mode, 'error')
  assert.equal(app.state.errorKind, 'network', '传输层失败必须归为 network（不是码无效）')
  assert.equal(app.state.retryToken, 'TOK-1', '保留这次扫到的码供重试')
  const html = doc.root.innerHTML
  assert.match(html, /网络/, '文案要说网络')
  assert.match(html, /data-machine-retry/, '网络失败给重试按钮')
})

// ══════════════════════════════════════════════════════════════════════════════
// W13：机台首屏加载占位对比度
// ══════════════════════════════════════════════════════════════════════════════

test('W13 machine.html 加载占位用机台专用类（深底上走机台 muted），对比度 ≥4.5:1', () => {
  const html = read('../machine.html')
  assert.match(html, /<p class="wh5-machine__loading">正在读取…<\/p>/, '机台加载占位必须用机台专用类')
  assert.equal(/<p class="wh5-sub">/.test(html), false, '机台首屏不得再用浅色页的 .wh5-sub')
  const decls = declsOf('.wh5-machine__loading')
  assert.match(decls.color ?? '', /var\(--wh5-machine-muted\)/, '加载占位颜色必须是机台 muted')
  const tokens = {}
  for (const m of stripCss(CSS).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) tokens[m[1]] = m[2].trim()
  const luminance = (hex) => {
    const h = hex.replace('#', '')
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const fg = tokens['--wh5-machine-muted']
  const bg = tokens['--wh5-machine-bg']
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x)
  const ratio = (a + 0.05) / (b + 0.05)
  assert.ok(ratio >= 4.5, `机台加载占位对比度 ${ratio.toFixed(2)}:1 < 4.5:1`)
})

// ══════════════════════════════════════════════════════════════════════════════
// W14：取整枚举上屏 + missing_reason 内部指令
// ══════════════════════════════════════════════════════════════════════════════

test('W14 机台取整行说人话（四舍五入 / 进位 / 去尾），未知枚举不上屏', () => {
  const calcWith = (mode) => renderCalc(machineScreen({
    mode: 'calc',
    data: { order: {}, positions: [{ ...POSITION, rounding: { mode, digits: 3 } }], batch_required: false },
  }))
  assert.match(calcWith('half_up'), /四舍五入 · 3 位/, 'half_up ⇒ 四舍五入')
  assert.equal(calcWith('half_up').includes('half_up'), false, '内部枚举 half_up 不得上屏')
  assert.match(calcWith('up'), /进位/, 'up ⇒ 进位')
  assert.match(calcWith('down'), /去尾/, 'down ⇒ 去尾')
  const unknown = calcWith('some_internal_mode')
  assert.equal(unknown.includes('some_internal_mode'), false, '未知枚举也不得上屏')
  assert.match(unknown, /取整/)
})

// ══════════════════════════════════════════════════════════════════════════════
// W15：登录提交中
// ══════════════════════════════════════════════════════════════════════════════

test('W15 登录提交中：按钮禁用 + 「登录中…」；失败后恢复可点', async () => {
  assert.equal(baseState().loginSubmitting, false, '初值必须是非提交中')
  const busy = renderPage({ ...baseState(), loginSubmitting: true })
  assert.match(busy, /id="wh5-login"[^>]*disabled[^>]*>登录中…</, '提交中按钮要禁用并说登录中')

  const doc = fakeDom('worker-h5-root')
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const calls = []
  const api = {
    sessionId: () => null,
    worker: () => null,
    logout: async () => {},
    login: async (payload) => { calls.push(payload); await gate; const e = new Error('工号或 PIN 不正确'); e.code = 'AUTH_FAILED'; throw e },
  }
  const app = createApp({ doc, api, location: { href: 'https://app.migaozn.com/b/report/', replace() {} }, storage: null, terminal: null })
  app.dispatch({ type: 'notice', notice: null })
  doc.setValue('wh5-worker-no', 'W1')
  doc.setValue('wh5-pin', '1234')
  doc.setValue('wh5-enterprise-code', 'migao')
  doc.click('#wh5-login')
  await tick()
  assert.equal(app.state.loginSubmitting, true)
  assert.match(doc.html, /id="wh5-login"[^>]*disabled[^>]*>登录中…/, '在飞期间按钮禁用 + 文案')
  doc.click('#wh5-login')
  await tick()
  assert.equal(calls.length, 1, '连点两下只发一次登录（in-flight 闸）')
  release()
  await tick()
  assert.equal(app.state.loginSubmitting, false, '失败后必须复位')
  assert.match(doc.html, /id="wh5-login"[^>]*>登 录</, '失败后按钮恢复可点')
  app.destroy()
})

// ══════════════════════════════════════════════════════════════════════════════
// W16：出库单预览动作行在 390 不挤
// ══════════════════════════════════════════════════════════════════════════════

test('W16 出库单预览动作行允许换行，主打印按钮独占一行（文案不折成两行）', () => {
  assert.match(declsOf('.wh5-label-actions')['flex-wrap'] ?? '', /wrap/, '动作行必须允许换行')
  const printBtn = declsOf('.wh5-label-actions > #wh5-label-print')
  assert.match(printBtn.flex ?? '', /1\s+1\s+100%/, '主按钮「打印成品出库单」独占整行（其余两个一行）')
  // 三个按钮/文案都在
  const doc = fakeDom('shipment-root')
  const row = {
    order_id: 'o-1', order_no: 'SO-1', customer_name: '张三', customer_phone: '13900002636',
    customer_address: '地址', total_sets: 1, completed_sets: 1, created_at: '2026-09-01T10:00:00+08:00',
    logistics_type_label: '快递', logistics_company: '顺丰',
  }
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    listReadyShipments: async () => ({ items: [row] }),
  }
  const app = createShipmentApp({ doc, api, win: { print() {} }, search: '' })
  return app.boot().then(() => {
    doc.click('#wh5-label-0')
    const html = doc.html
    assert.match(html, /id="wh5-label-print"[^>]*>打印成品出库单</)
    assert.match(html, /id="wh5-label-complete"/)
    assert.match(html, /id="wh5-label-close"/)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// W17：ARIA 语义
// ══════════════════════════════════════════════════════════════════════════════

test('W17 内联预览不是模态对话框（role=region，无 aria-modal）', async () => {
  const doc = fakeDom('shipment-root')
  const row = {
    order_id: 'o-1', order_no: 'SO-1', customer_name: '张三', customer_phone: '13900002636',
    customer_address: '地址', total_sets: 1, completed_sets: 1, created_at: '2026-09-01T10:00:00+08:00',
    logistics_type_label: '快递', logistics_company: '顺丰',
  }
  const api = {
    sessionId: () => 'sess-1',
    currentWorker: async () => ({ workerName: '张三', workerNo: 'W-001' }),
    listReadyShipments: async () => ({ items: [row] }),
  }
  const app = createShipmentApp({ doc, api, win: { print() {} }, search: '' })
  await app.boot()
  doc.click('#wh5-label-0')
  assert.match(doc.html, /id="wh5-ship-label-sheet"[^>]*role="region"/, '内联预览是 region，不是 aria-modal dialog')
  assert.equal(doc.html.includes('aria-modal'), false, '没有焦点管理/遮罩就不许声明 aria-modal')
})

test('W17 期间切换不是假 tablist（role=group + aria-pressed），机台 tab 有选中语义', () => {
  const pw = renderPiecework({
    worker_name: '张三', period: '2026-10', range: 'this_month', amount_total: 0, qty_total: 0,
    qty_by_unit: [], records: [], lines: [], unpriced: { qty: 0, operations: [] },
  })
  assert.equal(pw.includes('role="tablist"'), false, '期间按钮不是 tablist（子项没 role=tab / aria-selected）')
  assert.match(pw, /id="wh5-piecework-ranges"[^>]*role="group"/)
  assert.match(pw, /id="wh5-piecework-range-this_month"[^>]*aria-pressed="true"/)

  const detail = renderDetail(machineScreen({
    data: {
      order: { customer_name: '张女士', set_count: 2 },
      positions: [POSITION, { ...POSITION, order_item_id: 'it-2', position_name: '纱帘', position_kind: '纱帘', scanned: false }],
      batch_required: false,
    },
  }))
  assert.match(detail, /data-machine-pick="0"[^>]*aria-pressed="true"/, '选中部位有 aria-pressed=true')
  assert.match(detail, /data-machine-pick="1"[^>]*aria-pressed="false"/, '未选中部位有 aria-pressed=false')
})

test('W17 通知 / 错误带 aria-live；报工详情与待出库列表有 h1', () => {
  let s = reduce(baseState(), { type: 'worker', worker: WORKER })
  s = reduce(s, { type: 'resolved', view: VIEW })
  s = reduce(s, { type: 'notice', notice: '已报工' })
  s = reduce(s, { type: 'error', error: '报工失败' })
  const page = renderPage(s)
  assert.match(page, /id="wh5-notice"[^>]*role="status"[^>]*aria-live="polite"|id="wh5-notice"[^>]*aria-live="polite"/, '通知有 role=status / aria-live')
  assert.match(page, /id="wh5-error"[^>]*role="alert"|id="wh5-error"[^>]*aria-live=/, '错误有 role=alert / aria-live')
  assert.match(page, /<h1[^>]*class="wh5-title"[^>]*>报工详情<\/h1>/, '报工详情页有 h1')

  const ready = renderReadyOrders({ items: [] })
  assert.match(ready, /<h1[^>]*class="wh5-title"[^>]*>待出库单<\/h1>/, '待出库列表有 h1')

  const machineErr = renderScan({ ...initialMachineState(), mode: 'error', errorKind: 'code', worker: { workerName: '张三' }, error: '订单不存在' })
  assert.match(machineErr, /role="alert"/, '机台错误大字有 aria-live/role')
  const machineReceipt = renderMachine(machineScreen({
    receipt: { nextOperation: { operation_id: 'op-2', logical_name: '车位', position: '布帘' } },
  }))
  assert.match(machineReceipt, /wh5-machine__done[^>]*role="status"|role="status"[^>]*wh5-machine__done/, '机台报工结果有 role=status')
})

// ══════════════════════════════════════════════════════════════════════════════
// W18：次要文字不再用低对比的 --wh5-muted（不改 token 值）
// ══════════════════════════════════════════════════════════════════════════════

test('W18 .wh5-sub 走 --wh5-ink-soft（AA ≥4.5:1）；浅色面规则不再用 --wh5-muted 当字色', () => {
  const tokens = {}
  for (const m of stripCss(CSS).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) tokens[m[1]] = m[2].trim()
  assert.match(declsOf('.wh5-sub').color ?? '', /var\(--wh5-ink-soft\)/, '正文级次要文字必须改用 ink-soft（W18）')
  assert.equal(tokens['--wh5-muted'], '#7e6f57', 'token 值不动（主题对齐守卫锁定）')
  const luminance = (hex) => {
    const h = hex.replace('#', '')
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [a, b] = [luminance(tokens['--wh5-ink-soft']), luminance(tokens['--wh5-bg-end'])].sort((x, y) => y - x)
  assert.ok((a + 0.05) / (b + 0.05) >= 4.5, 'ink-soft 在页面底上必须 ≥4.5:1')
  const offenders = []
  for (const rule of RULES) {
    for (const sel of rule.selector.split(',').map((x) => x.trim())) {
      if (!sel || sel.startsWith('.wh5-machine') || sel.includes('.wh5-printing')) continue
      if ((rule.decls.color ?? '').includes('var(--wh5-muted)')) offenders.push(sel)
    }
  }
  assert.deepEqual([...new Set(offenders)], [], `浅色页仍在用低对比 --wh5-muted 当字色：\n  ${[...new Set(offenders)].join('\n  ')}`)
})

// ══════════════════════════════════════════════════════════════════════════════
// W19：360 下「（工号 X）」不拆开
// ══════════════════════════════════════════════════════════════════════════════

test('W19 页头把「（工号 X）」做成不可拆分的一组；.wh5-worker 可压缩', () => {
  const s = reduce(reduce(baseState(), { type: 'worker', worker: { workerName: '验收-1223-工人', workerNo: 'YS1223-86940' } }), { type: 'pages', pages: ['report'] })
  const html = renderPage(s, null)
  assert.match(html, /class="wh5-worker wh5-worker--wrap" id="wh5-current-worker"><span class="wh5-worker-label">当前工人：<\/span><span class="wh5-worker-name">验收-1223-工人<\/span><span class="wh5-worker-no">（工号 YS1223-86940）<\/span><\/span>/, '工号组必须不可拆分（span 包住）')
  const worker = declsOf('.wh5-worker')
  assert.match(worker['min-width'] ?? '', /^0$/, '.wh5-worker 必须 min-width:0（可压缩）')
  assert.match(worker['overflow-wrap'] ?? '', /anywhere/, '超长姓名可安全换行')
  assert.match(declsOf('.wh5-worker-no')['white-space'] ?? '', /nowrap/, '工号组不拆行')
})

// ══════════════════════════════════════════════════════════════════════════════
// F7（issue #10656）：旧 report-h5 页头姓名不能从中间拆行；
// 同时保留旧终端 MainActivity LOGIN_HOOK 依赖的 #wh5-current-worker textContent 契约。
// ══════════════════════════════════════════════════════════════════════════════

test('F7 旧页姓名不拆行，保留旧终端 #wh5-current-worker 文本契约', () => {
  const s = reduce(reduce(baseState(), { type: 'worker', worker: { workerName: '验收-1227-真机验证', workerNo: 'YJ1227V-91127' } }), { type: 'pages', pages: ['report'] })
  const html = renderPage(s, null)
  assert.match(
    html,
    /class="wh5-worker wh5-worker--wrap" id="wh5-current-worker"><span class="wh5-worker-label">当前工人：<\/span><span class="wh5-worker-name">验收-1227-真机验证<\/span><span class="wh5-worker-no">（工号 YJ1227V-91127）<\/span><\/span>/,
    '前缀/姓名/工号必须按原顺序嵌成 nowrap 组；textContent 仍是「当前工人：姓名（工号 X）」',
  )
  const wrap = declsOf('.wh5-worker--wrap')
  assert.match(wrap['display'] ?? '', /flex/, '名字区是可折行的 flex 容器')
  assert.match(wrap['flex-wrap'] ?? '', /wrap/, '窄屏允许整段姓名/工号换行，但不拆姓名字符')
  assert.match(declsOf('.wh5-worker-label')['white-space'] ?? '', /nowrap/, '「当前工人：」不拆行')
  assert.match(declsOf('.wh5-worker-name')['white-space'] ?? '', /nowrap/, '姓名不拆行')
  assert.match(declsOf('.wh5-worker-no')['white-space'] ?? '', /nowrap/, '工号组不拆行')
})

// ══════════════════════════════════════════════════════════════════════════════
// W20：矮视口登录卡（issue #10617）—— Windows 1024×768 的 WebView 约 649px 高，
// 旧 PAD 规格把登录卡撑到 700px，登录按钮底部被截。源码/类级守卫；几何读数见 PR。
// ══════════════════════════════════════════════════════════════════════════════

test('W20 登录卡标记 + 矮视口回归规则（1024×649 / 缩放后更矮）', () => {
  const html = renderPage(baseState(), null)
  assert.match(html, /class="wh5-card wh5-login-card"/, '登录卡必须带 wh5-login-card 类，矮视口规则才能只收紧登录卡')
  assert.match(CSS, /@media \(min-width: 768px\) and \(max-height: 730px\)/, '缺短高 PAD 断点的登录卡规则')
  assert.match(CSS, /\.wh5-login-card \.wh5-primary \{ height: 64px;/, '短高 PAD 断点没有收紧登录按钮')
  assert.match(CSS, /@media \(max-height: 560px\)/, '缺 125%/150% 缩放后更矮视口的登录卡规则')
  assert.match(CSS, /@media \(max-height: 430px\)/, '缺 150% 缩放 + 登录失败文案时的极矮规则')
  // 登录字段（企业编码 / 工号 / PIN）与登录动作必须仍在（不靠隐藏控件解决遮挡）
  for (const id of ['wh5-enterprise-code', 'wh5-worker-no', 'wh5-pin', 'wh5-login']) {
    assert.match(html, new RegExp(`id="${id}"`), `登录页缺该控件：${id}`)
  }
})

