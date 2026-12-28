// case_ids: PG-018, BM-006, DF-017
//
// 一体机「机台模式」——装配层（DOM 绑定 + 常驻扫码枪 + 会话失效回落）。
//
// 判据都在 `machine.mjs` 的纯函数里（可被 `node --test` 直接钉住，无需 DOM）；
// 本文件只做接线，四条纪律：
//   ① **常驻扫码，不依赖 `focus()`**：`keydown` 监听挂在 `document` 上（车间里没人会先点输入框）；
//   ② 输入法兜底：`compositionstart/end` + `event.isComposing`（机台页**没有任何文本输入元素**，
//      IME 没有合成目标 —— 这是第一道，也是最强的一道）；
//   ③ 🔴 **不写机器**：与「给机器输值」这件事本文件一个字节都不碰（没有串口 / Modbus / 下发面）；
//   ④ 报工（自动或【完成】兜底）= `POST /api/worker/production/scan/complete`（**既有**入口）—— 前端只发
//      token + 幂等键，工序/数量/身份全由服务端定；失败大字显式，不假装成功；
//   ⑤ 401 ⇒ 大字回落「请先登录」（绝不静默重试、绝不按上一个人的身份读写）；
//   ⑥ 报返工（issue #7992）= **既有** `reportRework`（`POST /api/worker/production/rework`）——
//      与【完成】同屏但**次要**档；上下文 = 刚扫的那张码（工人不再选一次机器）。

import { ensureBusinessTimeZone } from './timezone-boot.mjs'
import { createApi, SESSION_EXPIRED } from './api.mjs'
import { autoReportable } from './render.mjs'
import { installFlexGapFallback } from './flex-gap.mjs'
import { parseScanInput } from './scan-input.mjs'
import { createScanBuffer, initialMachineState, MACHINE_LOGIN_HREF, machineBatchBlocked, machineBatchNo, machineBatchRequired, reduceMachine, renderMachine, resumePending } from './machine.mjs'
// 未确认提交的幂等键**与手机报工页共用同一把**（同一个 storage 契约、同一份判据）⇒ 键名只有一处
import { PENDING_REQUEST_KEY, PENDING_REWORK_REQUEST_KEY } from './app.mjs'


