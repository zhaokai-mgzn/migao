// case_ids: PG-018, BM-006, DF-017, OR-045
//
// 工人端 H5 发货页纯逻辑（issue #5648）：请求体白名单 + 「识别不确定 ⇒ 不预填」+ 实发汇总。
//
// 三条纪律（每条都有对应断言，见 tests/worker-h5-shipment.test.mjs）：
//   ① 🔴 **白名单式构造请求体**：`worker_id` / `worker_name` 一个字节都不进 body
//      （身份只由 `X-Worker-Session-Id` 解，服务端说）—— 与报工侧同一条纪律，
//      理由更硬：发货留痕（谁发的货）是**责任凭证**；
//   ② 🔴 **识别只是候选**：`recognition.fields` 里 `value` 为 null 的格子 ⇒ **留空**，
//      **绝不**预填 0 / 空串 / 猜测值（服务端也会拒非正数，但前端不该先把脏值递上去）；
//   ③ 🔴 **实发数量由人给**：没有识别结果、或工人没核过 ⇒ `buildShipBody` **不构造** items
//      （缺 items 服务端会 400 —— 那正是我们要的：宁可提交失败，不要静默记错数量）。
//
// 零依赖（同 `api.mjs` / `render.mjs`）：同一份 `.mjs` 直接给浏览器 `<script type="module">` 用，
// 也给 `node --test` 用。
//
// 公共规则（待出库单 / 成品出库单标签，issue #10298 试点）唯一真值在
// `../../shared/worker/shipment.mjs`；本文件只保留页面渲染与提交逻辑（发布时由
// `scripts/copy-report-h5.mjs` 拷进 `dist/report/shared/` 并改写相对说明符）。

import {
  EMPTY_HINT,
  SHIP_LABEL_MISSING,
  buildShipLabelRows,
  curtainTitle,
  escapeHtml,
  logisticsText,
  setsText,
  shipLabelDateText,
  textOrMissing,
} from '../../shared/worker/shipment.mjs'

// 保留原有导出名（壳的消费者不感知实现位置变化）。
export { SHIP_LABEL_MISSING, buildShipLabelRows, shipLabelDateText } from '../../shared/worker/shipment.mjs'

/** 工人发货面前缀（与后端 `WorkerShipmentController` 的 `@RequestMapping` **逐字同名**）。 */
export const SHIPMENT_PREFIX = '/api/worker/shipment'

/** 识别候选的字段面（与后端 `app/vision/targets.py` 的 `shipment` target **逐字同名**）。 */
export const SHIPMENT_FIELD_KEYS = ['order_no', 'product_name', 'quantity', 'width', 'height']

/**
 * 物流类型词表（issue #8071：用户 2026-10-29 裁定「工人端也要区分物流和快递」）——
 * **与 `frontend/admin-web/src/lib/logistics.ts` 的 `LOGISTICS_TYPES` 同口径**：
 * `express` 快递 / `logistics` 物流专线（词表只做候选，越界值由服务端白名单 422 兜底）。
 *
 * ⚠️ 本文件是**零依赖 `.mjs`**（浏览器 `<script type="module">` 直接加载，无构建步骤）
 * ⇒ **不能** import admin-web 的 TS 模块；这里写一份小表并**逐值**保持同名同义。
 */
export const LOGISTICS_TYPES = [
  { value: 'express', label: '快递' },
  { value: 'logistics', label: '物流专线' },
]

/**
 * 本单默认选中的物流类型：订单已带 `logistics_type` 就用它，没有 ⇒ `express`。
 *
 * @param {{logistics_type?: string|null}|null} [order] 待发货行 / 发货读面（两者都下发
 *        `logistics_type`：`WorkerShipmentReadyService.rowView` 与 `OrderShipmentService.readShipment`）
 * @returns {string} 词表内的取值（词表外的值不猜测 ⇒ 回落到 `express`，与列默认一致）
 */
export function defaultLogisticsType(order) {
  const value = (order == null ? void 0 : order.logistics_type)
  return LOGISTICS_TYPES.some((type) => type.value === value) ? value : 'express'
}

