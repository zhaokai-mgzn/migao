'use client'

import { formatBusinessDate } from '@/lib/timezone'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import dayjs from 'dayjs'
import { QRCodeSVG } from 'qrcode.react'
import { installCommunityText, installRoomText } from '@/lib/install-info'
import { orderItemCurtainType, orderItemSku } from '@/lib/order-item-sku'
// 工艺加工格：与报价单**共用**同一份取值/排版口（issue #11003）
import { processingCraftCell } from '@/lib/processing-craft-cell'
// 布料单（outbound）的售卖方式 / 用料取值口（issue #11051）
import { fabricSellingMethodOf, fabricUsageText } from '@/lib/fabric-order'
import { buildFabricMaterialRows } from '@/lib/fabric-extra-display'
// 水洗唛同源的「尺寸 / 褶法」取值口（issue #10166）：单据只渲染它的结果，不另写推导
import {
  washLabelSize,
  washLabelSnapshotIndex,
  washLabelSpecialOptions,
} from '@/lib/wash-label-content'
// 纸面标题按**作业单两型**（issue #7891）：真值只有一份（`lib/processing-order.ts`），本组件不另写映射
import { orderKindOf, workOrderDocTitleOf } from '@/lib/processing-order'
import { printBodyFontPt, printContentInsetCss, printPageRule } from '@/lib/print-media'
// 打印字段自定义（issue #10475 / #10491）：在打印设置里勾选上纸字段；未配置 ⇒ 平衡默认
import { hasPrintField } from '@/lib/print-fields'
import { usePrintFields } from '@/lib/print-fields-context'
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
 *    **物流**（表头左上角另印**整单裁剪码**：issue #10453，路径 `/s/b/`，成品帘加工单与面料单都印）；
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
 * 单位规则（issue #11037）：单位加在列值上（如 `12.5米`），表头固定「用料」。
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
 * 2. 成品帘加工单与面料单都印；面料单没有成品套帘，不印；
 * 3. 缺码不画假码、不印短码；码旁不印文字标签；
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
 * 🔴 **改判（issue #11003 / #11012，用户 2026-12-31 截图）**：加工单「工艺加工」格改为与**报价单默认
 * 打印字段逐字一致** —— 两单共用 `lib/processing-craft-cell.ts` 的同一份取值/排版口（制作工艺 ` · `
 * 连接 → 加工项 `、` 连接；韩褶公式 `（N折）`）；上面的「一行一条 / 加工类型独立一行」不再适用。
 * 加工单**不追加**任何水洗唛补充行（加工方式 / 特殊选项 / 布料批次）：加工方式已在制作工艺 + 加工项
 * 里，批号有自己的列，特殊选项在套头展示。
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
 *
 * ## 布料单按布料版式（issue #11051，用户 2027-01-02 截图 + 逐字「面料单没有宽高，工艺，帘种，
 * 只有散剪和整卷，以及基本信息」）
 *
 * 面料单（`order_kind === 'outbound'`）改用 {@link FABRIC_PROCESSING_DOC_COLUMNS}
 * （售卖方式 / 门幅货号 / 用料 / 批号 / 备注）：一张表列出全部布料行，没有「套」的概念
 * ⇒ 不印套序标题 / 安装位置 / 特殊加工；帘种 / 宽*高 / 工艺加工三列不再上纸。
 * 成品帘加工单（含存量单、混合单）的列与套头不变。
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
export const PROCESSING_DOC_COLUMNS = ['帘种', '宽*高', '工艺加工', '门幅货号', '用料项目', '用料数量', '批号', '备注'] as const

/**
 * 面料单（布料单，`order_kind === 'outbound'`）的列（issue #11051）：没有帘种 / 宽*高 / 工艺加工
 * —— 布料只按米散剪或整卷卖，只有「售卖方式 + 货号门幅颜色 + 用料 + 批号 + 备注」。
 * 与 `PROCESSING_DOC_COLUMNS` 同处一个文件：列清单唯一一份（守卫 C5 只认「同一串列名出现在第二个文件」）。
 */
export const FABRIC_PROCESSING_DOC_COLUMNS = ['售卖方式', '门幅货号', '用料项目', '用料数量', '批号', '备注'] as const

