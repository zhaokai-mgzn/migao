'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { installRoomText } from '@/lib/install-info'
import { buildFabricExtraMaterials } from '@/lib/fabric-extra-display'
import { orderItemCurtainType, orderItemSku } from '@/lib/order-item-sku'
// 布料订单（整单布料行）的售卖方式 / 整卷补充（issue #11051）
import { fabricRollNote, fabricSellingMethodOf, isFabricOrder } from '@/lib/fabric-order'
import { fabricSubtotal, paperLineSubtotal } from '@/lib/order-amount'
import {
  manualFeeRowsOf,
  manualFeeTotalOf,
  parseSpecialOptions,
  readFeeDetail,
} from '@/lib/order-fee-display'
// issue #10903：工艺+加工列：制作工艺行取 sku.specRows（craftSpecRows 去门幅），
// 加工项 / 特殊加工取 processing-item-text 同一份取值口
import { specialOptionsTextOf } from '@/lib/processing-item-text'
// 工艺加工格：与加工单**共用**同一份取值/排版口（issue #11003）
import { processingCraftCell, processingWashLines } from '@/lib/processing-craft-cell'
// 水洗唛同源的「尺寸 / 褶法」取值口（issue #10166）：单据只渲染它的结果，不另写推导
import {
  washLabelBatchNo,
  washLabelRemark,
  washLabelSize,
  washLabelSnapshotIndex,
} from '@/lib/wash-label-content'
import { usePaymentQrcodes } from '@/lib/use-payment-qrcodes'
import { formatBusinessDate } from '@/lib/timezone'
import { primaryPaymentQrcode } from '@/lib/payment-qrcode'
import { PaperDocTitle, PaperDocMerchantContact } from './PaperDocTitle'
import { printBodyFontPt, printContentInsetCss, printPageRule } from '@/lib/print-media'
// 打印字段自定义（issue #10475）
import { hasPrintField } from '@/lib/print-fields'
import { usePrintFields } from '@/lib/print-fields-context'
import { FONT_PX_11 } from '@/lib/design-tokens'
import { resolveImageUrl } from '@/lib/utils'
import type { PrintTarget } from './index'
import type {
  Order,
  OrderItem,
  PaymentQrcodeMap,
  ProcessingOrder,
  ProcessingOrderItem,
} from '@/types'

