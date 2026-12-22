'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import dayjs from 'dayjs'
import { QRCodeSVG } from 'qrcode.react'
import { freightText } from '@/lib/logistics'
import { installCommunityText, installRoomText } from '@/lib/install-info'
import { orderItemCurtainType, orderItemQuantity, orderItemSku } from '@/lib/order-item-sku'
// 加工费组合（= `processingItems[].name` 的集合，超高/超宽/倒幅就在里面）—— 取值口径唯一一份，issue #7833
import { processingComboText } from '@/lib/processing-combo'
// 水洗唛同源的「尺寸 / 褶法」取值口（issue #10166）：单据只渲染它的结果，不另写推导
import {
  washLabelCraftMode,
  washLabelPleats,
  washLabelSize,
  washLabelSnapshotIndex,
  washLabelSpecialOptions,
} from '@/lib/wash-label-content'
// 纸面标题按**作业单两型**（issue #7891）：真值只有一份（`lib/processing-order.ts`），本组件不另写映射
import { orderKindOf, workOrderDocTitleOf } from '@/lib/processing-order'
import { printBodyFontPt, printContentInsetCss, printPageRule } from '@/lib/print-media'
import { cn } from '@/lib/utils'
import { PaperDocTitle } from './PaperDocTitle'
import type { PrintTarget } from './index'
import type { Order, OrderItem, ProcessingOrder, ProcessingOrderItem } from '@/types'