/**
 * 识别候选 → 可编辑的表格行（**不确定的格子留空**）。
 *
 * @param {Array<{key:string,label:string,value:?string,source:?string,reason:?string}>} fields
 *        `POST /api/worker/shipment/recognize` 回来的**整张**字段表（含留空格）
 * @returns {{orderNo:string, productName:string, quantity:string, unit:string, width:string, height:string,
 *            uncertain:Array<{key:string,label:string,reason:string}>}}
 *          `uncertain` = 需要工人**手输**的格子（页面据此提示，而不是替工人猜）
 */
export function prefillFromRecognition(fields) {
  const valueOf = (key) => {
    const cell = ((fields != null ? fields : [])).find((f) => (f == null ? void 0 : f.key) === key)
    // 🔴 `value` 为 null / 空串 ⇒ 空串（**不是** 0、不是 "0"、不是任何默认值）
    return cell && typeof cell.value === 'string' && cell.value.trim() !== '' ? cell.value.trim() : ''
  }
  const uncertain = ((fields != null ? fields : []))
    .filter((f) => f && (!f.value || String(f.value).trim() === ''))
    .map((f) => ({ key: f.key, label: (f.label != null ? f.label : f.key), reason: (f.reason != null ? f.reason : '识别不确定，请手工填写') }))
  return {
    orderNo: valueOf('order_no'),
    productName: valueOf('product_name'),
    quantity: valueOf('quantity'),
    // 单位**不从识别结果推**（识别面只认数量，单位由工人选）：默认空，页面给「米/套/件」三选一
    unit: '',
    width: valueOf('width'),
    height: valueOf('height'),
    uncertain,
  }
}

/**
 * 构造发货请求体（**白名单**）。
 *
 * @param {object} p
 * @param {string} p.trackingNo 货运单号（必填；服务端也校验）
 * @param {string} [p.logisticsCompany]
 * @param {string} [p.logisticsType] 物流类型：`express` 快递 / `logistics` 物流专线（issue #8071）
 * @param {string[]} [p.photoRefs] 照片引用（上传后的 URL）
 * @param {object} [p.recognition] 识别留痕（**原样**搬运，服务端只存不算）
 * @param {Array<{order_item_id?:string, product_name?:string, shipped_quantity:number|string, unit:string}>} p.items
 * @returns {object} `trackingNo` / `items` + **有值才带**的 `logisticsCompany` / `logisticsType` /
 *          `photoRefs` / `recognition`（缺值维度不进 body —— 不是填空串）
 */
export function buildShipBody({ trackingNo, logisticsCompany, logisticsType, photoRefs, recognition, items } = {}) {
  const body = {
    trackingNo: (trackingNo != null ? trackingNo : ''),
    items: ((items != null ? items : [])).map((it) => ({
      order_item_id: (it.order_item_id != null ? it.order_item_id : null),
      product_name: (it.product_name != null ? it.product_name : null),
      shipped_quantity: it.shipped_quantity,
      unit: it.unit,
      set_count: (it.set_count != null ? it.set_count : null),
      roll_count: (it.roll_count != null ? it.roll_count : null),
    })),
  }
  if (logisticsCompany) body.logisticsCompany = logisticsCompany
  // 物流类型：**只在有值时**放进 body（与 `logisticsCompany` 同款）—— 没值 = 「本次没说这件事」，
  // 服务端据此不覆盖既有 `order_logistics.logistics_type`（issue #8071 的负控就是这样钉的）。
  if (logisticsType) body.logisticsType = logisticsType
  if (Array.isArray(photoRefs) && photoRefs.length > 0) body.photoRefs = [...photoRefs]
  if (recognition) body.recognition = recognition
  // 刻意**不含** worker_id / worker_name / order_id / status：身份与状态都由服务端定
  return body
}

/**
 * 实发汇总 → 一句话（页面/回执用）。
 *
 * 🔴 `set_count` / `roll_count` 为 0 与「这一维不适用」是**两个意思**：服务端对不适用的行给
 * `null`（不是 0）⇒ 这里也就照实说「0 套」而不是把它藏掉 —— 0 是**真的有**零套这种事吗？
 * 不会：求和是空集才会是 0，页面据此显示「—」。
 */
