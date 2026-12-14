// case_ids: PG-096
//
// 工人档案绑定一道工序 ⇒ 扫码后**自动选中**这道（issue #7749，用户 2026-10-25 逐字：
// 「工人要允许绑定一个工序，一个工人对应一个工序……工人扫码后直接报工，通过工人自动选择工序」）。
//
// 🔴 本文件钉四条（每条能单独变红）：
//   ① 有 `worker_operation` + 服务端选中 ⇒ 屏上出「你的工序：X」，**不出**工序选择器
//      （即使服务端误带了 alternatives —— 双保险：不让绑定工人改报别人的活）；
//   ② 有 `worker_operation` 但本件没有这道（`worker_operation_state=absent`）⇒ 说明「没有这道工序，不用报工」，
//      **不出**报工按钮；
//   ③ 有 `worker_operation` 且这道已做完（`done`）⇒ 说明「已经做完」；
//   ④ 未绑定 + 唯一待做（determined_by=only）⇒ 正常报工屏、不出选择器、不出现「你的工序」一行；
//   ④-b 未绑定 + 多道待做（operation=null + alternatives 全候选）⇒ 出选择器（未绑定文案）、不出报工按钮。
//   ⑤ 绑**多道**且多道都有活（`worker_operations` + `worker_operation_state=select`）⇒
//      屏上出**限定在自己工序集合内**的选择器、说明「只列你绑定的」，不出报工按钮；
//   ⑥ 多道 + 工人在屏上选中一道（服务端回 `operation` + 集合内候选）⇒ 照常报工，仍可换到自己另一道；
//   ⑦ 多道 + 本件没有他的工序（absent）⇒ 如实列出「A / B」并说明，不出选择器 / 报工按钮；
//   ⑧ 恰好 1 道（新响应只给 `worker_operations` 单元素数组）⇒ 与旧单值口径**逐字一致**：不出选择器。
//
// 服务端选工序的真判据在 backend/admin-api 的 `ProductionScanServiceTest`（#7749 三条用例）；
// 本文件只判**渲染**（零 DOM、零网络）。

import test from 'node:test'
import assert from 'node:assert/strict'

import { initialState, reduce, renderPage } from '../src/render.mjs'

const WORKER = { workerName: '张师傅', workerNo: 'W-001', idleMinutes: 43200 }

const OP = { operation_id: 'op-2', logical_name: '韩褶', qty: 11, unit: '米', unit_price: 3.5 }

function view(extra = {}) {
  return {
    set_no: 1,
    position: { order_item_id: 'item-1', position_name: '布艺遮光帘A 米白' },
    completed: false,
    ...extra,
  }
}

function open(v) {
  let s = reduce(initialState(), { type: 'worker', worker: WORKER })
  s = reduce(s, { type: 'pages', pages: ['report'] })
  return reduce(s, { type: 'resolved', view: v })
}

test('① 绑定工人被服务端选中他的一道 ⇒ 出「你的工序」、不出选择器（即使服务端带了 alternatives）', () => {
  const html = renderPage(open(view({
    operation: { ...OP, determined_by: 'worker' },
    worker_operation: '韩褶',
    // 服务端按理不会给替代项；这里故意塞进去，验证端侧**也不**渲染选择器（双保险）
    alternatives: [{ operation_id: 'op-3', logical_name: '定型' }],
  })))
  assert.match(html, /id="wh5-worker-operation"[^>]*>你的工序：韩褶/)
  assert.equal(html.includes('id="wh5-op-picker"'), false)
  assert.match(html, /id="wh5-operation"[^>]*>韩褶/)
  assert.match(html, /id="wh5-report"[^>]*>报 工/)
})

test('② 绑定工人 + 本件没有这道（absent）⇒ 如实说明「没有这道工序，不用报工」，不出报工按钮', () => {
  const html = renderPage(open(view({
    operation: null,
    worker_operation: '打孔',
    worker_operation_state: 'absent',
    alternatives: [],
  })))
  assert.match(html, /id="wh5-no-operation"[^>]*>你的工序是「打孔」：本件没有这道工序，不用报工。/)
  assert.equal(html.includes('id="wh5-report"'), false)
  assert.equal(html.includes('id="wh5-op-picker"'), false)
  // 不能谎报「本套都报完了」
  assert.equal(html.includes('id="wh5-completed"'), false)
})

test('③ 绑定工人 + 这道已做完（done）⇒ 说明「已经做完」', () => {
  const html = renderPage(open(view({
    operation: null,
    worker_operation: '打孔',
    worker_operation_state: 'done',
    alternatives: [],
  })))
  assert.match(html, /id="wh5-no-operation"[^>]*>你的工序是「打孔」：本件的这道已经做完，不用报工。/)
  assert.equal(html.includes('id="wh5-report"'), false)
})

