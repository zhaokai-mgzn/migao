// case_ids: PG-018, BM-006, DF-017
//
// 工人端 H5「我的计件」页（issue #6767；issue #10162 起含计件明细）—— **纯逻辑**（渲染 + 读数形状校验，无 DOM）。
//
// 🔴 真值源 = 服务端 `GET /api/worker/piecework?range=today|this_month|last_month`：
//    · 金额 / 数量聚合**只有一份** ⇒ 本文件**只格式化**服务端给的 `amount_total` / `qty_by_unit` /
//      `records[].amount`，**不做任何求和**（端侧求和 = 第二份口径，见测试的红证）；
//    · 未定价 ≠ 0 元：`unpriced` 原样渲染成「N 道未定价（未计入合计）」，**绝不**印 ¥0.00；
//    · 期间档位（今天 / 本月 / 上月）的日期边界全由服务端算（`start_date` / `end_date`）⇒ 前端不推算；
//    · 本页恒只读：没有任何写动词 / 结算 / 锁定入口；唯一的动作是跳到报工详情（只读页）。

/** 页面标题（工人话）。 */
export const PIECEWORK_TITLE = '我的计件'

/** 读数形状不对时的显式文案（**不静默当 0**）。 */
export const PIECEWORK_UNREADABLE = '没能读到计件数据，请稍后重试或找管理员'

/** 空态文案：按期间说人话（服务端回了读数、这一期间确实没有计件 ⇒ 不印 ¥0.00）。 */
export function emptyHint(range) {
  if (range === 'today') return '今天还没有计件：报工之后这里会出现每一笔明细'
  if (range === 'last_month') return '上月没有计件'
  return '本月还没有计件：报工之后这里会出现每一笔明细'
}

/** 默认空态（兼容旧引用）。 */
export const PIECEWORK_EMPTY = emptyHint('')

/** 未定价那一条的显式说明（**绝不** ¥0.00）：几道 / 多少件 / 未计入合计。 */
export function unpricedNotice(count, qty) {
  return `${count} 道未定价（共 ${qty} 件，未计入合计）`
}

/** 与测试共用的同一份文案生成（避免判据里再抄一遍会漂的字符串）。 */
export const UNPRICED_NOTICE = unpricedNotice

/** 金额渲染（两位小数 + 千分位）；`null` / 非数 ⇒ `—`（**绝不**回落成 ¥0.00）。 */
export function formatYuan(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—'
  const n = Number(value)
  const sign = n < 0 ? '-' : ''
  const [int, frac] = Math.abs(n).toFixed(2).split('.')
  return `${sign}¥${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`
}

/** 数量渲染（服务端给什么算什么；缺值 ⇒ `—`）。 */
export function formatQty(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—'
  return String(Number(value))
}

/**
 * 读数形状校验 + 归一（**唯一**读取点）。
 *
 * 🔴 形状不对 ⇒ **抛错**（装配层显式上屏），不补默认值：涉钱面上「静默当 0」会让工人以为自己白干了。
 *
 * @param {object} data 服务端 `data`
 */
export function pieceworkView(data) {
  if (!data || typeof data !== 'object') {
    throw new Error(PIECEWORK_UNREADABLE)
  }
  if (data.amount_total === undefined || data.amount_total === null) {
    throw new Error(PIECEWORK_UNREADABLE)
  }
  const unpriced = data.unpriced && typeof data.unpriced === 'object' ? data.unpriced : { qty: 0, operations: [] }
  const records = Array.isArray(data.records) ? data.records : []
  const lines = Array.isArray(data.lines) ? data.lines : []
  const qtyByUnit = Array.isArray(data.qty_by_unit) ? data.qty_by_unit : []
  const unpricedOps = Array.isArray(unpriced.operations) ? unpriced.operations : []
  const unpricedQty = Number(unpriced.qty != null ? unpriced.qty : 0)
  return {
    // 显示用的工人名来自服务端（只做回显；**不是**身份依据 —— 身份在 `X-Worker-Session-Id` 上）
    workerName: typeof data.worker_name === 'string' ? data.worker_name : '',
    period: typeof data.period === 'string' ? data.period : '',
    range: typeof data.range === 'string' ? data.range : '',
    startDate: typeof data.start_date === 'string' ? data.start_date : '',
    endDate: typeof data.end_date === 'string' ? data.end_date : '',
    amountTotal: Number(data.amount_total),
    qtyTotal: Number((data.qty_total != null ? data.qty_total : 0)),
    qtyByUnit,
    records,
    lines,
    unpriced: { qty: unpricedQty, operations: unpricedOps },
    empty: records.length === 0 && lines.length === 0 && unpricedOps.length === 0 && unpricedQty <= 0,
  }
}