export function formatShippedTotals(totals) {
  if (!totals) return '—'
  const byUnit = (totals.by_unit != null ? totals.by_unit : {})
  const parts = Object.entries(byUnit).map(([unit, qty]) => `${qty}${unit}`)
  const sets = Number((totals.set_count != null ? totals.set_count : 0))
  const rolls = Number((totals.roll_count != null ? totals.roll_count : 0))
  if (sets > 0) parts.push(`${sets}套`)
  if (rolls > 0) parts.push(`${rolls}卷`)
  return parts.length > 0 ? parts.join(' / ') : '—'
}

/** 从查询串取 `order`（入库标签二维码扫进来时的订单 id；issue #10270）。缺 / 空 ⇒ '' */
export function outboundOrderIdFromSearch(search) {
  const raw = String(search == null ? '' : search).replace(/^\?/, '')
  if (raw === '') return ''
  for (const part of raw.split('&')) {
    const at = part.indexOf('=')
    const key = at < 0 ? part : part.slice(0, at)
    let decodedKey = key
    try { decodedKey = decodeURIComponent(key) } catch (e) { /* 保留原文 */ }
    if (decodedKey !== 'order') continue
    const value = at < 0 ? '' : part.slice(at + 1)
    try {
      return decodeURIComponent(value.replace(/\+/g, ' ')).trim()
    } catch (e) {
      return value.trim()
    }
  }
  return ''
}

/**
 * 渲染发货读面（`GET /api/worker/shipment/orders/{orderId}` 的返回体）。
 *
 * 屏幕上的顺序 = 工人关心的顺序：**实发多少**（第一行）→ 单号/照片留痕 → 撤销留痕。
 */
export function renderShipmentSummary(view) {
  if (!view || typeof view !== 'object') return ''
  // 没有任何发货单 ⇒ **不渲染空壳**（页面上出现一块「实发：—」的空面板只会让工人以为出错了）
  if (!Array.isArray(view.shipments) || view.shipments.length === 0) return ''
  const rows = view.shipments.map((s) => {
    const items = ((s.items != null ? s.items : [])).map((it) =>
      `<li>${escapeHtml((it.product_name != null ? it.product_name : '—'))}：<b>${escapeHtml(it.shipped_quantity)}${escapeHtml(it.unit)}</b>`
      + `${it.roll_count ? `（${escapeHtml(it.roll_count)} 卷）` : ''}`
      + `${it.set_count ? `（${escapeHtml(it.set_count)} 套）` : ''}</li>`).join('')
    const photos = ((s.photo_refs != null ? s.photo_refs : [])).length
    const unpack = s.unpacked_at
      ? `<p class="wh5-unpack">已撤销打包：${escapeHtml(s.unpack_reason)}（${escapeHtml(s.unpacked_by)}）</p>`
      : ''
    return `<section class="wh5-shipment">
      <h3>发货单 ${escapeHtml(s.shipment_no)}</h3>
      <ul>${items}</ul>
      <p>单号：${escapeHtml((s.tracking_no != null ? s.tracking_no : '—'))}　承运商：${escapeHtml((s.logistics_company != null ? s.logistics_company : '—'))}</p>
      <p>经手：${escapeHtml((_v1 => _v1 != null ? _v1 : '—')((s.shipped_by != null ? s.shipped_by : s.packed_by)))}　照片：${photos} 张</p>
      ${unpack}
    </section>`
  }).join('')
  return `<div class="wh5-shipments">
    <p class="wh5-totals">实发：<b>${escapeHtml(formatShippedTotals(view.shipped_totals))}</b></p>
    ${rows}
  </div>`
}