/**
 * 加工单（可打印纸质文档 · **A4**，issue #5651）—— 照客户现行实物制式（去 PII 后登记在
 * issue #5651 的实证表 #3；用户 2026-09-26 逐字裁定「要做，新增 A4 加工单打印」）。
 *
 * ## 制式（四段，逐条对实证 #3）
 *
 * ① **表头**：订单日期 / 客户 / 电话 / 地址 / 备注 / **制单人** / **单号** / **交付日期** /
 *    **货运**（表头左上角另印**整单裁剪码**：issue #10453，路径 `/s/b/`，只成品帘加工单印）；
 * ② **正文**：**按套分块** —— 每块段头 `第N套/共M套`，块内一张 **8 列表**
 *    （{@link PROCESSING_DOC_COLUMNS}：帘种 | 货号 | 颜色 | 门幅 | 尺寸 | 加工项 | 褶法 | 用料 | 批号 | 备注；
 *    「加工项」自 issue #9986 由补位行改为独立列、issue #9988 列名由「加工费组合」改「加工项」；
 *    「帘种」自 issue #9989 加回并置首列）；
 *    🔴 **两型同版式**（issue #7901 面料单 → issue #7909 加工单，用户 2026-10-27 两句裁定）：
 *    「品名」列 /「工艺」行**不再上纸**（见下方「两型同版式」节）；「尺寸」「褶法」自 issue #10166 随水洗唛同源补回；
 *    品名 / 货号 / 颜色 / 门幅 取 `lib/order-item-sku.ts` 的 `orderItemSku()`；
 * ③ **分页**：每套 `break-inside: avoid`（不跨页裁切）、`thead` 用
 *    `display: table-header-group`（长单跨页时**表头重复**，否则第二页起认不出列）；
 * ④ **介质来自矩阵**：`@page` 由 `printPageRule('a4')` 生成，**本组件不写 `@page size`**
 *    （见 `lib/print-media.ts`：介质是参数，不是各写一份的副本）。
 *
 * ## 数据口径（三条硬约束，勿随手改）
 *
 * 1. **展示真值单一来源**：货号 / 颜色 / 门幅 取 `lib/order-item-sku.ts` 的
 *    `orderItemSku(item)`（货号真字段是响应里的 `skuCode`；原先读的 `productCode` **不在响应里**
 *    ⇒ 纸面货号恒空，issue #6869 的根因）；
 *    🔴 工艺规格（`craftSpecRows()` 那一份）自 issue #7909 起**本纸面不再渲染** ——
 *    「一份 spec，多处渲染」的其余几处（水洗唛 / 屏幕加工单块 / 订单详情）不受影响；
 *    缺值仍一律显式占位，纸面**绝不**出现 `undefined` / `null` / `NaN`。
 * 2. 🔴 **缺值不许静默留空**（issue #5651 硬约束）：一律显式占位 `—`；
 *    **本系统没有采集**的字段（制单人 / 批号）另标「未采集」并出一行脚注 ——
 *    二者必须可区分：「客户没填」与「我们没有这个字段」不是一回事（同族判据：
 *    洗水码「静默裁切 = 账实不符的另一种形态」）。
 *    ⚠️ 实测依据：`ProcessingOrderItem`（加工单快照明细）**没有** `batchNo` 列
 *    （`batchNo` 属入库 / 库存批次域），`Order` DTO 也**没有**制单人列 ⇒ 两者是**缺口**，
 *    不是「暂时取不到」。登记在 `docs/design/print-media-matrix.md` 的未核实项。
 * 3. **金额一律不前端现算**：本单据**不印金额**（客户实证 #3 的加工单没有金额列）⇒
 *    天然没有第二份金额真值。加工费口径只在报价单 / 发货单走 `lib/order-amount.ts`。
 *
 * ## 纸面**不印**工序清单（issue #7274，用户 2026-10-18 裁定）
 *
 * 用户逐字「工序细节不用在打印单上，移除掉工序相关的表格信息」⇒ 纸面只留**商品 + 工艺**：
 * issue #6901 曾加过一块 `工序 / 名称 / 应做 / 状态` 子表 —— 本单**整块移除**，
 * `operations` prop 一并退场（不留死参数，也不留「传了也不印」的暗面）。
 * - 商家端要看作哪几道工序 ⇒ 屏幕上的加工单块（`ProcessingOrderBlock`）与「复制全部」文本；
 *   工人端 ⇒ 扫码面。两者的读面与显示名口径**不受影响**（`lib/operation-list.ts` 仍被它们消费）；
 * - 🔴 回归探针：`ProcessingDoc.test.tsx` 仍按旧调用方形态传 `operations`，
 *   并断言纸面**零**工序节点 —— 重新把工序接回纸面 ⇒ 必红；
 *   类级判据 = `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 C8。
 *
 * ## 用料列的单位（issue #6901；列名 issue #10024）
 *
 * 列名原先写死「数量(米)」，而 `quantity` 的单位可能是米/件/套（`OrderItem.unit`）
 * ⇒ **同一行**里列名与值都来自 `lib/order-item-sku.ts::orderItemQuantity()`，
 * 两处不会各写一份（口径收敛在一处）。
 * 🔴 issue #10024（用户 2026-12-17 逐字「报价单和加工单上的数量改成用料」）：列名「数量」→「用料」；
 * 单位随行规则不变（有 unit ⇒ `用料(米)`、未采集 ⇒ `用料`）。
 *
 * ## 打印隔离（沿用 #4983 / #4965 范式，勿退回旧写法）
 *
 * - 屏幕隐藏、打印可见；portal 到 `document.body` 的直接子级；
 * - 容器带共享标记类 `print-doc`，隔离选择器**恰好**是 `body > *:not(.print-doc)`
 *   （按「自己那一份」写会把同页的兄弟单据整份藏掉，实测过）；
 * - `visibility` 防御**限定本次打印目标** `[data-print-target='processing']`
 *   （不加限定会同特异性覆盖兄弟单据）；
 * - 守卫 = `tests/unit_ci_workflows/test_print_doc_convention_guard.py`。
 *
 * ## 左上角整单裁剪码（issue #10453）
 *
 * 2026-12-18 曾因「一单多套只有一个码」把加工单纸面的扫码码移除（issue #10087）。2026-12-23
 * 用户要求恢复：码只负责进小程序的本单批量裁剪页，全部套在页面里列出、可逐套调整后再报——
 * 不再拿一个码暗示某一套。口径：
 * 1. 码值逐字取服务端 `processingOrder.scan_url`（`{base}/s/b/{加工单短码}`），前端不拼 URL；
 * 2. 只成品帘加工单印；面料单没有成品套帘，不印；
 * 3. 缺码不画假码、不印短码；标签竖排「扫码裁剪」；
 * 4. 回归判据 = `ProcessingDoc.test.tsx` + e2e print-preview ⑤。
 *
 * ## 「工艺」行照水洗唛的展示方式（issue #7891 追加需求，用户 2026-10-27 截图 + 逐字）
 *
 * 改前那一格是**一整串**「工艺：韩褶；加工类型：定高买宽；打开方式：双开；是否定型：是；款式：单色；
 * …；算料公式：…」—— 长句看不出重点（用户截图红框标的正是它）。改后**一行一条** `标签：值`：
 *
 * ① `加工方式：…` —— **复用**水洗唛的取值口 `washLabelCraftMode()`（工艺 · 加工费组合项 · 打开方式 ·
 *    定型，与洗水唛纸面**逐字同一句**）；② `特殊选项：…` **单独一行**（`washLabelSpecialOptions()`，
 *    缺 ⇒ 该行不渲染）；③ 其余工艺规格行各自成行，顺序沿用 `craftSpecRows()` 的既有顺序。
 *
 * 🔴 为什么**不**另写推导：水洗唛与加工单是同一批工艺事实的两张纸，各拼一份 = 又一个「同一真值两处
 * 投影」（改一处另一处不会红）。本组件只做**排版**（把既有取值口的结果摆成多行），不重算任何值。
 * ⚠️ 两处**故意的**差异（都属版面/信息完整度，不是第二份真值）：
 * - 「门幅」不进这一格（它有自己的列，同一真值印两处只是噪音）；
 * - 「加工类型」**保留**为独立一行：洗水唛 2026-10-26 裁定（issue #7833）不印它，但加工单是给车间的
 *   作业纸，定高买宽 / 定宽买高是裁布依据 —— 参考展示方式 ≠ 跟着删信息。
 * - 取值源优先加工单**快照行**（`processingItems` / 算料输出都在它上面），缺快照才回落到订单行
 *   `processingInfo`（两者键名同源，`craftSpecRows()` 同时吃 camelCase / snake_case）——**不编造**。
 *
 * ## 纸面标题按作业单两型（issue #7891）
 *
 * 用户 2026-10-27 逐字「面料单不能打印水洗唛，应该打印加工单……那加工单打印名称如何统一命名呢，
 * 又能体现成品帘加工，又要体现面料单的简单裁剪工序」⇒ 裁定：纸面标题 = {@link WORK_ORDER_DOC_TITLES}
 * —— **成品帘 ⇒「加工单」、面料单 ⇒「面料单」**（用户同日另一句「面料单就叫面料单，不要叫裁剪单」：
 * 裁剪只是面料单里的一道工序，拿它当纸名会把整张纸说小）。
 * 缺键 / `null` ⇒「加工单」（存量单口径，与 `orderKindOf` **同一把尺**）。
 * 🔴 **纸面名 ≠ 屏上类型名**：屏上仍是 `ORDER_KIND_LABELS`（「加工单」/「出库作业单」），
 * 两套名字**不得互相覆盖**（屏幕要说清「卖布单的裁剪打包作业 ≠ 外发加工」，纸面只印两型名）。
 *
 * ## 两型同版式：「品名」列 +「尺寸」列 +「工艺」行都不上纸（issue #7901 / #7909）
 *
 * 用户 2026-10-27 先发「面料单 · 打印预览」截图（订单 `JG-20261027-5575`）圈三处红框 + 逐字
 * 「面料单移除红框的行列」；看到结果后追加一句「**加工单也要移除**」⇒ 两型（成品帘「加工单」/
 * 面料单「面料单」）现在**同一套 8 列**（issue #9986 加「加工项」列、#9988 改名、#9989 加回「帘种」置首列），都不印「工艺」行。理由（都不是「不好看」）：
 * - 「尺寸」是行内约定（截图里 `0×2.8`）不是成品尺寸，抄下来不能裁；
 * - 「工艺」行在面料单上只剩「加工费米数：10 米」，而「用料」列就是 10 米 —— 同一件事印两遍；
 * - 「品名」退场后商品身份由「货号 + 颜色 + 门幅」承担（同族裁定：报价单 issue #7527）。
 * 🔴 **帘种自 issue #9989（用户 2026-12-16「加工单也加一个帘种 放到第一列」）加回并置首列**：
 * 取值 = `orderItemCurtainType(item)`（布帘 / 纱帘；布料单无帘 ⇒ 显式占位 `—`）；
 * 「品名 / 尺寸 / 工艺」仍不上纸（issue #7909 的其余收敛不变）。
 * 判据 = `frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx` 的
 * 「纸面列收敛：两型同版式（issue #7901 / #7909）」一组。
 */