/**
 * 报价单（可打印纸质文档，issue #4965）—— 照真实报价单 A4 制式（亿家纺织 CSO260918-03182）。
 *
 * 用户诉求（2026-09-21，逐字）：「这是从订单上打印的报价单，用来发给客户的，也可用于生产，
 * 这是 A4 大小，这个用来参考设计我们的打印制式」。四段制式：
 *   ① 表头：报价单 / 单号 / 货运 / 客户·电话·地址 / 备注
 *   ② 正文：**每个商品行自成一套**（用户裁定 ②）—— 段头 `第N套/共M套` + `本套金额`，
 *      每段一张 9 列表：帘种 | 货号 | 颜色 | 门幅 | 尺寸 | 加工项 | 用料(米) | 单价(元/米) | 小计
 *      （列清单改自 issue #6869：用户 2026-10-14 逐字「缺了商品 sku 的信息」+
 *      「报价单展示部位是啥意思」）
 *      🔴 **「品名」列与「工艺」行已退场**（issue #7527，用户 2026-10-23 逐字「报价单不要品名列和工艺行」）；
 *      🔴 **「组件」列已退场、「帘种」补在门幅后**（issue #7625，用户 2026-10-24 逐字
 *      「不要组件这一列，另外给所有打印预览表格都加一列用来区分是布帘还是纱帘」）；
 *      🔴 **issue #9981**（用户 2026-12-16 截图 + 逐字「把帘种放到第一列,加工项作为一列展示，
 *      放置到尺寸后面」）：**帘种置首列**、**加工项独立成列放在尺寸后**（加工项子行退场）⇒ 9 列；
 *      加工费行不再靠「组件 = 加工费」区分 ⇒ 改由前五列合并的**行标签**承载（`colSpan=5`，加工项格留空）；
 *      🔴 **issue #10024**（用户 2026-12-17 截图 + 逐字「报价单和加工单上的数量改成用料」）：
 *      第 7 列表头「数量(米)」改名「用料(米)」—— 只改列名，列宽 / 取值 / 金额口径不变。
 *      工艺行是**生产侧**信息（加工类型 / 用料公式 / 算料），出现在发给客户的凭证上只占版面。
 *      ⇒ 本组件**不再**消费 `craftSpecRows()`：部位 / 算料只在**订单详情页**与**加工单**
 *      （`ProcessingDoc`）上印。
 *   ③ 汇总：本单总金额 / 优惠金额 / 本单应收
 *   ④ 页脚：温馨提示常量 + 右下扫码支付码
 *
 * 打印隔离沿用项目既有范式（见 `components/orders/ShipmentDoc.tsx` 文件头的 6 条约束）：
 * 1. **屏幕隐藏、打印可见**：订单详情页已有自己的屏幕布局，再显示一份会重复；本组件自带
 *    `display:none` + `@media print` 覆盖 ⇒ 屏幕上零视觉改动、打印时**只有**这份单据。
 * 2. **portal 到 body + display:none 隔离**：单据经 `createPortal` 渲染为 `document.body`
 *    的直接子级，打印 CSS 用 `body > *:not(.quotation-print-area) { display: none !important; }`
 *    把整页外壳藏掉 —— **display:none 不占版面高度**，分页只按单据自身高度计算
 *    （旧方案 `visibility:hidden` 隐藏的元素仍占高度，底层页面高于一页 A4 时第 2 页空白，
 *    issue #3896）。注意 `.quotation-print-area` 必须是 portal 容器本身的 class，不能再包一层。
 *    🔴 **同页多单据的两条硬约束**（issue #4965，CI `Demo path specs` 实测红后修正 —— 别退回旧写法）：
 *    订单详情页**同时挂着**发货单（`ShipmentDoc`）与本报价单，两者都是 `document.body` 的「直接子级」
 *    （§范式 2 的物理前提）。旧写法（各自 `body > *:not(.<自己>-print-area)` + 无限定
 *    `visibility: visible`）在这种同页共存下**两条都错**，且错误方向相反：
 *    ① **互相 `display:none`**：`body > *:not(.quotation-print-area)` 会把**兄弟单据**
 *       （`.shipment-print-area`）也选进来 ⇒ `display:none !important` 把对方整份藏掉
 *       （实测：点「打印发货单」时发货单 `display:none` ⇒ `toBeVisible()` 红）；
 *    ② **visibility 后渲染者胜**：两份 `visibility: visible` 防御**同特异性**，后挂的报价单
 *       把发货单重新藏成 invisible。
 *    ⇒ 修法（两条一起）：**隔离选择器排除所有打印单据**（`body > *:not(.print-doc)`，两份单据的
 *    容器都带 `print-doc` 标记类 ⇒ 它们互不隐藏；其余外壳一律 `display:none` 不占版面高度）；
 *    **visibility 防御限定本次打印目标**（`.quotation-print-area[data-print-target='quotation'], …`，
 *    由调用方在打印时置位，见 `PrintTarget` / `OrderDetail` 的 `printTarget`）。
 * 3. **不得放进 Modal**：`Modal` 面板是 `max-h-full` + 内部 `overflow-y-auto`，打印只会打出
 *    可视区那一屏（多页明细被裁）。故调用方一律渲染在页面级。
 * 4. **每页只挂一份**：`.quotation-print-area` 是全局选择器，挂两份会打印出两套单据。
 *
 * 数据口径（四条硬约束，勿随手改）：
 * 5. **展示真值单一来源**：货号 / 颜色 / 门幅 一律取 `lib/order-item-sku.ts` 的
 *    `orderItemSku(item)`（**唯一**取值口；货号真字段是响应里的 `skuCode`，原先读的 `productCode`
 *    **不在响应里** ⇒ 纸面货号恒空 —— 那正是 issue #6869 的根因）；
 *    「门幅」已由 `orderItemSku` 排除（它有独立的列，同一真值不重复印）。
 *    🔴 **品名与工艺说明都不再上纸**（issue #7527）⇒ 本组件不再读 `orderItemSku().name`
 *    与 `craftSpecRows()`（部位 / 用料公式属**生产侧**信息，留在订单详情页与加工单）。
 *    「缺值不印」这条口径不变：纸面**绝不**出现 `undefined` / `null` / `NaN`。
 * 6. **金额口径单一来源**：面料行「小计」= `lib/order-amount.ts` 的 `fabricSubtotal(item)`
 *    （= 服务端 `amount`（单价 × 数量），`subtotal` 仅在它缺席时兜底 —— 直读 `subtotal` 会对
 *    「新增订单」页建的单双算，issue #7724）；段头「本套金额」= `paperLineSubtotal(item)`
 *    （= 面料小计 + `processingFee`，与屏幕 `OrderItemList` 同处一个模块、**只在「面料小计不可知」
 *    那一格分叉**：屏幕折 `0`、本纸面印 `—`）；汇总三个数字只读订单字段
 *    （`totalAmount` / `discountAmount` / `actualAmount`），**不自己求和**。
 * 7. **我们没有的字段一律不印**（用户裁定 ①）：上期余额 / 预存抵扣 / 账户余额 / 交付日期 /
 *    制单人 —— 缺值不渲染，不编值、不留空标签。⚠️ 与参照物的一处**有意差异**：参照物把加工费
 *    并进面料单价，而我们 `unitPrice` 与 `processingFee` 是**两笔真实金额** ⇒ 必须分别列示
 *    （面料行 + 加工费行），否则商家对不上账。
 * 8. **没有收款码 ⇒ 整块不出现、不画假码**（`imageUrl` 缺席即视为无码）。
 * 9. 🔴 **缺值不许印成 0**（issue #6720）：行级 `unitPrice` / `subtotal`、`本套金额` 与汇总三栏
 *    在缺值时一律印 `—`（`QUOTATION_DOC_MISSING`）；**真 0 仍印 `0.00`**。
 *    判据 = `frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx` 的「缺值不印 0」一组
 *    + 类级守卫 `frontend/admin-web/tests/unit/lib/print-doc-paper.test.ts`。
 * 10. 🔴 **段头「本套金额」不得比它自己那一行更确定**（issue #6731）：`subtotal` 不可知时
 *    **整段小计不可知** ⇒ 印 `—`（不许 `0 + 0` 印成 `0.00`）。判据 =
 *    `frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx` 的「红证（issue #6731）」一组
 *    + 聚合不变量 `assertAggregateUnknownIsContagious`。
 * 11. 🔴 **加工费行的「单价」是元/米，不是总额**（issue #7716，用户 2026-10-25 截图：数量 7.3 /
 *    单价 51.10 / 小计 51.10 —— 单价格印的是 `processingFee` 总额）。单价 / 数量取服务端**落库快照**
 *    `processingInfo.processingFeeDetail` 的 `unit_price`（组合价 / 本单改价后的价）与 `meters`
 *    （加工费米数）—— 与屏幕面 `OrderItemList` 的算式 `feeFormula(detail)` **同一份真值**，纸面不另算；
 *    `processingFee` 只进「小计」格（它仍并进「本套金额」，见第 6 条）。缺 detail（#4406 前的存量单）
 *    ⇒ 单价印 `—`、数量回落面料米数（缺值不编价，同第 9 条）。
 *    ⚠️ 已知边界（**有意接受**）：`processingFee` 含按套特殊选项 / 拼色加价（#4526）时，
 *    `单价 × 数量 ≠ 小计`（纸面不展开选项行）；单价**不摊成平均价** —— 那会是纸面上从没出现过的价。
 * 12. **加工项绑套、独立成列**（issue #7891，用户 2026-10-27 逐字「销售单和报价单都缺了加工项」+
 *    「发货单的加工项需要和商品绑定，比如如果是成品帘，一览展示商品，商品下面是加工项，
 *    展示内容参考水洗唛的那种格式，还有特殊选项也要放上去，都放在加工项那一栏里面」；
 *    issue #9981，用户 2026-12-16 逐字「加工项作为一列展示，放置到尺寸后面」+ 同日补充
 *    「加工项里面的内容都加黑加粗，移除各6.3这种文字，只保留加工项名称」）：
 *    每套面料行的**第 6 列**（「尺寸」之后）为「加工项」列，内容 = `lib/processing-item-text.ts` 的
 *    `processingPaperColumn(item.processingInfo)` —— **只留加工项名称**（`定型、韩褶`，不带数量），
 *    特殊选项同格但**另起一行**（`特殊选项：拼2次-布`，issue #10004），整格**加粗**；
 *    原加工项子行（`quotation-set-processing-{index}`，单格 `colSpan=8`）自 #9981 退场。
 *    🔴 **文案单一来源**：与销售单 / 发货单 / 加工单**同一份**构建器 —— 本组件不另拼一份
 *    （各拼一份 = 同一张订单的「做哪些活」在纸上长得不一样）。
 *    🔴 **绑套**：加工项格只印**它自己那一套**的 `processingInfo`（跨套串味 = 把别人的活印到这张纸上）；
 *    布料行 / 存量无加工项的行 ⇒ 空串 ⇒ 该格为空（不印「加工项：—」占位）。
 *    ⚠️ 加工项列**不是**「工艺行」（issue #7527）：部位 / 用料公式 / 算料仍不上纸，
 *    本单只印「这张纸要交代给客户的那几件活 + 特殊选项」。
 *
 * 13. **布料订单按布料版式**（issue #11051，用户 2027-01-02 截图 + 逐字「面料单没有宽高，工艺，
 *    帘种，只有散剪和整卷，以及基本信息」）：整单商品行全部是布料行（`isFabricOrder`）时
 *    明细列 = 售卖方式 / 门幅货号 / 用料项目 / 用料数量 / 费用；用料项目叫「面料」、
 *    套序改「第N项/共M项」、不印安装位置 / 特殊加工 / 加工费 / 特殊加工 / 自定义费用行。
 *    混合单（含成品帘行）沿用成品帘版式，不把两种行硬塞进同一套列头。
 */
