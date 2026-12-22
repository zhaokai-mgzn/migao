'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { freightText } from '@/lib/logistics'
import { installCommunityText, installRoomText } from '@/lib/install-info'
import { orderItemCurtainType, orderItemSku } from '@/lib/order-item-sku'
import { fabricSubtotal, paperLineSubtotal } from '@/lib/order-amount'
import {
  manualFeeRowsOf,
  manualFeeTotalOf,
  readFeeDetail,
} from '@/lib/order-fee-display'
// 加工项文案的**单一来源**（与销售单 / 发货单 / 加工单同一份构建器，issue #7891）
import { processingPaperColumn } from '@/lib/processing-item-text'
// 水洗唛同源的「尺寸 / 褶法」取值口（issue #10166）：单据只渲染它的结果，不另写推导
import {
  washLabelBatchNo,
  washLabelCraftMode,
  washLabelPleats,
  washLabelRemark,
  washLabelSize,
  washLabelSnapshotIndex,
} from '@/lib/wash-label-content'
import { usePaymentQrcodes } from '@/lib/use-payment-qrcodes'
import { PaperDocTitle } from './PaperDocTitle'
import { printBodyFontPt, printContentInsetCss, printPageRule } from '@/lib/print-media'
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

export function formatAmount(amount?: number | null): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return QUOTATION_DOC_MISSING
  return amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** 非空字符串（trim 后）；空串/null/undefined ⇒ null（缺值不渲染） */
