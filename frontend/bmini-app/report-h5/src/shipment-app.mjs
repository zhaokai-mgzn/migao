// case_ids: PG-018, BM-006, DF-017
//
// 工人端 H5「发货」页 —— 装配层（列表 → 成品出库单预览 → 浏览器打印），issue #7761。
//
// 判据都在 `shipment.mjs` 的纯函数里（`node --test` 直接钉住，无需 DOM）；本文件只做接线：
//   ① 首屏先拉 `GET /api/worker/me` 认身份（**页头常驻「当前工人」**：共用 PAD 的既有纪律
//      —— 发货留痕记的是 session 里的那个人，屏上必须能看出是「谁」）；
//   ② 列表**只**来自 `GET /api/worker/shipment/orders`（本页不筛、不排、不补算套数）；
//   ③ 401 ⇒ 显式回落「请先登录」+ 登录页真链接（不静默重试、不按上一个人的身份发货）；
//   ④ 打印**只有一个调用点**（`printLabel`）—— 预览里那个「打印标签」按钮，
//      打印态由 `ship-label.css` 隔离（只有标签上纸）。

import { ensureBusinessTimeZone } from './timezone-boot.mjs'
import { createApi, SESSION_EXPIRED } from './api.mjs'
import { installFlexGapFallback } from './flex-gap.mjs'
import { escapeHtml } from '../../shared/worker/shipment.mjs'
import { outboundOrderIdFromSearch, renderFinishedCurtains, renderOutboundOrderDetail, renderReadyOrders, renderShipLabel, shipLabelLengthMm, shipLabelPageRule, syncFirstPageRule } from './shipment.mjs'


/** 登录页（同源静态页；本页未登录时的出口）。 */
export const SHIPMENT_LOGIN_HREF = './'

/** 读面失败时的兜底文案（技术原文留在 `err.technical`，屏上只出现人话）。 */
export const SHIPMENT_UNREADABLE = '待出库单读取失败：请检查网络后刷新'

/** 打印抓屏隔离的 class（`styles.css` 的 `html.wh5-printing` 规则；
 *  终端打印 = 抓屏，见 printLabel 的注释）。 */
const PRINT_CAPTURE_CLASS = 'wh5-printing'
/** 撤 class 的延时：要**晚于**原生那次 PixelCopy（PRINT_HOOK 里 120ms），
 *  否则抓屏抓到的是已经恢复成「列表 + 纸面」的画面。 */
const PRINT_CAPTURE_RESTORE_MS = 1200

/** 页头「当前工人」（**服务端**来源；发货留痕记的是 session 里的人，屏上必须看得见）。 */
function pageHeader(worker) {
  const name = escapeHtml((_v1 => _v1 != null ? _v1 : '')((_v1 => _v1 != null ? _v1 : (worker == null ? void 0 : worker.worker_name))((worker == null ? void 0 : worker.workerName))))
  const no = escapeHtml((_v2 => _v2 != null ? _v2 : '')((_v2 => _v2 != null ? _v2 : (worker == null ? void 0 : worker.worker_no))((worker == null ? void 0 : worker.workerNo))))
  if (!name) return ''
  return `<header class="wh5-header">
    <span class="wh5-worker" id="wh5-current-worker">当前工人：${name}${no ? `（工号 ${no}）` : ''}</span>
    <a class="wh5-ghost" id="wh5-shipment-back" href="./">返回报工</a>
  </header>`
}

/** 「登录已失效」的显式文案 + 回登录页真链接（本页没有登录面）。 */
function loginFallback() {
  return `<section class="wh5-card">
    <h1 class="wh5-title">待出库单</h1>
    <p class="wh5-error" id="wh5-shipment-login-required">登录已失效：请先用工号 + PIN 登录，再查看待出库单。</p>
    <a class="wh5-entry" id="wh5-shipment-login" href="${SHIPMENT_LOGIN_HREF}">去登录</a>
  </section>`
}

/** 成品出库单（整套出库单）预览层（含唯一的打印入口）。 */
function labelSheet(order, errorText = '', busy = false) {
  const error = errorText
    ? `<p class="wh5-error" id="wh5-label-error" role="alert" aria-live="polite">${escapeHtml(errorText)}</p>`
    : ''
  // 内联预览（不是模态框：没有遮罩 / 焦点圈定 / Esc ⇒ 不声明 aria-modal，issue #10604 W17）
  return `<section class="wh5-label-sheet" id="wh5-ship-label-sheet" role="region"
      aria-label="成品出库单预览">
    <p class="wh5-sub" id="wh5-label-hint">核对无误后打印：50mm × 70mm 标签纸，整单一张（该订单全部套），贴在箱上</p>
    ${renderShipLabel(order)}
    ${renderFinishedCurtains(order)}
    ${error}
    <div class="wh5-label-actions">
      <button type="button" class="wh5-entry" id="wh5-label-print">打印成品出库单</button>
      <button type="button" class="wh5-entry" id="wh5-label-complete"${busy ? ' disabled' : ''}>${busy ? '出库中…' : '出库完成'}</button>
      <button type="button" class="wh5-ghost" id="wh5-label-close">关闭</button>
    </div>
  </section>`
}

