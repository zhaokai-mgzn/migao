// case_ids: PG-018, BM-006, DF-017, BM-045, MC-181
//
// 工人端 H5 报工页 —— **API 客户端 + 登录态**（issue #4716 §2.1 / §3.1~§3.3）。
//
// 本文件锁三条（每条都能红）：
//   ① 登录：工号 + PIN ⇒ `POST /api/worker/login`，session 落本地，后续请求带 `X-Worker-Session-Id`；
//   ② 🔴 **未登录不得报工**：无 session 时 `completeByScan()` 必须**抛错且一个请求都不发**（红证：去掉该闸 ⇒ 必红）；
//   ②′ 写入口 = `POST /api/worker/production/scan/complete`，**默认 body 只带 token**（#4792：
//      哪道工序由系统定 ⇒ 防呆⑤；一键改才带 `operation_id` ⇒ 归属由服务端校验 ⇒ 防呆④）；
//   ③ 401（session 过期/被切换）⇒ **回落未登录 + 清本地缓存**，绝不静默重试或按上一个人记账。
import test from 'node:test'
import assert from 'node:assert/strict'

import { BIMINI_SESSION_KEY, BIMINI_WORKER_KEY, createApi, SESSION_HEADER, STORAGE_KEY } from '../src/api.mjs'

/** 极简 fetch 替身：记录每次调用，按队列返回响应。 */
function stubFetch(responses) {
  const calls = []
  const queue = [...responses]
  const fn = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null, headers: init.headers ?? {} })
    const next = queue.shift() ?? { status: 200, body: { success: true, data: {} } }
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body,
    }
  }
  fn.calls = calls
  return fn
}

/** 内存 storage（浏览器是 localStorage；这里用替身 ⇒ 无需 DOM）。 */
function memStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _dump: () => Object.fromEntries(map),
  }
}

const LOGIN_OK = {
  status: 200,
  body: {
    success: true,
    data: { session_id: 'sess-1', worker_id: 'w-1', worker_no: 'A017', worker_name: '张三', idle_minutes: 15 },
  },
}

test('① 登录：工号 + PIN ⇒ /api/worker/login，并把 session_id / 工人名落本地', async () => {
  const f = stubFetch([LOGIN_OK])
  const store = memStorage()
  const api = createApi({ fetchImpl: f, storage: store, baseUrl: 'https://app.migaozn.com' })

  const s = await api.login({ workerNo: 'A017', pin: '1234', enterpriseCode: 'migao' })

  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0].url, 'https://app.migaozn.com/api/worker/login')
  // 🔴 租户只由服务端解析（issue #6564）：body 带 enterpriseCode、**不含** tenantId
  assert.deepEqual(f.calls[0].body, { workerNo: 'A017', pin: '1234', deviceLabel: 'H5', enterpriseCode: 'migao' })
  assert.equal('tenantId' in f.calls[0].body, false)
  assert.equal(s.sessionId, 'sess-1')
  assert.equal(s.workerName, '张三')
  assert.equal(api.sessionId(), 'sess-1')
  assert.equal(api.worker().workerName, '张三')
  assert.ok(store.getItem(STORAGE_KEY), '登录态必须落本地（设备记住登录）')
})

test('断网 ⇒ 不上屏 Failed to fetch，统一说「网络连不上」', async () => {
  const f = async () => { throw new TypeError('Failed to fetch') }
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: 'https://app.migaozn.com' })
  await assert.rejects(
    () => api.login({ workerNo: 'A017', pin: '1234', enterpriseCode: 'migao' }),
    (e) => e.message === '网络连不上，请检查网络后再试',
  )
})

