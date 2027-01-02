'use client'

import { formatBusinessDate } from '@/lib/timezone'
import { Fragment, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import dayjs from 'dayjs'
import {
  isContinuousFeed,
  printBodyFontPt,
  printContentInsetCss,
  printPageRule,
  printUsableHeightMm,
  type PrintMediaId,
} from '@/lib/print-media'
// 打印字段自定义（issue #10475）
import { hasPrintField } from '@/lib/print-fields'
import { usePrintFields } from '@/lib/print-fields-context'
import { orderItemCurtainType, orderItemSku } from '@/lib/order-item-sku'
// 布料订单（整单布料行）的售卖方式 / 整卷补充（issue #11051）
import { fabricRollNote, fabricSellingMethodOf, isFabricOrder } from '@/lib/fabric-order'
// 加工项文案的**单一来源**（与发货单 / 加工单 / 报价单同一份构建器，issue #7891）——
// 本组件只渲染它的输出，不另拼一份会漂移的文案。
import { processingPaperLine } from '@/lib/processing-item-text'
import { manualFeeRowsOf, manualFeeTotalOf, readFeeDetail } from '@/lib/order-fee-display'
import { freightText } from '@/lib/logistics'
import { installCommunityText, installRoomText } from '@/lib/install-info'
// 水洗唛同源的「尺寸 / 褶法」取值口（issue #10166）：单据只渲染它的结果，不另写推导
import {
  washLabelBatchNo,
  washLabelCraftMode,
  washLabelJoinBandLine,
  washLabelPleats,
  washLabelRemark,
  washLabelSize,
  washLabelSnapshotIndex,
  washLabelOptionExtraLines,
} from '@/lib/wash-label-content'
import { PaperDocTitle } from './PaperDocTitle'
import {
  resolveSalesQuantity,
  SALES_QTY_NOT_SHIPPED,
  type OrderShipmentRead,
} from '@/lib/sales-shipment'
import { cn } from '@/lib/utils'
// 页脚「温馨提示」与报价单**同一句**（#4965）—— 从既有那份 import，不复制一份会漂移的副本
import { QUOTATION_FOOTER_NOTICE } from './QuotationDoc'
import type { PrintTarget } from './index'
import type { Order, OrderItem, ProcessingOrder } from '@/types'

/**
 * 销售单（可打印纸质文档 · **三联纸 241mm × 140mm**，issue #5651）——
 * 照客户现行实物制式（去 PII 后登记在 issue #5651 的实证表 #4）。
 *
 * ## 介质：三联纸（针式点阵 + 连续纸 + 压感复写）
 *
 * 用户 2026-09-26 逐字裁定「**241mm × 140mm（两等分）**」。这是全仓此前**零支持**的第三种
 * 打印介质（`三联` / `针式` / `压感` / `连续纸` 全仓 0 命中），四条技术要点照 issue 口径落实：
 * 1. 🔴 **复写是纸的特性，不是软件的事** —— 一次打印即复写三份 ⇒ 本组件**只渲染一页**
 *    （DOM 里只有**一份** `.sales-sheet`；矩阵的 `carbonCopies: 3` 描述纸，**不是**渲染次数）；
 * 2. **`@page` 按连续纸尺寸**：由 `printPageRule(media)` 生成
 *    （`@page { size: 241mm 140mm; margin: 0; }` + 版面内缩 6mm 12mm 走容器 padding；
 *    2026-10-25 起上下边距一律 0 —— 浏览器把页眉页脚画在 `@page` 边距里）—— 边距与页长是**通用参数 + 待实测**，
 *    登记在 `lib/print-media.json` 的 `pendingMeasurements`（真机参数本机拿不到，**不编造**）；
 * 3. **针打字号独立预算**：正文走矩阵的 `minFontPt`，**不复用 A4 的 6pt 量级**（针打 180dpi
 *    量级，A4 的小字号上去会糊）；❌ 不照 A4 的比例硬套；
 * 4. **走纸与页边距**：连续纸靠**走纸孔**定位 ⇒ 容器按纸固定高度 + `overflow: hidden`
 *    （高度 = `printUsableHeightMm()` = 页长 − 上下边距）—— 内容超高会打到**下一联**，
 *    属「纸面与账目对不上」的一种形态，**不许**靠浏览器自然分页兜。
 *
 * ## 介质是**参数**，不是副本（issue #5651 的核心架构要求）
 *
 * `media` 是 prop（缺省三联纸）：同一份字段映射既能落三联纸、也能落 A4 —— 切介质**只**换
 * 「版面参数」（`@page` / 字号 / 容器高度），**不产生第二份字段映射**。
 * 守卫两处：`test_print_media_matrix_guard.py` C5（列清单全仓只许出现在一个文件）+
 * `tests/unit/components/SalesDoc.test.tsx`（切介质后逐格取值必须逐字相同）。
 *
 * ## 制式（四段，逐条对实证 #4）
 *
 * ① 表头：公司名称 + 销售单（**居中标题**）/ 单号 · 日期（居中一行）+ 客户 / 电话 / 地址 / 货运 ——
 *    左上角那块作业单扫码报工码自 issue #7891 起**迁到加工单**纸面、issue #10087 起两纸面都不再印；
 * ② 明细：{@link SALES_DOC_COLUMNS}（帘种 | 货号 | 颜色 | 门幅 | 尺寸 | 褶法 | 数量 | 单价(元/米) | 金额）——
 *    **商品行粒度**（与报价单的「按套」粒度**不是同一个数据投影**，不许互套）；
 *    每个商品行之后依次可跟：**加工项子行**（issue #7891：加工项**绑商品**，见下同名一节）→
 *    **主「加工费」行**（issue #10000：数量 / 单位 / 单价 / 金额，与报价单同口径）→
 *    **自定义加工费子行**（issue #9985，逐行算式）；
 *    货号 / 颜色 / 门幅 取 `lib/order-item-sku.ts` 的 `orderItemSku()`（issue #6869）；
 *    帘种（布帘 / 纱帘）取同一模块的 `orderItemCurtainType()`（issue #7625）；
 *    🔴 「品名」列自 issue #7530 起**退场**（用户 2026-10-23 逐字「销售单不要品名」）——
 *    单据身份由货号 / 颜色 / 门幅承载，不印商品名；
 * ③ 汇总：上期余额 / 预存抵扣 / 优惠金额 / **本单应收** / 账户余额；
 * ④ 页脚：**只留温馨提示**（issue #7589，用户 2026-10-24 逐字「销售单打印处右下角的二维码移除掉」）
 *    —— 收款码**不上销售单**，本组件也不再读它（报价单仍印收款码，那是另一份单据）。
 *
 * ## 金额口径（🔴 四条红线，勿随手改）
 *
 * 1. **一切金额取服务端既有字段**：`order.totalAmount` / `order.discountAmount` /
 *    `order.actualAmount` / `item.unitPrice` / `item.amount` —— 前端**不重算**
 *    （重算 = 第二份真值；红证见 `SalesDoc.test.tsx`：服务端字段与前端求和**故意不同**，
 *    纸面必须印服务端那个）。
 * 2. **上期余额 / 预存抵扣 / 账户余额 = 缺口**：服务端**没有**这三个字段
 *    （`Order` DTO 无、`SystemSettings` 无余额面）⇒ 纸面**显式标注**、**绝不编数**
 *    （登记见 {@link SALES_DOC_MONEY_GAPS}）。缺口不是「暂时取不到」，是**还没有口径**。
 * 3. **货运**取 `freightText(order.logisticsType, order.logisticsCompany)`（与加工单 / 报价单同一实现，
 *    见 `lib/logistics.ts`），两项都缺时显式占位 `—`。该行原为「订货电话」，自 issue #9977
 *    （用户 2026-12-16 截图 + 逐字）起改为加工单口径的货运信息。
 * 4. **费用展示统一**（issue #10000，用户 2026-12-16 逐字「这里没有体现出费用如何计算出来的吧」
 *    +「整体看下销售单，加工单，报价单，然后保持设计统一」）：主「加工费」行金额 =
 *    `processingFee − manualFeeTotal`（与报价单同一口径，不双算），数量 / 单价取落库快照
 *    `processingFeeDetail`；自定义行逐行展示算式。加工单 / 面料单按用户同日确认**完全不印金额**。
 *
 * ## 2026-12-26（issue #10567）：回到与其它单据相同的 **HTML 打印通道**
 *
 * 用户逐字「为什么销售单打印会先弹出图中的页面，而其他单据不需要，我希望销售单和其他单据一样」：
 * issue #9864（2026-12-15）的 **PDF 通道**（截图 → 单页 PDF → 新标签页打开）取消 —— 销售单
 * 与报价单 / 加工单 / 水洗唛一样经 `usePrintDoc().requestPrint` → `window.print()`，
 * 点「打印」直接弹浏览器打印对话框（没有中间 PDF 标签页）。
 * 本组件恢复 portal + `print-doc` + 条件化 `@page`（仅 `printTarget === 'sales'` 时发表，
 * 纸型跟 `media` 走）；预览层里的 inline 实例照旧不上纸。纸型尺寸只从介质矩阵取。
 *
 * ## 与发货链的关系（issue #5651 收口：**已接线**）
 *
 * 用户裁定销售单要「挂在发货链上」= 随货给客户的那张、数量与**实发**同源。
 * 2026-09-26 那版**只落了工人读面**（`/api/worker/shipment/orders/{orderId}`，工人 session 准入）
 * ⇒ admin-web 拿不到实发数量，数量列只能退回订单行投影（本文件当时如实登记的未完成项）。
 *
 * **现状（本单补齐）**：后端新增 admin 读面 `GET /api/admin/orders/{id}/shipments`
 * （与工人面**共用** `OrderShipmentService.readShipment` —— 「实发套/件/卷」这个真值的唯一 owner），
 * 本组件经 `shipments` prop 消费它，数量列的取值与**四态**判定全部交给
 * `lib/sales-shipment.ts`（`resolveSalesQuantity`）：
 *
 * | 态 | 数量列印什么 |
 * |---|---|
 * | 已发货（发齐） | **实发数量** |
 * | 部分发货 | 有实发的行印实发；未发行**显式**标「{@link SALES_QTY_NOT_SHIPPED}」 |
 * | 未发货 | 订单数量（口径说明文案自 issue #9977 起不再上纸） |
 * | 发货明细未取到 | 订单数量（同上；四态判定仍在 `lib/sales-shipment.ts`，**不许**印成「未发」） |
 *
 * 🔴 **不出现第二份真值**：销售单**不新增**数量口径 —— 有实发就印实发（印的是
 * `order_shipment_items.shipped_quantity`），没有才印订单数量（issue #9977 起不再印口径说明）；
 * 任何情况下**都不印 0**（`0` = 「实发为零」，与「没有这个数」「这一行没发」是三件事）。
 *
 * 🔴 **`shipments` 是必填 prop**（`null` = 读面没取到，是**调用方要做的决定**）：
 * 让"忘了接读面"在**编译期**就红 —— 那正是本单要修的半成品形态（读面只落了一面）。
 *
 * ## 码不上销售单纸面（issue #7891；2026-12-18，issue #10087 加工单纸面也移除该码）
 *
 * 销售单负责「**随货给客户**」，扫码报工属**车间** ⇒ 码**不上本单**：issue #7530 加在左上角的
 * 整块码（`sales-work-order-qr` / `-svg` / `-label`）连同 `processingOrder` prop 一并退场，
 * 抬头恢复成「公司名称 + 销售单（居中）/ 单号 · 日期（居中一行）」**占满整行**（不再为码块留左侧位置）。
 * issue #7891 曾把码迁到加工单纸面；2026-12-18 用户裁定「要不直接移除掉加工单上的扫码报工二维码」⇒
 * 加工单纸面（`components/orders/ProcessingDoc.tsx`）也不再印该码。本文件只留**反向**判据：
 * 销售单纸面**不再出现**那块码（`SalesDoc.test.tsx` 的「⑬」）。
 *
 * ✅ 调用点那一包（`OrderDetail.tsx`）已同批删掉两处 `processingOrder` 传参（本组件先删签名、
 * 调用点后收口，两边不互相等）。即便**遗留**调用点还传这个多余 prop，React 也只是忽略它 ——
 * **不会**把码带回纸面（`SalesDoc.test.tsx` 的「⑬ 遗留调用点」就是这条的判据）。
 *
 * ## 加工项**绑商品**（issue #7891）
 *
 * 用户同一次要求逐字「销售单和报价单都缺了加工项」+「发货单的加工项需要和商品绑定，比如如果是
 * 成品帘，一览展示商品，商品下面是加工项，展示内容参考水洗唛的那种格式，还有特殊选项也要放上去，
 * 都放在加工项那一栏里面」。⇒ 每个**商品行之后**追加一条子行
 * （`sales-item-processing-{idx}`、单格 `colSpan` = 全表列数，仍在**同一张** `<table>` 里 ⇒ 与
 * 商品行同一栅格 / 同一张边框），内容 = `processingPaperLine(item.processingInfo)` 的**多行**形态
 * （`加工项：定型、韩褶 各 6.3` / `特殊选项：拼2次-布` 各一行，issue #10004；没有特殊选项时只有一行）。
 *
 * 1. 🔴 **文案单一来源**：加工项 / 特殊选项**只**从 `lib/processing-item-text.ts` 取
 *    （销售单 / 报价单 / 发货单 / 加工单同一份构建器）—— 本组件**不许**另拼一份
 *    （三份纸各拼一份 = 同一张订单的「做哪些活」在纸上长得不一样）。
 * 2. **布料行 / 存量无加工项的行不出子行**：该函数返回空串即整块不渲染 —— 不印空行，
 *    也**不**印「加工项：—」占位（没有加工项 = 这行本来就没有这栏，不是缺值）。
 * 3. 🔴 **版面预算**：三联纸单联可用高只有 128mm（见上「介质」第 4 点）⇒ 子行必须**单行紧凑**：
 *    `0.85em`、**无背景色**（打印会丢底色）、`break-words` 折行不裁（issue #7715：纸面印全文）。
 *    ⛔ 不为它新增表头 / 列 —— `SALES_DOC_COLUMNS` 是 C5 守卫的唯一真值。
 *
 * ## 布料订单按布料版式（issue #11051，用户 2027-01-02 截图 + 逐字「面料单没有宽高，工艺，
 * 帘种，只有散剪和整卷，以及基本信息」）
 *
 * 整单商品行全部是布料行（`isFabricOrder`）时明细列改用 {@link FABRIC_SALES_DOC_COLUMNS}
 * （售卖方式 / 货号 / 颜色 / 门幅 / 批号 / 数量 / 单价(元/米) / 金额）：没有帘种 / 尺寸 / 褶法 /
 * 加工项子行 / 加工费 / 水洗唛补充 / 安装小区；整卷行的子行显示「整卷 N 卷 × L 米」与行备注。
 * 混合单（含成品帘行）沿用成品帘版式。
 */
interface SalesDocProps {
  order: Order
  /**
   * 发货读面（`GET /api/admin/orders/{id}/shipments`）—— 数量列的**唯一**实发来源。
   *
   * 🔴 **必填**：`null` = 调不到 / 还没取到（**调用方必须显式做这个决定**）。
   * 缺省值会让「忘了接读面」静默退回订单数量 —— 那正是本单要修的半成品形态。
   * 判定与四态见 `lib/sales-shipment.ts` 的 `resolveSalesQuantity`。
   */
  shipments: OrderShipmentRead | null
  /**
   * 介质（缺省三联纸 241mm × 140mm）。切介质**只**改版面参数，字段映射只有一份
   * （见文件头「介质是参数，不是副本」）。
   */
  media?: PrintMediaId
  /** 本次打印的目标（`'sales'` = 打印本销售单）—— 不加限定会把同页兄弟单据藏掉 */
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
   * 缺省 ⇒ 不印加工单号、布料批次按缺值占位 `—`（销售单口径）。
   */
  processingOrder?: ProcessingOrder | null
}

/**
 * 销售单明细的列（**全仓唯一一份**）：表头与每行都由它渲染 ⇒ 想加/改列只动这里。
 * 守卫 `test_print_media_matrix_guard.py` C5 断言这串有序标签在 `src/**` 里**恰好出现在
 * 一个文件** —— 复制一份到「另一个介质的版本」⇒ 必红（介质是参数，不是副本）。
 *
 * issue #6869（用户 2026-10-14 逐字「缺了商品 sku 的信息」）：原列清单
 * `序号|货号|数量|单位|单价|金额|备注` 有两个实测缺陷 ——
 * ① **没有品名 / 颜色 / 门幅**：客户拿这张纸收货，认不出是哪一款布、什么颜色、几米门幅；
 * ② 「货号」读的是一个**不在响应里**的字段 `productCode`（真字段是 `skuCode`）⇒ 它实际回落到
 *    商品名（`productCode || productName`）、而「备注」列印的是 `item.color`（同样不在响应里）
 *    ⇒ 两列一个冒充货号、一个恒空。
 * ⇒ 新列清单只保留**有真值**的列（取值口 = `lib/order-item-sku.ts`）。
 * ⛔ 原「备注」列**直接撤掉**（不换成空列、也不另起备注子行）：它印的 `item.color` 已由
 * 「颜色」列承载，而 `item.specification` 是「品名 + colorName」的同义重复（§31 P2 信息不重复）；
 * 更要紧的是三联纸单联只有 128mm 可用高，多一行子行会挤掉「本单应收 / 页脚提示」
 * （实测 >6 行即溢出被裁，见 `lib/print-media.json` 与 `PrintDocPreview` 的自检）。
 *
 * 🔴 issue #7530（用户 2026-10-23 逐字「销售单不要品名」）：「品名」列**退场** ⇒ 9 列变 8 列。
 * 它承载的信息在纸面上仍有真值——货号 / 颜色 / 门幅 三列合起来足以认出是哪一款布
 * （同一次裁定另一半的左上角扫码报工码，issue #7891 起已**迁到加工单**、issue #10087 起加工单也不再印，见文件头）。
 * issue #7625 又把「帘种」补进门幅之后（8 列变 9 列）。
 * 🔴 issue #9979（用户 2026-12-16 截图 + 逐字「移除序号这一列，把帘种放到第一列」）：
 * 「序号」列退场、「帘种」置首列 ⇒ 8 列；issue #10166 补「尺寸」「褶法」⇒ 10 列（帘种 | 货号 | 颜色 | 门幅 | 尺寸 | 褶法 | 数量 | 单价(元/米) | 金额）。
 * 加工项走**子行**（`colSpan` = 本列清单长度），⛔ 不为它动这份清单。
 */
export const SALES_DOC_COLUMNS = [
  // 帘种（issue #7625 加入；issue #9979 起置首列）
  '帘种',
  '货号',
  '颜色',
  '门幅',
  // 尺寸（宽高，与水洗唛同一取值口）/ 褶法（公式 + 折数）—— issue #10166 补上水洗唛纸面信息
  '尺寸',
  '褶法',
  '数量',
  // issue #10892：单位与单价合并为一列（所有商品行都按「米」计价 ⇒ 单位并入单价表头）
  '单价(元/米)',
  '金额',
] as const

/**
 * 布料订单的销售单列（issue #11051）：没有帘种 / 尺寸 / 褶法 / 加工项子行；
 * 只有 售卖方式（散剪/整卷）| 货号 | 颜色 | 门幅 | 批号 | 数量 | 单价(元/米) | 金额。
 */
export const FABRIC_SALES_DOC_COLUMNS = [
  '售卖方式',
  '货号',
  '颜色',
  '门幅',
  '批号',
  '数量',
  '单价(元/米)',
  '金额',
] as const

/** 布料订单的销售单列元数据（与 FABRIC_SALES_DOC_COLUMNS 同序） */
const FABRIC_SALES_COLUMN_META: {
  key: string
  label: string
  width: number
  align?: 'right'
  nowrap?: boolean
}[] = [
  { key: 'sellingMethod', label: FABRIC_SALES_DOC_COLUMNS[0], width: 9 },
  { key: 'code', label: FABRIC_SALES_DOC_COLUMNS[1], width: 13 },
  { key: 'color', label: FABRIC_SALES_DOC_COLUMNS[2], width: 13 },
  { key: 'doorWidth', label: FABRIC_SALES_DOC_COLUMNS[3], width: 8 },
  { key: 'batch', label: FABRIC_SALES_DOC_COLUMNS[4], width: 12 },
  { key: 'quantity', label: FABRIC_SALES_DOC_COLUMNS[5], width: 8, align: 'right' },
  { key: 'unitPrice', label: FABRIC_SALES_DOC_COLUMNS[6], width: 15, align: 'right' },
  { key: 'amount', label: FABRIC_SALES_DOC_COLUMNS[7], width: 13, align: 'right' },
]

/** 明细列元数据（key = 打印字段 id 后缀；label 与 SALES_DOC_COLUMNS 同序） */
const SALES_COLUMN_META: {
  key: string
  label: string
  width: number
  align?: 'right'
  nowrap?: boolean
}[] = [
  { key: 'curtainType', label: SALES_DOC_COLUMNS[0], width: 7 },
  { key: 'code', label: SALES_DOC_COLUMNS[1], width: 12 },
  { key: 'color', label: SALES_DOC_COLUMNS[2], width: 12 },
  { key: 'doorWidth', label: SALES_DOC_COLUMNS[3], width: 8 },
  { key: 'size', label: SALES_DOC_COLUMNS[4], width: 11, nowrap: true },
  { key: 'pleats', label: SALES_DOC_COLUMNS[5], width: 11 },
  { key: 'quantity', label: SALES_DOC_COLUMNS[6], width: 8, align: 'right' },
  { key: 'unitPrice', label: SALES_DOC_COLUMNS[7], width: 15, align: 'right' },
  { key: 'amount', label: SALES_DOC_COLUMNS[8], width: 13, align: 'right' },
]

/**
 * 🔴 **服务端未采集**的销售单金额栏（缺口，**不编数**）。
 *
 * 客户实证 #4 的销售单有这三栏，而 MIGAO 今天**没有**它们的口径：
 * `Order` DTO 只有 `totalAmount` / `discountAmount` / `actualAmount`，
 * `SystemSettings` 只有 `companyName` / `logo` / `notificationEnabled` / `code`。
 * ⇒ 纸面以「未采集」显式标注，绝不印 `0.00`（印 0 = 把「没有这个数」画成「余额为零」，
 * 是**编数**）。它们不在主表里，故单独登记成本清单，便于将来口径落地时按清单销账。
 */
export const SALES_DOC_MONEY_GAPS = ['上期余额', '预存抵扣', '账户余额'] as const

/** 纸面缺值占位（**显式**：不静默留空，issue #5651 硬约束） */
export const SALES_DOC_MISSING = '—'
/** 本系统**未采集**的字段标记（与「客户没填」区分开） */
export const SALES_DOC_NOT_COLLECTED = '未采集'

/** 纸面取文本：非空串 / 有限数 ⇒ 原样；其余 ⇒ `fallback`（缺省 `—`） */
function paperText(value: unknown, fallback: string = SALES_DOC_MISSING): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return fallback
}

