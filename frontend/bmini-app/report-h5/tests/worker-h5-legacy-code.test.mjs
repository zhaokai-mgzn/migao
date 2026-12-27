// case_ids: PG-018, BM-006, DF-017
//
// 工人端 H5 报工页 —— **旧码降级不默认取第 1 件**（设计 #4716 §1.5 / W9；#4687 §2.6）。
//
// 🔴 本文件是「绝不默认取第 1 件」这条红线的**唯一**机械判据：
//   红证形态 = 让前端在 `granularity === 'order'` 时自己挑第一件（`piece_selections[0]`）⇒ 本文件必红。
//
// 口径（V273 / issue #10643）：旧码命中 ⇒ 服务端返回 `granularity:"order"` +
// `needs_selection:["piece"]` + `piece_selections`（一件一行；老后端只有 `selections`），
// `set_no`/`position`/`operation` 一律 null（**不知道就是不知道**）。
// 页面必须**强制选一件**，且**未选定前不得显示任何工序、不得可报工**。
// 「套号 × 部位」不再是件身份；套号/帘种只随候选行展示。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { initialState, legacySelection, reduce, renderPage } from '../src/render.mjs'
import { createApi } from '../src/api.mjs'

/** 已登录态（未登录时 renderPage 一律回登录页 —— 那是正确行为，不是被测量的东西）。 */
const workerLoggedIn = () => reduce(initialState(), { type: 'worker', worker: { workerName: '张三', workerNo: 'A017' } })

/** 服务端旧码降级形态（V273 / #10643：一件一行；套号/帘种只展示）。 */
const DEGRADED = {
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
  needs_selection: ['piece'],
  piece_selections: [
    { order_item_id: 'oi-1', set_id: 'set-1', set_no: 1, set_index: 0, position_name: '布帘' },
    { order_item_id: 'oi-2', set_id: 'set-2', set_no: 2, set_index: 1, position_name: '纱帘' },
  ],
  // 兼容字段（老后端形状）仍在服务端响应里
  selections: [
    { set_id: 'set-1', set_no: 1, set_index: 0, positions: [{ order_item_id: 'oi-1', position_name: '布帘' }] },
    { set_id: 'set-2', set_no: 2, set_index: 1, positions: [{ order_item_id: 'oi-2', position_name: '纱帘' }] },
  ],
}

test('🔴 旧码 ⇒ 进「选一件」态，且**绝不默认第 1 件**（不再先选套再选部位）', () => {
  const s = reduce(workerLoggedIn(), { type: 'resolved', view: DEGRADED })

  assert.equal(s.mode, 'select', '旧码必须进 select 态（不是 main）')
  assert.equal(s.selection.setId, null, '🔴 未选之前 setId 必须是 null —— 默认取第 1 件就是本单要治的病')
  assert.equal(s.selection.orderItemId, null, '🔴 未选之前 orderItemId 必须是 null')
  assert.equal(s.view.set_no, null, '服务端判不出件 ⇒ 页面不得自己填一个')

  const html = renderPage(s, DEGRADED)
  assert.ok(!/本套已完成/.test(html), '未知完成态不得渲染成「已完成」')
  assert.ok(!/【\s*完\s*成\s*】|id="wh5-report"/.test(html), '🔴 未选定一件前不得出现报工按钮')
  assert.match(html, /请选择要报工的一件/, '必须明确是「选一件」')
  assert.ok(!/选套|选部位/.test(html), '不得再让工人先选套再选部位（套号/帘种只展示）')
  assert.match(html, /data-piece-id="oi-1"/, '候选一件一行（商品行 id）')
  assert.match(html, /data-piece-id="oi-2"/)
  assert.match(html, /布帘/, '帘种作为展示随这一件出现')
  assert.match(html, /纱帘/)
  assert.match(html, /选完这一件即可报工 —— 多道待做时在屏上选一道。/)
})

test('旧码：选定一件后进入可报工态（一次显式动作；套号从候选行带入只作展示）', () => {
  let s = reduce(workerLoggedIn(), { type: 'resolved', view: DEGRADED })
  s = reduce(s, { type: 'pickPiece', orderItemId: 'oi-2' })

  assert.equal(s.selection.orderItemId, 'oi-2')
  assert.equal(s.selection.setId, 'set-2', '显示用 set_id 随候选行带上（旧后端兼容）')
  assert.match(s.notice ?? '', /纱帘|第\s*2\s*套/, '选定后必须显式告诉工人选了什么（不静默）')
})