interface ProcessingDocProps {
  order: Order
  /** 加工单（订单详情页已加载；缺省 ⇒ 单号回落订单号、交付日期回落要求到货日） */
  processingOrder?: ProcessingOrder | null
  /**
   * 本次打印的目标（`'processing'` = 打印本加工单）。**只在为 `'processing'` 时**置位
   * `data-print-target` —— 否则会把同页的发货单 / 报价单 / 销售单重新藏掉（#4965 实测回归）。
   */
  printTarget?: PrintTarget | null
  /**
   * **原地渲染**（`true`）而不是 portal 到 `document.body`（issue #5914）—— 只有**打印预览层**
   * 用它：预览要把**同一份单据**摆进真尺寸纸框里，portal 会让它跑到框外（且屏幕态仍是 `display:none`）。
   * 缺省 `false` = 既有行为（portal 到 body，屏幕上隐藏、仅打印呈现）。
   */
  inline?: boolean
  className?: string
}

/**
 * 加工单正文的列（**全仓唯一一份**，issue #5651 的「同一单据不许有第二份字段映射」）：
 * 表头由它渲染 ⇒ 想加/改列只动这里。守卫 `test_print_media_matrix_guard.py` C5 断言这串
 * 有序标签在 `src/**` 里**恰好出现在一个文件**（复制一份到别的介质变体 ⇒ 必红）。
 */