/**
 * 装配「发货」页。
 *
 * @param {object} deps
 * @param {Document} deps.doc
 * @param {object} deps.api
 * @param {object} [deps.win] 打印宿主（缺省 `globalThis`；测试注入替身即可断言「打印真的被调了一次」）
 * @param {Function} [deps.replace] 换页动作（缺省 `location.replace`）
 * @param {string} [deps.search] 查询串（缺省取 `win.location.search`；入库标签二维码带 `?order=<id>`）
 */
export function createShipmentApp({ doc, api, win = globalThis, replace = null, search = null }) {
  const root = doc.getElementById('shipment-root')
  const querySearch = search != null ? search : ((win == null ? void 0 : win.location) == null ? '' : win.location.search)
  const requestedOrderId = outboundOrderIdFromSearch(querySearch)
  let worker = null
  /** 服务端给的待发货行（**原样**持有；本页不再过滤/排序） */
  let orders = []
  /** 当前打开标签的那一单（`null` = 没开预览） */
  let labelOrderId = null
  let labelError = ''
  let completeBusy = false
  /** 本次进入页面后每单的出库完成幂等键：同单重试必须复用，成功后清掉。 */
  const completeRequestIds = new Map()
  /** 成功出库后的持久提示（不让单据只是「凭空消失」）。 */
  let pageNotice = ''
  let html = '<p class="wh5-sub" id="wh5-ship-loading">正在读取待出库单…</p>'

  const draw = () => {
    if (root) root.innerHTML = `${pageHeader(worker)}${html}`
    bind()
  }

  const goLogin = () => {
    labelOrderId = null
    html = loginFallback()
    draw()
  }

  /** 列表 + （可能）标签预览：预览紧贴选中行（issue #10311），不重排列表。 */
  const drawReady = () => {
    const open = labelOrderId == null ? null : orders.find((o) => (o == null ? void 0 : o.order_id) === labelOrderId)
    const preview = open ? labelSheet(open, labelError, completeBusy) : ''
    const notice = pageNotice ? `<p class="wh5-notice" id="wh5-ready-notice" role="status">${escapeHtml(pageNotice)}</p>` : ''
    html = renderReadyOrders({ items: orders }, labelOrderId, preview, notice)
    draw()
    if (open && typeof doc.getElementById === 'function') {
      // 预览一打开就把纸长按内容定下来（屏幕上看到的纸 = 打出来的纸）
      fitLabelToPaper()
      const sheet = doc.getElementById('wh5-ship-label-sheet')
      if (sheet && typeof sheet.scrollIntoView === 'function') sheet.scrollIntoView({ block: 'nearest' })
    }
  }

  /**
   * 入库标签二维码扫进来的**出库订单详情**（issue #10270）：不在待出库列表里的单
   * （还没全部成品入库）也要能看订单详情 / 成品帘明细与仓位 / 已完成套数。
   */
  async function openOutboundDetail(orderId) {
    html = '<p class="wh5-sub" id="wh5-outbound-loading">正在读取订单详情…</p>'
    draw()
    try {
      const view = await api.readOutboundView(orderId)
      html = `${renderOutboundOrderDetail(view)}
        <section class="wh5-card"><a class="wh5-ghost" id="wh5-outbound-back" href="./shipment.html">返回待出库单</a></section>`
      draw()
    } catch (e) {
      if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
        goLogin()
        return
      }
      html = `<section class="wh5-card">
        <h1 class="wh5-title">出库 · 订单详情</h1>
        <p class="wh5-error" id="wh5-outbound-error">${escapeHtml((e == null ? void 0 : e.message) || '订单详情读取失败，请重试')}</p>
        <button type="button" class="wh5-entry" id="wh5-outbound-retry">重新读取</button>
      </section>`
      draw()
    }
  }

  async function load(notice = '') {
    pageNotice = notice
    try {
      const data = await api.listReadyShipments()
      orders = Array.isArray((data == null ? void 0 : data.items)) ? data.items : []
      labelOrderId = null
      if (requestedOrderId) {
        // issue #10712：成品标签二维码带订单号（内容更短、弱光更好扫）；旧链接带 order_id。
        // 命中待出库列表后统一用真实 order_id 定位预览行，后端 outbound-view 同样兼容两种键。
        const matched = orders.find((o) => o && (o.order_id === requestedOrderId || o.order_no === requestedOrderId))
        if (matched) {
          labelOrderId = matched.order_id || requestedOrderId
          drawReady()
        } else if (notice) {
          // 出库完成成功提示优先于深链详情（issue #10691）：本单已离开待出库列表，
          // 不能再落回「暂不能出库 / 未完成」的出库详情；展示重读后的列表 + 成功 notice。
          drawReady()
        } else {
          await openOutboundDetail(requestedOrderId)
        }
        return
      }
      drawReady()
    } catch (e) {
      if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
        goLogin()
        return
      }
      // 读面失败**不冒充空态**（「没有待出库单」与「读不到」是两个事实，工人据此决定要不要等）
      html = `<section class="wh5-card">
        <h1 class="wh5-title">待出库单</h1>
        <p class="wh5-error" id="wh5-shipment-error" role="alert" aria-live="polite">${escapeHtml((_v3 => _v3 != null ? _v3 : SHIPMENT_UNREADABLE)((e == null ? void 0 : e.message)))}</p>
        <button type="button" class="wh5-entry" id="wh5-shipment-retry">重新读取</button>
      </section>`
      draw()
    }
  }

  /**
   * 纸长按内容撑开（issue #7776）：量一次纸面高度 ⇒ 定纸长 ⇒ **同时**改标签高度与 `@page`。
   *
   * 🔴 预览与打印走**同一条**：屏幕上看到的纸就是打出来的纸（改前固定 70mm ⇒ 短标签下沿一大段空白）。
   * 量高度前必须临时放开固定高（屏幕态也是 70mm），否则恒量到 70mm。
   */
  function fitLabelToPaper() {
    if (typeof (doc == null ? void 0 : doc.getElementById) !== 'function') return
    const label = doc.getElementById('wh5-ship-label')
    if (!label) return
    const previous = (_v4 => _v4 != null ? _v4 : '')((label.style == null ? void 0 : label.style.height))
    if (label.style) label.style.height = 'auto'
    const px = Number((label.scrollHeight != null ? label.scrollHeight : 0))
    if (label.style) label.style.height = previous
    const lengthMm = shipLabelLengthMm(px)
    if (label.style) label.style.height = `${lengthMm}mm`
    let style = doc.getElementById('wh5-label-page-size')
    if (!style) {
      style = doc.createElement('style')
      style.id = 'wh5-label-page-size'
      ;(doc.head == null ? void 0 : (doc.head.appendChild == null ? void 0 : doc.head.appendChild(style)))
    }
    style.textContent = shipLabelPageRule(lengthMm)
    // 终端 PRINT_HOOK 只读第一个 @page（静态 50×70）⇒ 同步改写它，否则内容被压回 70mm（#10270）
    syncFirstPageRule(doc, lengthMm)
  }

  /** 打印**只有这一个调用点**（预览里的按钮）—— 别处再写一处就会出现「两次打印两张纸」。 */
  function printLabel() {
    // 打印前再量一次：字体 / 内容随设备与缩放变化，纸长每次都要按**当前**纸面算
    fitLabelToPaper()
    if (typeof (win == null ? void 0 : win.print) !== 'function') return
    /**
     * 🔴 打印这一瞬**只留纸面**（`html.wh5-printing` 见 styles.css）—— 终端打印是**抓屏**：
     * `PagePrinter` 把标签 `scrollIntoView` 后对窗口做 PixelCopy，再按元素矩形裁剪。
     * 2026-11-01 商米 V2s 真机实测：纸上出现了**屏幕的卡片边框**，地址两行还叠在一起
     * （抓到的是一帧「还在滚动/重排」的画面）。把纸面钉在视口左上角（无需滚动）+
     * 白底无边框 + 其余元素 display:none，抓屏就只有纸面这一层。
     */
    const htmlEl = (doc == null ? void 0 : doc.documentElement)
    const canClass = typeof (htmlEl == null ? void 0 : (htmlEl.classList == null ? void 0 : htmlEl.classList.add)) === 'function'
    if (canClass) htmlEl.classList.add(PRINT_CAPTURE_CLASS)
    // 强制一次布局：让 class 的效果落到几何上，别让原生抓到上一帧
    if (typeof (doc == null ? void 0 : doc.getElementById) === 'function') {
      const label = doc.getElementById('wh5-ship-label')
      if (label) void label.offsetHeight
    }
    try {
      win.print()
    } finally {
      // 抓屏在原生侧是**异步**的（PRINT_HOOK → 约 120ms 后才 PixelCopy）⇒ 不能立刻撤 class
      if (canClass) {
        const restore = () => htmlEl.classList.remove(PRINT_CAPTURE_CLASS)
        if (typeof (win == null ? void 0 : win.setTimeout) === 'function') win.setTimeout(restore, PRINT_CAPTURE_RESTORE_MS)
        else setTimeout(restore, PRINT_CAPTURE_RESTORE_MS)
      }
    }
  }

  function bind() {
    const retry = doc.querySelector('#wh5-shipment-retry')
    if (retry) retry.addEventListener('click', () => { void load() })
    const outboundRetry = doc.querySelector('#wh5-outbound-retry')
    if (outboundRetry) {
      outboundRetry.addEventListener('click', () => { void openOutboundDetail(requestedOrderId) })
    }
    const login = doc.querySelector('#wh5-shipment-login')
    if (login && typeof replace === 'function') {
      login.addEventListener('click', (event) => {
        event.preventDefault()
        replace(SHIPMENT_LOGIN_HREF)
      })
    }
    orders.forEach((order, index) => {
      const button = doc.querySelector(`#wh5-label-${index}`)
      if (!button) return
      button.addEventListener('click', () => {
        if (!(order == null ? void 0 : order.order_id)) return
        labelOrderId = order.order_id
        labelError = ''
        drawReady()
      })
    })
    const print = doc.querySelector('#wh5-label-print')
    if (print) print.addEventListener('click', printLabel)
    const complete = doc.querySelector('#wh5-label-complete')
    if (complete) {
      complete.addEventListener('click', async () => {
        if (completeBusy || labelOrderId == null) return
        const orderId = labelOrderId
        const order = orders.find((o) => (o == null ? void 0 : o.order_id) === orderId)
        const orderNo = (order == null ? void 0 : order.order_no) || orderId
        // 出库完成 = 订单 shipped / 加工单终态，不可撤销。先确认，且把订单号念出来。
        const ask = win != null && typeof win.confirm === 'function'
          ? win.confirm.bind(win)
          : (typeof globalThis.confirm === 'function' ? globalThis.confirm.bind(globalThis) : null)
        if (!ask) {
          labelError = '出库完成没有提交：确认框没能弹出来，请再点一次。'
          drawReady()
          return
        }
        let confirmed = false
        try {
          confirmed = ask(`确认完成出库？\n订单：${orderNo}\n成品出库、订单置为已发货，不可撤销。`) === true
        } catch {
          labelError = '出库完成没有提交：确认框没能弹出来，请再点一次。'
          drawReady()
          return
        }
        if (!confirmed) return
        if (!completeRequestIds.has(orderId)) {
          const rid = globalThis.crypto != null && typeof globalThis.crypto.randomUUID === 'function'
            ? `outbound-${globalThis.crypto.randomUUID()}`
            : `outbound-${Date.now()}-${Math.random().toString(36).slice(2)}`
          completeRequestIds.set(orderId, rid)
        }
        completeBusy = true
        labelError = ''
        drawReady()
        try {
          await api.completeOutboundOrder(orderId, completeRequestIds.get(orderId))
          completeRequestIds.delete(orderId)
          labelOrderId = null
          await load(`订单 ${orderNo} 已出库完成`)
        } catch (e) {
          if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
            goLogin()
            return
          }
          completeBusy = false
          labelError = (e == null ? void 0 : e.message) || '出库失败，请重试'
          drawReady()
        } finally {
          completeBusy = false
        }
      })
    }
    const close = doc.querySelector('#wh5-label-close')
    if (close) {
      close.addEventListener('click', () => {
        labelOrderId = null
        labelError = ''
        drawReady()
      })
    }
  }

  return {
    get worker() { return worker },
    get orders() { return orders },
    get labelOrderId() { return labelOrderId },
    /**
     * 首屏：先认身份，再拉列表。
     *
     * 🔴 身份读不到（401）⇒ 显式回落登录页；其它失败（网络 / 形状）⇒ **仍然尝试拉列表**
     * （把「页头读不到」变成「活干不了」是更坏的失败 —— 与计件页同口径）。
     */
    async boot() {
      if (!api.sessionId()) {
        goLogin()
        return
      }
      try {
        worker = await api.currentWorker()
      } catch (e) {
        if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) {
          goLogin()
          return
        }
      }
      await load()
    },
    reload: () => load(),
    printLabel,
  }
}

/** 浏览器入口（`shipment.html` 用 `<script type="module">` 直接加载，无构建步骤）。 */
export async function boot() {
  // 系统业务时区（issue #10777）：渲染前读取，时间展示按配置时区换算
  await ensureBusinessTimeZone()
  // WebView 83 没有 flex `gap`（issue #8336 / UI-148）⇒ 先量一次再上兜底类
  installFlexGapFallback(globalThis.document)
  const api = createApi({ storage: globalThis.localStorage, deviceLabel: 'H5' })
  const app = createShipmentApp({ doc: globalThis.document, api })
  await app.boot()
  return app
}

if ((globalThis.document == null ? void 0 : (globalThis.document.getElementById == null ? void 0 : globalThis.document.getElementById('shipment-root')))) {
  boot()
}