test('兼容老后端（只有 selections，没有 piece_selections）⇒ 仍按「一件一行」渲染', () => {
  const oldBackend = {
    ...DEGRADED,
    needs_selection: ['set', 'position'],
    piece_selections: undefined,
  }
  const s = reduce(workerLoggedIn(), { type: 'resolved', view: oldBackend })
  const html = renderPage(s, oldBackend)
  assert.match(html, /data-piece-id="oi-1"/)
  assert.match(html, /data-piece-id="oi-2"/)
  assert.ok(!/选套|选部位/.test(html), '老后端也走同一条「选一件」交互')
  const picked = reduce(s, { type: 'pickPiece', orderItemId: 'oi-1' })
  assert.equal(picked.selection.setId, 'set-1')
  assert.equal(picked.selection.orderItemId, 'oi-1')
})

test('🔴 工序未确定（operation 为空）⇒ 不得报工（防呆⑤：绝不允许工序未确定就记账）', () => {
  const s = reduce(workerLoggedIn(), { type: 'resolved', view: DEGRADED })
  assert.equal(s.view.operation, null)
  assert.ok(!/id="wh5-report"/.test(renderPage(s, DEGRADED)), '工序未确定不得出现报工按钮')
})

test('🔴 未登录时即使有解析结果也不得出现报工按钮（未登录不能报工）', () => {
  const s = reduce(initialState(), {
    type: 'resolved',
    view: {
      granularity: 'set_position', set_no: 3, position: { position_name: '布帘' },
      operation: { operation_id: 'op-1', logical_name: '定型', qty: 5, unit: '米' },
      alternatives: [], needs_selection: [], completed: false,
    },
  })
  assert.equal(s.worker, null)
  assert.ok(!/id="wh5-report"/.test(renderPage(s, s.view)), '未登录不得出现报工按钮')
})

test('🔴 未登录 + 有解析结果 ⇒ completeByScan() 仍被拒（页面闸不是唯一闸）', async () => {
  const calls = []
  const api = createApi({
    fetchImpl: async (url) => { calls.push(url); return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } },
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    baseUrl: '',
  })
  await assert.rejects(() => api.completeByScan({ token: 'tok-1' }), /登录/)
  assert.equal(calls.length, 0)
})

test('旧码：完成态为 null（未知）⇒ 页面不得显示「已完成」也不得显示「未完成」', () => {
  const s = reduce(workerLoggedIn(), { type: 'resolved', view: DEGRADED })
  const html = renderPage(s, DEGRADED)
  assert.ok(!/本套已完成/.test(html), 'completed=null（未知）不得渲染成「已完成」')
})

// ============================================================ 旧码收口（issue #4794）

test('🔴 旧码收口：选定一件 ⇒ 重新解析出件级视图 ⇒ **可报工**', () => {
  let s = reduce(workerLoggedIn(), { type: 'resolved', view: DEGRADED })
  s = reduce(s, { type: 'pickPiece', orderItemId: 'oi-2' })

  // 选择态：仍然没有报工按钮（工序未确定 ⇒ 防呆⑤）
  assert.ok(!/id="wh5-report"/.test(renderPage(s, DEGRADED)), '选择态不得直接出现报工按钮')

  // 服务端按 (token, 这一件) 重新解析 ⇒ 件级视图（工序由服务端确定，前端不猜）
  const resolved = {
    granularity: 'set_position', set_no: 2, set_index: 1,
    position: { order_item_id: 'oi-2', position_name: '纱帘' },
    operation: { operation_id: 'op-9', logical_name: '定型', unit: '米', qty: 8, determined_by: 'only' },
    alternatives: [], needs_selection: [], completed: false,
  }
  const done = reduce(s, { type: 'resolved', view: resolved })
  assert.equal(done.mode, 'main', '重新解析成功 ⇒ 进主屏（不再是选择态）')
  const html = renderPage(done, resolved)
  assert.match(html, /第\s*2\s*套/)
  assert.match(html, /定型/)
  assert.match(html, /id="wh5-report"/, '🔴 旧码选完一件后**必须**能报工（D1 收口）')
})