/**
 * 金额格式化（含千分位 + 两位小数）。**只做展示格式化，不做任何算术**。
 *
 * 🔴 缺值 ⇒ 显式占位 `—`（**不填 0**）：`0.00` 会被读成「这个数是零」，而「没有这个数」
 * 是另一件事 —— 两者在纸面上必须可分（同族：缺口金额栏标「{@link SALES_DOC_NOT_COLLECTED}」
 * 而不是 `0.00`）。守卫：`tests/unit_ci_workflows/test_shipment_read_surface_guard.py` 的
 * 「数值补位」判据（受管消费方文件里 `?? 0` / `|| 0` 直接进格式化 ⇒ 红）。
 */
function formatAmount(amount?: number | null): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return SALES_DOC_MISSING
  return amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** 有限数值 ⇒ 原样；其余 ⇒ null（与报价单同口径，issue #10000） */
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function formatDate(value?: string | null): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  return formatBusinessDate(value) || null
}

export default function SalesDoc({
  order,
  shipments,
  media = 'continuous-241x140',
  printTarget,
  inline,
  className,
  processingOrder,
}: SalesDocProps) {
  // 打印只发生在客户端；SSR/首帧无 document，portal 前先等 mounted
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // 🔴 hooks 先于任何条件 return；未配置 ⇒ 全部字段（既有纸面不变）
  const fields = usePrintFields('sales')
  if (!mounted) return null
  const items = order.items || []
  // 自适应密度（issue #10475）：套数多 ⇒ 收紧行高与内边距（字号仍取介质矩阵）
  const density = items.length >= 8 ? 'compact' : 'normal'
  const snapshots = washLabelSnapshotIndex(processingOrder?.items)
  const processingNo = (processingOrder?.processingOrderNo ?? '').trim()
  // 🔴 数量列的口径判定（四态 + 逐行取值）全在 lib 里 —— 本组件只渲染结果、不自己判
  const qty = resolveSalesQuantity(items, shipments)
  const continuous = isContinuousFeed(media)
  // 连续纸：容器高度 = 单联可用高度（页长 − 上下边距），超出即裁 —— 绝不跨联
  const sheetHeightMm = continuous ? printUsableHeightMm(media) : null
  const docNo = paperText(order.orderNo)
  const date = formatDate(order.createdAt)
  const hasDiscount = typeof order.discountAmount === 'number'
  // 货运：与加工单 / 报价单同一实现（`freightText`），缺值 ⇒ DocCell 显式占位 `—`
  const freight = freightText(order.logisticsType, order.logisticsCompany)
  // 安装小区（订单级，issue #10005）：缺值不印空行（与收货地址是两个事实，不合并）
  const installCommunity = installCommunityText(order.installCommunity)
  // 布料订单（整单布料行）按布料版式（issue #11051）：列头不含帘种/尺寸/褶法
  const fabric = isFabricOrder(items)
  const columnMeta = fabric ? FABRIC_SALES_COLUMN_META : SALES_COLUMN_META
  // 可见明细列（企业打印字段配置过滤；列宽按剩余列归一化，隐藏列后不留右侧空白）
  const filteredColumns = columnMeta.filter((column) => fields.has(`col.${column.key}`))
  const visibleColumns = filteredColumns.length > 0 ? filteredColumns : columnMeta
  const totalWeight = visibleColumns.reduce((sum, column) => sum + column.width, 0) || 1
  const columns = visibleColumns.map((column) => ({
    ...column,
    pct: (column.width / totalWeight) * 100,
  }))
  const colCount = columns.length

  const doc = (
    <div
      className={cn('sales-print-area print-doc text-neutral-900', className)}
      {...(printTarget === 'sales' ? { 'data-print-target': 'sales' } : {})}
      data-print-media={media}
      data-density={density}
    >
      {/* 🔴 纸型规则**只在本次打印目标为本单据时**进文档（issue #5914）：
          `@page` 是**文档级**规则 —— 同页多份单据并存时**最后声明的那条赢**。 */}
      {printTarget === 'sales' && <style>{printPageRule(media)}</style>}
      <style>{`
        .sales-print-area { display: none; }
        @media print {
          body > *:not(.print-doc) { display: none !important; }
          /* 🔴 只有「本次目标」上纸；纸型边距 / 内缩 / 字号一律取介质矩阵。 */
          .sales-print-area[data-print-target='sales'] {
            display: block;
            position: static;
            width: 100%;
            padding: ${printContentInsetCss(media)};
            -webkit-box-decoration-break: clone;
            box-decoration-break: clone;
            font-size: ${printBodyFontPt(media)}pt;
          }
          /* 防御：页面其他组件残留的 "body * { visibility: hidden }" 打印隔离会连同本单据
             一起藏掉 —— 必须显式恢复；限定本次打印目标，否则会把同页的报价单 / 加工单藏掉。 */
          .sales-print-area[data-print-target='sales'],
          .sales-print-area[data-print-target='sales'] * { visibility: visible; }
          /* 连续走纸：单据本体固定为单联高度 + overflow:hidden ⇒ 浏览器不会再分页（跨联 = 错位）。 */
          .sales-sheet { break-inside: avoid; page-break-inside: avoid; }
          .sales-doc-table thead { display: table-header-group; }
        }
      `}</style>

      {/* 🔴 **一份** .sales-sheet —— 三联纸的复写由纸承担，软件不渲染三遍（issue #5651） */}
      <div
        className="sales-sheet"
        data-print-sheet
        data-testid="sales-sheet"
        style={sheetHeightMm !== null ? { height: `${sheetHeightMm}mm`, overflow: 'hidden' } : undefined}
      >
        {/* ===== ① 表头（issue #7219：企业名称；issue #7891：抬头占满整行；issue #10087：加工单纸面也不印码；
            issue #9972：标题 = 企业名 + 单据名；issue #9975：标题居中、单号 · 日期另起一行） ===== */}
        {/* 码块（issue #7530 的左上角扫码报工码）自 issue #7891 起**不上销售单**、issue #10087 起**加工单也不上** ⇒ 抬头不再为它
            留左侧位置（单联 128mm 的版面预算见文件头）。 */}
        <div className="mb-1">
          <PaperDocTitle title="销售单" className="mb-0.5 text-lg" hideMeta />
          {(hasPrintField(fields, 'docNo') || hasPrintField(fields, 'date')) && (
            <div className="border-b border-neutral-400 pb-0.5 text-center text-[0.9em] text-neutral-600">
              {hasPrintField(fields, 'docNo') && <>单号 {docNo}</>}
              {hasPrintField(fields, 'processingNo') && processingNo ? ` · 加工单号 ${processingNo}` : ''}
              {hasPrintField(fields, 'date') && date ? ` · ${date}` : ''}
            </div>
          )}
        </div>

        <table className="w-full border-collapse mb-1">
          <tbody>
            {(hasPrintField(fields, 'customer') || hasPrintField(fields, 'phone')) && (
              <tr>
                {hasPrintField(fields, 'customer') && (
                  <DocCell label="客户" value={order.customerName} testId="sales-customer" />
                )}
                {hasPrintField(fields, 'phone') && (
                  <DocCell label="电话" value={order.customerPhone} testId="sales-phone" />
                )}
              </tr>
            )}
            {hasPrintField(fields, 'address') && (
              <tr>
                <DocCell label="地址" value={order.customerAddress} colSpan={3} testId="sales-address" />
              </tr>
            )}
            {(hasPrintField(fields, 'installCommunity') || hasPrintField(fields, 'freight')) && (
              <tr>
                {!fabric && hasPrintField(fields, 'installCommunity') && installCommunity !== '' && (
                  <DocCell
                    label="安装小区"
                    value={installCommunity}
                    testId="sales-install-community"
                  />
                )}
                {hasPrintField(fields, 'freight') && (
                  <DocCell
                    label="货运"
                    value={freight}
                    colSpan={
                      fabric || installCommunity === '' || !hasPrintField(fields, 'installCommunity') ? 3 : 1
                    }
                    testId="sales-freight"
                  />
                )}
              </tr>
            )}
          </tbody>
        </table>

        {/* ===== ② 明细：商品行粒度（帘种|货号|颜色|门幅|尺寸|褶法|数量|单价(元/米)|金额；「品名」自 #7530 退场、帘种自 #7625 加入并自 #9979 置首列、序号自 #9979 退场） ===== */}
        {/* issue #9977（用户 2026-12-16 截图）：数量列上方的口径说明行已移除；
            但「挂不到订单行的实发行」仍必须显式提示（不静默丢，issue #5651 硬约束）。 */}
        {qty.unmatchedShippedLines > 0 && (
          <div className="text-[0.85em] text-neutral-600 mb-0.5" data-testid="sales-qty-unmatched">
            另有 {qty.unmatchedShippedLines} 行实发明细未挂到订单行（不猜归属，故不在本表）
          </div>
        )}
        <table className="sales-doc-table w-full border-collapse mb-1" style={{ tableLayout: 'fixed' }}>
          <thead>
            <tr>
              {columns.map((column) => (
                <DocTh
                  key={column.key}
                  align={column.align}
                  className={`w-[${Math.round(column.pct)}%]`}
                >
                  {column.label}
                </DocTh>
              ))}
            </tr>
          </thead>
          <tbody data-testid="sales-doc-body">
            {items.length === 0 ? (
              <tr>
                <td
                  className="border border-neutral-400 px-1.5 py-2 text-center text-neutral-500"
                  colSpan={SALES_DOC_COLUMNS.length}
                >
                  该订单暂无商品明细
                </td>
              </tr>
            ) : (
              items.map((item: OrderItem, idx: number) => {
                // 货号 / 颜色 / 门幅 = 纸面身份三件套（issue #6869；「品名」自 #7530 退场）——
                // 唯一取值口，缺值一律显式占位 `—`（不静默留空，见文件头硬约束）
                const sku = orderItemSku(item)
                // 帘种（issue #7625）：布帘 / 纱帘 —— 唯一取值口；布料单没有帘 ⇒ 占位 `—`
                const curtainType = orderItemCurtainType(item)
                // 加工项子行（issue #7891）：文案**只**取 `lib/processing-item-text.ts` 的构建器
                // （销售单 / 报价单 / 发货单 / 加工单同一份）；空串 = 这一行没有加工项
                // （布料行、存量无加工项的订单）⇒ 整块不渲染（不印空行、也不印「加工项：—」）。
                const processingLine = processingPaperLine(item.processingInfo)
                // 安装位置（件级，issue #10005）：缺值不印空行；与加工项 / 费用子行分离。
                const installRoom = installRoomText(item.installRoom)
                // 尺寸 / 褶法（issue #10166）：与水洗唛**同一取值口**（`washLabelSize` / `washLabelPleats`）
                const size = washLabelSize(item.width, item.height)
                const pleats = washLabelPleats(item.processingInfo)
                // 水洗唛其余信息（issue #10183）：套序 / 加工方式 / 行级备注 / 布料批次（快照）
                const snapshot = item.id ? snapshots.get(item.id) : undefined
                const craftMode = washLabelCraftMode(item.processingInfo as never)
                const itemRemark = washLabelRemark(item.processingInfo as never)
                const batchNo = washLabelBatchNo(snapshot)
                const washLines = [
                  `第${idx + 1}套/共${items.length}套`,
                  craftMode ? `加工方式：${craftMode}` : '',
                  washLabelJoinBandLine(item.processingInfo as never),
                  ...washLabelOptionExtraLines(item.processingInfo as never),
                  itemRemark ? `备注：${itemRemark}` : '',
                  `布料批次：${batchNo || SALES_DOC_MISSING}`,
                ]
                  .filter((line) => line !== '')
                  .join('\n')
                // 自定义加工费（issue #9985）：与报价单 / 屏幕同一份解析；作为商品子行展示，
                // 不新增列、不改商品行金额（本商品金额仍只取服务端 `item.amount`）。
                const feeDetail = readFeeDetail(item.processingInfo)
                const manualFeeRows = manualFeeRowsOf(feeDetail)
                const manualFeeTotal = manualFeeTotalOf(feeDetail)
                // 主加工费（issue #10000）：与报价单同口径 = 该商品 `processingFee` − 自定义合计
                // （特殊选项 / 拼色沿用报价单既有口径并入这一笔，不另拆行）；
                // 缺 detail 时数量回落商品数量、单价显式 `—`，金额仍取服务端加工费差额。
                const processingFee = numberOrNull(item.processingFee) ?? 0
                const combinationFee = processingFee - manualFeeTotal
                const combinationMeters =
                  numberOrNull(feeDetail?.meters) ?? numberOrNull(item.quantity)
                const combinationUnitPrice = numberOrNull(feeDetail?.unit_price)
                const showInstallRoom =
                  !fabric && installRoom !== '' && hasPrintField(fields, 'installRoom')
                const showProcessing = !fabric && processingLine !== '' && hasPrintField(fields, 'processing')
                const showComboFee = !fabric && combinationFee > 0 && hasPrintField(fields, 'processingFee')
                const showManualFee = !fabric && manualFeeRows.length > 0 && hasPrintField(fields, 'manualFee')
                const showWash = !fabric && hasPrintField(fields, 'wash')
                const detailRow = showInstallRoom || showProcessing || showComboFee || showManualFee || showWash
                // 布料行子行（issue #11051）：整卷补充（卷数 × 卷长）+ 行备注；没有加工项/加工费/水洗唛补充
                const fabricRoll = fabric ? fabricRollNote(item) : ''
                const showFabricDetail = fabric && (fabricRoll !== '' || itemRemark !== '')
                const valueOf = (key: string): React.ReactNode => {
                  switch (key) {
                    case 'curtainType':
                      return curtainType || SALES_DOC_MISSING
                    case 'sellingMethod':
                      return fabricSellingMethodOf(item) || SALES_DOC_MISSING
                    case 'batch':
                      return batchNo || SALES_DOC_MISSING
                    case 'code':
                      return sku.code || SALES_DOC_MISSING
                    case 'color':
                      return sku.color || SALES_DOC_MISSING
                    case 'doorWidth':
                      return sku.doorWidth || SALES_DOC_MISSING
                    case 'size':
                      return size || SALES_DOC_MISSING
                    case 'pleats':
                      return pleats || SALES_DOC_MISSING
                    case 'quantity':
                      return qty.cells[idx]?.basis === 'shipped' && qty.cells[idx]?.value === null
                        ? SALES_QTY_NOT_SHIPPED
                        : paperText(qty.cells[idx]?.value)
                    case 'unitPrice':
                      return formatAmount(item.unitPrice)
                    case 'amount':
                      return formatAmount(item.amount)
                    default:
                      return null
                  }
                }
                return (
                  <Fragment key={item.id || idx}>
                    <tr data-testid={`sales-item-${idx}`}>
                      {columns.map((column) => (
                        <DocTd
                          key={column.key}
                          align={column.align}
                          nowrap={column.nowrap}
                          testId={
                            column.key === 'curtainType'
                              ? `sales-curtain-type-${idx}`
                              : column.key === 'code'
                                ? `sales-code-${idx}`
                                : column.key === 'color'
                                  ? `sales-color-${idx}`
                                  : column.key === 'doorWidth'
                                    ? `sales-door-width-${idx}`
                                    : column.key === 'size'
                                      ? `sales-size-${idx}`
                                      : column.key === 'pleats'
                                        ? `sales-pleats-${idx}`
                                        : column.key === 'quantity'
                                          ? `sales-qty-${idx}`
                                          : column.key === 'amount'
                                            ? `sales-row-amount-${idx}`
                                            : undefined
                          }
                        >
                          {valueOf(column.key)}
                        </DocTd>
                      ))}
                    </tr>
                    {/* 附加信息合并为一条紧凑子行（issue #10475）：安装位置 / 加工项 / 加工费 /
                        自定义加工费 / 水洗唛补充；缺值或未勾选不出现。所有子项在同一格内以「·」分隔，
                        colSpan = 当前可见列数（隐藏列后仍自洽）。 */}
                    {detailRow && (
                      <tr data-testid={`sales-detail-${idx}`}>
                        <td
                          colSpan={colCount}
                          className="border border-neutral-400 px-1.5 py-0.5 text-[0.85em] text-neutral-700 break-words whitespace-pre-line"
                        >
                          {showInstallRoom && (
                            <span data-testid={`sales-item-install-room-${idx}`}>
                              安装位置：{installRoom}
                            </span>
                          )}
                          {showProcessing && (
                            <span data-testid={`sales-item-processing-${idx}`}>
                              {processingLine}
                            </span>
                          )}
                          {showComboFee && (
                            <span data-testid={`sales-item-combo-fee-${idx}`}>
                              加工费{' '}
                              <span data-testid={`sales-combo-fee-qty-${idx}`}>{paperText(combinationMeters)}</span>{' '}
                              <span data-testid={`sales-combo-fee-unit-${idx}`}>米</span> ×{' '}
                              <span data-testid={`sales-combo-fee-price-${idx}`}>{formatAmount(combinationUnitPrice)}</span>{' '}
                              ={' '}
                              <span data-testid={`sales-combo-fee-amount-${idx}`}>{formatAmount(combinationFee)}</span>
                            </span>
                          )}
                          {showManualFee &&
                            manualFeeRows.map((row, feeIdx) => (
                              <span key={row.key} data-testid={`sales-item-manual-fee-${idx}-${feeIdx}`}>
                                自定义加工费：{row.name} · {row.expr}
                              </span>
                            ))}
                          {showWash && (
                            <span data-testid={`sales-wash-${idx}`}>
                              {[
                                `第${idx + 1}套/共${items.length}套`,
                                craftMode ? `加工方式：${craftMode}` : '',
                                itemRemark ? `备注：${itemRemark}` : '',
                                `布料批次：${batchNo || SALES_DOC_MISSING}`,
                              ]
                                .filter((line) => line !== '')
                                .join(' · ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    )}
                    {showFabricDetail && (
                      <tr data-testid={`sales-detail-${idx}`}>
                        <td
                          colSpan={colCount}
                          className="border border-neutral-400 px-1.5 py-0.5 text-[0.85em] text-neutral-700 break-words whitespace-pre-line"
                        >
                          {[fabricRoll, itemRemark ? `备注：${itemRemark}` : '']
                            .filter((line) => line !== '')
                            .join(' · ')}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>

        {/* ===== ③ 汇总：金额一律读服务端字段；缺口栏显式标注、不编数。
            两行收口（issue #10006）：第 1 行 = 金额三栏（总金额 / 优惠 / 应收）；
            第 2 行 = 三格未采集缺口（上期余额 / 预存抵扣 / 账户余额）。 ===== */}
        {hasPrintField(fields, 'summary') && (
        <table className="w-full border-collapse mb-1" data-testid="sales-summary">
          <tbody>
            <tr>
              <DocCell label="本单总金额" value={formatAmount(order.totalAmount)} testId="sales-total" />
              <DocCell
                label="优惠金额"
                value={hasDiscount ? formatAmount(order.discountAmount) : SALES_DOC_MISSING}
                testId="sales-discount"
              />
              <DocCell
                label="本单应收"
                value={formatAmount(order.actualAmount)}
                testId="sales-total-due"
                strong
              />
            </tr>
            <tr>
              <DocCell label="上期余额" value={SALES_DOC_NOT_COLLECTED} testId="sales-prev-balance" />
              <DocCell label="预存抵扣" value={SALES_DOC_NOT_COLLECTED} testId="sales-prepay" />
              <DocCell
                label="账户余额"
                value={SALES_DOC_NOT_COLLECTED}
                testId="sales-account-balance"
              />
            </tr>
          </tbody>
        </table>
        )}
        {/* issue #9977（用户 2026-12-16 截图）：汇总表下的「注：…本系统未采集…」注释行已移除；
            三格「未采集」占位本身保留（不编数，见 SALES_DOC_MONEY_GAPS）。 */}

        {/* ===== ④ 页脚：只留温馨提示（issue #7589：销售单纸面不印收款码） ===== */}
        {hasPrintField(fields, 'footer') && (
          <div className="min-w-0 border-t border-neutral-300 pt-1 text-[0.85em] text-neutral-600">
            {QUOTATION_FOOTER_NOTICE}
          </div>
        )}
      </div>
    </div>
  )

  // 🔴 预览层里**不 portal**（inline，issue #5914）；页级打印实例 portal 到 body（屏幕隐藏、仅打印呈现）
  return inline ? doc : createPortal(doc, document.body)
}

// ========== 打印友好的表格原子（纯边框、无底色，避免打印丢背景） ==========
//
// 🔴 **纸面一律折行印全文，不设省略号**（issue #7715，用户 2026-10-25 逐字
// 「这里打印预览的文字要打印全，不能缩略」）：货号 / 颜色 / 客户 / 地址这些长度不可控的值，
// 旧形态走 `.sales-cut`（`text-overflow: ellipsis` + `nowrap`）—— 客户拿到纸只看到
// 「2659-08 月落雾…」，认不出是哪个花色。现改为 `break-words` 折行：全文上纸，
// 行高由内容决定；纸面超高由既有自检（`PrintDocPreview` 的 `measureSheets`）如实报出，
// **不靠裁切掩盖**（裁掉的那半截恰恰是客户要认的信息）。
// ⚠️ 标签列 / 表头的 `whitespace-nowrap` **不在此列**：它们印的是固定短词（客户 / 门幅 …），
// 不会变长；`nowrap` 只是别让两个字折成两行。

function DocCell({
  label,
  value,
  colSpan = 1,
  testId,
  strong = false,
}: {
  label: string
  value?: string | null
  colSpan?: number
  testId?: string
  strong?: boolean
}) {
  return (
    <>
      <td className="w-16 border border-neutral-400 px-1.5 py-1 whitespace-nowrap text-neutral-500">
        {label}
      </td>
      <td
        colSpan={colSpan}
        data-testid={testId}
        className={cn('border border-neutral-400 px-1.5 py-1 break-words', strong && 'font-semibold')}
      >
        {/* 缺值一律显式占位（`—` / 「未采集」）—— 不静默留空（issue #5651 硬约束）：
            空串 / 全空白串同属「没有值」，走同一个 `paperText` 口径 */}
        {paperText(value)}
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
      className={cn(
        'border border-neutral-400 px-1.5 py-1 font-semibold whitespace-nowrap',
        align === 'right' ? 'text-right' : 'text-left',
        className
      )}
    >
      {children}
    </th>
  )
}

function DocTd({
  children,
  align = 'left',
  testId,
  nowrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  testId?: string
  /** 不许折行（尺寸列：用户要求「尺寸不能换行」） */
  nowrap?: boolean
}) {
  return (
    <td
      data-testid={testId}
      className={cn(
        'border border-neutral-400 px-1.5 py-1 align-top',
        nowrap ? 'whitespace-nowrap' : 'break-words',
        align === 'right' ? 'text-right' : 'text-left'
      )}
    >
      {children}
    </td>
  )
}