function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** 有限数值 ⇒ 原样；其余 ⇒ null */
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  // issue #7605（用户 2026-10-24 逐字「这里把微信改成微信支付是否更好？」）：白纸上「二维码 + 微信」
  // 在中文语境里默认指「加微信好友」，而这里印的是**收款码** ⇒ 必须说清是**支付通道**。
  // ⚠️ 支付宝**不加**「支付」：本词自带支付语义，加了是重复（**不是漏改**，别"统一"成 `支付宝支付`）。
  wechat: '微信支付',
  alipay: '支付宝',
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

  if (!mounted) return null

  const items = order.items || []
  const qrEntries = Object.entries(qrcodes)
    .map(([type, qr]) => ({
      type,
      label: PAYMENT_TYPE_LABELS[type] || type,
      // 🔴 `imageDataUrl` 优先（issue #10169）：服务端把 OSS 上的收款码内联成 data URL 下发，
      // 纸面「复制截图」把它序列化进 SVG foreignObject 时不再依赖 OSS 的 CORS（OSS 未开 CORS 时
      // 外部 URL 的 <img> 在 SVG-as-image 里不加载 ⇒ 截图里只剩 alt 文本）；没有内联数据（老后端 /
      // 取图失败）⇒ 照旧用 imageUrl，不因内联失败而整块不显示。
      imageUrl: qr?.imageDataUrl || resolveImageUrl(qr?.imageUrl),
      payeeName: textOrNull(qr?.payeeName),
    }))
    .filter((entry) => entry.imageUrl !== '')

  // 货运：物流方式 + 物流公司（issue #4874）。两者都缺 ⇒ 该栏不印（不编值、不留空标签）。
  // 🔴 必须走 `lib/logistics.ts` 的 `freightText()`（issue #6869）：原先**原样拼**后端枚举
  // ⇒ 纸面印出 `express · 顺丰速运`（用户 2026-10-14 逐字「不要用英文，人家看不懂」）。
  // 该口对**未登记值**回显原值，**不套**「未知 ⇒ 快递」兜底（报价单是给客户的凭证，不能编值）。
  const freight = freightText(order.logisticsType, order.logisticsCompany)
  const remark = textOrNull(order.remark)
  const installCommunity = installCommunityText(order.installCommunity)
  const hasDiscount = typeof order.discountAmount === 'number'
  // 加工单号 / 快照索引（issue #10183）：加工单号上抬头；布料批次按 itemId 对齐快照行
  const snapshots = washLabelSnapshotIndex(processingOrder?.items)
  const processingNo = (processingOrder?.processingOrderNo ?? '').trim()

  const doc = (
    <div
      className={className ? `quotation-print-area print-doc ${className}` : 'quotation-print-area print-doc'}
      data-print-sheet
      {...(printTarget === 'quotation' ? { 'data-print-target': 'quotation' } : {})}
    >
      {/* 🔴 纸型规则**只在本次打印目标为本单据时**进文档（issue #5914 的 P1-2）：
          `@page` 是**文档级**规则 —— 同页多份单据并存时**最后声明的那条赢**。实测（真实 Chromium）：
          订单详情页点「打印发货单」会按销售单的三联纸（241×140）出纸 ⇒ 打废纸。 */}
      {printTarget === 'quotation' && <style>{printPageRule('a4')}</style>}
      <style>{`
        .quotation-print-area { display: none; }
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
        }
      `}</style>

      {/* ===== ① 表头（issue #7219：企业名 + 收款码右上角；issue #9972：标题 = 企业名 + 单据名） ===== */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1">
          <PaperDocTitle title="报价单" className="mb-1" />
          <div className="text-center text-xs text-neutral-500">
            {order.orderNo}
            {processingNo ? ` · 加工单号 ${processingNo}` : ''}
          </div>
        </div>
        {qrEntries.length > 0 && (
          <div className="flex items-end gap-2 shrink-0" data-testid="quotation-payment-qr">
            {qrEntries.map((entry) => (
              <div key={entry.type} className="text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={entry.imageUrl}
                  alt={`${entry.label}收款码`}
                  className="w-[22mm] h-[22mm] object-contain border border-neutral-300"
                />
                <div
                  className="text-[0.8em] text-neutral-500 mt-0.5"
                  data-testid={`payment-qr-label-${entry.type}`}
                >
                  {entry.label}
                </div>
                {entry.payeeName && (
                  <div className="text-[0.8em] text-neutral-500">{entry.payeeName}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <table className="w-full border-collapse mb-2">
        <tbody>
          <tr>
            <DocCell label="客户" value={order.customerName} />
            <DocCell label="电话" value={order.customerPhone} />
          </tr>
          <tr>
            <DocCell label="地址" value={order.customerAddress} colSpan={3} />
          </tr>
          {(installCommunity !== '' || freight !== '') && (
            <tr>
              {installCommunity !== '' && (
                <DocCell
                  label="安装小区"
                  value={installCommunity}
                  colSpan={freight === '' ? 3 : 1}
                  testId="quotation-install-community"
                />
              )}
              {freight !== '' && (
                <DocCell
                  label="货运"
                  value={freight}
                  colSpan={installCommunity === '' ? 3 : 1}
                />
              )}
            </tr>
          )}
          {remark && (
            <tr data-testid="quotation-remark">
              <td className="border border-neutral-400 px-2 py-1.5 w-20 text-neutral-500 whitespace-nowrap">
                备注
              </td>
              <td className="border border-neutral-400 px-2 py-1.5" colSpan={3}>
                <span className="whitespace-pre-wrap">{remark}</span>
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* ===== ② 正文：每个商品行自成一套（用户裁定 ②，不做樘窗分组） ===== */}
      {items.map((item: OrderItem, idx: number) => (
        <SetBlock
          key={item.id || idx}
          item={item}
          index={idx}
          total={items.length}
          snapshot={item.id ? snapshots.get(item.id) : undefined}
        />
      ))}

      {/* ===== ③ 汇总：只读订单字段，不自己求和；金额集中在一行（issue #10006） ===== */}
      <table className="w-full border-collapse mb-2" data-testid="quotation-summary">
        <tbody>
          <tr>
            <td className="border border-neutral-400 px-2 py-1.5 w-28 text-neutral-500">
              本单总金额
            </td>
            <td className="border border-neutral-400 px-2 py-1.5 text-right">
              {formatAmount(order.totalAmount)}
            </td>
            {/* 优惠金额：缺值 ⇒ 该格不印（不印 ¥0.00 假优惠），整行仍只保留总金额 + 应收两格 */}
            {hasDiscount && (
              <>
                <td className="border border-neutral-400 px-2 py-1.5 w-28 text-neutral-500">
                  优惠金额
                </td>
                <td className="border border-neutral-400 px-2 py-1.5 text-right">
                  {formatAmount(order.discountAmount)}
                </td>
              </>
            )}
            <td className="border border-neutral-400 px-2 py-1.5 w-28 text-neutral-500">本单应收</td>
            <td className="border border-neutral-400 px-2 py-1.5 text-right font-semibold">
              {formatAmount(order.actualAmount)}
            </td>
          </tr>
        </tbody>
      </table>

      {/* ===== ④ 页脚：温馨提示（收款码已移到表头右上角，issue #7219） ===== */}
      <div className="border-t border-neutral-300 pt-2">
        <div className="text-xs text-neutral-600">{QUOTATION_FOOTER_NOTICE}</div>
      </div>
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
}: {
  item: OrderItem
  index: number
  total: number
  /** 该商品行对应的加工单快照行（issue #10183：布料批次从这里读） */
  snapshot?: ProcessingOrderItem
}) {
  // 商品身份（货号 / 颜色 / 门幅）—— **唯一**取值口，见文件头第 5 条
  // （品名不印：issue #7527；`sku.name` 仍由发货单 / 销售单等其它纸面消费）
  const sku = orderItemSku(item)

  // 帘种（issue #7625）：布帘 / 纱帘 —— 唯一取值口（`orderItemCurtainType`）；
  // 布料单没有帘 ⇒ 空串（本单据「缺值不印」，故不留占位符）
  const curtainType = orderItemCurtainType(item)
  // 尺寸 / 褶法（issue #10166）：与水洗唛同一取值口（`washLabelSize` = `3.2×2.6米`；
  // `washLabelPleats` = `韩褶公式 52折` / `倍数法`）
  const size = washLabelSize(item.width, item.height)
  const pleats = washLabelPleats(item.processingInfo)
  const quantity = numberOrNull(item.quantity)
  const processingFee = numberOrNull(item.processingFee) ?? 0
  // 加工费行的单价 / 数量（issue #7716）：**只读服务端落库快照**，纸面不重算 ——
  // 与屏幕面 `OrderItemList` 的算式 `feeFormula(detail)` 同一份真值（见文件头第 11 条）。
  const feeDetail = readFeeDetail(item.processingInfo)
  const feeUnitPrice = numberOrNull(feeDetail?.unit_price)
  const feeMeters = numberOrNull(feeDetail?.meters)
  // 加工项列（issue #7891 → #9981）：文案**只**取 `lib/processing-item-text.ts` 的列形态
  // （只留加工项名称、不带数量；特殊选项同格但另起一行，issue #10004）；空串 = 本套没有加工项（布料行、存量单）⇒ 该格为空。
  const processingCell = processingPaperColumn(item.processingInfo)
  // 水洗唛其余信息（issue #10183）：加工方式 / 行级备注 / 布料批次（快照）
  const craftMode = washLabelCraftMode(item.processingInfo as never)
  const itemRemark = washLabelRemark(item.processingInfo as never)
  const batchNo = washLabelBatchNo(snapshot)
  const washLines = [
    craftMode ? `加工方式：${craftMode}` : '',
    itemRemark ? `备注：${itemRemark}` : '',
    batchNo ? `布料批次：${batchNo}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n')
  // 安装位置（件级，issue #10005）：与屏幕 / 其它单据同一读取口；缺值不印空行。
  const installRoom = installRoomText(item.installRoom)
  // 本单手工（自定义）加工费行（issue #9985）：与屏幕面同一份 `manualFeeRowsOf`；
  // 主「加工费」行扣掉它，避免与下面逐行相加时双算。
  const manualFeeRows = manualFeeRowsOf(feeDetail)
  const manualFeeTotal = manualFeeTotalOf(feeDetail)
  const combinationFee = manualFeeTotal > 0 ? processingFee - manualFeeTotal : processingFee

  return (
    <div className="quotation-set mb-2">
      <div className="flex items-center justify-between font-semibold mb-1">
        <span>
          第{index + 1}套/共{total}套
        </span>
        <span>本套金额 {formatAmount(paperLineSubtotal(item))}</span>
      </div>
      {/* table-layout: fixed —— 列宽由表头声明的百分比决定（auto 布局按内容分配，
          纸面每单都可能不一样）。9 列宽度合计 100%（#9981：帘种置首列、加工项独立成列）。 */}
      <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
        <thead>
          <tr>
            <DocTh className="w-[6%]">帘种</DocTh>
            <DocTh className="w-[10%]">货号</DocTh>
            <DocTh className="w-[10%]">颜色</DocTh>
            <DocTh className="w-[7%]">门幅</DocTh>
            {/* 尺寸列 ≥12%：11pt 下放得下 `3.2×2.6米`，且该格 whitespace-nowrap 不换行（issue #10166） */}
            <DocTh className="w-[12%]">尺寸</DocTh>
            <DocTh className="w-[14%]">加工项</DocTh>
            <DocTh className="w-[11%]">褶法</DocTh>
            <DocTh align="right" className="w-[9%]">
              用料(米)
            </DocTh>
            <DocTh align="right" className="w-[11%]">
              单价(元/米)
            </DocTh>
            <DocTh align="right" className="w-[10%]">
              小计
            </DocTh>
          </tr>
        </thead>
        <tbody>
          {/* 面料行（#9981：帘种首列；加工项列在尺寸之后，商品身份由「货号 + 颜色 + 门幅」承担） */}
          <tr>
            <DocTd>{curtainType}</DocTd>
            <DocTd>{sku.code}</DocTd>
            <DocTd>{sku.color}</DocTd>
            <DocTd>{sku.doorWidth}</DocTd>
            {/* 尺寸（issue #10166）：与水洗唛同值；nowrap = 尺寸不许折行（用户要求） */}
            <DocTd nowrap>{size}</DocTd>
            {/* 加工项列（#9981）：文案**只**取 `lib/processing-item-text.ts` 的 `processingPaperColumn()`
                —— 只留加工项名称（不带「各 6.3」这类数量），特殊选项同格但**另起一行**
                （issue #10004，避免被误读成加工项之一），整格加粗（用户 2026-12-16 补充裁定）；
                空串 = 这一套没有加工项 ⇒ 该格为空（不印空行、不印「加工项：—」占位）。
                `whitespace-pre-line` 必须保留：少了它换行会被 HTML 折叠回一行。 */}
            <DocTd className="font-bold whitespace-pre-line">{processingCell}</DocTd>
            {/* 褶法（issue #10166）：`韩褶公式 52折` / `倍数法`，与水洗唛同一取值口 */}
            <DocTd>{pleats}</DocTd>
            <DocTd align="right">{quantity ?? ''}</DocTd>
            <DocTd align="right">{formatAmount(item.unitPrice)}</DocTd>
            {/* 面料行小计 = **面料金额**（服务端 `amount` 优先，见 `fabricSubtotal`）——
                🔴 不许直读 `item.subtotal`：对「新增订单」页建的单它已含加工费，再单列加工费行 = 双算（issue #7724）。 */}
            <DocTd align="right">{formatAmount(fabricSubtotal(item))}</DocTd>
          </tr>
          {/* 安装位置（件级，issue #10005）：每套一行；缺值不印空行。放在面料行之后、
              加工费行之前，避免与加工项 / 金额混在一起。 */}
          {installRoom !== '' && (
            <tr data-testid={`quotation-set-install-room-${index}`}>
              <DocTd colSpan={10} className="text-[0.9em] text-neutral-700">
                安装位置：{installRoom}
              </DocTd>
            </tr>
          )}
          {/* 加工费行：processingFee > 0 才出（与参照物的**有意差异**：我们两笔真实金额
              必须分别列示，否则商家对不上账 —— 见文件头第 7 条）。
              🔴 「组件」列自 issue #7625 退场 ⇒ 加工费行的**行标签**改由前五列合并承载
              （`colSpan=5`：帘种 / 货号 / 颜色 / 门幅 / 尺寸，与面料行的列宽同栅格：
              Σ=5+1+1+1+1=9）；加工项格留空。不标它 = 这一行看起来
              就是重复的面料行（单价/小计一致 ⇒ 读不出哪行是加工费）。
              🔴 issue #7716：**单价格取组合价（元/米）、数量取加工费米数**（落库快照
              `processingFeeDetail.unit_price` / `.meters`）—— 修前两格都印 `processingFee`
              ⇒ 7.3 米 × 51.10 元/米的假象（单价 = 总额）。 */}
          {combinationFee > 0 && (
            <tr>
              <DocTd colSpan={6}>加工费</DocTd>
              <DocTd>{''}</DocTd>
              <DocTd align="right">{feeMeters ?? quantity ?? ''}</DocTd>
              <DocTd align="right">{formatAmount(feeUnitPrice)}</DocTd>
              <DocTd align="right">{formatAmount(combinationFee)}</DocTd>
            </tr>
          )}
          {/* 自定义加工费（issue #9985 → #10006）：**并入主表**的整行子行，不再单起一张
              4 列表（用户 2026-12-17：「表格行太多了…太多表格了」）。自定义行可能是 个 / 套 / 项
              ⇒ 不套「用料(米) / 单价(元/米)」列，用整行公式展示；主加工费行已扣掉这一块，
              二者相加 = 本套加工费，不双算。没有自定义行 ⇒ 不出任何额外行。 */}
          {manualFeeRows.map((row, feeIdx) => (
            <tr key={row.key} data-testid={`quotation-set-manual-fee-${index}-${feeIdx}`}>
              <DocTd colSpan={10} className="text-[0.9em] text-neutral-700">
                自定义加工费：{row.name} · {row.expr}
              </DocTd>
            </tr>
          ))}
          {/* 水洗唛补充信息（issue #10183）：加工方式 / 行级备注 / 布料批次；缺值不印 & 全空不出行 */}
          {washLines !== '' && (
            <tr data-testid={`quotation-set-wash-${index}`}>
              <DocTd colSpan={10} className="text-[0.9em] text-neutral-700">
                {washLines}
              </DocTd>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

// ========== 打印友好的表格原子（纯边框、无底色，避免打印丢背景） ==========

function DocCell({
  label,
  value,
  colSpan = 1,
  testId,
}: {
  label: string
  value?: string
  colSpan?: number
  testId?: string
}) {
  return (
    <>
      <td className="border border-neutral-400 px-2 py-1.5 w-20 text-neutral-500 whitespace-nowrap">
        {label}
      </td>
      <td
        className="border border-neutral-400 px-2 py-1.5"
        colSpan={colSpan}
        data-testid={testId}
      >
        {value || ''}
      </td>
    </>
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
  className,
  nowrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  colSpan?: number
  className?: string
  /** 不许折行（尺寸列：用户要求「尺寸不能换行」） */
  nowrap?: boolean
}) {
  return (
    <td
      colSpan={colSpan}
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