// ════════════════════════════════════════════════════════════════════════════════
// 发货页（issue #7761）：全完工订单列表 + 50×70 成品出库单（整套出库单，issue #7786）
//
// 用户 2026-10-25 逐字：「发货工人要能看到全部完结的订单列表，即订单内的多套窗帘全完工的数据。
// 支持工人对完工的订单进行成品出库单打印，包含客户的收货信息，走哪个物流/快递方式和公司」。
//
// 四条纪律（每条都有对应断言，见 tests/worker-h5-shipment-ready.test.mjs）：
//   ① 🔴 **筛选不在前端**：列表内容 = 服务端给的行，客户端不过滤、不排序、不补算「几套完工」
//      （那是第二份完工口径 —— 与后端 == 并列的那份迟早分叉）；
//   ② 🔴 **标签行清单是唯一真值**（`buildShipLabelRows`）：屏幕预览与打印读**同一份**行，
//      两处各拼一份字段就是「预览和纸上不一样」的经典形态（洗水唛 #6656 已踩过）；
//   ③ 🔴 **缺值不编造**：`null` / 空串 ⇒ `—`（不印 0、不印 `undefined`、不猜「快递」）；
//   ④ 🔴 **纸型只有一个来源**：`SHIP_LABEL_PAGE_SIZE` 必须逐字等于打印介质矩阵
//      `frontend/admin-web/src/lib/print-media.json` 的 `label-50x70.pageSize` ——
//      守卫测试直接比对那份 JSON（这里写死第二份就等于埋一颗会漂的雷）。
// ════════════════════════════════════════════════════════════════════════════════

/** 成品出库单的介质 id（= 介质矩阵 `media[].id`；DP235S 的 50mm × 70mm 卷）。 */
export const SHIP_LABEL_MEDIA_ID = 'label-50x70'

/** 成品出库单的 `@page` 尺寸（**必须**与介质矩阵逐字相等；守卫测试比对 print-media.json）。 */
export const SHIP_LABEL_PAGE_SIZE = '50mm 70mm'

/**
 * **纸长按内容撑开**（issue #7776；用户 2026-10-25 逐字「字体太小了，可以把长度延长些，因为长度可以无限长，
 * 宁愿长点也要把字体和信息都呈现出来……打印预览的时候我就发现上下两头留白太多了」）。
 *
 * 成品出库单与洗水唛是**同一卷纸**（50mm 宽连续纸卷）：宽度固定 50mm、长度按纸面内容算。
 * 取整 / 夹取口径与洗水唛 `washLabelLengthMm()` 一致：上取整到 1mm、夹在
 * `[SHIP_LABEL_MIN_LENGTH_MM, SHIP_LABEL_MAX_LENGTH_MM]`（下限 = 介质矩阵登记的**最短**纸长，也是驱动里
 * 该登记的那档；上限 = 再长说明内容该拆了）。宽 / 上下限由守卫比对介质矩阵，不写第二份真值。
 */
export const SHIP_LABEL_WIDTH_MM = 50
export const SHIP_LABEL_MIN_LENGTH_MM = 70
export const SHIP_LABEL_MAX_LENGTH_MM = 150

/** 1 CSS px = 1/96 英寸（浏览器度量口径；`scrollHeight` 是 px） */
const CSS_PX_TO_MM = 25.4 / 96

/** 夹取纸长：无效值 ⇒ 下限；不向下取整（宁可长 1mm，也不裁内容） */
function clampLabelLength(mm) {
  const value = Number.isFinite(mm) && mm > 0 ? Math.ceil(mm) : SHIP_LABEL_MIN_LENGTH_MM
  return Math.min(Math.max(value, SHIP_LABEL_MIN_LENGTH_MM), SHIP_LABEL_MAX_LENGTH_MM)
}

/** 量到的**内容像素高** ⇒ 纸长（mm）：上取整到 1mm、夹在上下限内 */
export function shipLabelLengthMm(contentPx) {
  const px = Number.isFinite(contentPx) && contentPx > 0 ? contentPx : 0
  return clampLabelLength(px * CSS_PX_TO_MM)
}

/**
 * 动态纸型的 `@page` 规则（纸长变了才拼一条；宽度始终 = {@link SHIP_LABEL_WIDTH_MM}）。
 *
 * 🔴 静态兜底仍在 `ship-label.css`（`size: 50mm 70mm` —— JS 没跑 / 量不到时按最短纸长出纸）；
 * 本函数产出的规则由调用方**后**插进文档 ⇒ 后声明者赢（`@page` 是文档级规则）。
 */
export function shipLabelPageRule(lengthMm) {
  return `@page { size: ${SHIP_LABEL_WIDTH_MM}mm ${clampLabelLength(lengthMm)}mm; margin: 0; }`
}