/** 纸面缺值占位（**显式**：不静默留空） */
export const MISSING = '—'
const formatMeters = (value: number): string => String(Number(value.toFixed(3)))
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
  return formatBusinessDate(value) || null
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
  // 作业单两型（issue #7891）：成品帘 ⇒ 加工单、面料单 ⇒ 面料单；纸面名与字段配置都按这一型取。
  const orderKind = processingOrder ? orderKindOf(processingOrder) : null
  // 🔴 hooks 必须在条件 return 之前（字段配置来自 Provider；未配置 ⇒ 平衡默认）。
  // 两型各自独立的字段配置（issue #10554）：面料单（outbound）读 fabric，其余读 processing。
  const fields = usePrintFields(orderKind === 'outbound' ? 'fabric' : 'processing')
  // 安装小区只保留在面料单（issue #11008）：加工单去掉，套内安装位置不变。
  const showInstallCommunity = orderKind === 'outbound'

  if (!mounted) return null

  const items = order.items || []
  // 纯整卷面料单（issue #11062）：码指工人端「整卷出库」页，码旁文案不再说「加工」。
  const fullRollOnly = items.length > 0 && items.every((item) => fabricSellingMethodOf(item) === '整卷')
  // 自适应密度（issue #10475）：套数多 ⇒ 收紧行高/内边距（字号不降，仍取介质矩阵的 11pt）
  const density = items.length >= 8 ? 'compact' : 'normal'
  // 制单人 = 服务端真值（`orders.created_by_name`）；缺值 = 存量单 / 匿名下单（**不是**「没这个字段」）
  const creator = paperText(order.createdByName)
  // 批号 = 加工单**快照**行的 `batchNo`（按 `itemId` 与商品行对齐；对不上 ⇒ 该行不猜）
  // 快照行对齐（itemId）走 wash-label-content 的同一份实现（issue #10183）
  const snapshots = washLabelSnapshotIndex(processingOrder?.items)
  const docNo = paperText(processingOrder?.processingOrderNo ?? order.orderNo)
  // 纸面标题按作业单两型（issue #7891）：成品帘 ⇒「加工单」、面料单 ⇒「面料单」；
  // 缺键 / null ⇒ 加工单（存量单口径 = `orderKindOf` 同一把尺，不在本组件另写映射）
  const docTitle = workOrderDocTitleOf(orderKind)
  // 整单裁剪码（issue #10453）：成品帘加工单与面料单（issue #10397）都印；值**逐字**取服务端
  // `scan_url`（`{base}/s/b/{加工单短码}`，前端不拼）。面料单扫码复用批量裁剪页报裁剪。
  const scanUrl = (processingOrder?.scan_url ?? '').trim()
  // 交付日期：加工单的交期优先，缺则回落到订单的「要求到货日」（#5177）—— 都是服务端字段
  const delivery = formatDate(processingOrder?.expectedDeliveryDate ?? order.requiredDeliveryDate)
  const orderDate = formatDate(order.createdAt)
  // 物流（issue #11002）：只显示快递公司名称（与报价单表头一致），去掉「快递 / 物流」前缀。
  const freight = (order.logisticsCompany ?? '').trim()
  // 安装小区（订单级，仅面料单）：缺值不印空行；与收货地址是两个事实，不合并。
  const installCommunity = showInstallCommunity ? installCommunityText(order.installCommunity) : ''
  // 布料单（outbound）按布料版式（issue #11051）：列头换成 售卖方式 | 门幅货号 | 用料 | 批号 | 备注
  const fabric = orderKind === 'outbound'
  const columnMeta = fabric ? FABRIC_PROCESSING_COLUMN_META : PROCESSING_COLUMN_META
  // 可见明细列（按企业打印字段配置过滤；列宽按剩余列归一化，避免隐藏列后右侧留白）
  const filteredColumns = columnMeta.filter((column) => fields.has(`col.${column.key}`))
  const visibleColumns = filteredColumns.length > 0 ? filteredColumns : columnMeta
  const totalWeight = visibleColumns.reduce((sum, column) => sum + column.width, 0) || 1
  const columns = visibleColumns.map((column) => ({
    ...column,
    pct: (column.width / totalWeight) * 100,
  }))

  const doc = (
    <div
      className={cn('processing-print-area print-doc text-neutral-900', className)}
      data-print-sheet
      data-print-media="a4"
      data-density={density}
      {...(printTarget === 'processing' ? { 'data-print-target': 'processing' } : {})}
    >
      {/* 🔴 纸型规则**只在本次打印目标为本单据时**进文档（issue #5914 的 P1-2）：
          `@page` 是**文档级**规则 —— 同页多份单据并存时**最后声明的那条赢**。实测（真实 Chromium）：
          订单详情页点「打印发货单」会按销售单的三联纸（241×140）出纸 ⇒ 打废纸。 */}
      {printTarget === 'processing' && <style>{printPageRule('a4')}</style>}
      <style>{`
        .processing-print-area { display: none; }
        /* 紧凑密度同时作用于屏幕预览与打印（issue #10475）——预览层量的是同一份 DOM */
        .processing-print-area[data-density='compact'] table { font-size: 0.9em; }
        .processing-print-area[data-density='compact'] table th,
        .processing-print-area[data-density='compact'] table td { padding: 1px 3px; line-height: 1.25; }
        .processing-print-area[data-density='compact'] .processing-set-label td { padding: 0 3px; font-size: 0.9em; }
        .processing-set table { font-size: 0.85em; }
        .processing-set th, .processing-set td { padding: 1px 3px; line-height: 1.25; }
        .processing-header-table { font-size: 10px; }
        .processing-header-table td { padding: 1px 4px; line-height: 1.25; }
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
          /* 套数多 ⇒ 收紧内边距与行高（字号仍取介质矩阵，不降到 11pt 以下） */
          .processing-print-area[data-density='compact'] table { font-size: 0.9em; }
          .processing-print-area[data-density='compact'] table th,
          .processing-print-area[data-density='compact'] table td { padding: 1px 3px; line-height: 1.25; }
          .processing-print-area[data-density='compact'] .processing-set-label td { padding: 0 3px; font-size: 0.9em; }
          .processing-doc-table thead { display: table-header-group; }
          .processing-doc-table tr { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      {/* ===== ① 表头（issue #10957：沿用报价单模板 —— 标题居中在上，左侧三行紧凑表头模块，右侧整单裁剪码顶对齐） ===== */}
      <PaperDocTitle title={docTitle} className="mb-0.5 -mt-2" hideMeta />
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0 flex-1">
          <div
            className="processing-header-table flex w-full flex-col border border-neutral-400"
            style={{ height: '26mm' }}
            data-testid="processing-header-module"
          >
            <div
              data-testid="processing-header-row-1"
              className="grid min-h-0 flex-1 overflow-hidden leading-none border-b border-neutral-400"
              style={{
                gridTemplateColumns: 'calc(100% / 3) max-content minmax(0, 1fr)',
              }}
            >
              <ProcessingHeaderField
                label="客户"
                value={order.customerName}
                testId="processing-doc-customer"
                enabled={hasPrintField(fields, 'customer')}
              />
              <ProcessingHeaderField
                label="电话"
                value={order.customerPhone}
                testId="processing-doc-phone"
                enabled={hasPrintField(fields, 'phone')}
              />
              <ProcessingHeaderField
                label="地址"
                value={order.customerAddress}
                testId="processing-doc-address"
                enabled={hasPrintField(fields, 'address')}
              />
            </div>
            <div
              data-testid="processing-header-row-2"
              className="grid min-h-0 flex-1 overflow-hidden leading-none border-b border-neutral-400"
              style={{
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              }}
            >
              <ProcessingHeaderField
                label="下单日期"
                value={orderDate}
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'date')}
              />
              <ProcessingHeaderField
                label="交付日期"
                value={delivery}
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'delivery')}
              />
              <ProcessingHeaderField
                label="物流"
                value={freight}
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'freight')}
              />
            </div>
            <div
              data-testid="processing-header-row-3"
              className="grid min-h-0 flex-1 overflow-hidden leading-none border-b border-neutral-400"
              style={{
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              }}
            >
              <ProcessingHeaderField
                label="订单号"
                value={order.orderNo}
                testId="processing-doc-order-no"
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'docNo')}
              />
              <ProcessingHeaderField
                label="加工单号"
                value={processingOrder?.processingOrderNo ?? ''}
                testId="processing-doc-work-order-no"
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'docNo')}
              />
              <ProcessingHeaderField
                label="制单人"
                value={creator}
                testId="processing-doc-creator"
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'creator')}
              />
            </div>
            <div
              data-testid="processing-header-row-4"
              className="grid min-h-0 flex-1 overflow-hidden leading-none"
              style={{
                gridTemplateColumns:
                  showInstallCommunity &&
                  hasPrintField(fields, 'installCommunity') &&
                  installCommunity !== ''
                    ? 'repeat(2, minmax(0, 1fr))'
                    : 'minmax(0, 1fr)',
              }}
            >
              {showInstallCommunity &&
                hasPrintField(fields, 'installCommunity') &&
                installCommunity !== '' && (
                  <ProcessingHeaderField
                    label="安装小区"
                    value={installCommunity}
                    testId="processing-doc-install-community"
                    labelClassName="w-[calc(4em+13px)]"
                    enabled
                  />
                )}
              <ProcessingHeaderField
                label="备注"
                value={order.remark}
                labelClassName="w-[calc(4em+13px)]"
                enabled={hasPrintField(fields, 'remark')}
              />
            </div>
          </div>
        </div>
        {scanUrl !== '' ? (
          <div className="flex shrink-0 flex-col items-center" data-testid="processing-doc-qr">
            <QRCodeSVG
              value={scanUrl}
              size={56}
              level="M"
              title={scanUrl}
              data-testid="processing-doc-qr-svg"
            />
            <div
              className="text-[10px] leading-tight text-neutral-600"
              data-testid="processing-doc-qr-label"
            >
              {fullRollOnly ? '扫码出库' : '扫码加工'}
            </div>
          </div>
        ) : null}
      </div>

      {/* ===== ② 正文：每套独立表 + 字段表头（与报价单同款；安装位置/特殊加工同报价单套头展示） ===== */}
      {items.length === 0 ? (
        <div className="border border-neutral-400 px-2 py-3 text-center text-neutral-500">
          该订单暂无商品明细，无加工内容可打印
        </div>
      ) : fabric ? (
        <FabricTable items={items} snapshots={snapshots} columns={columns} />
      ) : (
        items.map((item: OrderItem, idx: number) => (
          <SetBlock
            key={item.id || idx}
            item={item}
            snapshot={item.id ? snapshots.get(item.id) : undefined}
            index={idx}
            total={items.length}
            fields={fields}
            columns={columns}
          />
        ))
      )}

      {/* 缺口脚注：把「我们没有这个字段」写在纸面上，免得被读成「客户没填」。
          🔴 清单为空（= 已无缺口）时**整块不出现** —— 一句「没有缺口」的脚注只是在占纸面。 */}
      {hasPrintField(fields, 'gapNote') && PROCESSING_DOC_NOT_COLLECTED_FIELDS.length > 0 && (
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


/** 明细列元数据（key = 字段 id 后缀；label 与 PROCESSING_DOC_COLUMNS 同序） */
const PROCESSING_COLUMN_META: {
  key: string
  label: string
  width: number
  align?: 'right'
  nowrap?: boolean
  bold?: boolean
  testId?: (index?: number) => string
}[] = [
  { key: 'curtainType', label: PROCESSING_DOC_COLUMNS[0], width: 6 },
  { key: 'size', label: PROCESSING_DOC_COLUMNS[1], width: 9, nowrap: true },
  { key: 'processing', label: PROCESSING_DOC_COLUMNS[2], width: 21, bold: true },
  { key: 'spec', label: PROCESSING_DOC_COLUMNS[3], width: 18 },
  { key: 'material', label: PROCESSING_DOC_COLUMNS[4], width: 9 },
  { key: 'meters', label: PROCESSING_DOC_COLUMNS[5], width: 9 },
  { key: 'batch', label: PROCESSING_DOC_COLUMNS[6], width: 19 },
  { key: 'remark', label: PROCESSING_DOC_COLUMNS[7], width: 9 },
]

type ProcessingColumn = (typeof PROCESSING_COLUMN_META)[number] & { pct: number }

/** 面料单（布料单）的列元数据（issue #11051）—— 与 {@link FABRIC_PROCESSING_DOC_COLUMNS} 同序 */
const FABRIC_PROCESSING_COLUMN_META: {
  key: string
  label: string
  width: number
  align?: 'right'
  nowrap?: boolean
  bold?: boolean
}[] = [
  { key: 'sellingMethod', label: FABRIC_PROCESSING_DOC_COLUMNS[0], width: 12 },
  { key: 'spec', label: FABRIC_PROCESSING_DOC_COLUMNS[1], width: 34 },
  { key: 'material', label: FABRIC_PROCESSING_DOC_COLUMNS[2], width: 12 },
  { key: 'meters', label: FABRIC_PROCESSING_DOC_COLUMNS[3], width: 20 },
  { key: 'batch', label: FABRIC_PROCESSING_DOC_COLUMNS[4], width: 14 },
  { key: 'remark', label: FABRIC_PROCESSING_DOC_COLUMNS[5], width: 8 },
]

/** 面料单（布料单）正文：一张表列出全部布料行（没有「套」的概念，不做套头 / 安装位置 / 特殊加工） */
function FabricTable({
  items,
  snapshots,
  columns,
}: {
  items: OrderItem[]
  snapshots: ReturnType<typeof washLabelSnapshotIndex>
  columns: ProcessingColumn[]
}) {
  return (
    <table
      className="processing-doc-table w-full border-collapse"
      style={{ tableLayout: 'fixed' }}
      data-testid="processing-fabric-table"
    >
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
        {items.map((item, idx) => {
          const snapshot = item.id ? snapshots.get(item.id) : undefined
          const sku = orderItemSku(item)
          const info = (item.processingInfo ?? {}) as Record<string, unknown>
          const specText =
            [
              sku.doorWidth.trim(),
              [sku.code.trim(), sku.color.trim()].filter((part) => part !== '').join('—'),
            ]
              .filter((line) => line !== '')
              .join('\n') || MISSING
          const values: Record<string, React.ReactNode> = {
            sellingMethod: fabricSellingMethodOf(item) || MISSING,
            spec: specText,
            material: '面料',
            meters: fabricUsageText(item, snapshot?.unit) || MISSING,
            batch: paperText(snapshot?.batchNo),
            remark: paperText(info.remark, ''),
          }
          return (
            <tr
              key={item.id || idx}
              className="processing-data-row"
              data-testid={`processing-doc-fabric-row-${idx}`}
            >
              {columns.map((column) => (
                <DocTd
                  key={column.key}
                  align={column.align}
                  nowrap={column.nowrap}
                  testId={`processing-doc-fabric-${column.key}-${idx}`}
                >
                  {values[column.key] ?? null}
                </DocTd>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function SetBlock({
  item,
  snapshot,
  index,
  total,
  fields,
  columns,
}: {
  item: OrderItem
  /** 该商品行对应的加工单**快照行**（批号从这里读；对不上 ⇒ `undefined`，不猜） */
  snapshot?: ProcessingOrderItem
  index: number
  total: number
  fields: ReadonlySet<string>
  columns: ProcessingColumn[]
}) {
  const info = (item.processingInfo ?? {}) as Record<string, unknown>
  const sku = orderItemSku(item)
  const curtainType = orderItemCurtainType(item) || MISSING
  const installRoom =
    installRoomText(snapshot?.installRoom) || installRoomText(item.installRoom)
  const materialRows = buildFabricMaterialRows(item, '主布')
  const unitText = snapshot?.unit || '米'
  const size = washLabelSize(item.width, item.height)
  const specialOptions = washLabelSpecialOptions(snapshot)

  const specText =
    [
      sku.doorWidth.trim(),
      [sku.code.trim(), sku.color.trim()].filter((part) => part !== '').join('—'),
    ]
      .filter((line) => line !== '')
      .join('\n') || MISSING
  // issue #11003 / #11012：工艺加工格与报价单**共用**同一份取值/排版口（逐字一致）——
  // 加工单不再追加水洗唛补充行（加工方式 / 布料批次）：加工方式已在制作工艺 + 加工项里，
  // 批号有自己的「批号」列（用户 2026-12-31 截图：完全按报价单标准）
  const processText = processingCraftCell(item, snapshot)

  const valueOf = (key: string): React.ReactNode => {
    switch (key) {
      case 'curtainType':
        return curtainType
      case 'size':
        return size || MISSING
      case 'processing':
        return processText
      case 'spec':
        return specText
      case 'batch':
        return paperText(snapshot?.batchNo)
      case 'remark':
        return paperText(info.remark, '')
      default:
        return null
    }
  }

  const showSetLabel = hasPrintField(fields, 'setLabel')
  const colSpan = columns.length

  return (
    <div className="processing-set mb-1" data-testid={`processing-doc-set-${index}`}>
      {showSetLabel && (
        <div className="flex items-center justify-between gap-2 font-semibold text-[0.9em] leading-tight">
          <span className="whitespace-nowrap">第{index + 1}套/共{total}套</span>
          <span className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 text-neutral-600 font-normal">
            {hasPrintField(fields, 'installRoom') && (
              <span
                data-testid={`processing-doc-install-room-${index}`}
                className="whitespace-nowrap"
              >
                安装位置：{installRoom || '/'}
              </span>
            )}
            <span
              data-testid={`processing-doc-special-options-${index}`}
              className="break-words"
            >
              特殊加工：{specialOptions || '/'}
            </span>
          </span>
        </div>
      )}
      <table
        className="processing-doc-table w-full border-collapse"
        style={{ tableLayout: 'fixed' }}
      >
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} style={{ width: `${column.pct}%` }} />
          ))}
        </colgroup>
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
        <tbody>
          {materialRows.map((material, rowIndex) => (
            <tr
              key={material.key}
              className="processing-data-row"
              data-testid={
                rowIndex === 0
                  ? `processing-doc-row-${index}`
                  : `processing-doc-row-${index}-${rowIndex}`
              }
            >
              {columns.map((column) => {
                if (column.key === 'material' || column.key === 'meters') {
                  return (
                    <DocTd key={column.key} align={column.align} nowrap={column.nowrap}>
                      {column.key === 'material'
                        ? material.label
                        : material.meters === null
                          ? MISSING
                          : `${formatMeters(material.meters)}${unitText}`}
                    </DocTd>
                  )
                }
                if (rowIndex > 0) return null
                return (
                  <DocTd
                    key={column.key}
                    align={column.align}
                    nowrap={column.nowrap}
                    rowSpan={materialRows.length}
                    className={column.bold ? 'font-bold' : undefined}
                    testId={
                      column.key === 'curtainType'
                        ? 'processing-doc-curtain-type'
                        : column.key === 'size'
                          ? 'processing-doc-size'
                          : column.key === 'processing'
                            ? 'processing-doc-combo'
                            : column.key === 'spec'
                              ? 'processing-doc-spec'
                              : column.key === 'batch'
                                ? 'processing-doc-batch'
                                : undefined
                    }
                  >
                    {valueOf(column.key)}
                  </DocTd>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ========== 打印友好的表格原子（纯边框、无底色，避免打印丢背景） ==========

function ProcessingHeaderField({
  label,
  value,
  enabled,
  testId,
  labelClassName,
}: {
  label: string
  value?: string | null
  enabled: boolean
  testId?: string
  labelClassName?: string
}) {
  if (!enabled) return <div />
  return (
    <div className="flex min-w-0 border-r border-neutral-400 last:border-r-0">
      <div className={cn('flex shrink-0 items-center border-r border-neutral-400 px-1.5 text-neutral-500 whitespace-nowrap', labelClassName)}>
        {label}
      </div>
      <div
        className="flex min-w-0 flex-1 items-center break-words px-1.5"
        data-testid={testId}
      >
        {paperText(value)}
      </div>
    </div>
  )
}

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
      <td className="border border-neutral-400 px-2 py-1 w-20 text-neutral-500 whitespace-nowrap">
        {label}
      </td>
      {/* 缺值一律显式占位（`—` / 「未采集」）—— 不静默留空（issue #5651 硬约束） */}
      <td className="border border-neutral-400 px-2 py-1 break-words" colSpan={colSpan} data-testid={testId}>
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
  rowSpan,
  testId,
  className,
  nowrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  colSpan?: number
  rowSpan?: number
  testId?: string
  className?: string
  /** 不许折行（尺寸列：用户要求「尺寸不能换行」） */
  nowrap?: boolean
}) {
  return (
    <td
      colSpan={colSpan}
      rowSpan={rowSpan}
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