export const PROCESSING_DOC_COLUMNS = ['帘种', '货号', '颜色', '门幅', '尺寸', '加工项', '褶法', '用料', '批号', '备注'] as const

/** 纸面缺值占位（**显式**：不静默留空） */
export const MISSING = '—'
/** 本系统**未采集**的字段标记（与「客户没填」区分开） */
export const NOT_COLLECTED = '未采集'
/**
 * 本系统**未采集**、但客户实证制式里有的字段（纸面显式标注，**不编数**）。
 *
 * 🔴 **现在是空的**（2026-10-01，issue #5914）：原先登记的「制单人 / 批号」两条**已经落地**，
 * 纸面必须印**真值** —— 继续标「未采集」= 把「系统有」说成「系统没有」（纸面在说假话）：
 * - 制单人：`orders.created_by_name`（V142 / issue #5835 起建单时写入）⇒ 读 `order.createdByName`；
 * - 批号：加工单快照键 `batchNo`（`stampAssignedBatches` 指派批次时写入）⇒ 读快照行的 `batchNo`。
 *
 * 两者**缺值**时纸面印 `—`（= 客户没填 / 未指派），与「我们没有这个字段」是两件事。
 * 将来新增真缺口**登记进本清单**（纸面标「未采集」）。
 */
export const PROCESSING_DOC_NOT_COLLECTED_FIELDS: readonly string[] = []

/** 纸面取文本：非空串 / 有限数 ⇒ 原样；其余 ⇒ `fallback`（缺省 `—`，绝不静默留空） */
export function paperText(value: unknown, fallback: string = MISSING): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return fallback
}

function formatDate(value?: string | null): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed.format('YYYY-MM-DD') : null
}