test('🔴 反向护栏：`legacySelection()` 只对**旧码**视图给键 ⇒ 新码主路径恒不回传 set_id / order_item_id', () => {
  const sel = { setId: 'set-2', orderItemId: 'oi-2' }
  assert.deepEqual(legacySelection({ granularity: 'order' }, sel), sel, '旧码 ⇒ 回传（服务端据此重解析这一件）')
  // V273 / #10643：件 = 商品行 ⇒ 只给 order_item_id 也合法（新后端不要求 set_id）
  assert.deepEqual(legacySelection({ granularity: 'order' }, { orderItemId: 'oi-2' }), { orderItemId: 'oi-2' })
  assert.equal(legacySelection({ granularity: 'set_position' }, sel), null,
    '🔴 新码主路径恒 null ⇒ body 只带 token（#4792 的防呆⑤ 断言不放宽）')
  assert.equal(legacySelection({ granularity: 'order' }, { setId: 'set-2', orderItemId: null }), null,
    '没选件 ⇒ 不回传半截选择')
  assert.equal(legacySelection(undefined, sel), null)
})

test('🔴 接线护栏：app.mjs 的「选一件」必须**重新解析**（只改 state = 页面停在选择态 = D1 原样复发）', () => {
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8')
  assert.match(app, /async function pickPiece\(/, '选一件必须走重新解析（不是只 dispatch 一个 action）')
  assert.match(app, /resolveScan\(\{[^}]*selection/, '重新解析必须带 selection（order_item_id + 展示用 set_id）')
  assert.match(app, /legacySelection\(/, '选择的合法性判据必须走纯函数（新码恒 null）')
  assert.match(app, /selection:\s*(v|state\.view)\??\.__selection/, '报工必须回传 __selection（服务端据此重解析同一件）')
  assert.ok(!/pickPosition/.test(app), '旧的「先选套再选部位」接线必须退场')
})

// ── 措辞（用户 2026-11-01）：「我们也不应该出现旧码的可能性」──────────────────
// 加工单码是**现在**印在加工单纸面上的码（2026-10-27 裁定迁过去的），不是「旧东西」；
// 屏上不该自称「旧码」。多件时仍然要让工人选一件（只在唯一能定位时免选，见后端）。
test('选择屏不再自称「旧码」，文案是「选一件」', () => {
  const state = reduce(initialState(), { type: 'worker', worker: { workerName: '张三', workerNo: 'G001' } })
  const withView = reduce(state, {
    type: 'resolved',
    view: {
      granularity: 'order',
      processing_order_no: 'JG-20261101-9999',
      needs_selection: ['piece'],
      piece_selections: [{ order_item_id: 'i-1', set_id: 's-1', set_no: 'JG-20261101-9999-001', position_name: '布帘' }],
    },
  })
  const html = renderPage(withView)
  assert.ok(!html.includes('旧码'), '屏上不得再出现「旧码」这个词')
  assert.match(html, /请选择要报工的一件/, '仍然要能看出「这一步是选一件」')
})


test('🔴 订单被修改过：旧码降级页与部位页都显示服务端下发提示（issue #10418）', () => {
  const modified = { ...DEGRADED, order_modified: true, order_modified_notice: '订单已被修改过：请按下面显示的工序继续报工' }
  const selectHtml = renderPage(reduce(workerLoggedIn(), { type: 'resolved', view: modified }), modified)
  assert.ok(selectHtml.includes('wh5-order-modified'), '选择屏必须显示订单被修改的提示')
  assert.ok(selectHtml.includes('订单已被修改过'), '提示文案来自服务端')
  const picked = { ...modified, granularity: 'set_position', needs_selection: [], selections: [], piece_selections: [], set_no: 1,
    position: { order_item_id: 'oi-1', position_name: '布帘' }, operation: { operation_id: 'op-1', logical_name: '精裁', qty: 1, unit: '米' }, alternatives: [] }
  const mainHtml = renderPage(reduce(workerLoggedIn(), { type: 'resolved', view: picked }), picked)
  assert.ok(mainHtml.includes('wh5-order-modified'), '报工主屏也必须显示订单被修改的提示')
})