test('④ 未绑定 + 唯一待做（determined_by=only）⇒ 正常报工屏、不出选择器、不出现「你的工序」一行', () => {
  const html = renderPage(open(view({
    operation: { ...OP, determined_by: 'only' },
    alternatives: [],
  })))
  assert.equal(html.includes('id="wh5-op-picker"'), false, '唯一待做 ⇒ 不需要选工序')
  assert.match(html, /id="wh5-operation"[^>]*>韩褶/)
  assert.match(html, /id="wh5-report"[^>]*>报 工/)
  assert.equal(html.includes('id="wh5-worker-operation"'), false)
})

test('④-b 未绑定 + 多道待做（operation=null + alternatives 全候选）⇒ 出选择器 + 未绑定文案，不出报工按钮 /「你的工序」', () => {
  const html = renderPage(open(view({
    operation: null,
    alternatives: [
      { operation_id: 'op-2', logical_name: '韩褶' },
      { operation_id: 'op-3', logical_name: '定型' },
    ],
  })))
  assert.match(html, /id="wh5-op-picker"/)
  assert.match(html, /本件还有几道待做：点哪道就领哪道/, '未绑定工人的选择器文案')
  assert.match(html, /data-operation-id="op-2"[^>]*>韩褶</)
  assert.match(html, /data-operation-id="op-3"[^>]*>定型</)
  assert.equal(html.includes('id="wh5-worker-operation"'), false)
  assert.equal(html.includes('id="wh5-report"'), false, '工序未定 ⇒ 选之前不给报工按钮')
  assert.equal(html.includes('id="wh5-no-operation"'), false, '有候选可选的屏上不得说「没有待做工序」')
})

test('⑤ 绑多道且都有活 ⇒ 出「你的工序：A / B」+ **限定集合内**的选择器，不出报工按钮（#9822）', () => {
  const html = renderPage(open(view({
    operation: null,
    worker_operations: ['韩褶', '打孔'],
    worker_operation_state: 'select',
    alternatives: [
      { operation_id: 'op-2', logical_name: '韩褶' },
      { operation_id: 'op-3', logical_name: '打孔' },
    ],
  })))
  assert.match(html, /id="wh5-worker-operation"[^>]*>你的工序：韩褶 \/ 打孔/)
  assert.match(html, /id="wh5-op-picker"/)
  assert.match(html, /data-operation-id="op-2"/)
  assert.match(html, /data-operation-id="op-3"/)
  assert.match(html, /只列你绑定的/)
  // 工序未定 ⇒ 不给报工按钮（选之前记不了账，服务端也会 422）
  assert.equal(html.includes('id="wh5-report"'), false)
  // 不能谎报「本件没有这道工序」
  assert.equal(html.includes('id="wh5-no-operation"'), false)
})

test('⑥ 多道 + 已经在屏上选了一道 ⇒ 照常报工，且仍可在自己另一道之间切换（选择器只列集合内）', () => {
  const html = renderPage(open(view({
    operation: { operation_id: 'op-2', logical_name: '韩褶', qty: 11, unit: '米', unit_price: 3.5, determined_by: 'picked' },
    worker_operations: ['韩褶', '打孔'],
    alternatives: [{ operation_id: 'op-3', logical_name: '打孔' }],
  })))
  assert.match(html, /id="wh5-worker-operation"[^>]*>你的工序：韩褶 \/ 打孔/)
  assert.match(html, /id="wh5-operation"[^>]*>韩褶/)
  assert.match(html, /id="wh5-report"[^>]*>报 工/)
  assert.match(html, /id="wh5-op-picker"/)
  assert.match(html, /data-operation-id="op-3"/)
})

test('⑦ 多道 + 本件没有他的工序（absent）⇒ 如实列出「A / B」并说明，不出选择器 / 报工按钮', () => {
  const html = renderPage(open(view({
    operation: null,
    worker_operations: ['韩褶', '打孔'],
    worker_operation_state: 'absent',
    alternatives: [],
  })))
  assert.match(html, /id="wh5-no-operation"[^>]*>你的工序是「韩褶 \/ 打孔」：本件没有这道工序，不用报工。/)
  assert.equal(html.includes('id="wh5-op-picker"'), false)
  assert.equal(html.includes('id="wh5-report"'), false)
})

test('⑧ 恰好 1 道（新响应只有单元素 worker_operations）⇒ 与旧单值口径逐字一致：自动选中、不出选择器', () => {
  const html = renderPage(open(view({
    operation: { ...OP, determined_by: 'worker' },
    worker_operations: ['韩褶'],
    alternatives: [{ operation_id: 'op-3', logical_name: '定型' }],
  })))
  assert.match(html, /id="wh5-worker-operation"[^>]*>你的工序：韩褶/)
  assert.equal(html.includes('id="wh5-op-picker"'), false)
  assert.match(html, /id="wh5-operation"[^>]*>韩褶/)
  assert.match(html, /id="wh5-report"[^>]*>报 工/)
})