export default function ProcessingDoc({
  order,
  processingOrder,
  printTarget,
  inline,
  className,
}: ProcessingDocProps) {
  // 打印只发生在客户端；SSR/首帧无 document，portal 前先等 mounted
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  if (!mounted) return null

  const items = order.items || []
  // 制单人 = 服务端真值（`orders.created_by_name`）；缺值 = 存量单 / 匿名下单（**不是**「没这个字段」）
  const creator = paperText(order.createdByName)
  // 批号 = 加工单**快照**行的 `batchNo`（按 `itemId` 与商品行对齐；对不上 ⇒ 该行不猜）
  // 快照行对齐（itemId）走 wash-label-content 的同一份实现（issue #10183）
  const snapshots = washLabelSnapshotIndex(processingOrder?.items)
  const docNo = paperText(processingOrder?.processingOrderNo ?? order.orderNo)
  // 纸面标题按作业单两型（issue #7891）：成品帘 ⇒「加工单」、面料单 ⇒「面料单」；
  // 缺键 / null ⇒ 加工单（存量单口径 = `orderKindOf` 同一把尺，不在本组件另写映射）
  const orderKind = processingOrder ? orderKindOf(processingOrder) : null
  const docTitle = workOrderDocTitleOf(orderKind)
  // 整单裁剪码（issue #10453）：只成品帘加工单印；值**逐字**取服务端 `scan_url`
  // （`{base}/s/b/{加工单短码}`，前端不拼）。面料单没有成品套帘 ⇒ 不印。
  const scanUrl = orderKind === 'processing' ? (processingOrder?.scan_url ?? '').trim() : ''
  // 交付日期：加工单的交期优先，缺则回落到订单的「要求到货日」（#5177）—— 都是服务端字段
  const delivery = formatDate(processingOrder?.expectedDeliveryDate ?? order.requiredDeliveryDate)
  const orderDate = formatDate(order.createdAt)
  // 货运：物流方式 + 物流公司（与报价单**同一份**实现）。两者都缺 ⇒ 显式占位。
  // 🔴 issue #6869：原先**原样拼**后端枚举 ⇒ 纸面印出 `express · 顺丰速运`
  // （用户逐字「不要用英文，人家看不懂」）。
  const freight = freightText(order.logisticsType, order.logisticsCompany)
  // 安装小区（订单级，issue #10005）：缺值不印空行；与收货地址是两个事实，不合并。
  const installCommunity = installCommunityText(order.installCommunity)

  const doc = (
    <div
      className={cn('processing-print-area print-doc text-neutral-900', className)}
      data-print-sheet
      data-print-media="a4"
      {...(printTarget === 'processing' ? { 'data-print-target': 'processing' } : {})}
    >
      {/* 🔴 纸型规则**只在本次打印目标为本单据时**进文档（issue #5914 的 P1-2）：
          `@page` 是**文档级**规则 —— 同页多份单据并存时**最后声明的那条赢**。实测（真实 Chromium）：
          订单详情页点「打印发货单」会按销售单的三联纸（241×140）出纸 ⇒ 打废纸。 */}
      {printTarget === 'processing' && <style>{printPageRule('a4')}</style>}
      <style>{`
        .processing-print-area { display: none; }
        @media print {
          body > *:not(.print-doc) { display: none !important; }
          /* 🔴 只有「本次目标」上纸（issue #5914）—— 非目标单据不占版面、不抢纸型。 */
          .processing-print-area[data-print-target='processing'] {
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
          /* 防御：页面其他组件残留的 "body * { visibility: hidden }" 打印隔离会连同本单据
             一起藏掉（补打纸面空白）—— 必须显式恢复；⚠️ 限定本次打印目标，否则会把同页的
             发货单 / 报价单 / 销售单藏掉（#4965 实测回归）。 */
          .processing-print-area[data-print-target='processing'],
          .processing-print-area[data-print-target='processing'] * { visibility: visible; }
          /* ③ 分页：每套一块、不跨页裁切；表头在每一页重复（长单第二页起仍认得出列） */
          .processing-set { break-inside: avoid; page-break-inside: avoid; }
          .processing-doc-table thead { display: table-header-group; }
          .processing-doc-table tr { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      {/* ===== ① 表头（左上角整单裁剪码；issue #10453 恢复，路径 /s/b 走微信 /s/ 规则） ===== */}
      <div className="flex items-start gap-2">
        {scanUrl !== '' ? (
          <div className="flex shrink-0 items-start gap-1" data-testid="processing-doc-qr">
            <QRCodeSVG
              value={scanUrl}
              size={56}
              level="M"
              title={scanUrl}
              data-testid="processing-doc-qr-svg"
            />
            <div
              className="text-[0.7em] leading-tight text-neutral-500"
              style={{ writingMode: 'vertical-rl' }}
              data-testid="processing-doc-qr-label"
            >
              扫码裁剪
            </div>
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <PaperDocTitle title={docTitle} className="mb-1" />
          <table className="w-full border-collapse mb-2">
            <tbody>
              <tr>
                <DocCell label="订单日期" value={orderDate} />
                <DocCell label="单号" value={docNo} />
              </tr>
              <tr>
                <DocCell label="客户" value={order.customerName} />
                <DocCell label="电话" value={order.customerPhone} />
              </tr>
              <tr>
                <DocCell label="地址" value={order.customerAddress} colSpan={3} />
              </tr>
              <tr>
                {/* 安装小区 + 货运同一行（issue #10006）：两个短字段并排，少起一行；
                    安装小区缺值 ⇒ 货运独占整行（不印空标签）。 */}
                {installCommunity !== '' && (
                  <DocCell
                    label="安装小区"
                    value={installCommunity}
                    testId="processing-doc-install-community"
                  />
                )}
                <DocCell
                  label="货运"
                  value={freight}
                  colSpan={installCommunity === '' ? 3 : 1}
                />
              </tr>
              <tr>
                <DocCell label="交付日期" value={delivery} />
                <DocCell label="制单人" value={creator} testId="processing-doc-creator" />
              </tr>
              {paperText(order.remark, '') !== '' && (
                <tr>
                  <DocCell label="备注" value={order.remark} colSpan={3} />
                </tr>
              )}
            </tbody>
          </table>
        </div>

      </div>

      {/* ===== ② 正文：按套分块（每块一张 8 列表） ===== */}
      {items.length === 0 ? (
        <div className="border border-neutral-400 px-2 py-3 text-center text-neutral-500">
          该订单暂无商品明细，无加工内容可打印
        </div>
      ) : (
        items.map((item: OrderItem, idx: number) => (
          <SetBlock
            key={item.id || idx}
            item={item}
            snapshot={item.id ? snapshots.get(item.id) : undefined}
            index={idx}
            total={items.length}
          />
        ))
      )}

      {/* 缺口脚注：把「我们没有这个字段」写在纸面上，免得被读成「客户没填」。
          🔴 清单为空（= 已无缺口）时**整块不出现** —— 一句「没有缺口」的脚注只是在占纸面。 */}
      {PROCESSING_DOC_NOT_COLLECTED_FIELDS.length > 0 && (
        <div className="mt-2 text-[0.8em] text-neutral-600" data-testid="processing-doc-gap-note">
          说明：{PROCESSING_DOC_NOT_COLLECTED_FIELDS.join(' / ')} 本系统未采集（纸面标「
          {NOT_COLLECTED}」占位，不编数）。
        </div>
      )}
    </div>
  )

  // 🔴 预览层里**不 portal**（issue #5914）：同一份单据要摆进真尺寸纸框，portal 会跑到框外
  return inline ? doc : createPortal(doc, document.body)
}

// ========== 每套（= 每个商品行）一段 ==========

/** 列位（按 {@link PROCESSING_DOC_COLUMNS} 的顺序取，**不写魔数** —— 列序调整时这里会一起错） */
const COL_QUANTITY = PROCESSING_DOC_COLUMNS.indexOf('用料')
const COL_BATCH = PROCESSING_DOC_COLUMNS.indexOf('批号')

function SetBlock({
  item,
  snapshot,
  index,
  total,
}: {
  item: OrderItem
  /** 该商品行对应的加工单**快照行**（批号从这里读；对不上 ⇒ `undefined`，不猜） */
  snapshot?: ProcessingOrderItem
  index: number
  total: number
}) {
  const info = (item.processingInfo ?? {}) as Record<string, unknown>
  // 商品身份（品名 / 货号 / 颜色 / 门幅）—— **唯一**取值口，见文件头第 1 条
  const sku = orderItemSku(item)
  // 帘种（issue #9989）：布帘 / 纱帘 —— 唯一取值口（`orderItemCurtainType`）；布料单无帘 ⇒ 显式占位 `—`
  const curtainType = orderItemCurtainType(item) || MISSING
  // 加工费组合（issue #7833 → #9986）：用户 2026-10-26 逐字「JG-…-8172 这个加工单有超高倒幅，但是在
  // 加工单的各个环节都没有体现出来」；2026-12-16 补充「加工单的加工费组合也要和报价单一样变成列展示，
  // 并加黑加粗」⇒ 由每套块内补位行改为独立列（门幅之后）。取值 = **加工单快照行**的 `processingItems`
  // （组合键的真值源；存量单缺该键 ⇒ 空串 ⇒ 该格为空，不编造、不回落到订单侧现值）。
  const comboText = processingComboText(snapshot)
  // 安装位置（件级，issue #10005）：加工单快照优先（派单时固化），缺快照回落订单行现值；
  // 缺值不印空行。安装小区在表头只印一次，不在每套重复。
  const installRoom =
    installRoomText(snapshot?.installRoom) || installRoomText(item.installRoom)
  const quantity = orderItemQuantity({ quantity: item.quantity, unit: snapshot?.unit })
  // 尺寸 / 褶法（issue #10166）：与水洗唛**同一取值口**（`washLabelSize` / `washLabelPleats`）——
  // 快照有褶法优先用快照，缺快照才回落到订单行 `processingInfo`（不编造）。
  const size = washLabelSize(item.width, item.height)
  const pleats = washLabelPleats(snapshot) || washLabelPleats(item.processingInfo)
  // 水洗唛其余信息（issue #10183）：加工方式 / 特殊选项 —— 与水洗唛同读**加工单快照**
  // （快照行不存在 ⇒ 不猜、不印；加工单是快照单据，不回落到订单侧现值）
  const craftMode = washLabelCraftMode(snapshot)
  const specialOptions = washLabelSpecialOptions(snapshot)
  const washLines = [
    craftMode ? `加工方式：${craftMode}` : '',
    specialOptions ? `特殊选项：${specialOptions}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n')
  // 列名按本行的单位：有单位 ⇒ `用料(米)`，没采集到 ⇒ 只写 `用料`（**不编「米」**；issue #10024 改名）
  const quantityLabel = quantity.unit
    ? `${PROCESSING_DOC_COLUMNS[COL_QUANTITY]}(${quantity.unit})`
    : PROCESSING_DOC_COLUMNS[COL_QUANTITY]
  return (
    <div className="processing-set mb-2" data-testid={`processing-doc-set-${index}`}>
      <div className="font-semibold mb-1">
        第{index + 1}套/共{total}套
      </div>
      {/* table-layout: fixed —— 列宽由表头声明的百分比决定（auto 布局按内容分配，
          长工艺文案会把列撑歪，纸面每单都可能不一样） */}
      <table className="processing-doc-table w-full border-collapse" style={{ tableLayout: 'fixed' }}>
        <thead>
          <tr>
            <DocTh className="w-[7%]">{PROCESSING_DOC_COLUMNS[0]}</DocTh>
            <DocTh className="w-[10%]">{PROCESSING_DOC_COLUMNS[1]}</DocTh>
            <DocTh className="w-[11%]">{PROCESSING_DOC_COLUMNS[2]}</DocTh>
            <DocTh className="w-[7%]">{PROCESSING_DOC_COLUMNS[3]}</DocTh>
            <DocTh className="w-[12%]">{PROCESSING_DOC_COLUMNS[4]}</DocTh>
            <DocTh className="w-[12%]">{PROCESSING_DOC_COLUMNS[5]}</DocTh>
            <DocTh className="w-[11%]">{PROCESSING_DOC_COLUMNS[6]}</DocTh>
            <DocTh align="right" className="w-[8%]">
              {quantityLabel}
            </DocTh>
            <DocTh className="w-[16%]">{PROCESSING_DOC_COLUMNS[8]}</DocTh>
            <DocTh className="w-[6%]">{PROCESSING_DOC_COLUMNS[9]}</DocTh>
          </tr>
        </thead>
        <tbody>
          <tr>
            {/* 帘种列（issue #9989）：第一列，布帘 / 纱帘；布料单无帘 ⇒ `—`（缺值显式占位） */}
            <DocTd testId="processing-doc-curtain-type">{curtainType}</DocTd>
            <DocTd>{sku.code || MISSING}</DocTd>
            <DocTd>{sku.color || MISSING}</DocTd>
            <DocTd>{sku.doorWidth || MISSING}</DocTd>
            {/* 尺寸（issue #10166）：宽高，与水洗唛同值；nowrap = 尺寸不许折行（用户要求） */}
            <DocTd nowrap testId="processing-doc-size">
              {size || MISSING}
            </DocTd>
            {/* 加工项列（issue #7833 → #9986 → #9988）：值 = 快照 `processingItems[].name` 的顿号连接
                （只留名称）；整格加粗（用户 2026-12-16「和报价单一样变成列展示，并加黑加粗」）；
                列名由「加工费组合」改「加工项」（issue #9988）；缺值（存量单无可配组合）⇒ 该格为空，
                不印占位、也不另起补位行。 */}
            <DocTd className="font-bold" testId="processing-doc-combo">
              {comboText}
            </DocTd>
            {/* 褶法（issue #10166）：`韩褶公式 52折` / `倍数法`，与水洗唛同一取值口 */}
            <DocTd testId="processing-doc-pleats">{pleats || MISSING}</DocTd>
            <DocTd align="right">{quantity.quantity ?? MISSING}</DocTd>
            {/* 批号 = 快照行的 `batchNo`（指派批次时写入）。缺值印 `—`（= 未指派），
                与「我们没有这个字段」是两件事（issue #5914；登记见 PROCESSING_DOC_NOT_COLLECTED_FIELDS） */}
            <DocTd testId="processing-doc-batch">{paperText(snapshot?.batchNo)}</DocTd>
            {/* 备注 = 商家手写的**行级备注**（`processingInfo.remark`，issue #5685「这个数字怎么来的」
                —— 车间要按它核算法）。缺值**留空**（纸面留白供手写）。 */}
            <DocTd>{paperText(info.remark, '')}</DocTd>
          </tr>
          {/* 安装位置（件级，issue #10005）：每套一行；缺值不印空行。 */}
          {installRoom !== '' && (
            <tr data-testid={`processing-doc-install-room-${index}`}>
              <DocTd colSpan={PROCESSING_DOC_COLUMNS.length} className="text-[0.85em] text-neutral-700">
                安装位置：{installRoom}
              </DocTd>
            </tr>
          )}
          {/* 水洗唛补充信息（issue #10183）：加工方式 / 特殊选项；缺值不印 & 全空不出行 */}
          {washLines !== '' && (
            <tr data-testid={`processing-doc-wash-${index}`}>
              <DocTd colSpan={PROCESSING_DOC_COLUMNS.length} className="text-[0.85em] text-neutral-700">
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
  value?: string | null
  colSpan?: number
  testId?: string
}) {
  return (
    <>
      <td className="border border-neutral-400 px-2 py-1.5 w-20 text-neutral-500 whitespace-nowrap">
        {label}
      </td>
      {/* 缺值一律显式占位（`—` / 「未采集」）—— 不静默留空（issue #5651 硬约束） */}
      <td className="border border-neutral-400 px-2 py-1.5 break-words" colSpan={colSpan} data-testid={testId}>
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
  colSpan,
  testId,
  className,
  nowrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  colSpan?: number
  testId?: string
  className?: string
  /** 不许折行（尺寸列：用户要求「尺寸不能换行」） */
  nowrap?: boolean
}) {
  return (
    <td
      colSpan={colSpan}
      data-testid={testId}
      className={cn(
        'border border-neutral-400 px-1.5 py-1 align-top',
        nowrap ? 'whitespace-nowrap' : 'break-words whitespace-pre-line',
        align === 'right' ? 'text-right' : 'text-left',
        className
      )}
    >
      {children}
    </td>
  )
}