/**
 * 同步改写样式表里的**第一个** `@page` 规则（issue #10270）。
 *
 * 🔴 终端 `PRINT_HOOK`（`migao-terminal-repo` 的 `MainActivity.java`）只读样式表里**第一个**
 * `type === 6` 的规则来定抓屏裁切后的点阵尺寸 ⇒ 只往末尾追加 `<style>` 时，终端看到的仍是
 * 页面 CSS 里的静态 `50mm 70mm`，内容高于 70mm 就被等比压扁（真机 2026-12-20 报障）。
 * 这里把既有规则就地改成量高结果；找不到（或跨源读不到 `cssRules`）⇒ 返回 false，调用方仍
 * 追加动态 `<style>` 兜底浏览器打印。
 */
export function syncFirstPageRule(doc, lengthMm) {
  const sheets = doc && doc.styleSheets
  if (!sheets || typeof sheets.length !== 'number') return false
  const size = `${SHIP_LABEL_WIDTH_MM}mm ${clampLabelLength(lengthMm)}mm`
  for (let i = 0; i < sheets.length; i += 1) {
    let rules
    try { rules = sheets[i].cssRules } catch (e) { continue }
    if (!rules) continue
    for (let j = 0; j < rules.length; j += 1) {
      const rule = rules[j]
      if (!rule || rule.type !== 6 || !rule.style) continue
      try {
        rule.style.size = size
        // 老 WebView 的 CSSPageRule 可能不认 size 描述符（赋值被静默忽略）⇒ 复核后才算成功
        if (String(rule.style.size || '').replace(/\s+/g, '') === size.replace(/\s+/g, '')) return true
      } catch (e) { /* 走下面的整条替换 */ }
      try {
        const sheet = sheets[i]
        if (typeof sheet.deleteRule === 'function' && typeof sheet.insertRule === 'function') {
          sheet.deleteRule(j)
          sheet.insertRule(`@page { size: ${size}; margin: 0; }`, j)
          return true
        }
      } catch (e) { /* 兜底：调用方追加 <style> */ }
      return false
    }
  }
  return false
}

/** 标签纸面 HTML（`ship-label.css` 负责 50mm × 70mm 的版面与字号）。 */
export function renderShipLabel(order) {
  const rows = buildShipLabelRows(order).map((row) => (
    `<div class="wh5-label-row${row.multiline ? ' wh5-label-row-wrap' : ''}" data-label-key="${escapeHtml(row.key)}">`
    + `<dt class="wh5-label-key">${escapeHtml(row.label)}</dt>`
    + `<dd class="wh5-label-value">${escapeHtml(row.value)}</dd></div>`
  )).join('')
  return `<section class="wh5-ship-label" id="wh5-ship-label" aria-label="成品出库单（整套出库单）">
    <h2 class="wh5-label-title">成品出库单</h2>
    <dl class="wh5-label-rows">${rows}</dl>
  </section>`
}

/**
 * 成品帘详情（issue #10122）：订单内全部成品帘，每件展示入库标签号与仓位号。
 * 只上屏（预览详情），不进入 `renderShipLabel` 的 50×70 纸面。
 */
export function renderFinishedCurtains(order) {
  const items = Array.isArray((order == null ? void 0 : order.finished_curtains)) ? order.finished_curtains : []
  if (items.length === 0) return ''
  const rows = items.map((item, index) => {
    const title = curtainTitle(item)
    return `<div class="wh5-curtain-row" id="wh5-curtain-${index}">
      <p class="wh5-curtain-title">${escapeHtml(title)}</p>
      <p class="wh5-curtain-line" id="wh5-curtain-inbound-${index}">入库标签号：${escapeHtml(textOrMissing(item == null ? void 0 : item.inbound_no))}</p>
      <p class="wh5-curtain-line" id="wh5-curtain-bin-${index}">仓位号：${escapeHtml(textOrMissing(item == null ? void 0 : item.bin_code))}</p>
    </div>`
  }).join('')
  return `<section class="wh5-curtains" id="wh5-curtains">
    <p class="wh5-curtains-title">成品帘详情（含余料带回 / 绑带）</p>
    ${rows}
  </section>`
}