interface QuotationDocProps {
  order: Order
  /**
   * 收款码（`GET /api/admin/settings/payment-qrcodes` 的 map）。
   * 不传 ⇒ 组件自取；取不到/为空 ⇒ 页脚支付块整块不出现。
   */
  paymentQrcodes?: PaymentQrcodeMap
  /**
   * 本次打印的目标（`'quotation'` = 打印本报价单）。**只在为 `'quotation'` 时**置位
   * `data-print-target`，让 visibility 防御只作用于本单据 —— 否则会把同页的发货单
   * （`ShipmentDoc`）重新藏掉（issue #4965 实测回归，见文件头第 2 条）。
   */
  printTarget?: PrintTarget | null
  /**
   * **原地渲染**（`true`）而不是 portal 到 `document.body`（issue #5914）—— 只有**打印预览层**
   * 用它：预览要把**同一份单据**摆进真尺寸纸框里，portal 会让它跑到框外（且屏幕态仍是 `display:none`）。
   * 缺省 `false` = 既有行为（portal 到 body，屏幕上隐藏、仅打印呈现）。
   */
  inline?: boolean
  className?: string
  /**
   * 加工单（issue #10183）：用于展示水洗唛上的**加工单号**与**布料批次**（快照 `batchNo`）。
   * 缺省 ⇒ 不印加工单号 / 布料批次（报价单「缺值不印」口径）。
   */
  processingOrder?: ProcessingOrder | null
}

/** 明细列元数据（key = 打印字段 id 后缀；label 为纸面列头） */
const QUOTATION_COLUMN_META: {
  key: string
  label: string
  width: number
  align?: 'right'
  nowrap?: boolean
  bold?: boolean
}[] = [
  { key: 'curtainType', label: '帘种', width: 6 },
  { key: 'size', label: '宽*高', width: 9, nowrap: true },
  { key: 'processing', label: '工艺加工', width: 18, bold: true },
  { key: 'spec', label: '门幅货号', width: 18 },
  { key: 'material', label: '用料项目', width: 11 },
  { key: 'meters', label: '用料数量', width: 9 },
  { key: 'unitPrice', label: '单价', width: 10, align: 'right', nowrap: true },
  { key: 'subtotal', label: '小计', width: 12, align: 'right', nowrap: true },
]

type QuotationColumn = (typeof QUOTATION_COLUMN_META)[number] & { pct: number }

/**
 * 布料订单的报价单列（issue #11051）：没有帘种 / 宽*高 / 工艺加工 / 加工费；
 * 只有 售卖方式（散剪/整卷）| 门幅货号 | 用料项目 | 用料数量 | 费用。
 */
const FABRIC_QUOTATION_COLUMN_META: {
  key: string
  label: string
  width: number
  align?: 'right'
  nowrap?: boolean
  bold?: boolean
}[] = [
  { key: 'sellingMethod', label: '售卖方式', width: 10 },
  { key: 'spec', label: '门幅货号', width: 30 },
  { key: 'material', label: '用料项目', width: 12 },
  { key: 'meters', label: '用料数量', width: 16 },
  { key: 'unitPrice', label: '单价', width: 14, align: 'right', nowrap: true },
  { key: 'subtotal', label: '小计', width: 18, align: 'right', nowrap: true },
]

/** 温馨提示常量（照参照物口径逐字，勿改写） */
export const QUOTATION_FOOTER_NOTICE =
  '收到货后先验货，若有质量问题务必在七天内联系客服，如已开剪不予退换！'