/** 造一个「本机唯一」的幂等键（与 app.mjs 同口径：补传必须复用同一个键，绝不能重发时重新生成）。 */
function newRequestId() {
  if ((globalThis.crypto == null ? void 0 : globalThis.crypto.randomUUID)) return globalThis.crypto.randomUUID()
  return `req-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * 装配机台页。
 *
 * @param {object} deps
 * @param {Document} deps.doc
 * @param {object} deps.api
 * @param {Location|string} [deps.location]
 */
export function createMachineApp({ doc, api, location = globalThis.location, storage = null }) {
  const root = doc.getElementById('machine-root')
  let state = initialMachineState()

  // ── 未确认提交（幂等键跨刷新复用，issue #4814 的同一条纪律）：读/写/清都「尽力而为」——
  //    存不下就当没有，绝不因为存储不可用而挡住报工（那会把「钱记不上」变成「活报不上」）。
  const readPending = () => {
    try {
      return JSON.parse((_v1 => _v1 != null ? _v1 : 'null')((storage == null ? void 0 : storage.getItem(PENDING_REQUEST_KEY))))
    } catch {
      return null
    }
  }
  const writePending = (pending) => {
    try {
      (storage == null ? void 0 : storage.setItem(PENDING_REQUEST_KEY, JSON.stringify(pending)))
    } catch {
      /* 存不下 ⇒ 退化为「跨刷新不做去重」 */
    }
  }
  const clearPending = () => {
    try {
      (storage == null ? void 0 : storage.removeItem(PENDING_REQUEST_KEY))
    } catch {
      /* 同上 */
    }
  }

  const readReworkPending = () => {
    try {
      return JSON.parse((_v2 => _v2 != null ? _v2 : 'null')((storage == null ? void 0 : storage.getItem(PENDING_REWORK_REQUEST_KEY))))
    } catch {
      return null
    }
  }
  const writeReworkPending = (pending) => {
    try {
      (storage == null ? void 0 : storage.setItem(PENDING_REWORK_REQUEST_KEY, JSON.stringify(pending)))
    } catch {
      /* 存不下 ⇒ 退化为「跨刷新不做去重」 */
    }
  }
  const clearReworkPending = () => {
    try {
      (storage == null ? void 0 : storage.removeItem(PENDING_REWORK_REQUEST_KEY))
    } catch {
      /* 同上 */
    }
  }

  const draw = () => {
    if (root) root.innerHTML = renderMachine(state)
    bind()
  }

  const dispatch = (action) => {
    state = reduceMachine(state, action)
    draw()
  }

  /** 扫一次码 ⇒ 一屏（计算全在服务端；前端只渲染）。 */
  async function readScanned(raw) {
    const token = parseScanInput(raw)
    if (!token) {
      // 🔴 不提「手工输入短码」（issue #6667 第 2 条）：本页**没有任何文本输入元素**（刻意的护栏，
      //    见 machine.html 头注释）⇒ 让工人去按一个不存在的出口 = 把他卡在屏前。
      dispatch({ type: 'failed', error: '没有识别到码：请扫一次水洗唛', errorKind: 'input' })
      return
    }
    try {
      const data = await api.readCuttingHeight(token)
      // token 一并进状态：报工（自动 / 【完成】兜底）要用**这次扫到的那张码**去定位（前端不重解析）
      dispatch({ type: 'scanned', data, token })
      // issue #10149：与报工页 #7845 复用同一份 autoReportable 判据（绑定工序唯一确定、非已完成、
      // 非质检、批次可用）⇒ 扫码成功即自动提交一次；不满足时仍停在屏上，由工人手点【完成】。
      if (autoReportable(state, state.data)) {
        await reportWork()
      }
    } catch (e) {
      if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
        dispatch({ type: 'failed', error: '登录已失效：请先用工号 + PIN 登录本台设备，再扫码', errorKind: 'auth' })
        dispatch({ type: 'worker', worker: null })
        return
      }
      // 失败分流（issue #10604 W12）：无 HTTP 响应 = 网络失败（给重试、保留这次码）；
      // 服务端答复过 = 码本身无效（才提示重扫）
      const network = (e == null ? void 0 : e.status) === undefined
      dispatch({
        type: 'failed',
        error: (_v2 => _v2 != null ? _v2 : String(e))((e == null ? void 0 : e.message)),
        errorKind: network ? 'network' : 'code',
        retryToken: network ? token : null,
      })
    }
  }

  // ① 常驻扫码枪（**不依赖 focus**）：全局 keydown 缓冲；③′ 输入法兜底两道
  const buffer = createScanBuffer({ onCode: (code) => { void readScanned(code) } })
  const onKeyDown = (event) => buffer.handleKeyDown(event)
  const onCompositionStart = () => buffer.handleCompositionStart()
  const onCompositionEnd = () => buffer.handleCompositionEnd()
  doc.addEventListener('keydown', onKeyDown)
  doc.addEventListener('compositionstart', onCompositionStart)
  doc.addEventListener('compositionend', onCompositionEnd)

  function bind() {
    for (const el of doc.querySelectorAll('[data-machine-pick]')) {
      el.addEventListener('click', () => dispatch({ type: 'pick', index: Number(el.dataset.machinePick) }))
    }
    for (const el of doc.querySelectorAll('[data-machine-hit]')) {
      el.addEventListener('change', () => dispatch({ type: 'toggleHit', key: el.dataset.machineHit }))
    }
    const openCalc = doc.querySelector('[data-machine-open-calc]')
    if (openCalc) openCalc.addEventListener('click', () => dispatch({ type: 'openCalc' }))
    const back = doc.querySelector('[data-machine-back]')
    if (back) back.addEventListener('click', () => dispatch({ type: 'back' }))
    const report = doc.querySelector('[data-machine-report]')
    if (report) report.addEventListener('click', () => { void reportWork() })
    // 报返工（issue #7992）：次要动作 —— 先展开原因条，点一个原因即提交（本页没有文本输入元素）
    const rework = doc.querySelector('[data-machine-rework]')
    if (rework) rework.addEventListener('click', () => dispatch({ type: 'reworkOpen' }))
    const reworkCancel = doc.querySelector('[data-machine-rework-cancel]')
    if (reworkCancel) reworkCancel.addEventListener('click', () => dispatch({ type: 'reworkClose' }))
    for (const el of doc.querySelectorAll('[data-machine-rework-reason]')) {
      el.addEventListener('click', () => { void reportRework((el.dataset == null ? void 0 : el.dataset.machineReworkReason)) })
    }
    const login = doc.querySelector('#wh5-machine-login')
    if (login) login.addEventListener('click', () => { replaceToLogin() }) // 真链接：这行只是兜底（鼠标中键 / 键盘）
    const switchWorker = doc.querySelector('#wh5-machine-switch-worker')
    if (switchWorker) switchWorker.addEventListener('click', () => { void switchWorkerAndLeave() })
    // 网络失败的重试（issue #10604 W12）：拿这次扫到的码（retryToken）重放一次读取
    const retry = doc.querySelector('[data-machine-retry]')
    if (retry) {
      retry.addEventListener('click', () => {
        const token = state.retryToken
        if (token) void readScanned(token)
      })
    }
  }

  /**
   * 清掉本机工人身份并回登录页（issue #6667 第 6 条，**涉计件归属**）。
   *
   * 🔴 为什么必须有这个人主动的出口：机台与手机页共享同一份 `migao:worker-h5:session`
   * ⇒ 上一班工人登出后，下一班在这台屏上扫自己的码，报工可能仍记在**上一个人**头上（= 他的钱记到别人名下）。
   * 🔴 顺序 = **先清本地身份、再走人**（`api.logout()` 内部先请服务端注销、无论结果都清本地）：
   *    任何一步失败都不得把人留在「已登录但身份是上一位」的状态里。
   * 🔴 **未做（如实登记）**：空闲超时自动回登录态不在本包 —— 机台是常驻屏，「没人动」≠「没人用」，
   *    自动踢人会把计件归属问题换成一个"活干不了"的新现场故障；边界与重启条件见 PR body。
   */
  async function switchWorkerAndLeave() {
    try {
      await api.logout()
    } catch {
      /* 登出以「清本地」优先（api.logout 内部已保证）；这里绝不因为服务端失败而把人留下 */
    }
    dispatch({ type: 'worker', worker: null })
    dispatch({ type: 'failed', error: '已切换工人：请先用工号 + PIN 登录，再扫码' })
    replaceToLogin()
  }

  /** 换到登录页（`/w/` 是唯一有登录面的那一页）。`location.replace` 缺省做不了就只更新屏面。 */
  function replaceToLogin() {
    try {
      (location == null ? void 0 : (location.replace == null ? void 0 : location.replace(MACHINE_LOGIN_HREF)))
    } catch {
      /* 换页失败 ⇒ 屏上已经有登录入口（`renderScan` 的未登录态），人仍能走 */
    }
  }

  /**
   * 【完成】= **报工**（2026-09-29 追加裁定「一体机本期要做报工，且是一条链」）。
   *
   * 🔴 **前端只发 token + 幂等键**（`completeByScan` 内部就是白名单式构造）：
   *    工序由**服务端推断**（前端不许指定工序名）、数量由服务端取「剩余应做」、
   *    计件归属 = **服务端**从 `X-Worker-Session-Id` 解出的当前工人 ⇒ 屏上那个裁高值
   *    （以及手改的取舍）**不会**被写进报工请求。
   * 🔴 幂等：同一屏复用同一把键；「已发出、答复丢了」的那次提交**落盘**（跨刷新复用同一把键）
   *    ⇒ 重扫/重按都是服务端回放，不重复计件。
   * 🔴 失败**不假装成功**：传输层失败（无 HTTP 响应）保留键，服务端答复过就清键。
   */
  async function reportWork() {
    const token = state.token
    if (!token) {
      dispatch({ type: 'reportFailed', error: '没有扫码记录：请先扫一次水洗唛' })
      return
    }
    if (state.reporting) return // in-flight 锁：连点两下不会变成两笔报工
    // 🔴 裁剪批次（issue #7647）：后端对「裁剪」缺 `batch_no` 一律 422 ⇒ 本页**一个请求都不发**。
    //    为什么这里不补输入框：机台页刻意「没有任何文本输入元素」（`machine.html` 头注释 = IME 兜底那道保险，
    //    扫码枪才是唯一输入面）⇒ 冲突由**指路**解决（`reportBlock` 已渲染大字 + 去报工页的入口）。
    //    也**不**再 dispatch 一条错误：那句话已经在屏上，重复渲染只会让同一件事出现两次。
    if (machineBatchBlocked(state.data)) return
    const batchNo = machineBatchRequired(state.data) ? machineBatchNo(state.data) : undefined
    const workerId = (_v3 => _v3 != null ? _v3 : null)((_v1 => _v1 == null ? void 0 : _v1.workerId)(api.worker()))
    const clientRequestId = (_v2 => _v2 != null ? _v2 : newRequestId())(resumePending(readPending(), { token, workerId }))
    dispatch({ type: 'reportStart' })
    // 发出**之前**落盘：否则「已发出、答复丢了」这段窗口在刷新后无据可查
    writePending({ token, workerId, requestId: clientRequestId })
    try {
      const receipt = await api.completeByScan({ token, batchNo, clientRequestId })
      clearPending() // 服务端已答复（首次成功或回放）⇒ 这一笔有结论，下一笔必须换新键
      dispatch({ type: 'reported', receipt })
    } catch (e) {
      // 只有「服务端答复过」才算有结论（`err.status` 缺失 = 无 HTTP 响应：断网/超时）
      if ((e == null ? void 0 : e.status) !== undefined) clearPending()
      if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
        dispatch({ type: 'failed', error: '登录已失效：请先用工号 + PIN 登录本台设备，再扫码报工', errorKind: 'auth' })
        dispatch({ type: 'worker', worker: null })
        return
      }
      dispatch({ type: 'reportFailed', error: (_v4 => _v4 != null ? _v4 : String(e))((e == null ? void 0 : e.message)) })
    }
  }

  /**
   * 报返工（issue #7992）：壁达「工序返修」的对位功能 —— 裁床发现这道做坏了，**不必退出机台页重扫**。
   *
   * 🔴 **复用既有写面**：`api.reportRework` = `POST /api/worker/production/rework`（issue #7860 落的那一条
   *    「唯一写入口」）—— 本页**不新造端点、不新造流程**（口径单一源：判定 / 改记 / 回退 / 开单全在服务端）。
   * 🔴 **上下文 = 当前这张码**（`state.token`）：服务端据此定位工单 / 部位 / 套号 ⇒ 工人**不**再选一次机器。
   *    身份只由 `X-Worker-Session-Id` 解，body 里一个 `worker_id` 都不带（`api.reportRework` 的白名单）。
   * 🔴 失败**不假装成功**：大字显式 + 原因条保持展开（换一个原因重试是合法动作）。
   */
  async function reportRework(reason) {
    const token = state.token
    if (!token) {
      dispatch({ type: 'reworkFailed', error: '没有扫码记录：请先扫一次水洗唛' })
      return
    }
    if (!reason || state.reworkSubmitting) return
    const workerId = (_v3 => _v3 != null ? _v3 : null)((_v2 => _v2 == null ? void 0 : _v2.workerId)(api.worker()))
    const fingerprint = JSON.stringify([token, reason])
    const pending = readReworkPending()
    const clientRequestId = pending != null && pending.token === token && pending.workerId === workerId && pending.fingerprint === fingerprint
      ? pending.requestId
      : newRequestId()
    dispatch({ type: 'reworkStart' })
    writeReworkPending({ token, workerId, requestId: clientRequestId, fingerprint })
    try {
      const receipt = await api.reportRework({ token, reason, clientRequestId })
      clearReworkPending()
      dispatch({ type: 'reworkDone', receipt })
    } catch (e) {
      // 服务端答复过才算有结论；断网/超时保留键，同原因重试回放同一次返工（issue #10315）。
      if ((e == null ? void 0 : e.status) !== undefined) clearReworkPending()
      if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
        dispatch({ type: 'failed', error: '登录已失效：请先用工号 + PIN 登录本台设备，再扫码报返工', errorKind: 'auth' })
        dispatch({ type: 'worker', worker: null })
        return
      }
      dispatch({ type: 'reworkFailed', error: (_v5 => _v5 != null ? _v5 : String(e))((e == null ? void 0 : e.message)) })
    }
  }

  return {
    get state() { return state },
    dispatch,
    /** 测试/嵌入用：把一次「扫到的码」直接喂进来（等价于扫码枪交付一次）。 */
    feed: (raw) => readScanned(raw),
    destroy() {
      doc.removeEventListener('keydown', onKeyDown)
      doc.removeEventListener('compositionstart', onCompositionStart)
      doc.removeEventListener('compositionend', onCompositionEnd)
    },
  }
}

/** 浏览器入口（`machine.html` 用 `<script type="module">` 直接加载，无构建步骤）。 */
export async function boot() {
  // 系统业务时区（issue #10777）：渲染前读取，时间展示按配置时区换算
  await ensureBusinessTimeZone()
  // WebView 83 没有 flex `gap`（issue #8336 / UI-148）⇒ 先量一次再上兜底类
  installFlexGapFallback(globalThis.document)
  const storage = globalThis.localStorage
  const api = createApi({ storage, deviceLabel: 'MACHINE' })
  // storage 交给装配层：未确认提交的幂等键要跨刷新活着（与手机页同一把键，issue #4814）
  const app = createMachineApp({ doc: globalThis.document, api, storage })
  // 页头「当前工人」必须来自**服务端**（共用设备时前端 state 不可信）
  if (api.sessionId()) {
    try {
      const w = await api.currentWorker()
      app.dispatch({ type: 'worker', worker: { workerName: w.workerName, workerNo: w.workerNo } })
    } catch (e) {
      // 失败分流（issue #10604 W12）：会话过期才说登录失效；网络/服务端瞬时失败不冒充登录问题
      if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
        app.dispatch({ type: 'failed', error: '登录已失效：请先用工号 + PIN 登录本台设备，再扫码', errorKind: 'auth' })
      } else {
        app.dispatch({ type: 'failed', error: (_v1 => _v1 != null ? _v1 : '网络连不上，请检查网络后重新打开本页')((e == null ? void 0 : e.message)), errorKind: 'network' })
      }
    }
  } else {
    app.dispatch({ type: 'failed', error: '本台设备还没登录：请先用工号 + PIN 登录，再扫码', errorKind: 'auth' })
  }
  return app
}

if ((globalThis.document == null ? void 0 : (globalThis.document.getElementById == null ? void 0 : globalThis.document.getElementById('machine-root')))) {
  boot()
}