test('① 手持机：/w/ 登录也写 /b/ 的 worker_session_id（Taro H5 形态），切页不用再登', async () => {
  const f = stubFetch([LOGIN_OK])
  const store = memStorage()
  const api = createApi({ fetchImpl: f, storage: store, baseUrl: 'https://app.migaozn.com' })

  await api.login({ workerNo: 'A017', pin: '1234', enterpriseCode: 'migao' })

  assert.deepEqual(JSON.parse(store.getItem(BIMINI_SESSION_KEY)), { data: 'sess-1' })
  const current = JSON.parse(store.getItem(BIMINI_WORKER_KEY))
  assert.equal(current.data.session_id, 'sess-1')
  assert.equal(current.data.worker_name, '张三')
})

test('① 手持机：/b/ 小程序登录的 worker_session_id 被 /w/ 直接复用（不登第二次）', () => {
  const store = memStorage({
    [BIMINI_SESSION_KEY]: JSON.stringify({ data: 's-bmini' }),
    [BIMINI_WORKER_KEY]: JSON.stringify({ data: { session_id: 's-bmini', worker_id: 'w1', worker_no: 'W1', worker_name: '李四' } }),
  })
  const api = createApi({ fetchImpl: stubFetch([]), storage: store, baseUrl: 'https://app.migaozn.com' })

  assert.equal(api.sessionId(), 's-bmini')
  assert.equal(api.worker().workerName, '李四')
  assert.equal(api.worker().workerNo, 'W1')
})

test('① 手持机：/w/ 登出清 bmini 两份键（别让 /b/ 留在上一个人名下）', async () => {
  const f = stubFetch([LOGIN_OK, { status: 200, body: { success: true, data: {} } }])
  const store = memStorage()
  const api = createApi({ fetchImpl: f, storage: store, baseUrl: 'https://app.migaozn.com' })

  await api.login({ workerNo: 'A017', pin: '1234' })
  await api.logout()

  assert.equal(store.getItem(STORAGE_KEY), null)
  assert.equal(store.getItem(BIMINI_SESSION_KEY), null)
  assert.equal(store.getItem(BIMINI_WORKER_KEY), null)
})

test('① 后续请求带 X-Worker-Session-Id（与 #4733 逐字同名）', async () => {
  const f = stubFetch([LOGIN_OK, { status: 200, body: { success: true, data: { granularity: 'set_position' } } }])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: 'https://app.migaozn.com' })
  await api.login({ workerNo: 'A017', pin: '1234' })
  await api.resolveScan({ token: 'tok-1' })

  assert.equal(SESSION_HEADER, 'X-Worker-Session-Id')
  assert.equal(f.calls[1].headers[SESSION_HEADER], 'sess-1')
  assert.match(f.calls[1].url, /\/api\/worker\/production\/scan\?token=tok-1$/)
})

test('🔴 ② 未登录不得报工：无 session ⇒ 抛错且**一个请求都不发**', async () => {
  const f = stubFetch([])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: 'https://app.migaozn.com' })

  await assert.rejects(
    () => api.completeByScan({ token: 'tok-1' }),
    /登录/,
  )
  assert.equal(f.calls.length, 0, '未登录时报工必须 fail-closed，不得发出请求')
})

test('② 已登录报工：走工人路径 `scan/complete` + 幂等键 + 身份**不进 body**（默认只带 token）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    {
      status: 200,
      body: {
        success: true,
        data: {
          operation_id: 'op-1', done_qty: 11, status: 'done', order_completed: false,
          set_no: 14, position: { order_item_id: 'oi-1', position_name: '布帘' }, set_completed: false,
          next_operation: { operation_id: 'op-2', logical_name: '打卷' },
          next_alternatives: [{ operation_id: 'op-3', logical_name: '打包', position: '布帘' }],
        },
      },
    },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: 'https://app.migaozn.com' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  const r = await api.completeByScan({ token: 'tok-1', clientRequestId: 'req-1' })

  assert.equal(f.calls[1].url, 'https://app.migaozn.com/api/worker/production/scan/complete')
  // 🔴 默认**只带 token**：URL 里没有 orderId/operationId ⇒ 哪道工序由**服务端**推断（防呆⑤），
  // 数量由服务端取「剩余应做」（A 模式：做完扫一次 = 完工）
  assert.deepEqual(f.calls[1].body, { token: 'tok-1' })
  assert.ok(!('worker_id' in f.calls[1].body), '工人路径的身份只来自 session，body 不得带 worker_id')
  assert.equal(f.calls[1].headers['X-Client-Request-Id'], 'req-1')
  assert.equal(r.doneQty, 11)
  assert.equal(r.setNo, 14, '回执的套号必须透出来（一屏要用）')
  assert.equal(r.nextOperation.operation_id, 'op-2', '回执的「待报工序」必须透出来（接着做）')
  assert.deepEqual(r.nextAlternatives, [{ operation_id: 'op-3', logical_name: '打包', position: '布帘' }],
    '回执的 next_alternatives 必须逐项透出来（多道待报时屏上给选择器）')
})

