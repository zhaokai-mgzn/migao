// case_ids: BM-061, PG-018
//
// 工人端公共业务层（issue #10298 试点）：待出库单列表 / 成品出库单 / 成品出库单标签的**纯规则**。
//
// 🔴 唯一真值：小程序端（Taro）与工人端 H5 都只消费这一份；两端壳只做渲染与平台适配。
// 约束：纯 ESM、不依赖 DOM / Taro、Chrome 78 可解析（ES2017 语法：不用 `?.` / `??` / 对象展开）。
// 测试：report-h5/tests/worker-shared-shipment.test.mjs（行为）+ worker-shared-shipment-guard.test.mjs
// （静态守卫：壳里再长第二份规则实现即红）。

/** 缺值占位符（与发货单纸面同口径；**不是** 0、不是空串、不是「未知」）。 */
export const SHIP_LABEL_MISSING = '—'
/** 旧导出名（页面 / 标签行同口径）。 */
export const MISSING = SHIP_LABEL_MISSING

/** 空态文案（含「怎么才会有单」——只说「没有」等于没说）。 */
export const EMPTY_HINT = '暂无待出库订单：全部成品打包入库后，这一单会自动出现在这里'

/** 读不到时的兜底文案（技术原文留在请求层，屏上只出现人话）。 */
export const READ_FAILED_HINT = '读取失败，请重试'

/**
 * 文本化：`null` / 空串 / 纯空白 ⇒ `—`（缺值不编造）。
 * @param {unknown} value
 * @returns {string}
 */
export function textOrMissing(value) {
  const text = value == null ? '' : String(value).trim()
  return text === '' ? SHIP_LABEL_MISSING : text
}

/** 可选附注：去空白后为空 ⇒ `''`（调用方据此**整行不印**）。 */
function optionalText(value) {
  return value == null ? '' : String(value).trim()
}

/** 安全读字段（避免可选链，Chrome 78 可解析）。 */
function field(object, key) {
  return object == null ? null : object[key]
}

/** 物流类型：服务端已给展示名就照用；没给 ⇒ `—`，**绝不回退「快递」**。 */
export function shipLogisticsTypeText(order) {
  return textOrMissing(field(order, 'logistics_type_label'))
}

/**
 * 列表行的物流一栏：`物流类型标签 · 公司`；两侧都缺 ⇒ `—`（**不**回退成「快递」）。
 *
 * ⚠️ 用词是「物流类型」（= `logistics_type`，快递 / 物流专线），**不是**「物流方式」
 * （那是 `shippingMethod`：物流发货 / 无需物流）。
 */
export function logisticsText(order) {
  const label = optionalText(field(order, 'logistics_type_label'))
  const company = optionalText(field(order, 'logistics_company'))
  const parts = []
  if (label !== '') parts.push(label)
  if (company !== '') parts.push(company)
  return parts.length > 0 ? parts.join(' · ') : SHIP_LABEL_MISSING
}

/** 套数：只显示订单总套数（订单粒度，不展示各套完工进度）；`total` 缺 / ≤0 ⇒ `—`。 */
export function setsText(order) {
  const total = Number(field(order, 'total_sets'))
  if (!Number.isFinite(total) || total <= 0) return SHIP_LABEL_MISSING
  return `${total} 套`
}

/** 业务时区 Asia/Shanghai = UTC+8（无夏令时）—— 与后端 `businessClock` 同口径。 */
const SHANGHAI_OFFSET_MINUTES = 8 * 60

/**
 * 下单日期：`created_at`（ISO / 带偏移）⇒ `YYYY-MM-DD`，按**业务时区**取日。
 *
 * 不按 UTC / 浏览器本地时区切字符串：`2026-09-01T16:30:00Z` 在上海是 **09-02** 00:30。
 * 缺值 / 坏值 ⇒ `—`（不猜今天、不印 `Invalid Date`）。
 */