/**
 * 纸面缺值占位（**显式**：不静默留空、更不印 `0.00`）—— 与 `SalesDoc` 的
 * `SALES_DOC_MISSING` / `ProcessingDoc` 的 `MISSING` 同一口径（issue #6720）。
 *
 * 🔴 `amount` 为 `undefined` **是真形态**：后端
 * `OrderDetailResponse.OrderItemResponse.amount` = 行 `unitPrice × quantity`，两者都为 null 时
 * 回落 `subtotal`，而全局 Jackson `default-property-inclusion: non_null` 会让 null 的键
 * **整个缺席**。纸面把「没有这个数」印成 `0.00`，会被客户读成「这一项是零元」。
 * 真值 `0` 仍印 `0.00`（真 0 ≠ 未知）。
 */
export const QUOTATION_DOC_MISSING = '—'

/** 米数展示：去掉无意义的尾零（不改变数值） */
function formatMeters(value: number): string {
  return String(Number(value.toFixed(3)))
}

export function formatAmount(amount?: number | null): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return QUOTATION_DOC_MISSING
  return amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** 非空字符串（trim 后）；空串/null/undefined ⇒ null（缺值不渲染） */
/** 金额 + 单位「元」（缺值占位 — 不加单位） */
function moneyWithUnit(amount?: number | null): string {
  const text = formatAmount(amount)
  return text === QUOTATION_DOC_MISSING ? text : `${text}元`
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** 有限数值 ⇒ 原样；其余 ⇒ null */
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export default function QuotationDoc({
  order,
  paymentQrcodes,
  printTarget,
  inline,
  className,
  processingOrder,
}: QuotationDocProps) {
  // 打印只发生在客户端；SSR/首帧无 document，portal 前先等 mounted（未挂载返回 null）
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // 收款码读取口：与销售单（#5651）**同一份**实现（`lib/use-payment-qrcodes.ts`）——
  // 口径（调用方注入优先 / 要出纸时自取 / 失败或为空即「无码」）见该文件头，
  // **不在组件里再写一遍**（同一件事实两处各写一次 ⇒ 将来改一处、另一处静默不一致）。
  // `active`：预览层（inline）或本次打印目标就是报价单 ⇒ 才取码（常驻挂载时不打扰，issue #7536）
  const qrcodes = usePaymentQrcodes(paymentQrcodes, {
    active: Boolean(inline) || printTarget === 'quotation',
  })

  const fields = usePrintFields('quotation')
  if (!mounted) return null

  const items = order.items || []
  // issue #10730：一个租户只印**一个**收款码（存量同时有微信/支付宝 ⇒ 固定取主码，不再并排印两张）
  const primaryQr = primaryPaymentQrcode(qrcodes)
  const qrEntry = primaryQr
    ? {
        type: primaryQr.type,
        // 🔴 `imageDataUrl` 优先（issue #10169）：服务端把 OSS 上的收款码内联成 data URL 下发，
        // 纸面「复制截图」把它序列化进 SVG foreignObject 时不再依赖 OSS 的 CORS（OSS 未开 CORS 时
        // 外部 URL 的 <img> 在 SVG-as-image 里不加载 ⇒ 截图里只剩 alt 文本）；没有内联数据（老后端 /
        // 取图失败）⇒ 照旧用 imageUrl，不因内联失败而整块不显示。
        imageUrl: primaryQr.qrcode.imageDataUrl || resolveImageUrl(primaryQr.qrcode.imageUrl),
        payeeName: textOrNull(primaryQr.qrcode.payeeName),
      }
    : null

  // 货运：物流方式 + 物流公司（issue #4874）。两者都缺 ⇒ 该栏不印（不编值、不留空标签）。
  // 🔴 必须走 `lib/logistics.ts` 的 `freightText()`（issue #6869）：原先**原样拼**后端枚举
  // ⇒ 纸面印出 `express · 顺丰速运`（用户 2026-10-14 逐字「不要用英文，人家看不懂」）。
  // 该口对**未登记值**回显原值，**不套**「未知 ⇒ 快递」兜底（报价单是给客户的凭证，不能编值）。
  // issue #10919：表头物流栏只显示承运商名称（去掉「快递 / 物流」前缀）
  const freight = textOrNull(order.logisticsCompany) ?? ''
  const remark = textOrNull(order.remark)
  const hasDiscount = typeof order.discountAmount === 'number'
  // 加工单号 / 快照索引（issue #10183）：加工单号上抬头；布料批次按 itemId 对齐快照行
  const snapshots = washLabelSnapshotIndex(processingOrder?.items)
  // 自适应密度（issue #10475）：套数多 ⇒ 收紧行高 / 内边距（字号仍取介质矩阵）
  const density = items.length >= 8 ? 'compact' : 'normal'
  // 布料订单（整单布料行）按布料版式（issue #11051）：列头不含帘种/宽*高/工艺加工
  const fabric = isFabricOrder(items)
  const columnMeta = fabric ? FABRIC_QUOTATION_COLUMN_META : QUOTATION_COLUMN_META
  // 可见明细列（企业打印字段过滤；列宽按剩余列归一化）
  const filteredColumns = columnMeta.filter((column) => fields.has(`col.${column.key}`))
  const visibleColumns = filteredColumns.length > 0 ? filteredColumns : columnMeta
  const totalWeight = visibleColumns.reduce((sum, column) => sum + column.width, 0) || 1
  const columns: QuotationColumn[] = visibleColumns.map((column) => ({
    ...column,
    pct: (column.width / totalWeight) * 100,
  }))
  const colCount = columns.length

  // issue #10911 / #10945：表头固定三行 ——
  // 行1 客户/电话/地址；行2 下单日期/交付日期/物流；行3 订单号/制单人/备注（issue #11058）
  const dateText = (value?: string | null): string => {
    if (typeof value !== 'string' || value.trim() === '') return ''
    return formatBusinessDate(value).trim()
  }
  const creator = textOrNull(order.createdByName) ?? ''
  const orderDate = dateText(order.createdAt)
  const deliveryDate = dateText(processingOrder?.expectedDeliveryDate ?? order.requiredDeliveryDate)
  const address = textOrNull(order.customerAddress) ?? ''
  type HeaderField = { label: string; value: string; testId?: string; enabled: boolean }
  const headerRows: HeaderField[][] = [
    [
      { label: '客户', value: order.customerName ?? '', enabled: hasPrintField(fields, 'customer') },
      { label: '电话', value: order.customerPhone ?? '', enabled: hasPrintField(fields, 'phone') },
      { label: '地址', value: address, enabled: hasPrintField(fields, 'address') },
    ],
    [
      { label: '下单日期', value: orderDate, testId: 'quotation-order-date', enabled: hasPrintField(fields, 'date') },
      { label: '交付日期', value: deliveryDate, testId: 'quotation-delivery-date', enabled: hasPrintField(fields, 'delivery') },
      { label: '物流', value: freight, enabled: hasPrintField(fields, 'freight') },
    ],
    [
      { label: '订单号', value: order.orderNo ?? '', testId: 'quotation-order-no', enabled: hasPrintField(fields, 'docNo') },
      { label: '制单人', value: creator, enabled: hasPrintField(fields, 'creator') },
      { label: '备注', value: remark ?? '', testId: 'quotation-remark', enabled: hasPrintField(fields, 'remark') },
    ],
  ]

  const doc = (
    <div
      className={className ? `quotation-print-area print-doc ${className}` : 'quotation-print-area print-doc'}
      data-print-sheet
      data-density={density}
      {...(printTarget === 'quotation' ? { 'data-print-target': 'quotation' } : {})}
    >
      {/* 🔴 纸型规则**只在本次打印目标为本单据时**进文档（issue #5914 的 P1-2）：
          `@page` 是**文档级**规则 —— 同页多份单据并存时**最后声明的那条赢**。实测（真实 Chromium）：
          订单详情页点「打印发货单」会按销售单的三联纸（241×140）出纸 ⇒ 打废纸。 */}
      {printTarget === 'quotation' && <style>{printPageRule('a4')}</style>}
      <style>{`
        .quotation-print-area { display: none; }
        /* 紧凑密度 / 第 2 套起不重复表头 同时作用于屏幕预览与打印（issue #10475）——预览层量的是同一份 DOM */
        .quotation-print-area[data-density='compact'] table { font-size: 0.78em; }
        .quotation-print-area[data-density='compact'] table th,
        .quotation-print-area[data-density='compact'] table td { padding: 0.5px 2px; line-height: 1.15; }
        .quotation-print-area[data-density='compact'] .quotation-set > div:first-child { font-size: 0.85em; line-height: 1.25; }
        /* issue #10903：单套明细行的多行单元格保持紧凑（A4 仍可容纳 4 套） */
        .quotation-set table { font-size: 0.85em; }
        .quotation-set th, .quotation-set td { padding: 1px 3px; line-height: 1.25; }
        .quotation-header-table { font-size: 10px; }
        .quotation-header-table td { padding: 1px 4px; line-height: 1.25; }
        @media print {
          body > *:not(.print-doc) { display: none !important; }
          /* 🔴 只有「本次目标」上纸（issue #5914）；正文字号取介质矩阵（issue #10107 由 9pt 抬到 11pt） */
          .quotation-print-area[data-print-target='quotation'] {
            display: block;
            position: static;
            width: 100%;
            /* 🔴 浏览器页眉页脚（版式日期 / 文档标题 / 页面 URL / 页码）只画在纸边到版心的
               那段页边距里 ⇒ A4 的纸型边距写成 0（介质矩阵），版面内缩 12mm 改由这里承担（issue #7309）。
               box-decoration-break: clone 让第 2 页起也重复这段内缩
               （实测：不 clone 时 padding-top 不重复，内容贴到纸边）。 */
            padding: ${printContentInsetCss('a4')};
            -webkit-box-decoration-break: clone;
            box-decoration-break: clone;
            font-size: ${printBodyFontPt('a4')}pt;
          }
          /* 防御：页面其他组件（如 ProcessingOrderBlock）残留的
             "body * { visibility: hidden }" 打印隔离会连同本单据一起藏掉
             ——必须显式恢复单据自身可见（见文件头第 2 条）。
             ⚠️ 限定 [data-print-target='quotation']：本页同时挂着发货单，两条
             visibility: visible 同特异性 ⇒ 后渲染者胜，不加限定会把发货单藏掉
             （issue #4965 实测回归）。 */
          .quotation-print-area[data-print-target='quotation'],
          .quotation-print-area[data-print-target='quotation'] * { visibility: visible; }
          .quotation-set { break-inside: avoid; }
          /* 套数多 ⇒ 收紧内边距与行高（字号仍取介质矩阵）；第 2 套起不再重复表头（issue #10475） */
          .quotation-print-area[data-density='compact'] table { font-size: 0.78em; }
          .quotation-print-area[data-density='compact'] table th,
          .quotation-print-area[data-density='compact'] table td { padding: 0.5px 2px; line-height: 1.15; }
          .quotation-print-area[data-density='compact'] .quotation-header-table { font-size: 9px; }
          .quotation-print-area[data-density='compact'] .quotation-set > div:first-child { font-size: 0.85em; line-height: 1.25; }
          }
      `}</style>

      {/* ===== ① 表头（issue #10911）：标题居中在上；下方左侧三行紧凑表头模块与右侧收款码顶对齐 ===== */}
      {/* issue #10945：报价单抬头整体上移一点（负上边距，不动纸型内缩）；issue #10946：仅保留公司名称+单据名，不印地址/电话 */}
      <PaperDocTitle title="报价单" className="mb-0.5 -mt-2" hideMeta />
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0 flex-1">
          {/* issue #10919 / #10945：三行表头整体高度 = 右侧收款码高度（20mm），每行各 1/3；
              行1 客户/电话按内容收窄、地址拉长；issue #10961：行2（订单号/交付日期/物流）与
              行3（下单日期/制单人/备注）的六个信息框等宽，每行三字段分别等宽；
              issue #10971：行2/行3 六个字段名称框统一为「交付日期」宽度，行高固定时裁掉换行溢出，
              避免第三行换行时字段边框超出表头底线；issue #10985：行1 首列固定为 1/3 宽，使
              「电话」左侧竖线与行2/行3 第 2 列（交付日期 / 备注）左侧竖线对齐，地址列仍拉长。 */}
          <div
            className="quotation-header-table flex w-full flex-col border border-neutral-400"
            style={{ height: '20mm' }}
            data-testid="quotation-header-module"
          >
            {headerRows.map((row, rowIdx) => (
              <div
                key={`header-row-${rowIdx}`}
                data-testid={`quotation-header-row-${rowIdx + 1}`}
                className="grid min-h-0 flex-1 overflow-hidden leading-none border-b border-neutral-400 last:border-b-0"
                style={{
                  gridTemplateColumns:
                    rowIdx === 0
                      ? 'calc(100% / 3) max-content minmax(0, 1fr)'
                      : 'repeat(3, minmax(0, 1fr))',
                }}
              >
                {row.map((field, cellIdx) => (
                  <HeaderFieldPair
                    key={`${field.label}-${cellIdx}`}
                    field={field}
                    labelClassName={rowIdx > 0 ? 'w-[calc(4em+13px)]' : undefined}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        {hasPrintField(fields, 'paymentQr') && qrEntry && qrEntry.imageUrl !== '' && (
          <div className="flex items-start gap-2 shrink-0" data-testid="quotation-payment-qr">
            <div className="text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrEntry.imageUrl}
                alt="收款码"
                className="w-[20mm] h-[20mm] object-contain border border-neutral-300"
              />
              <div className="text-[10px] text-neutral-600 leading-tight">扫码支付</div>
              {qrEntry.payeeName && (
                <div className="text-[0.8em] text-neutral-500">{qrEntry.payeeName}</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ===== ② 正文：每个商品行自成一套（用户裁定 ②，不做樘窗分组） ===== */}
      {items.map((item: OrderItem, idx: number) => (
        <SetBlock
          key={item.id || idx}
          item={item}
          index={idx}
          total={items.length}
          snapshot={item.id ? snapshots.get(item.id) : undefined}
          fields={fields}
          columns={columns}
          fabric={fabric}
        />
      ))}

      {/* ===== ③ 汇总：只读订单字段，不自己求和；金额集中在一行（issue #10006） ===== */}
      {hasPrintField(fields, 'summary') && (
      <table className="w-full border-collapse mb-2" data-testid="quotation-summary">
        <tbody>
          <tr>
            <td className="border border-neutral-400 px-2 py-1.5 w-28 text-neutral-500">
              本单总金额
            </td>
            <td className="border border-neutral-400 px-2 py-1.5 text-right">
              {moneyWithUnit(order.totalAmount)}
            </td>
            {/* 优惠金额：缺值 ⇒ 该格不印（不印 ¥0.00 假优惠），整行仍只保留总金额 + 应收两格 */}
            {hasDiscount && (
              <>
                <td className="border border-neutral-400 px-2 py-1.5 w-28 text-neutral-500">
                  优惠金额
                </td>
                <td className="border border-neutral-400 px-2 py-1.5 text-right">
                  {moneyWithUnit(order.discountAmount)}
                </td>
              </>
            )}
            <td className="border border-neutral-400 px-2 py-1.5 w-28 text-neutral-500">本单应收</td>
            <td className="border border-neutral-400 px-2 py-1.5 text-right font-semibold">
              {moneyWithUnit(order.actualAmount)}
            </td>
          </tr>
        </tbody>
      </table>
      )}

      {/* ===== ④ 页脚：温馨提示（收款码已移到表头右上角，issue #7219） ===== */}
      {hasPrintField(fields, 'footer') && (
        <div className="border-t border-neutral-300 pt-1">
          <PaperDocMerchantContact />
          <div className={`${FONT_PX_11} text-neutral-600`}>{`温馨提示：${QUOTATION_FOOTER_NOTICE}`}</div>
        </div>
      )}
    </div>
  )

  // 🔴 预览层里**不 portal**（issue #5914）：同一份单据要摆进真尺寸纸框，portal 会跑到框外
  return inline ? doc : createPortal(doc, document.body)
}

// ========== 每套（= 每个商品行）一段 ==========

function SetBlock({
  item,
  index,
  total,
  snapshot,
  fields,
  columns,
  fabric,
}: {
  item: OrderItem
  index: number
  total: number
  /** 该商品行对应的加工单快照行（issue #10183：布料批次从这里读） */
  snapshot?: ProcessingOrderItem
  fields: ReadonlySet<string>
  columns: QuotationColumn[]
  /** 布料订单（整单布料行，issue #11051）：用料项目叫「面料」、套序叫「项」、不印加工费行 */
  fabric: boolean
}) {
  const sku = orderItemSku(item)
  const curtainType = orderItemCurtainType(item)
  const size = washLabelSize(item.width, item.height)
  const quantity = numberOrNull(item.quantity)
  const processingFee = numberOrNull(item.processingFee) ?? 0
  const feeDetail = readFeeDetail(item.processingInfo)
  const manualFeeRows = manualFeeRowsOf(feeDetail)
  const manualFeeTotal = manualFeeTotalOf(feeDetail)
  // issue #11003：工艺加工格与加工单共用同一份取值/排版口（processing-craft-cell）
  const itemRemark = washLabelRemark(item.processingInfo as never)
  // 布料批次只在报价单侧拼（报价单没有批号列；加工单有独立批号列，不再重复进工艺加工格，issue #11012）
  const batchNo = washLabelBatchNo(snapshot)
  const washLines = [processingWashLines(item, snapshot), batchNo ? `布料批次：${batchNo}` : '']
    .filter((line) => line !== '')
    .join(' · ')
  // issue #10921：去掉「制作工艺：」「加工项：」前缀，直接展示具体内容
  const processingCell = processingCraftCell(item, snapshot)
  const specLines = [
    sku.doorWidth.trim(),
    [sku.code.trim(), sku.color.trim()].filter((part) => part !== '').join('—'),
  ]
    .filter((line) => line !== '')
    .join('\n')
  // 安装位置 / 特殊加工（issue #10903）：套标题右侧固定展示，空值显示「/」
  const installRoom = installRoomText(item.installRoom) || '/'
  const specialOptionsText = specialOptionsTextOf(item.processingInfo) || '/'
  // 费用构成（issue #10931）：用料*单价 / 加工费 / 特殊加工 / 其他费用
  const specialFees = parseSpecialOptions(
    (feeDetail as Record<string, unknown> | null)?.special_options
  )
  const detailSpecialTotal = numberOrNull(feeDetail?.special_options_total)
  let specialFee = detailSpecialTotal
  if (specialFee === null) {
    specialFee = 0
    for (const row of specialFees) {
      if (Number.isFinite(row.amount)) specialFee = specialFee + row.amount
    }
  }
  const combinationFee = processingFee - manualFeeTotal - specialFee
  // issue #11042：用料拆成「用料项目 / 用料数量」两列，每个用料项目在费用列显示 数量 × 单价
  const extraMaterials = buildFabricExtraMaterials(item)
  // issue #11056：用料以落库 fabric_meters 为准（数量可能含其它口径，不能直接当布料米数）
  const info = (item.processingInfo ?? {}) as Record<string, unknown>
  const totalMeters =
    numberOrNull(info.fabric_meters ?? info.fabricMeters) ?? numberOrNull(item.quantity)
  const unitPrice = numberOrNull(item.unitPrice)
  const extraMeters = extraMaterials.reduce((sum, row) => sum + row.meters, 0)
  const mainMeters = totalMeters === null ? null : Math.max(0, totalMeters - extraMeters)
  const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100
  const extraAmounts = extraMaterials.map((row) =>
    unitPrice === null ? null : roundMoney(row.meters * unitPrice)
  )
  const totalFabricAmount =
    fabricSubtotal(item) ??
    (totalMeters !== null && unitPrice !== null ? roundMoney(totalMeters * unitPrice) : null)
  const mainAmount =
    totalFabricAmount === null
      ? mainMeters !== null && unitPrice !== null
        ? roundMoney(mainMeters * unitPrice)
        : null
      : roundMoney(totalFabricAmount - extraAmounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0))
  const rollNote = fabric ? fabricRollNote(item) : ''
  const mainMetersText =
    mainMeters === null
      ? QUOTATION_DOC_MISSING
      : rollNote === ''
        ? `${formatMeters(mainMeters)}米`
        : `${formatMeters(mainMeters)}米（${rollNote}）`
  const materialLines = [
    {
      key: 'main',
      label: fabric ? '面料' : '主布',
      text: mainMetersText,
      price: unitPrice,
      amount: mainAmount,
    },
    ...extraMaterials.map((row, index) => ({
      key: row.key,
      label: row.label,
      text: `${formatMeters(row.meters)}米`,
      price: unitPrice,
      amount: extraAmounts[index],
    })),
  ]
  // issue #11044：不再印「加工费 / 特殊加工 / 其他费用」汇总行，改为逐项目列出
  const detailMeters = numberOrNull(feeDetail?.meters)
  const detailUnitPrice = numberOrNull(feeDetail?.unit_price)
  const composition =
    typeof feeDetail?.composition === 'string' ? feeDetail.composition.trim() : ''
  const itemNames = Array.isArray(feeDetail?.items)
    ? feeDetail.items.filter((name): name is string => typeof name === 'string').join('+')
    : ''
  const combinationLabel = composition || itemNames
  const feeRows: { key: string; label: string; text: string; price: number | null; amount: number | null }[] = []
  if (combinationLabel !== '' || combinationFee !== 0) {
    feeRows.push({
      key: 'processing-combination',
      label: '加工费',
      text: detailMeters === null ? QUOTATION_DOC_MISSING : `${formatMeters(detailMeters)}米`,
      price: detailUnitPrice,
      amount: combinationFee,
    })
  }
  specialFees.forEach((row, rowIndex) => {
    // 未定价的按套选项服务端 quantity=0，但 sets 仍记录实际套数 ⇒ 展示用 sets 兜底
    const quantity = row.quantity !== null && row.quantity > 0 ? row.quantity : row.sets
    feeRows.push({
      key: `special-${rowIndex}`,
      label: row.name,
      text: `${formatMeters(quantity)}${row.unit}`,
      price: row.unit_price,
      amount: row.amount,
    })
  })
  if (specialFees.length === 0 && specialFee !== 0) {
    feeRows.push({
      key: 'special-fallback',
      label: '特殊加工',
      text: QUOTATION_DOC_MISSING,
      price: null,
      amount: specialFee,
    })
  }
  manualFeeRows.forEach((row, rowIndex) => {
    feeRows.push({
      key: `manual-${rowIndex}`,
      label: row.name,
      text:
        row.quantity === null
          ? QUOTATION_DOC_MISSING
          : `${formatMeters(row.quantity)}${row.unit}`,
      price: row.unitPrice,
      amount: row.amount,
    })
  })
  if (manualFeeRows.length === 0 && manualFeeTotal !== 0) {
    feeRows.push({
      key: 'manual-fallback',
      label: '其他费用',
      text: QUOTATION_DOC_MISSING,
      price: null,
      amount: manualFeeTotal,
    })
  }
  // 布料行不涉及加工费 / 特殊加工 / 自定义费用（issue #11051）：整单布料时清空这些费用行
  if (fabric) feeRows.length = 0
  // issue #11046：行序 = 主布 → 加工费 → 其余（额外用料 / 特殊选项 / 手工费用）
  const combinationRow = feeRows.find((row) => row.key === 'processing-combination')
  const remainingFeeRows = feeRows.filter((row) => row.key !== 'processing-combination')
  const detailRows = [
    ...materialLines.slice(0, 1).map((material) => ({ material, price: material.price, amount: material.amount })),
    ...(combinationRow ? [{ material: combinationRow, price: combinationRow.price, amount: combinationRow.amount }] : []),
    ...materialLines.slice(1).map((material) => ({ material, price: material.price, amount: material.amount })),
    ...remainingFeeRows.map((row) => ({ material: row, price: row.price, amount: row.amount })),
  ]
  // issue #11058：余料带回排到最后一行；其余行相对顺序不变
  const orderedDetailRows = [
    ...detailRows.filter((row) => !row.material?.label?.includes('余料带回')),
    ...detailRows.filter((row) => row.material?.label?.includes('余料带回')),
  ]
  // 本套金额 = 累计本套小计（每套一行；行小计与段头同一口径）
  const setSubtotal = paperLineSubtotal(item)
  const colCount = columns.length
  const showSetLabel = hasPrintField(fields, 'setLabel')
  const showWash = washLines !== '' && hasPrintField(fields, 'wash')

  const valueOf = (key: string): React.ReactNode => {
    switch (key) {
      case 'curtainType':
        return curtainType
      case 'sellingMethod':
        return fabricSellingMethodOf(item) || QUOTATION_DOC_MISSING
      case 'meters':
        return quantity === null ? '' : `${quantity}米`
      case 'spec':
        return specLines
      case 'size':
        return size
      case 'processing':
        return showWash ? [processingCell, washLines].filter((part) => part !== '').join('\n') : processingCell
      case 'fee':
        return ''
      default:
        return null
    }
  }

  return (
    <div className="quotation-set mb-1">
      {showSetLabel && (
        <div className="flex items-center justify-between gap-2 font-semibold text-[0.9em] leading-tight">
          <span className="whitespace-nowrap">
            第{index + 1}{fabric ? '项' : '套'}/共{total}{fabric ? '项' : '套'}
          </span>
          <span className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 text-neutral-600 font-normal">
            {!fabric && (
              <>
                <span
                  data-testid={`quotation-set-install-room-${index}`}
                  className="whitespace-nowrap"
                >
                  安装位置：{installRoom}
                </span>
                <span
                  data-testid={`quotation-set-special-options-${index}`}
                  className="break-words"
                >
                  特殊加工：{specialOptionsText}
                </span>
              </>
            )}
          </span>
          <span className="whitespace-nowrap">{fabric ? '本项金额' : '本套金额'} {moneyWithUnit(setSubtotal)}</span>
        </div>
      )}
      <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} style={{ width: `${column.pct}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) => (
              <DocTh key={column.key} align={column.align} className={`w-[${Math.round(column.pct)}%]`}>
                {column.label}
              </DocTh>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* issue #11039：用料 / 费用两列拆行，其余列按套 rowSpan 合并 */}
          {orderedDetailRows.map((detail, rowIndex) => (
            <tr
              key={rowIndex}
              data-testid={
                rowIndex === 0
                  ? `quotation-set-row-${index}`
                  : `quotation-set-row-${index}-${rowIndex}`
              }
            >
              {columns.map((column) => {
                if (
                  column.key === 'material' ||
                  column.key === 'meters' ||
                  column.key === 'unitPrice' ||
                  column.key === 'subtotal'
                ) {
                  return (
                    <DocTd
                      key={column.key}
                      align={column.align}
                      nowrap={column.nowrap}
                      className={column.bold ? 'font-bold' : undefined}
                    >
                      {column.key === 'material'
                        ? detail.material?.label ?? ''
                        : column.key === 'meters'
                          ? detail.material?.text ?? ''
                          : column.key === 'unitPrice'
                            ? detail.price === null
                              ? QUOTATION_DOC_MISSING
                              : formatAmount(detail.price)
                            : detail.amount === null
                              ? QUOTATION_DOC_MISSING
                              : moneyWithUnit(detail.amount)}
                    </DocTd>
                  )
                }
                if (rowIndex > 0) return null
                return (
                  <DocTd
                    key={column.key}
                    align={column.align}
                    nowrap={column.nowrap}
                    rowSpan={orderedDetailRows.length}
                    className={column.bold ? 'font-bold whitespace-pre-line' : undefined}
                  >
                    {valueOf(column.key)}
                  </DocTd>
                )
              })}
            </tr>
          ))}
          {/* issue #10911：当套有备注 ⇒ 在当套整行下加一行备注 */}
          {itemRemark !== '' && (
            <tr data-testid={`quotation-set-remark-${index}`}>
              <DocTd colSpan={colCount} className="text-[0.9em] text-black">
                备注：{itemRemark}
              </DocTd>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

// ========== 打印友好的表格原子（纯边框、无底色，避免打印丢背景） ==========

function HeaderFieldPair({
  field,
  labelClassName,
}: {
  field: { label: string; value: string; testId?: string; enabled: boolean }
  labelClassName?: string
}) {
  if (!field.enabled) {
    return <div />
  }
  return (
    <div className="flex min-w-0 border-r border-neutral-400 last:border-r-0">
      <div
        className={`flex shrink-0 items-center border-r border-neutral-400 px-1.5 text-neutral-500 whitespace-nowrap ${
          labelClassName ?? ''
        }`}
      >
        {field.label}
      </div>
      <div
        className="flex min-w-0 flex-1 items-center break-words px-1.5"
        data-testid={field.testId}
      >
        {field.value}
      </div>
    </div>
  )
}

function DocTh({
  children,
  align = 'left',
  className,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  className?: string
}) {
  return (
    <th
      className={[
        'border border-neutral-400 px-1.5 py-1 font-semibold whitespace-nowrap',
        align === 'right' ? 'text-right' : 'text-left',
        className || '',
      ].join(' ')}
    >
      {children}
    </th>
  )
}

function DocTd({
  children,
  align = 'left',
  colSpan,
  rowSpan,
  className,
  nowrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  colSpan?: number
  rowSpan?: number
  className?: string
  /** 不许折行（宽*高列） */
  nowrap?: boolean
}) {
  return (
    <td
      colSpan={colSpan}
      rowSpan={rowSpan}
      className={[
        'border border-neutral-400 px-1.5 py-1 align-top',
        nowrap ? 'whitespace-nowrap' : 'break-words whitespace-pre-line',
        align === 'right' ? 'text-right' : 'text-left',
        className || '',
      ].join(' ')}
    >
      {children}
    </td>
  )
}