/**
 * 订单是否已出库完成（终态 shipped / completed，issue #10691）。
 *
 * 出库后成品行状态变为 shipped，`outbound-view` 的在库判定字段（`all_pieces_in_stock` /
 * `all_in_stock` / `in_stock`）天然为 false —— 完成/就绪**不得只看在库**，订单终态先行。
 */
function shippedTerminal(view) {
  const status = view == null ? null : view.status
  const label = view == null ? null : view.status_label
  return status === 'shipped' || status === 'completed' || label === '已发货' || label === '已完成'
}

/**
 * 订单内套数的商品摘要（issue #10270）：每套列出帘种 + 品名，并标出是否已入库；
 * 未入库的套也列出来（后端按订单套/商品行补齐），便于一眼看出哪套还没完成。
 * 已出库完成的订单只读显示「已出库」（不再用出库后必为 false 的在库字段判「未完成」）。
 */
export function renderOrderSets(order) {
  const sets = Array.isArray((order == null ? void 0 : order.order_sets)) ? order.order_sets : []
  if (sets.length === 0) return ''
  const shipped = shippedTerminal(order)
  const rows = sets.map((set, index) => {
    const setNo = (set == null ? void 0 : set.set_no) == null ? '' : String(set.set_no).trim()
    const setIndex = Number(set == null ? void 0 : set.set_index)
    const setText = (set != null && set.set_index != null && Number.isFinite(setIndex))
      ? `第 ${setIndex} 套`
      : (setNo !== '' ? `第 ${setNo} 套` : `第 ${index + 1} 套`)
    const done = (set == null ? void 0 : set.all_in_stock) === true
    const products = Array.isArray((set == null ? void 0 : set.products)) ? set.products : []
    const productRows = products.map((product, productIndex) => {
      const type = product == null || product.curtain_type == null ? '' : String(product.curtain_type).trim()
      const name = product == null || product.product_name == null ? '' : String(product.product_name).trim()
      const summary = [type, name].filter((part) => part !== '').join(' · ') || SHIP_LABEL_MISSING
      const detail = shipped
        ? '已出库'
        : ((product == null ? void 0 : product.in_stock) === true
          ? `入库标签号：${textOrMissing(product.inbound_no)} · 仓位号：${textOrMissing(product.bin_code)}`
          : '未完成')
      return `<p class="wh5-curtain-line" id="wh5-order-set-product-${index}-${productIndex}">${escapeHtml(summary)} · ${escapeHtml(detail)}</p>`
    }).join('')
    return `<div class="wh5-curtain-row" id="wh5-order-set-${index}">
      <p class="wh5-curtain-title" id="wh5-order-set-title-${index}">${escapeHtml(setText)} · ${shipped ? '已出库' : (done ? '已入库' : '未完成')}</p>
      ${productRows || `<p class="wh5-curtain-line">商品摘要：${SHIP_LABEL_MISSING}</p>`}
    </div>`
  }).join('')
  return `<section class="wh5-curtains" id="wh5-order-sets">
    <p class="wh5-curtains-title">套数商品摘要</p>
    ${rows}
  </section>`
}

/**
 * 出库页面单订单详情（issue #10270）：扫码进入（`?order=<orderId>`）时展示 ——
 * 订单详情 / 套数商品摘要（每套商品与是否已入库）/ 已完成套数 / 是否可出库。
 * 数据全部来自服务端 `GET /api/worker/shipment/orders/{id}/outbound-view`，端侧不补算。
 */