test('② 一键改 / 显式数量：才带 operation_id / qty（默认路径一个都不带）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    { status: 200, body: { success: true, data: { operation_id: 'op-2', done_qty: 6 } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: '' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  await api.completeByScan({ token: 'tok-1', operationId: 'op-2', qty: 6, qualifiedQty: 6, workType: 'rework' })

  assert.deepEqual(f.calls[1].body, { token: 'tok-1', operation_id: 'op-2', qty: 6, qualified_qty: 6, work_type: 'rework' })
})

test('🔴 旧码收口（#4794）：选完套 + 部位 ⇒ 解析与报工都带 set_id + order_item_id（改前一个都不带 ⇒ 服务端恒 422 SCAN_NEEDS_SELECTION）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    {
      status: 200,
      body: {
        success: true,
        data: {
          granularity: 'set_position', set_no: 14, needs_selection: [],
          position: { order_item_id: 'oi-cloth', position_name: '布帘' },
          operation: { operation_id: 'op-1', logical_name: '定型' },
        },
      },
    },
    { status: 200, body: { success: true, data: { operation_id: 'op-1', done_qty: 11, set_no: 14 } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: '' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  const selection = { setId: 'set-14', orderItemId: 'oi-cloth' }
  const view = await api.resolveScan({ token: 'legacy-1', selection })
  const r = await api.completeByScan({ token: 'legacy-1', selection })

  // ① 重新解析：旧码 + （套, 部位）⇒ 服务端按**同一份**推断口径给部位级视图
  assert.match(f.calls[1].url, /[?&]set_id=set-14(&|$)/, '旧码收口必须把 set_id 交给服务端（前端不猜套）')
  assert.match(f.calls[1].url, /[?&]order_item_id=oi-cloth(&|$)/, '旧码收口必须把 order_item_id 交给服务端（前端不猜部位）')
  assert.equal(view.granularity, 'set_position')
  assert.equal(view.operation.operation_id, 'op-1', '工序仍由**服务端**推断（防呆⑤）')
  // ② 报工：同一个 (token, 套, 部位) ⇒ 服务端重解析同一部位，一次事务记账
  assert.deepEqual(f.calls[2].body, { token: 'legacy-1', set_id: 'set-14', order_item_id: 'oi-cloth' })
  assert.ok(!('worker_id' in f.calls[2].body), '身份仍只来自 X-Worker-Session-Id')
  assert.equal(r.doneQty, 11)
})