/** HTML 转义（与 render.mjs 同口径；本页独立成面，不反向依赖装配层）。 */
function esc(value) {
  return String((value != null ? value : ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 逐笔工序显示名：逻辑名 · 部位（服务端读时派生）；缺逻辑名 ⇒ 用快照名原文。 */
function operationLabel(line) {
  const logical = (line && line.logical_name) || (line && line.operation) || ''
  const position = line && line.position
  return position ? `${logical} · ${position}` : String(logical)
}

/** 按天分组（只分组、不汇总 —— 汇总数字只认服务端）。 */
function groupRecords(records) {
  const days = []
  records.forEach((record) => {
    const date = typeof (record && record.date) === 'string' ? record.date : ''
    const key = date || 'unknown'
    const last = days.length ? days[days.length - 1] : null
    if (last && last.date === key) {
      last.records.push(record)
    } else {
      days.push({ date: key, label: date || '日期未知', records: [record] })
    }
  })
  return days
}

/** 跳到报工详情的码：优先加工单号，缺则订单号（同源静态页）。 */
function detailHref(record) {
  const code = record && (record.processing_order_no || record.order_no)
  return code ? './?t=' + encodeURIComponent(String(code)) : ''
}

function recordHtml(record) {
  const orderNo = record && record.order_no ? String(record.order_no) : '—'
  const customer = record && record.customer_name ? String(record.customer_name).trim() : ''
  const qty = formatQty(record ? record.qty : null)
  const unit = record && record.unit ? String(record.unit).trim() : ''
  const href = detailHref(record)
  return `<li class="wh5-piecework-record">
      <div class="wh5-piecework-record-head">
        <span class="wh5-piecework-order">订单号 ${esc(orderNo)}</span>
        ${customer ? `<span class="wh5-piecework-customer">客户 ${esc(customer)}</span>` : ''}
      </div>
      <div class="wh5-piecework-record-main">
        <span class="wh5-piecework-op">${esc(operationLabel(record))}</span>
        <span class="wh5-piecework-record-qty">${esc(qty)}${unit ? ` ${esc(unit)}` : ''}</span>
        <span class="wh5-piecework-record-amount">${esc(formatYuan(record ? record.amount : null))}</span>
      </div>
      ${href ? `<a class="wh5-piecework-detail" href="${esc(href)}">查看报工详情</a>` : ''}
    </li>`
}

function qtySummary(view) {
  if (view.qtyByUnit.length > 0) {
    const parts = view.qtyByUnit.map((row) => {
      const qty = formatQty(row && row.qty)
      const unit = row && row.unit ? String(row.unit).trim() : ''
      return unit ? `${qty} ${unit}` : qty
    })
    return `共 ${parts.join('、')}`
  }
  return `共 ${formatQty(view.qtyTotal)} 件`
}

function rangeText(view) {
  if (view.startDate) {
    return view.endDate && view.endDate !== view.startDate
      ? `${view.startDate} ~ ${view.endDate}`
      : view.startDate
  }
  return view.period
}

function rangeTabs(view) {
  const active = view.range || 'this_month'
  const items = [['today', '今天'], ['this_month', '本月'], ['last_month', '上月']]
  // 期间档位是**普通按钮组**（不是 tablist）：按钮只有 aria-pressed，没有 role=tab / aria-selected
  // ⇒ 声明 tablist 会让读屏读错结构（issue #10604 W17）。
  return `<div class="wh5-piecework-ranges" id="wh5-piecework-ranges" role="group" aria-label="选择期间">${items
    .map(([key, label]) => `<button type="button" class="wh5-piecework-range${active === key ? ' is-on' : ''}" id="wh5-piecework-range-${key}" data-range="${key}" aria-pressed="${active === key}">${label}</button>`)
    .join('')}</div>`
}

/**
 * 渲染「我的计件」页（纯函数：入参 = 服务端读数，出参 = HTML 串）。
 *
 * @param {object} data 服务端 `data`（形状见 {@link pieceworkView}）
 */
export function renderPiecework(data) {
  const view = pieceworkView(data)

  const linesHtml = view.lines.length
    ? `<ul class="wh5-piecework-lines" id="wh5-piecework-lines">${view.lines
        .map(
          (line) => `<li class="wh5-piecework-line">
        <span class="wh5-piecework-line-name">${esc(operationLabel(line))}</span>
        <span class="wh5-piecework-line-qty">${esc(formatQty(line ? line.qty : null))} 件</span>
        <span class="wh5-piecework-line-amount">${esc(formatYuan(line ? line.amount : null))}</span>
      </li>`,
        )
        .join('')}</ul>`
    : ''

  const recordsHtml = view.records.length
    ? `<div class="wh5-piecework-days" id="wh5-piecework-records">${groupRecords(view.records)
        .map(
          (day) => `<section class="wh5-piecework-day">
        <h3 class="wh5-piecework-day-title">${esc(day.label)}</h3>
        <ul class="wh5-piecework-records">${day.records.map(recordHtml).join('')}</ul>
      </section>`,
        )
        .join('')}</div>`
    : linesHtml

  // 🔴 未定价：显式可见（几道 / 多少件 / **未计入合计**）+ 逐条工序名；**绝不** ¥0.00
  const unpricedHtml = view.unpriced.qty > 0
    ? `<section class="wh5-piecework-unpriced" id="wh5-piecework-unpriced">
      <p class="wh5-piecework-unpriced-title">${esc(unpricedNotice(view.unpriced.operations.length, view.unpriced.qty))}</p>
      <p class="wh5-piecework-unpriced-detail">这几道活还没定价，所以没有算进上面的合计（未计入合计）—— 请联系管理员定价。</p>
      <ul class="wh5-piecework-unpriced-list">
        ${view.unpriced.operations
          .map((op) => `<li>${esc((op && op.logical_name) || (op && op.operation) || '未命名工序')} · ${esc(formatQty(op && op.qty))} 件</li>`)
          .join('')}
      </ul>
    </section>`
    : ''

  const hasPriced = view.records.length > 0 || view.lines.length > 0
  const body = view.empty
    ? `<p class="wh5-piecework-empty" id="wh5-piecework-empty">${esc(emptyHint(view.range))}</p>`
    : `${hasPriced
      ? `<dl class="wh5-piecework-summary">
      <dt>合计</dt><dd id="wh5-piecework-total">${esc(formatYuan(view.amountTotal))}</dd>
      <dt>数量</dt><dd id="wh5-piecework-qty">${esc(qtySummary(view))}</dd>
    </dl>`
      : ''}
    ${recordsHtml}
    ${unpricedHtml}`

  return `<section class="wh5-card">
    <h1 class="wh5-title" id="wh5-piecework-title">${esc(PIECEWORK_TITLE)}</h1>
    <p class="wh5-sub" id="wh5-piecework-period">${esc(rangeText(view))}${view.workerName ? ` · ${esc(view.workerName)}` : ''}</p>
    ${rangeTabs(view)}
    ${body}
  </section>`
}