export function shipLabelDateText(value) {
  const raw = value == null ? '' : String(value).trim()
  if (raw === '') return SHIP_LABEL_MISSING
  const at = new Date(raw)
  if (Number.isNaN(at.getTime())) return SHIP_LABEL_MISSING
  const local = new Date(at.getTime() + SHANGHAI_OFFSET_MINUTES * 60 * 1000)
  const year = local.getUTCFullYear()
  const month = String(local.getUTCMonth() + 1).padStart(2, '0')
  const day = String(local.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 成品帘详情标题（issue #10122）：套号 + 品名；缺值不编造。
 * 品名优先 `product_name`，缺 ⇒ `option_name`（余料带回 / 绑带等选配名）；全缺 ⇒ `成品帘`。
 */
export function curtainTitle(item) {
  const setNo = field(item, 'set_no') == null ? '' : String(field(item, 'set_no')).trim()
  const setIndex = Number(field(item, 'set_index'))
  const setText = setNo !== ''
    ? `第 ${setNo} 套`
    : (field(item, 'set_index') != null && Number.isFinite(setIndex) ? `第 ${setIndex} 套` : '')
  const productName = field(item, 'product_name') == null ? '' : String(field(item, 'product_name')).trim()
  const optionName = field(item, 'option_name') == null ? '' : String(field(item, 'option_name')).trim()
  const product = productName !== '' ? productName : optionName
  const parts = [setText, product].filter((part) => part !== '')
  return parts.length > 0 ? parts.join(' · ') : '成品帘'
}

/**
 * 成品出库单（整套出库单）的**行清单**（唯一真值）：屏幕预览、打印、测试都读它。
 *
 * 行序 = 拣货/贴箱的人从上到下核对的顺序：单号 → 收件人 → 电话 → 地址 →
 * （帘种 / 安装小区 / 安装位置）→ 物流类型 → 物流公司 → 下单日期 → 套数 → 备注。
 * 🔴 **不重复印「客户」**：本系统的客户 = 收货人（`customer_name`）。
 * 🔴 可选附注缺值 ⇒ **整行不印**（不印「—」白吃 50mm 版心）。
 *
 * @param {object|null|undefined} order 列表行（`GET /api/worker/shipment/orders` 的 `items[]`）
 * @returns {Array<{key:string,label:string,value:string,multiline?:boolean}>}
 */
export function buildShipLabelRows(order) {
  const rows = [
    // 订单号必须可折行（17 位单号被 nowrap+ellipsis 截断等于没印）
    { key: 'order_no', label: '订单号', value: textOrMissing(field(order, 'order_no')), multiline: true },
    { key: 'consignee', label: '收货人', value: textOrMissing(field(order, 'customer_name')), multiline: true },
    // 电话必须可折行（issue #10604 W4）：11 位号码在 50mm 纸面（12pt、key 4.5em）里单行
    // nowrap + ellipsis 会被截成 `139000026…` ⇒ 收货电话丢失（与 #10270「标签不截断」冲突）
    { key: 'customer_phone', label: '电话', value: textOrMissing(field(order, 'customer_phone')), multiline: true },
    { key: 'customer_address', label: '地址', value: textOrMissing(field(order, 'customer_address')), multiline: true },
  ]
  const optional = [
    ['curtain_types', '帘种', optionalText(field(order, 'curtain_types')), false],
    ['install_community', '安装小区', optionalText(field(order, 'install_community')), false],
    ['install_rooms', '安装位置', optionalText(field(order, 'install_rooms')), true],
  ]
  for (let i = 0; i < optional.length; i += 1) {
    const key = optional[i][0]
    const label = optional[i][1]
    const value = optional[i][2]
    const multiline = optional[i][3]
    if (value !== '') {
      const row = { key, label, value }
      if (multiline) row.multiline = true
      rows.push(row)
    }
  }
  rows.push(
    { key: 'logistics_type', label: '物流类型', value: shipLogisticsTypeText(order) },
    { key: 'logistics_company', label: '物流公司', value: textOrMissing(field(order, 'logistics_company')), multiline: true },
    { key: 'order_date', label: '下单日期', value: shipLabelDateText(field(order, 'created_at')) },
    { key: 'sets', label: '套数', value: setsText(order) },
  )
  const remark = optionalText(field(order, 'remark'))
  if (remark !== '') {
    rows.push({ key: 'remark', label: '备注', value: remark, multiline: true })
  }
  return rows
}

/** 纸面输入：标题「成品出库单」+ 行清单；纸长按内容撑开（壳侧负责版面）。 */
export function shipLabelSpec(order) {
  return {
    title: '成品出库单',
    rows: buildShipLabelRows(order),
    shortCode: null,
  }
}

/** HTML 转义（纯文本一律转义，避免把识别原文 / 备注当标记渲染）。 */
export function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