export function renderOutboundOrderDetail(view) {
  if (!view || typeof view !== 'object') return ''
  const total = view.total_sets == null ? SHIP_LABEL_MISSING : String(view.total_sets)
  const completed = view.completed_sets == null ? SHIP_LABEL_MISSING : String(view.completed_sets)
  const shipped = shippedTerminal(view)
  const ready = view.all_pieces_in_stock === true
  const notice = shipped
    ? '<p class="wh5-notice" id="wh5-outbound-shipped" role="status">该订单已出库完成（已发货），无需再次出库</p>'
    : (ready ? '' : `<p class="wh5-error" id="wh5-outbound-not-ready">该订单尚未全部成品入库，暂不能出库</p>`)
  return `<section class="wh5-card wh5-outbound-detail" id="wh5-outbound-detail">
    <h1 class="wh5-title">出库 · 订单详情</h1>
    <p class="wh5-sub" id="wh5-outbound-order-no">订单号：${escapeHtml(textOrMissing(view.order_no))}</p>
    <p class="wh5-sub" id="wh5-outbound-customer">客户：${escapeHtml(textOrMissing(view.customer_name))}</p>
    <p class="wh5-sub" id="wh5-outbound-status">状态：${escapeHtml(textOrMissing(view.status_label == null ? view.status : view.status_label))}</p>
    <p class="wh5-sub" id="wh5-outbound-progress">已完成 ${escapeHtml(completed)}/${escapeHtml(total)} 套</p>
    ${notice}
    ${renderOrderSets(view) || renderFinishedCurtains(view)}
  </section>`
}

/**
 * 待发货列表（`GET /api/worker/shipment/orders` 的返回体）。
 *
 * 三种状态互斥、各有稳定 id（判据按 id 取，不按文案）：列表 / 空态 / 截断提示。
 * 空态文案只说**事实 + 下一步**（「没有全部完工的订单 ⇒ 报完最后一道工序就会出现在这里」），
 * 不催促、不责备（§31 P4）。
 */
export function renderReadyOrders(payload, openOrderId = null, previewHtml = '', noticeHtml = '') {
  const items = Array.isArray((payload == null ? void 0 : payload.items)) ? payload.items : []
  const count = items.length
  // issue #10071：出库判定不再只按「全部套已完工」，不再下这句结论。
  const countLine = `<p class="wh5-ready-count" id="wh5-ready-count">待出库 ${count} 单</p>`
  const truncated = (payload == null ? void 0 : (payload.scan == null ? void 0 : payload.scan.truncated))
    ? `<p class="wh5-ready-more" id="wh5-ready-truncated">还有更多单未列出（本次最多 ${escapeHtml(payload.scan.limit)} 单），发完再来刷新</p>`
    : ''
  if (count === 0) {
    return `<section class="wh5-ready" id="wh5-ready-orders">
      <h1 class="wh5-title" id="wh5-ready-title">待出库单</h1>
      ${countLine}
      ${noticeHtml}
      <p class="wh5-ready-empty" id="wh5-ready-empty">${EMPTY_HINT}</p>
      ${truncated}
    </section>`
  }
  const rows = items.map((order, index) => {
    const no = textOrMissing((order == null ? void 0 : order.order_no))
    const sets = setsText(order)
    const logistics = logisticsText(order)
    const row = `<li class="wh5-ready-row" id="wh5-ready-${index}">
      <p class="wh5-ready-no" id="wh5-ready-no-${index}">${escapeHtml(no)}</p>
      <p class="wh5-ready-sub">收货人：${escapeHtml(textOrMissing((order == null ? void 0 : order.customer_name)))}　电话：${escapeHtml(textOrMissing((order == null ? void 0 : order.customer_phone)))}</p>
      <p class="wh5-ready-sub wh5-ready-addr">地址：${escapeHtml(textOrMissing((order == null ? void 0 : order.customer_address)))}</p>
      <p class="wh5-ready-sub">${escapeHtml(logistics)}　${escapeHtml(sets)}</p>
      <button type="button" class="wh5-entry" id="wh5-label-${index}" data-label-order="${escapeHtml((_v3 => _v3 != null ? _v3 : '')((order == null ? void 0 : order.order_id)))}">出库单</button>
    </li>`
    // issue #10311：预览紧贴选中行，不再堆到整个列表末尾。
    const preview = openOrderId != null && previewHtml
      && (order == null ? void 0 : order.order_id) === openOrderId
      ? `<li class="wh5-ready-preview" id="wh5-ready-preview-item">${previewHtml}</li>`
      : ''
    return row + preview
  }).join('')
  return `<section class="wh5-ready" id="wh5-ready-orders">
    <h1 class="wh5-title" id="wh5-ready-title">待出库单</h1>
    ${countLine}
    ${noticeHtml}
    <ul class="wh5-ready-list">${rows}</ul>
    ${truncated}
  </section>`
}