test('🔴 反向护栏：不传 selection ⇒ 解析与报工一个 set_id / order_item_id 都不带（新码主路径零影响）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    { status: 200, body: { success: true, data: { granularity: 'set_position', needs_selection: [] } } },
    { status: 200, body: { success: true, data: { operation_id: 'op-1' } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: '' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  await api.resolveScan({ token: 'new-1' })
  const r = await api.completeByScan({ token: 'new-1' })

  assert.ok(!/set_id|order_item_id/.test(f.calls[1].url), '新码解析 URL 不得出现 set_id / order_item_id')
  assert.deepEqual(f.calls[2].body, { token: 'new-1' }, '新码报工 body 仍**只带 token**（#4792 的既有断言不放宽）')
  assert.deepEqual(r.nextAlternatives, [], '缺 next_alternatives 键 ⇒ 归一到空数组（页面不出选择器）')
})

test('🔴 ③ 401（闲置超时 / 已被切换）⇒ 抛 SESSION_EXPIRED 且**清本地缓存**（不静默续期）', async () => {
  const f = stubFetch([LOGIN_OK, { status: 401, body: { success: false, error: { code: 'UNAUTHORIZED' } } }])
  const store = memStorage()
  const api = createApi({ fetchImpl: f, storage: store, baseUrl: 'https://app.migaozn.com' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  await assert.rejects(() => api.resolveScan({ token: 'tok-1' }), (e) => e.code === 'SESSION_EXPIRED')
  assert.equal(api.sessionId(), null, '401 后必须回落未登录')
  assert.equal(store.getItem(STORAGE_KEY), null, '401 后必须清本地缓存（不许把上一个人留在设备上）')
})

test('登录失败（工号/PIN 错）⇒ 抛错且不落任何登录态', async () => {
  const f = stubFetch([{ status: 401, body: { success: false, error: { code: 'AUTH_FAILED', message: '工号或 PIN 不正确' } } }])
  const store = memStorage()
  const api = createApi({ fetchImpl: f, storage: store, baseUrl: '' })

  await assert.rejects(() => api.login({ workerNo: 'A017', pin: 'x' }), /工号或 PIN 不正确/)
  assert.equal(api.sessionId(), null)
  assert.equal(store.getItem(STORAGE_KEY), null)
})

test('logout：调 /api/worker/session/logout 并清本地（幂等，无 session 也清）', async () => {
  const f = stubFetch([LOGIN_OK, { status: 200, body: { success: true } }])
  const store = memStorage()
  const api = createApi({ fetchImpl: f, storage: store, baseUrl: '' })
  await api.login({ workerNo: 'A017', pin: '1234' })
  await api.logout()

  assert.match(f.calls[1].url, /\/api\/worker\/session\/logout$/)
  assert.equal(api.sessionId(), null)
  assert.equal(store.getItem(STORAGE_KEY), null)
})

test('currentWorker：页头「当前工人」取自**服务端**（不是前端 state）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    { status: 200, body: { success: true, data: { worker_id: 'w-1', worker_no: 'A017', worker_name: '李四' } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: '' })
  await api.login({ workerNo: 'A017', pin: '1234' })
  const w = await api.currentWorker()

  assert.match(f.calls[1].url, /\/api\/worker\/production\/current-worker$/)
  assert.equal(w.workerName, '李四', '页头必须以服务端返回为准（PAD 共用时前端 state 不可信）')
})

test('🔴 红线：写请求 body 绝不携带 unit_price / factor / set_id / order_item_id（历史计件单价一字不动，§3.6 W6）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    { status: 200, body: { success: true, data: { operation_id: 'op-2', done_qty: 11 } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: '' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  // 即便调用方硬塞这些键，也不得进入请求体（服务端白名单只认 token/operation_id/qty/qualified_qty/work_type）
  await api.completeByScan({
    token: 'tok-1', operationId: 'op-2', qty: 11, qualifiedQty: 11, workType: 'normal',
    unitPrice: 9.9, factor: 2, setId: 'set-1', orderItemId: 'oi-1', clientRequestId: 'req-2',
  })

  const body = f.calls[1].body
  assert.ok(!('unit_price' in body), '🔴 写请求 body 不得携带 unit_price（历史计件单价是工资凭证）')
  assert.ok(!('factor' in body), '🔴 写请求 body 不得携带 factor')
  // 🔴 旧码收口（#4794）走**具名的** `selection` 通道 ⇒ 顶层 setId/orderItemId 依旧进不去
  // （调用方硬塞无效：白名单只认 selection；新码主路径恒不带这两个键）
  assert.ok(!('set_id' in body), '顶层 setId 不得进 body（旧码收口只走具名 selection 通道）')
  assert.ok(!('order_item_id' in body), '顶层 orderItemId 不得进 body（同上）')
  assert.deepEqual(Object.keys(body).sort(), ['operation_id', 'qty', 'qualified_qty', 'token', 'work_type'])
})

test('🔴 红线：报工页不展示计件单价（issue #10070）—— 页面代码不读/不写 unit_price', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/render.mjs', import.meta.url), 'utf8')
    + (await import('node:fs')).readFileSync(new URL('../src/api.mjs', import.meta.url), 'utf8')
  // 判据形态：看**代码**（剥掉注释行）里有没有这两个键的读写 —— 注释里「提到」不算
  // （与 case_ids 声明同族口径：正文提及 ≠ 声明）。
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
  assert.ok(!/unit_price\s*:/.test(code), '前端不得构造 unit_price 字段（服务端在报工那一刻固化的快照）')
  assert.ok(!/\bfactor\b/.test(code), '前端不得触碰 factor')
  assert.ok(!/unit_price/.test(code), '工人报工页不得读取/渲染 unit_price（服务端读面保留该键，仅供商家端）')
  assert.ok(!/元\//.test(code), '工人报工页不得渲染「x 元/单位」单价')
})

test('🔴 质检判定写面带 reason_code（issue #7197 ①：字典项才是可统计的原因键）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    { status: 200, body: { success: true, data: { id: 'qi-1' } } },
    { status: 200, body: { success: true, data: { id: 'qi-pass' } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: 'https://app.migaozn.com' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  // 返工：字典项必带，自由补充可选
  await api.createQuality({
    orderItemId: 'item-1',
    result: 'rework',
    reasonCode: 'stitching_defect',
    reason: '右帘下摆',
    setNo: 'JG-001',
    clientRequestId: 'q-req-1',
  })
  assert.equal(f.calls[1].url, 'https://app.migaozn.com/api/worker/quality/inspections')
  assert.deepEqual(f.calls[1].body, {
    order_item_id: 'item-1',
    result: 'rework',
    set_no: 'JG-001',
    reason_code: 'stitching_defect',
    reason: '右帘下摆',
  })
  // issue #10328：质检写请求带幂等键（重试 = 回放，不新增质检单 / 不重复计件）
  assert.equal(f.calls[1].headers['X-Client-Request-Id'], 'q-req-1')

  // 合格（复检通过）：不带任何原因键 —— 服务端判定「合格不需要字典项」，前端也不塞空串
  await api.createQuality({ orderItemId: 'item-1', result: 'pass' })
  assert.deepEqual(f.calls[2].body, { order_item_id: 'item-1', result: 'pass' })
  assert.equal('X-Client-Request-Id' in f.calls[2].headers, false, '未传幂等键时不塞空头（老调用方行为不变）')
})

test('🔴 V273 / #10643：无套号仍可读 / 写质检（件 = 商品行；set_no 只作展示/旧后端兼容）', async () => {
  const f = stubFetch([
    LOGIN_OK,
    { status: 200, body: { success: true, data: { order_item_id: 'item-1', latest: null, records: [], reasons: [] } } },
    { status: 200, body: { success: true, data: { id: 'qi-no-set' } } },
  ])
  const api = createApi({ fetchImpl: f, storage: memStorage(), baseUrl: 'https://app.migaozn.com' })
  await api.login({ workerNo: 'A017', pin: '1234' })

  const latest = await api.qualityLatest('item-1')
  assert.equal(f.calls[1].url, 'https://app.migaozn.com/api/worker/quality/latest?order_item_id=item-1',
    '不带 set_no 也只按 order_item_id 读')
  assert.equal(latest.latest, null)

  await api.createQuality({ orderItemId: 'item-1', result: 'rework', reasonCode: 'stitching_defect' })
  assert.deepEqual(f.calls[2].body, {
    order_item_id: 'item-1',
    result: 'rework',
    reason_code: 'stitching_defect',
  }, '无套号 ⇒ body 不塞 set_no；件键仍是 order_item_id')
})
