'use client'

import { useEffect, useState, useCallback, useMemo, useRef, useId, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight, Printer, Zap, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { extractApiErrorMessage, toastRequestError } from '@/lib/api-error'
import RequestApprovalModal from '@/components/approvals/RequestApprovalModal'
import { approvalRequiredFromMessage, refundDraft, type ApprovalDraft } from '@/lib/approval-request'
import DateTimeCell from '@/components/common/DateTimeCell'
// 页面码拒绝态（issue #7276）：无 `order:detail` ⇒ 本页直接给「无权访问」，与 layout 的
// `ROUTE_PERMISSION_MAP` 拒绝态**同一个组件**（不新造第二套文案/样式）。
import AccessDenied from '@/components/common/AccessDenied'
// 工序清单读面（issue #6901）：**屏幕**加工单块要印「这一单要做哪几道工序」——
// **复用既有读面** `GET /api/admin/production/orders/{id}/operations`（权限码 order:list，
// 与同页其它读面同码）；**不新造端点、不在展示组件里取数/重算**（组件只负责渲染）。
// 🔴 纸面 `ProcessingDoc` 自 issue #7274 起**不印**工序（用户裁定「工序细节不用在打印单上」）。
import { orderApi, productionApi } from '@/lib/api'
import { useRouteId } from '@/lib/use-route-id'
import { Button, Loading, Modal, PageHeader } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import { OrderProgressSteps, CloseOrderModal, VoidOrderModal, LogisticsForm, RefundOrderModal, ProcessingOrderBlock, QuotationDoc, SalesDoc, ProcessingSalesDoc, ProcessingDoc, OrderUrgencyPanel, PrintDocPreview } from '@/components/orders'
import { canEditOrderContent } from '@/lib/order-edit-access'
import { isFabricSaleLine } from '@/lib/sale-form'
import { isFabricOrder } from '@/lib/fabric-order'
import { PRINT_TARGET_SPECS, printTargetTitle, usePrintBatch, usePrintDoc, type PrintTarget } from '@/lib/print-doc'
import type { PrintMediaId } from '@/lib/print-media'
import { SALES_PRINT_MEDIA_CHOICES, readSalesPrintMedia, saveSalesPrintMedia } from '@/lib/sales-print-media'
// 洗水唛（issue #7902 从「加工单生产明细」页搬回销售订单页）：**同一份**数据映射与**同一份**纸面
// （`toWashLabelInputs` + `TaskCardPrint`）—— 换入口不换字段口径，两条打印通道（系统 / 蓝牙）也照旧。
import TaskCardPrint from '@/components/production/TaskCardPrint'
import DirectLabelPrint from '@/components/production/DirectLabelPrint'
// 裁剪批次变更提示（issue #10385）：分配批次 ≠ 实际裁剪批次时在作业单块显示
import BatchChangeNotice from '@/components/production/BatchChangeNotice'
// 打印流水（issue #7902 建面，issue #7964 搬进打印层）：本单的留痕视图 —— 入口在打印预览表头，
// 不再常驻订单明细页（用户 2026-10-28 逐字「打印流水应该放到打印预览界面上……不要放到订单明细中」）
import PrintLogPanel from '@/components/orders/PrintLogPanel'
import PrintStationPicker from '@/components/orders/PrintStationPicker'
import { printStationApi, type StationPrintDefault } from '@/lib/api-print-stations'
import {
  findStationDefaultPrinter,
  readStoredDestination,
  resolvePrintDestination,
  saveLastPrintDestination,
  savePrintDestination,
  type PrintDestination,
} from '@/lib/print-destination'
import { usePrintStations } from '@/lib/use-print-stations'
import { useLocalPrinters } from '@/lib/use-local-printers'
import { useLocalPrintStation } from '@/lib/use-local-print-station'
import { fetchLocalPrintStation, sendLocalPrint } from '@/lib/local-print-agent'
import { toWashLabelInputs } from '@/lib/wash-label-content'
import { useOptionCatalog, washLabelOptionGroupsFromCatalog } from '@/lib/option-catalog'
import { useCompanyName } from '@/lib/use-company-name'
// 单据抬头（issue #10373）：打印默认用默认抬头，可在打印预览里切换；选中的抬头喂给纸面 + 打印任务
import { DocHeaderProvider } from '@/lib/doc-header-context'
import {
  CUSTOMER_TITLE_HEADER_ID,
  defaultWashLabelHeaderId,
  pickDocHeader,
  washLabelHeaderOptions,
} from '@/lib/doc-header'
import { useDocHeaders } from '@/lib/use-doc-headers'
import { usePermission } from '@/lib/permission'
import { useAuthStore } from '@/store/auth'
// 「发货前要不要作业」的唯一读点 + 按型分岔的引导句（issue #7079 第 5 包）
import { WORK_ORDER_NEEDED_COPY, orderKindOf, workOrderKindOf } from '@/lib/processing-order'
// 费用构成（issue #5843）：详情页原先只算商品金额，与页脚订单级总额（**含**加工费）对不上
// ⇒ 补「商品合计 + 加工费 + 其它构成 = 订单金额」这一块。判定与渲染都在
// `components/orders/OrderFeeBreakdown.tsx` + `lib/order-fee-display.ts`（本页只接线、不自算）。
// ⚠️ 直连组件路径（不走 `@/components/orders` 桶）：订单详情页单测把桶整体替身，
// 直连才能让**真组件**参与渲染（否则「等式可见」这类判据测的是替身 = 空断言）。
import OrderFeeBreakdown from '@/components/orders/OrderFeeBreakdown'
import type { Order, OrderItem, LogisticsFormData, ProcessingOrder, ProductionPosition } from '@/types'
import type { ProductionOperationsWithWorkLogs, ProductionWorkLog } from '@/lib/batch-change'
import { normalizeOrderStatus } from '@/types'
import { orderItemSku } from '@/lib/order-item-sku'
// 工艺规格多列网格（issue #10511）：与作业单区块共用同一份渲染
import CraftFieldGrid from '@/components/orders/CraftFieldGrid'
// 整卷售卖的分配文案（issue #5846）：**同一份**渲染实现（含负差额告警）——
// 该函数/组件此前只在明细组件里、**没有任何页面渲染它**（功能是没接线的死代码）。
import { RollAllocationNote } from '@/components/orders/OrderItemList'
// 发货读面（issue #5651）：销售单的数量列消费**实发**，判定在 lib 里
import type { OrderShipmentRead } from '@/lib/sales-shipment'
import { cn } from '@/lib/utils'
// 发货方式回填（issue #6254）：判定在 lib 里（本页只接线），口径 = 只透传**真采集到**的取值、
// 未采集（NULL）返回 undefined = 未记录
import { shippingMethodForEdit } from '@/lib/data-adapter'
// 订单收款方式（issue #10357）：详情只读展示 + 确认付款弹窗选择
import PaymentMethodField from '@/components/orders/PaymentMethodField'
import { paymentMethodNeedsRemark, paymentMethodText, type OrderPaymentMethodFields } from '@/lib/payment-method'
import { useOrderPaymentMethodOptions } from '@/lib/use-payment-method-options'

// 格式化金额（含千分位+两位小数）
function formatAmount(amount?: number): string {
  return `¥${(amount ?? 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

// 🔴 issue #7110：这里原本有个 `calcCountdown`（支付倒计时）。后端**没有**「支付截止」真值
// （`orders` 无列、无写入点、无「超时未付」规则）⇒ 倒计时**从未渲染过**，已连同
// `Order.paymentDeadline` 类型键一起撤下（同 #7078 撤下 `paymentNo` 的处理）。

// 安全获取明细金额：后端未返回 amount 时依次回退到 subtotal 或 unitPrice*quantity
// ⚠️ 只管**商品行**（`order_items` 自己的单价/小计）—— 与 #4882 退场的加工项明细无关。
function getItemAmount(item: OrderItem): number {
  if (typeof item.amount === 'number' && !Number.isNaN(item.amount)) return item.amount
  if (typeof item.subtotal === 'number' && !Number.isNaN(item.subtotal)) return item.subtotal
  const unit = typeof item.unitPrice === 'number' ? item.unitPrice : 0
  const qty = typeof item.quantity === 'number' ? item.quantity : 0
  return unit * qty
}

// 商品分组：同一 productId（或 productName）合并为一组（实现 rowspan 视觉效果）
interface ProductGroup {
  key: string
  productName: string
  rows: OrderItem[]
  groupTotal: number
}

function groupItems(items?: OrderItem[]): ProductGroup[] {
  if (!items || items.length === 0) return []
  const map = new Map<string, ProductGroup>()
  items.forEach((item) => {
    const key = item.productId || item.productName
    if (!map.has(key)) {
      map.set(key, {
        key,
        productName: item.productName,
        rows: [],
        groupTotal: 0,
      })
    }
    const group = map.get(key)!
    group.rows.push(item)
    group.groupTotal += getItemAmount(item)
  })
  return Array.from(map.values())
}

export default function OrderDetailPage() {
  const router = useRouter()
  const orderId = useRouteId('id')
  // 生产设置 → 特殊选项：专属水洗唛类别（未加载/读取失败 ⇒ 回落内置口径）
  const { groups: optionCatalog } = useOptionCatalog()
  const washLabelOptionGroups = useMemo(
    () => washLabelOptionGroupsFromCatalog(optionCatalog),
    [optionCatalog],
  )

  const [order, setOrder] = useState<Order | null>(null)
  // 旧系统订单号（迁移单，issue #9761）：只读投影，类型留在本页，避免抬高冻结的 types/index.ts
  const externalOrderNo = (order as (Order & { externalOrderNo?: string }) | null)?.externalOrderNo
  const [loading, setLoading] = useState(true)
  /**
   * 订单本体读失败（issue #8057，「四态契约」③）：修前 `catch` 只 `toastRequestError`，
   * `order` 留在 `null` ⇒ 页面印「订单不存在或已被删除」——把**没读到**说成**这张单没了**。
   */
  const [loadError, setLoadError] = useState(false)
  /**
   * 发货读面（issue #5651 收口）：`null` = 还没取到 / 取失败 —— 销售单据此显式标「未取到」，
   * **不**退回「未发货」的无标记形态。
   */
  const [shipments, setShipments] = useState<OrderShipmentRead | null>(null)
  /**
   * 发货明细读失败（issue #6691）：`shipments === null` 本身**分不出**「还没取到」与「没取到」
   * ⇒ 单独一个失败标记，屏上给「读不到 + 重试」的出口（改前只有 `console.error`，
   * 商家在页面上看不出「销售单数量列印的是订单数量而不是实发」是故障）。
   */
  const [shipmentsReadError, setShipmentsReadError] = useState(false)
  const [closeModalOpen, setCloseModalOpen] = useState(false)
  const [closeSubmitting, setCloseSubmitting] = useState(false)
  // 订单关闭（issue #10182，原作废）：仅管理员（服务端能力位 voidOrder）可见/可用
  const [voidModalOpen, setVoidModalOpen] = useState(false)
  const [voidSubmitting, setVoidSubmitting] = useState(false)
  const canVoidOrder = useAuthStore((s) => s.user?.capabilities?.voidOrder) === true

  // 加工单（ProcessingOrderBlock 经 onStatusChange 上报；issue #3889 发货入口守卫用）
  const [processingOrder, setProcessingOrder] = useState<ProcessingOrder | null>(null)

  /**
   * 工序清单（issue #6901 / #7274）：**屏幕**加工单块（`ProcessingOrderBlock`）要印
   * 「这一单要做哪几道工序」—— 由本页加载后向下传（组件自己不取数）。纸面 `ProcessingDoc`
   * 自 issue #7274 起**不印**工序 ⇒ 不再向下传。
   *
   * 取不到 / 空 ⇒ `[]` ⇒ 屏幕块**不出现**工序清单（缺值不渲染，不印空表）。
   * 🔴 issue #8066（收口扫描器判据①「读失败被吞」）：**失败不得被吞成「没有工序」** —— 改前 catch 里
   * `setOrderOperations([])` ⇒ 屏幕块看起来像「这单还没派工序」，而真相是没读到。修后：置显式失败态
   * （**不清空**已有读数）+ 常驻失败锚 + 只重发这一条读面的重试出口。
   */
  const [orderOperations, setOrderOperations] = useState<ProductionPosition[]>([])
  const [orderOperationsReadError, setOrderOperationsReadError] = useState(false)
  /** 报工流水（含裁剪分配/实际批次审计，issue #10385）—— 与工序清单同一轮读面取回 */
  const [orderWorkLogs, setOrderWorkLogs] = useState<ProductionWorkLog[]>([])

  const { has: hasPermission } = usePermission()
  /**
   * 本页**页面码** = `order:detail`（issue #7276）。
   *
   * 病：改前详情读面挂 `order:list` ⇒ 岗位权限页里「订单详情」那个勾选项**勾了不生效**
   * （用户现场：「虽然页面上提示我没权限操作，但是我仍然能访问，RBAC权限没控制住？」）。
   * 修：服务端两个读面收码到 `order:detail`，前端同批加**页内拒绝态** —— 无本码时
   * 直接渲染 `AccessDenied`，且**一个读请求都不发**（不是先请求再看 403）。
   * ⚠️ 这只是体验层：真正的关口是 admin-api 的 `@RequirePermission("order:detail")` 403
   * （前端 `has()` 可被绕过，服务端不可）。
   */
  const canViewOrderDetail = hasPermission('order:detail')
  /**
   * 加工单块（`ProcessingOrderBlock`）的读面码 = `production:view`
   * （`ProcessingOrderController.GET /{id}`）。无本码 ⇒ **不请求、不渲染**：改前它无条件请求，
   * 于是客服/销售/财务（持 `order:detail`、**不持** `production:view`）一进详情页就吃一条
   * 403 「没有权限执行此操作」—— 而同一屏的订单数据却照常渲染，正是用户截图里那句
   * 「提示没权限，但仍然能访问」。**无权限的面不发请求**才是干净形态。
   */
  const canViewProcessingOrder = hasPermission('production:view')

  // 确认付款 / 确认收货 / 编辑物流
  const [confirmPaymentOpen, setConfirmPaymentOpen] = useState(false)
  const [paymentSubmitting, setPaymentSubmitting] = useState(false)
  const [confirmPaymentMethod, setConfirmPaymentMethod] = useState('')
  const [confirmPaymentMethodRemark, setConfirmPaymentMethodRemark] = useState('')
  const paymentMethodHistory = useOrderPaymentMethodOptions()
  const [confirmReceiveOpen, setConfirmReceiveOpen] = useState(false)
  const [receiveSubmitting, setReceiveSubmitting] = useState(false)
  const [showEditLogistics, setShowEditLogistics] = useState(false)

  // 退款
  const [refundModalOpen, setRefundModalOpen] = useState(false)
  // issue #10027：退款被审批闸门拦下时就地发起申请（ref = 订单号，与后端同码）
  const [approvalDraft, setApprovalDraft] = useState<ApprovalDraft | null>(null)
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [refundSubmitting, setRefundSubmitting] = useState(false)

  /**
   * 本次打印的目标（issue #4965）：本页**同时挂着两份纸质单据**（发货单 `ShipmentDoc` +
   * 报价单 `QuotationDoc`），它们的 `visibility: visible` 打印防御是**同特异性**的兄弟规则
   * ⇒ 后渲染者胜，会把先渲染那份重新藏掉（CI `Demo path specs` 实测红）。故由页面统一置位：
   * 点哪个按钮就只让那份单据显形（另一份的 `visibility` 防御不生效）。
   */
  // 🔴 打印**只能**走这一个入口（issue #5914）：`window.print()` 已收敛进 `usePrintDoc()`
  // 的 effect —— 在 target 提交进 DOM **之后**才开印（同 tick 调 print = 首次打印空白纸）。
  const { printTarget, previewTarget, requestPrint, openPreview, selectPreview, closePreview } = usePrintDoc()

  /**
   * 销售单**纸型选择**（issue #9868）：默认取介质矩阵登记的销售单介质（针式连续纸 241×140），
   * 预览层里可切到 A4；**切换后即成为新的默认**（本机记住，下次打开沿用；读不到/坏值回落默认）。
   *
   * 🔴 本状态是销售单纸型的**唯一来源**：同时喂给 ① 预览纸框 + 单据标签读数 ② 预览里的 `SalesDoc`
   * ③ 页级打印实例的 `SalesDoc`（`@page` 纸型）④ 打印流水 `mediaId` —— 少喂一处就会「预览是 A4、
   * 出纸是 241×140」（或反过来）而没有任何东西报错。
   */
  const [salesMedia, setSalesMedia] = useState<PrintMediaId>(() =>
    readSalesPrintMedia(PRINT_TARGET_SPECS.sales.media)
  )
  // issue #11086：加工类型销售单按报价单版式、**只保留针式一版**（A4 场景直接打报价单）；
  // 布料单销售单保持原有纸型选择（针式 / A4）与版式，完全不动。
  const fabricOrder = isFabricOrder(order?.items)
  const salesMediaOptions = fabricOrder
    ? SALES_PRINT_MEDIA_CHOICES
    : SALES_PRINT_MEDIA_CHOICES.filter((choice) => choice.media !== 'a4')
  /** 加工类型销售单一律连续纸（不受本机记住的销售单 A4 偏好影响） */
  const effectiveSalesMedia: PrintMediaId = fabricOrder ? salesMedia : PRINT_TARGET_SPECS.sales.media
  const selectSalesMedia = useCallback((media: PrintMediaId) => {
    if (!SALES_PRINT_MEDIA_CHOICES.some((choice) => choice.media === media)) return
    setSalesMedia(media)
    saveSalesPrintMedia(media)
  }, [])
  /** 某个打印目标当前的介质（销售单跟用户选择走；加工类型固定连续纸；其余 target 取介质矩阵登记值） */
  const printMediaOf = useCallback(
    (target: PrintTarget): PrintMediaId =>
      target === 'sales' ? effectiveSalesMedia : PRINT_TARGET_SPECS[target].media,
    [effectiveSalesMedia]
  )

  /**
   * 本页可打印的单据（issue #7902）—— **顺序 = 出纸顺序**，也是联合打印面板里的排序：
   * 报价单（客户先确认）→ 销售单（随货）→ 加工单/面料单（下车间）→ 水洗唛（缝到帘上）。
   *
   * 🔴 **派单成功后才有后两张**（用户 2026-10-27 逐字「当订单成功派单后…也能打印加工单的水洗唛，
   * 加工单/面料单」）：`processingOrder` 就是派单的产物 —— 没有它 ⇒ 这两个标签**不出现**
   * （而不是出现后点开是白纸 / 403）。面料单（`order_kind='outbound'`）**没有水洗唛**（#7891 裁定）。
   */
  const printDocs = useMemo<PrintTarget[]>(() => {
    const docs: PrintTarget[] = ['quotation', 'sales']
    if (processingOrder) {
      docs.push('processing')
      if (orderKindOf(processingOrder) !== 'outbound') docs.push('labels')
    }
    return docs
  }, [processingOrder])

  /** 作业单两型（纸面名：成品帘 ⇒「加工单」、面料单 ⇒「面料单」，issue #7891） */
  const workDocKind = processingOrder ? orderKindOf(processingOrder) : null

  /** 联合打印状态机（issue #7902）：勾选 → 逐张引导；开印仍走 `usePrintDoc` 唯一入口 */
  const batch = usePrintBatch(printDocs)

  /** 远程打印站列表（已配对；issue #9871）—— 无权限 / 读不到 ⇒ 当作没有远程打印站 */
  const printStations = usePrintStations(hasPermission('system:manage'))
  /** 本机打印机（终端本机服务自动发现；issue #10157）—— 不需要配对，终端没开 ⇒ 空 */
  const localPrint = useLocalPrinters(Boolean(previewTarget))
  /** 本机终端所属打印站 + 它的站点级默认出纸（issue #10665）；没有配对/没开终端 ⇒ 空，不打扰 */
  const localStation = useLocalPrintStation(Boolean(previewTarget))
  const [stationDefaults, setStationDefaults] = useState<StationPrintDefault[]>([])
  useEffect(() => {
    if (!previewTarget || !localStation) {
      setStationDefaults([])
      return
    }
    let alive = true
    printStationApi
      .teamDefaults(localStation.stationId)
      .then((res) => {
        if (alive) setStationDefaults(res.data?.data ?? [])
      })
      .catch(() => {
        if (alive) setStationDefaults([])
      })
    return () => {
      alive = false
    }
  }, [previewTarget, localStation])
  /**
   * 当前要打印的那一张（联合打印中 = 当前这一张，否则 = 预览中的单据）。
   * 出纸位置：单张与联合打印都按「单据 + 纸型」各自记（issue #10157 / #10291），
   * 联合打印每张从各自绑定的打印机出纸；没绑定过的单据才回落「上一次默认」。
   */
  const stationTarget = batch.stage === 'running' ? batch.current : previewTarget
  const stationMedia = stationTarget ? printMediaOf(stationTarget) : 'a4'
  const [printDest, setPrintDest] = useState<PrintDestination>({ kind: 'system' })

  // 换单据 / 换纸型 / 本机或远程打印机列表回来 ⇒ 按记忆（或首次默认）解析这一张该打到哪里
  useEffect(() => {
    if (!stationTarget) {
      setPrintDest({ kind: 'system' })
      return
    }
    const stored = readStoredDestination(stationTarget, stationMedia)
    const stationDefault = stored ? null : findStationDefaultPrinter(stationDefaults, stationTarget, stationMedia)
    const { dest } = resolvePrintDestination(
      stored,
      printStations.stations,
      localPrint.printers,
      stationDefault,
    )
    setPrintDest(dest)
  }, [stationTarget, stationMedia, printStations.stations, localPrint.printers, stationDefaults])

  const changePrintDest = useCallback(
    (dest: PrintDestination) => {
      if (!stationTarget) return
      setPrintDest(dest)
      savePrintDestination(stationTarget, stationMedia, dest)
      // 用户这次选的 = 该单据+纸型的绑定；同时更新全局上一次默认（只作未绑定单据的回落）
      saveLastPrintDestination(dest)
    },
    [stationTarget, stationMedia],
  )

  /**
   * 洗水唛的纸面行清单（issue #7902：从「加工单生产明细」页搬到本页，**同一份**映射
   * `toWashLabelInputs` —— 换入口不换字段口径）。系统打印（`TaskCardPrint`）与
   * 蓝牙直连（`DirectLabelPrint`）读的也是**同一份**数据（issue #6656 的教训）。
   *
   * 缺数据（未派单 / 部位还没生成）⇒ 空数组 ⇒ 不出假纸；水洗唛标签本身也不会出现（见 `printDocs`）。
   */
  const loginCompanyName = useCompanyName()
  // 打开打印预览时才读抬头列表；默认选默认抬头，切换只影响本次打印（关层重置）
  const docHeaders = useDocHeaders(Boolean(previewTarget))
  const activeDocHeader = docHeaders.active
  // 水洗唛抬头（#11017）：选项 = 客户定制 title（默认）+ 公司单据抬头；选中哪个就按哪个出纸
  const washLabelTitle = order?.washLabelTitle?.trim() ?? ''
  const washLabelChoices = washLabelHeaderOptions(docHeaders.headers, washLabelTitle)
  const [washLabelHeaderId, setWashLabelHeaderId] = useState<number | null>(null)
  useEffect(() => {
    // 关层 = 回到默认选择（客户定制 title / 默认单据抬头）
    if (!previewTarget) setWashLabelHeaderId(null)
  }, [previewTarget])
  const washLabelSelectedId =
    washLabelHeaderId != null && washLabelChoices.some((choice) => choice.id === washLabelHeaderId)
      ? washLabelHeaderId
      : defaultWashLabelHeaderId(docHeaders.headers, washLabelTitle)
  const washLabelUseCustomerTitle =
    washLabelTitle !== '' && washLabelSelectedId === CUSTOMER_TITLE_HEADER_ID
  const washLabelHeader = washLabelUseCustomerTitle
    ? null
    : pickDocHeader(docHeaders.headers, washLabelSelectedId)
  const companyName = washLabelUseCustomerTitle
    ? washLabelTitle
    : washLabelHeader?.companyName?.trim() || loginCompanyName
  const washLabels = useMemo(
    () =>
      toWashLabelInputs({
        companyName,
        processingOrderNo: processingOrder?.processingOrderNo,
        customerName: processingOrder?.customerName ?? order?.customerName,
        positions: orderOperations,
        items: processingOrder?.items,
        // issue #10437：存量加工单快照没有 productCode，按 itemId 从订单明细 skuCode 补商品货号
        orderItems: order?.items,
        optionGroups: washLabelOptionGroups,
      }),
    [companyName, processingOrder, order?.customerName, order?.items, orderOperations, washLabelOptionGroups],
  )

  /**
   * 打印流水：**每次真的开印**写一条（fire-and-forget，失败不阻断打印），随后重读本单流水。
   * 🔴 只记「已发起」与「失败」两态 —— 浏览器确认不了物理出纸，这里不假装能确认。
   */
  const [printLogNonce, setPrintLogNonce] = useState(0)
  const recordPrintLogs = useCallback(
    (targets: PrintTarget[], channel: 'browser' | 'ble' = 'browser') => {
      if (!order?.id || targets.length === 0) return
      const docs = targets.map((target) => ({
        docType: target,
        docTitle: printTargetTitle(target, processingOrder ? orderKindOf(processingOrder) : null),
        mediaId: target === 'sales' ? effectiveSalesMedia : PRINT_TARGET_SPECS[target].media,
        // 水洗唛一部位一张 ⇒ 张数按纸面行清单数（不是 1）；其余单据一次一份
        sheets: target === 'labels' ? Math.max(1, washLabels.length) : 1,
        channel,
        processingOrderId: processingOrder?.id,
      }))
      orderApi
        .recordPrintLogs(order.id, { batchId: batch.batchId ?? undefined, docs })
        .then(() => setPrintLogNonce((n) => n + 1))
        .catch(() => {
          // 留痕是旁路：失败不得阻断打印（同既有打印计数纪律）
        })
    },
    [order?.id, processingOrder, batch.batchId, washLabels.length, effectiveSalesMedia],
  )

  // 打印在途单飞（issue #10419）：ref 同步置位，state 只用于按钮反馈
  const printInFlight = useRef(false)
  const [printing, setPrinting] = useState(false)

  /**
   * 纸面自检 / 打印目标：**页面上同时挂着四份纸**（报价单 / 销售单 / 加工单 / 水洗唛），
   * 由 `printTarget` 决定这次只让哪一份上纸（issue #4965 的同页多单据纪律）。
   *
   * 🔴 销售单自 issue #10567 起和其它单据走**同一条** `requestPrint`（`window.print()`）通道
   * —— 不再有 PDF 新标签页那一层。
   */

  /**
   * 打印动作**单飞**（issue #10419）—— 在途期间不再发起第二份。
   *
   * 0.114 现场实证：本机打印一份水洗唛要 30s+，按钮当时没有任何在途反馈 ⇒ 用户连点 7 下 ⇒
   * 终端把 7 份请求排队依次出纸，纸卷被连续打光。这里用同步 ref 卡住**所有**入口
   * （单张「打印」/ 联合打印自动开印 / 「打印这一张」重试），并发的那一次直接返回 false
   * （不推进联合打印；在途那次的回调仍会正常推进）。
   */
  const printDoc = async (target: PrintTarget): Promise<boolean> => {
    if (printInFlight.current) return false
    printInFlight.current = true
    setPrinting(true)
    try {
      const media = printMediaOf(target)
      // 本次打印的抬头 id（#11017）：水洗唛选了客户定制 title ⇒ 不传（打印页按客户定制 title 出纸）
      const docHeaderId =
        target === 'labels'
          ? washLabelUseCustomerTitle
            ? null
            : washLabelHeader?.id ?? null
          : docHeaders.selectedId
      const stored = readStoredDestination(target, media)
      let stations = printStations.stations
      if (stations === null) {
        // 列表还没回来：等它（别把「还没读」误判成「没有打印站」而改走系统对话框）
        stations = await printStations.ensureStations()
      }
      // 本机打印服务可能刚被打开（预览打开时探测为空）⇒ 为空时再探一次
      const localPrinters =
        localPrint.printers.length > 0 ? localPrint.printers : await localPrint.ensurePrinters()
      // 站点默认必须在这次真正开印前现取：预览刚打开时异步读取还没回来，不能拿空数组先落记忆
      // （否则 fallback 会被写进浏览器记忆，之后永远盖过站点默认）。终端没开 / 未配对 ⇒ 站点默认不适用，
      // 继续走原有本机默认 / 系统打印与既有记忆口径。
      let stationDefault = null
      let destinationKnown = stored !== null
      if (!stored) {
        let station = localStation
        try {
          const fresh = await fetchLocalPrintStation()
          if (fresh) station = fresh
        } catch {
          // 探测失败：保留 hook 已拿到的站，下面再尝试读默认
        }
        if (station) {
          try {
            const defaults = await printStationApi.teamDefaults(station.stationId)
            stationDefault = findStationDefaultPrinter(defaults.data?.data ?? [], target, media)
            destinationKnown = true
          } catch {
            // 站点默认读不到时不要把这个临时 fallback 写死进浏览器记忆
            destinationKnown = false
          }
        } else {
          destinationKnown = true
        }
      }
      const { dest, fallback } = resolvePrintDestination(stored, stations, localPrinters, stationDefault)
      // 「上次打印的配置」= 这次真正用的出纸位置（首次默认 / 回退后也记下，下次直接沿用）；
      // 仅当本次解析是完整的时候才写，避免加载中/读取失败把错误回落固化。
      if (destinationKnown) {
        savePrintDestination(target, media, dest)
        // 全局上一次默认：只有真能静默出纸的目标才记（回退到系统对话框不覆盖掉可用的默认打印机）
        if (dest.kind !== 'system') saveLastPrintDestination(dest)
      }
      if (dest.kind === 'local') {
        if (!order) return false
        if (fallback) toast.info(`上次选的打印机不可用，已改用本机 ${dest.printerName}`)
        try {
          const page = await printStationApi.createLocalPage({
            printerName: dest.printerName,
            docTarget: target,
            orderId: order.id,
            mediaId: media,
            ...(docHeaderId != null ? { docHeaderId } : {}),
          })
          const url = page.data?.data?.url
          if (!url) {
            toast.error('生成本机打印页失败，请重试')
            return false
          }
          const result = await sendLocalPrint(url, dest.printerName)
          if (result.ok) {
            // issue #10368：本机打印也是「真的开印」⇒ 必须写订单打印流水（否则列表一直显示未打印）
            recordPrintLogs([target])
            toast.success(`已发送到本机打印机：${dest.printerName}`)
            return true
          }
          // issue #10419：终端正忙（已有一份在打）不是「本机服务不可用」—— 只提示稍候，
          // 不要回退到系统打印对话框（那会变成第二份打印）。
          if (result.busy) {
            toast.info(result.error || '打印机正在打印，请稍候')
            return false
          }
          toast.warning(`${result.error}，已改用系统打印`)
        } catch (error) {
          toast.error(extractApiErrorMessage(error, '生成本机打印页失败'))
          return false
        }
        // 本机服务不可用 ⇒ 落到下面的系统打印链路（不卡住）
      } else if (dest.kind === 'station') {
        if (!order) return false
        if (fallback) {
          toast.info(
            `上次选的打印机不可用，已改用「${dest.stationName ?? '打印站'}」的 ${dest.printerName}`,
          )
        }
        try {
          const res = await printStationApi.createJob({
            stationId: dest.stationId,
            printerName: dest.printerName,
            docTarget: target,
            orderId: order.id,
            mediaId: media,
            ...(docHeaderId != null ? { docHeaderId } : {}),
          })
          const job = res.data?.data
          if (job?.status === 'dispatched') {
            // issue #10368：打印站下发成功同样记一条订单打印流水
            recordPrintLogs([target])
            toast.success(
              `已发送到「${dest.stationName ?? '打印站'}」的 ${dest.printerName}，请到那台打印机取纸`,
            )
            return true
          }
          toast.error(job?.errorMessage || '打印任务未下发')
          return false
        } catch (error) {
          toast.error(extractApiErrorMessage(error, '发送到打印站失败'))
          return false
        }
      }
      if (fallback) toast.info('上次选的打印机不可用，已改用系统打印')
      recordPrintLogs([target])
      // 等 window.print() 真正调用后才算这一张出完（联合打印自动连打靠它按顺序排下一张）
      await requestPrint(target)
      return true
    } finally {
      printInFlight.current = false
      setPrinting(false)
    }
  }

  /**
   * 发货明细读面（issue #5651 收口）：销售单数量列要印**实发**（真值 owner = `order_shipment_items`）。
   * 🔴 取不到 ⇒ `null`（**不是** `{shipments: []}`）：纸面会显式标「发货明细未取到」，
   * 绝不把读面故障显示成「未发货」（用缺数据冒充业务状态）。
   *
   * 抽成独立回调是为了给**重试出口**（issue #6691）：`shipments === null` 时页面说不清
   * 是「还在取」还是「没取到」，重试按钮要能**只**重发这一条读面。
   */
  const loadShipments = useCallback(async () => {
    if (!orderId) return
    setShipmentsReadError(false)
    try {
      const shipmentsRes = await orderApi.getOrderShipments(orderId)
      setShipments(shipmentsRes.data?.data ?? null)
    } catch (e) {
      // 拦截器已 toast（issue #6691）：此处只标**失败态**并保留 `null`（=「没取到」的语义）
      console.error('加载发货明细失败:', e)
      setShipmentsReadError(true)
    }
  }, [orderId])

  /**
   * 工序清单（issue #6901）：与订单详情**同一轮**加载（拿到订单后立即取，见 `loadOrder`）。
   * 端点 = 既有读面 `GET /api/admin/production/orders/{id}/operations`（权限码 `order:list`，
   * 与同页其它读面同码）；**不新造端点**。
   *
   * 🔴 失败隔离：读不到 ⇒ 空清单（**屏幕**块不出现工序清单，不编工序、不猜状态），
   * 且**不打扰商家** —— 它只影响屏幕加工单块的一块内容，与「订单详情读失败」不是一回事。
   */
  const loadOperations = useCallback(async () => {
    if (!orderId) return
    setOrderOperationsReadError(false)
    try {
      const res = await productionApi.getOrderOperations(orderId)
      const data = res.data?.data as ProductionOperationsWithWorkLogs | undefined
      setOrderOperations(data?.positions ?? [])
      setOrderWorkLogs(data?.work_logs ?? [])
    } catch (e) {
      // issue #8066：读失败**不许**清空成「没有工序」（那是业务结论）—— 保留已有读数，只标失败态
      console.error('加载工序清单失败:', e)
      setOrderOperationsReadError(true)
    }
  }, [orderId])

  // 加载订单
  const loadOrder = useCallback(async () => {
    if (!orderId) return
    setLoading(true)
    setLoadError(false)
    try {
      const res = await orderApi.getOrder(orderId)
      const data = res.data?.data
      if (data) setOrder(data)
      // 发货明细与工序清单**互不依赖**（一条失败不拖另一条），与订单详情同一轮取完
      await Promise.all([loadShipments(), loadOperations()])
    } catch (e) {
      console.error('加载订单失败:', e)
      setLoadError(true)
      toastRequestError(e, '加载订单详情失败')
    } finally {
      setLoading(false)
    }
  }, [orderId, loadShipments, loadOperations])

  useEffect(() => {
    // issue #7276：无 `order:detail` ⇒ **一个读请求都不发**（不是先打再吃 403）
    if (!canViewOrderDetail) {
      setLoading(false)
      return
    }
    loadOrder()
  }, [loadOrder, canViewOrderDetail])

  /**
   * 联合打印步进 ⇒ 预览跟着走（issue #7902）：纸框里显示的永远是**这一张**要出的纸，
   * 否则「看的是销售单、打的是水洗唛」——那正是纸面自检层要消掉的错打形态。
   */
  const batchCurrent = batch.current
  useEffect(() => {
    if (batchCurrent) selectPreview(batchCurrent)
  }, [batchCurrent, selectPreview])

  /**
   * 联合打印自动连续出纸（issue #10239）：点「开始联合打印」后按顺序把勾选的单据**全部出完**；
   * 每张按该单据自己的出纸位置绑定出纸（issue #10291）；成功一张即自动进入下一张，不再手点「下一张」。
   * 某张失败 ⇒ `markFired` 不调用，停在当张的「打印这一张」可重试（不自动跳过）。
   */
  const autoPrintTarget = batch.stage === 'running' && !batch.fired ? batch.current : null
  useEffect(() => {
    if (!autoPrintTarget) return
    let cancelled = false
    // 打印站通道是异步下发：成功才算「已出纸」（失败时主按钮留在「打印这一张」，可重试）
    void printDoc(autoPrintTarget).then((ok) => {
      if (ok && !cancelled) {
        batch.markFired()
        batch.next()
      }
    })
    return () => {
      cancelled = true
    }
    // printDoc 每次渲染都是新引用（依赖它 ⇒ 每次渲染重复开印）；只跟「该开印的那一张」走
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrintTarget])

  // 关闭订单
  const handleConfirmClose = async (reason: string) => {
    if (!order) return
    setCloseSubmitting(true)
    try {
      await orderApi.closeOrder(order.id, { reason })
      toast.success('订单已关闭')
      setCloseModalOpen(false)
      loadOrder()
    } catch (e) {
      toastRequestError(e, '关闭订单失败')
    } finally {
      setCloseSubmitting(false)
    }
  }

  // 订单关闭（issue #10182，原作废）：取消订单并标记加工单/计件工资等衍生数据（只标记不删除）
  const handleConfirmVoid = async (reason: string) => {
    if (!order) return
    setVoidSubmitting(true)
    try {
      await orderApi.voidOrder(order.id, { reason })
      toast.success('订单已关闭')
      setVoidModalOpen(false)
      loadOrder()
    } catch (e) {
      toastRequestError(e, '关闭订单失败')
    } finally {
      setVoidSubmitting(false)
    }
  }

  // 确认付款
  const handleConfirmPayment = async () => {
    if (!order) return
    setPaymentSubmitting(true)
    try {
      await orderApi.confirmPayment(order.id, {
        paymentMethod: confirmPaymentMethod,
        paymentMethodRemark: paymentMethodNeedsRemark(confirmPaymentMethod)
          ? confirmPaymentMethodRemark.trim()
          : '',
      })
      toast.success('已确认收款')
      setConfirmPaymentOpen(false)
      loadOrder()
    } catch (e) {
      toastRequestError(e, '确认付款失败')
    } finally {
      setPaymentSubmitting(false)
    }
  }

  // 确认收货
  const handleConfirmReceive = async () => {
    if (!order) return
    setReceiveSubmitting(true)
    try {
      await orderApi.updateOrderStatus(order.id, { status: 'completed' })
      toast.success('已确认收货')
      setConfirmReceiveOpen(false)
      loadOrder()
    } catch (e) {
      toastRequestError(e, '确认收货失败')
    } finally {
      setReceiveSubmitting(false)
    }
  }

  // 提交物流信息更新
  const handleSubmitLogistics = async (data: LogisticsFormData) => {
    if (!order) return
    try {
      await orderApi.updateLogistics(order.id, data)
      toast.success('物流信息已更新')
      setShowEditLogistics(false)
      loadOrder()
    } catch (err) {
      toastRequestError(err, '更新物流信息失败')
      throw err // 抛出以阻止 LogisticsForm 自动关闭
    }
  }

  // 提交退款（后端 PUT /api/admin/orders/{id}/refund，退款不改变订单状态）
  const handleConfirmRefund = async (data: { refundAmount: number; refundReason: string }) => {
    if (!order) return
    setRefundSubmitting(true)
    try {
      await orderApi.refundOrder(order.id, data)
      toast.success('退款成功')
      setRefundModalOpen(false)
      loadOrder()
    } catch (e) {
      console.error(e)
      // issue #10027：没有管理员审批 ⇒ 服务端 409「退款需要企业管理员审批」⇒ 就地发起申请
      if (approvalRequiredFromMessage(extractApiErrorMessage(e, ''))) {
        setApprovalDraft(refundDraft({ orderNo: order.orderNo, amount: data.refundAmount ?? null }))
        setApprovalOpen(true)
      }
      toastRequestError(e, '退款失败')
    } finally {
      setRefundSubmitting(false)
    }
  }

  const productGroups = useMemo(() => groupItems(order?.items), [order?.items])

  /**
   * 编辑物流是**收货信息**的局部操作（issue #8838）：可见条件与改前同一口径（只有已发货可改），
   * 位置从顶部整体操作区挪到「收货信息」标题旁 —— 局部操作贴对应信息。
   */
  const canEditLogistics = normalizeOrderStatus(order?.status as string) === 'shipped'

  // issue #7276：无页面码 ⇒ **直接拒绝态**（服务端同码 403 是第二道；这条只是让商家一眼看懂）
  if (!canViewOrderDetail) {
    return <AccessDenied />
  }

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <Loading size="lg" text="加载订单详情..." />
      </div>
    )
  }

  if (!order) {
    // 失败 ≠ 不存在（issue #8057）：没读到时不许印「订单不存在或已被删除」这句事实性断言。
    if (loadError) {
      return (
        <div className="p-6 space-y-4">
          <ListLoadError
            testId="order-detail-load-error"
            message="订单详情加载失败 —— 不是「订单不存在」，是没读到。请检查网络后重试。"
            onRetry={() => void loadOrder()}
            retrying={loading}
          />
          <Button onClick={() => router.push('/orders')}>返回订单管理</Button>
        </div>
      )
    }
    return (
      <div className="p-6 text-center py-12">
        <p className="text-neutral-600 mb-4">订单不存在或已被删除</p>
        <Button onClick={() => router.push('/orders')}>返回订单管理</Button>
      </div>
    )
  }

  return (
    <div className="p-6">
      {/* 导航路径由壳层 Header 面包屑承载（issue #10563 F13：页内不再重复第二套面包屑，
          原先「首页 > 订单/商品 > 销售订单 > 订单详情」与 Header 同屏出现两条 trail）。 */}

      {/* 页面标题统一走 PageHeader 原语（issue #7065 迁移；本页不再手写 h1）。
          🔴 打印入口**不在**标题行：它属于整体操作，落在下方「订单操作」区卡头 ——
          与订单状态无关（issue #7544），任何状态都能补打。 */}
      <PageHeader title="订单详情" className="mb-5" />

      {/* 发货明细读失败（issue #6691）：与「还没取到」分开说 —— 这一块读不到时，
          销售单的数量列印的是**订单数量**（不是实发），必须让商家知道 + 给重试出口。 */}
      {shipmentsReadError && (
        <div
          data-testid="order-shipments-read-error"
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800"
        >
          <span>发货明细读取失败 —— 单据数量列会按订单数量打印（不是实发口径），请稍后重试</span>
          <Button variant="secondary" size="sm" data-testid="order-shipments-retry" onClick={() => void loadShipments()}>
            重试
          </Button>
        </div>
      )}

      {/* ===== 可操作区域（issue #8838）=====
          整体操作（打印 / 确认付款 / 发货 / 确认收货 / 退款 / 修改订单 / 关闭订单）集中在
          页面顶部的这一区；2026-11-09 用户追加口径：加急 / 到货日也从基础信息**上收到本区**，
          与整体操作合并为同一个模块。打印入口在本区卡头、不在任何状态分支里（issue #7544）。 */}
      <OperationSection
        order={order}
        processingOrder={processingOrder}
        canVoidOrder={canVoidOrder}
        onVoid={() => setVoidModalOpen(true)}
        onClose={() => setCloseModalOpen(true)}
        onEditContent={() => router.push(`/orders/${order.id}/edit`)}
        onShip={() => router.push(`/orders/${order.id}/ship`)}
        onConfirmPayment={() => {
          const payment = order as Order & OrderPaymentMethodFields
          setConfirmPaymentMethod(payment.paymentMethod ?? '')
          setConfirmPaymentMethodRemark(payment.paymentMethodRemark ?? '')
          setConfirmPaymentOpen(true)
        }}
        onConfirmReceive={() => setConfirmReceiveOpen(true)}
        onRefund={() => setRefundModalOpen(true)}
        onPrint={() => openPreview(DEFAULT_ORDER_PRINT_DOC)}
        onUrgencyChanged={loadOrder}
      />

      {/* ===== 商品信息区域（issue #8838）=====
          基础信息 / 商品明细 / 收货信息 同区展示；状态、退款、打印等**整体操作**不穿插进来，
          局部操作贴在各信息旁边（编辑物流 → 收货信息；加急/到货日已按 2026-11-09 口径上收顶部）。 */}
      <SectionCard
        title="商品信息"
        testId="order-goods-region"
      >
        <div className="space-y-6">
          {/* 基础信息（只读信息行；加急/到货日已按 2026-11-09 口径上收顶部「订单操作」区）。
              2026-11-11 用户口径（issue #8897）：时间按「年月日 时分」单行展示、不换行。 */}
          <section data-testid="order-basic-info">
            <SubSectionTitle>基础信息</SubSectionTitle>
            <div className="grid grid-cols-1 gap-y-4 gap-x-8 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <InfoRow label="订单编号" value={order.orderNo} />
              {externalOrderNo && (
                <InfoRow label="旧系统单号" value={externalOrderNo} />
              )}
              <InfoRow label="下单时间" value={<DateTimeCell value={order.createdAt} inline />} />
              <InfoRow label="支付时间" value={<DateTimeCell value={order.paidAt} inline />} />
              <InfoRow
                label="收款方式"
                value={
                  paymentMethodText(
                    (order as Order & OrderPaymentMethodFields).paymentMethod,
                    (order as Order & OrderPaymentMethodFields).paymentMethodRemark,
                  ) ?? '-'
                }
              />
              {/* issue #7078：原「支付交易号」行已**撤下** —— 系统不走在线支付渠道，没有交易号的真值源，
                  建了也是恒 "-"（#6882「屏幕面读后端未下发的字段」同类）。前端类型面的 `paymentNo`
                  一并删除（编译器成为类级守卫，防再读）。 */}
              <InfoRow label="发货时间" value={<DateTimeCell value={order.shippedAt} inline />} />
              <InfoRow label="确认收货时间" value={<DateTimeCell value={order.receivedAt} inline />} />
            </div>
          </section>

          {/* 商品明细 */}
          <section data-testid="order-product-info" className="border-t border-neutral-100 pt-6">
            <SubSectionTitle>商品明细</SubSectionTitle>
            <ProductTable groups={productGroups} />

            {/* 费用明细（issue #5843 → #8896 改版）：商品合计 + 加工费 + 其它构成 = 订单金额，
                再列优惠 / 已退款，最后实收款 —— **本页唯一**的金额面（卡头「订单实收款」与
                原横向汇总行已撤）。`goodsTotal` 取「商品合计」列之和（**同一份**行金额口径），
                加工费那一侧走共享层。 */}
            <OrderFeeBreakdown
              items={order.items ?? []}
              goodsTotal={productGroups.reduce((sum, group) => sum + group.groupTotal, 0)}
              orderTotal={order.totalAmount}
              discountAmount={order.discountAmount}
              refundAmount={order.refundAmount}
              refundAt={order.refundAt}
              actualAmount={order.actualAmount}
            />

            {/* 加工项表（加工项 | 单价 | 数量 | 金额 | 加工合计）已随 #4882 整表退场：
                加工项不再有单价/计价方式，逐项金额列即无真值可言 ⇒ 不再渲染。
                ⚠️ `order.processingItems` 本身**保留** —— 它是「含加工项」判定与发货守卫
                （下方 `hasProcessing`）的判据源，不是展示物。 */}
          </section>

          {/* 收货信息（局部操作：编辑物流） */}
          <section data-testid="order-receiving-info" className="border-t border-neutral-100 pt-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <SubSectionTitle className="mb-0">收货信息</SubSectionTitle>
              {canEditLogistics && (
                <Button variant="secondary" size="sm" onClick={() => setShowEditLogistics(true)}>
                  编辑物流
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-y-4 gap-x-8 text-sm sm:grid-cols-2">
              <InfoRow label="收货人" value={order.customerName} />
              <InfoRow label="联系电话" value={order.customerPhone} />
              <div className="sm:col-span-2">
                <InfoRow label="收货地址" value={order.customerAddress || '-'} />
              </div>
              {/* **安装小区**（issue #7856）：与收货地址**并列**（两个事实：货发窗帘店 / 帘子装进客户家）。
                  缺值 `-` —— 与相邻行同口径（这一片是「读得全」的信息面，不是纸面）。 */}
              <div className="sm:col-span-2">
                <InfoRow label="安装小区" value={order.installCommunity || '-'} />
              </div>
              {/* 物流/快递（issue #10891）：物流类型与物流公司合并为一行，取值 = 新增订单页
                  「常用物流/快递」的同一份数据（订单承运商 `logisticsCompany`），不另拼类型前缀。
                  缺值印 `-`（本页既有 `InfoRow` 纪律），**不臆造「快递」**。 */}
              <InfoRow label="物流/快递" value={order.logisticsCompany?.trim() || '-'} />
            </div>
          </section>
        </div>
      </SectionCard>

      {/* ===== 作业单区域（issue #8838）=====
          「作业单」标题归区域卡头（块内不再重复同名 h3）；局部操作（去生产明细 /
          去批量派单）留在块内，贴着作业单信息。 */}
      {canViewProcessingOrder && (
        <SectionCard title="作业单" testId="order-work-order-region">
          {/* 工序清单读失败（issue #8066）：屏幕加工单块的工序来自它 —— 读不到时那块是零工序，
              所以**必须**说出来（不许画成「这单没有工序」），并给只重发这一条读面的重试出口。 */}
          {orderOperationsReadError && (
            <ListLoadError
              testId="order-operations-read-error"
              message="工序清单读取失败 —— 屏幕加工单的工序会显示不全（不是「这单没有工序」），请重新加载"
              onRetry={() => void loadOperations()}
            />
          )}
          {/* 裁剪批次变更提示（issue #10385）：只读展示报工流水的分配/实际批次差异 */}
          <BatchChangeNotice workLogs={orderWorkLogs} />
          {/* 加工单（issue #3340）：订单 producing 阶段的子进度。
              🔴 issue #7634：本块**只读** —— 派单在「批量派单」页、状态流转在生产明细页；
              订单详情不再传 isUrgent / items（不再直派、不再取批次候选）。 */}
          <ProcessingOrderBlock
            orderId={order.id}
            orderStatus={order.status}
            // issue #7079 第 5 包：要不要作业 / 要哪一型，一律取服务端读面（`work_order_kind`）——
            // 旧写法 `processingItems.length > 0` 只覆盖「含加工项」那一半，卖布单被漏掉 ⇒ 没有生成出口。
            workOrderKind={workOrderKindOf(order)}
            // issue #9772：历史迁移单（有旧系统单号）不渲染「关闭后重新下单」那条指引
            isImportedHistory={Boolean((order as { externalOrderNo?: string | null }).externalOrderNo)}
            // issue #10796：含布料行 ⇒ 无作业单时按「整卷面料单不进入生产」说明，不误报「没标售卖形态」
            isFabricOrder={Boolean(order.items?.some((it) => isFabricSaleLine(it.processingInfo)))}
            operations={orderOperations}
            onStatusChange={setProcessingOrder}
          />
        </SectionCard>
      )}

      {/* 纸质报价单（issue #4965）：屏幕上隐藏，仅打印呈现；照真实报价单 A4 制式
          （每商品行一套 + 金额汇总 + 扫码支付）。页面级挂载一份 —— 与 ShipmentDoc 同范式
          （不进 Modal、每页只挂一份，见组件文件头 6 条约束）。 */}
      <DocHeaderProvider header={activeDocHeader}>
        <QuotationDoc order={order} processingOrder={processingOrder} printTarget={printTarget} />
      </DocHeaderProvider>

      {/* 纸质加工单（A4，issue #5651）—— issue #7902 起**回到本页**（用户 2026-10-27 裁定
          「把加工单的打印按钮移除掉，最终效果是统一到销售单上打印」）：车间那张纸（成品帘 =
          加工单 / 面料单）与洗水唛一起挂在销售订单的打印层里，生产明细页不再有自己的打印入口。

          🔴 **派单成功后才有**（`processingOrder` = 派单产物）；纸面名按作业单两型（#7891）。 */}
      {processingOrder && (
        <DocHeaderProvider header={activeDocHeader}>
          <ProcessingDoc order={order} processingOrder={processingOrder} printTarget={printTarget} />
        </DocHeaderProvider>
      )}

      {/* 可打印水洗唛（issue #7902 从生产明细页搬到本页）：一个部位一张，码取自该部位自己的
          `scan_url`（token 化、可撤销）。面料单（`order_kind='outbound'`）只裁剪、**没有**水洗唛
          （issue #7891 裁定）⇒ 不挂载、打印层里也不出现。 */}
      {processingOrder && orderKindOf(processingOrder) !== 'outbound' && (
        <DocHeaderProvider header={washLabelHeader}>
          <TaskCardPrint
            processingOrderNo={processingOrder.processingOrderNo}
            customerName={processingOrder.customerName}
            positions={orderOperations}
            items={processingOrder.items}
            orderItems={order?.items}
            printTarget={printTarget}
            washLabelOptionGroups={washLabelOptionGroups}
            washLabelTitle={washLabelUseCustomerTitle ? washLabelTitle : ''}
          />
        </DocHeaderProvider>
      )}

      {/* 纸质销售单（**三联纸 241mm × 140mm**，issue #5651）：随货给客户的那张 ——
          issue #10567 起与报价单 / 加工单一样**页级挂载一份** HTML 打印实例（portal 到 body，
          屏幕上隐藏、仅打印呈现）；预览层里的 inline 实例不参与上纸。
          纸型跟用户在预览层选择的 `salesMedia` 走（241×140 默认 / 可切 A4，issue #9868）。 */}
      <DocHeaderProvider header={activeDocHeader}>
        {fabricOrder ? (
          <SalesDoc
            order={order}
            shipments={shipments}
            media={salesMedia}
            processingOrder={processingOrder}
            printTarget={printTarget}
          />
        ) : (
          <ProcessingSalesDoc
            order={order}
            processingOrder={processingOrder}
            printTarget={printTarget}
          />
        )}
      </DocHeaderProvider>

      {/* 打印前的**纸面自检层**（issue #5914）：真尺寸纸框 + 溢出/页数自检 + 「打印 / 复制截图」。
          🔴 预览实例**不传 printTarget** ⇒ 打印媒体下仍是 display:none（否则一次会出两份）。 */}
      <PrintDocPreview
        target={previewTarget}
        // 标题按**作业单两型**给名（issue #7891：成品帘 ⇒「加工单」、面料单 ⇒「面料单」）；
        // 其余单据位仍取 `PRINT_TARGET_SPECS`（那是**目标位**的名字，见 `lib/print-doc.ts`）
        title={previewTarget ? printTargetTitle(previewTarget, workDocKind) : ''}
        media={previewTarget ? printMediaOf(previewTarget) : 'a4'}
        // 纸型选择：布料单销售单保留（针式/A4）；加工类型销售单只保留针式一版（issue #11086）
        mediaOptions={previewTarget === 'sales' ? salesMediaOptions : undefined}
        onMediaChange={previewTarget === 'sales' ? selectSalesMedia : undefined}
        // 单据标签行的纸型读数跟当前选择走（销售单切 A4 后标签行也显示 210×297mm）
        mediaOf={printMediaOf}
        // 单据抬头（issue #10373）：默认选默认抬头，可切换；切换只影响本次打印。
        // 水洗唛（#11017）：选项 = 客户定制 title（默认）+ 公司抬头；其它单据仍是公司抬头列表
        headerOptions={
          previewTarget === 'labels'
            ? washLabelChoices
            : docHeaders.headers.map((header) => ({
                id: header.id,
                label: header.companyName,
                isDefault: header.isDefault,
              }))
        }
        headerValue={previewTarget === 'labels' ? washLabelSelectedId : docHeaders.selectedId}
        onHeaderChange={previewTarget === 'labels' ? setWashLabelHeaderId : docHeaders.select}
        headerError={docHeaders.error}
        headerErrorText={
          previewTarget === 'labels' && washLabelTitle !== ''
            ? '单据抬头读取失败，水洗唛按客户定制抬头打印'
            : undefined
        }
        onPrint={() => {
          if (previewTarget) void printDoc(previewTarget)
        }}
        // 在途反馈（issue #10419）：本机打印一份要几十秒，不显示「打印中」用户会以为没点到、反复点
        printing={printing}
        onClose={() => {
          // 关层 = 连带结束联合打印（否则下一次打开还在「第 2/3 张」里，商家会以为要接着打）
          batch.stop()
          closePreview()
        }}
        docs={printDocs}
        onSelect={selectPreview}
        // 打印流水（issue #7964）：视图挂在本层里、入口在表头 —— 订单明细页上不再占一块
        // （用户 2026-10-28 逐字「打印流水应该放到打印预览界面上……不要放到订单明细中」）
        logs={<PrintLogPanel orderId={order.id} refreshKey={printLogNonce} />}
        // 单据标签的显示名与标题**同源**（issue #7891）：作业单两型下同一个「processing」目标
        // 会叫「加工单」（成品帘）或「面料单」（只裁剪的面料单），标签行不许另说一套名字。
        titleOf={(target) => printTargetTitle(target, workDocKind)}
        // 联合打印（issue #7902）：勾选 → 逐张引导；开印仍走 `usePrintDoc` 唯一入口
        batch={batch}
        // 张数只报**数**（issue #7941）：水洗唛 = 部位数，其它纸 = 1；面板自己汇总「N 份 · M 张纸」
        sheetsOf={(target) => (target === 'labels' ? Math.max(1, washLabels.length) : 1)}
        onBatchPrintCurrent={() => {
          if (!batch.current) return
          // 失败重试：仍按该单据自己的出纸位置绑定；成功即自动推进到下一张
          void printDoc(batch.current).then((ok) => {
            if (ok) {
              batch.markFired()
              batch.next()
            }
          })
        }}
        // 洗水唛除了系统打印还有第二条通道（免驱动蓝牙直连，issue #6439）：入口跟着这份纸走
        actions={
          previewTarget ? (
            <>
              {/* 生意管家打印站（issue #9871）：可选增强 —— 有在线打印站时才出现；
                  权限面 = 打印站管理面的 system:manage（无该码不发请求，避免 403 打扰）。
                  🔴 联合打印逐张引导中**也要留着**（issue #9971）：换纸时把「当前这一张」
                  送到那台打印机的通道就在这；目标位 / 纸型跟当前这张走（销售单跟纸型选择）。 */}
              {(localPrint.printers.length > 0 ||
                (hasPermission('system:manage') &&
                  !!printStations.stations &&
                  printStations.stations.length > 0)) && (
                <PrintStationPicker
                  stations={printStations.stations ?? []}
                  localPrinters={localPrint.printers}
                  value={printDest}
                  onChange={changePrintDest}
                />
              )}
              {/* issue #10369 / #10383：本机打印服务探测失败（终端没开 / 浏览器 Local Network Access 被拒）时
                  不能只留一个「系统打印…」让用户猜；有远程打印站也不能掩盖本机打印机缺失，照常给提示。 */}
              {localPrint.printers.length === 0 && (
                <span
                  data-testid="local-print-hint"
                  className="text-xs leading-snug text-neutral-600"
                >
                  本机打印机没出现？请确认生意管家终端在运行；首次使用请在浏览器地址栏允许「访问本机网络」
                </span>
              )}
              {/* 蓝牙直连水洗唛仍在逐张引导中退场（issue #7964：不打断正在换的那张纸） */}
              {previewTarget === 'labels' && batch.stage !== 'running' && (
                <DirectLabelPrint
                  labels={washLabels}
                  onRecordPrint={() => recordPrintLogs(['labels'], 'ble')}
                />
              )}
            </>
          ) : undefined
        }
      >
        {/* `inline` = 原地渲染进真尺寸纸框（不 portal 到 body，issue #5914） */}
        <DocHeaderProvider header={previewTarget === 'labels' ? washLabelHeader : activeDocHeader}>
          {previewTarget === 'quotation' && (
            <QuotationDoc order={order} processingOrder={processingOrder} inline />
          )}
          {previewTarget === 'sales' &&
            (fabricOrder ? (
              <SalesDoc
                order={order}
                shipments={shipments}
                media={salesMedia}
                processingOrder={processingOrder}
                inline
              />
            ) : (
              <ProcessingSalesDoc
                order={order}
                processingOrder={processingOrder}
                inline
              />
            ))}
          {previewTarget === 'processing' && processingOrder && (
            <ProcessingDoc order={order} processingOrder={processingOrder} inline />
          )}
          {previewTarget === 'labels' && processingOrder && (
            <TaskCardPrint
              processingOrderNo={processingOrder.processingOrderNo}
              customerName={processingOrder.customerName}
              positions={orderOperations}
              items={processingOrder.items}
              orderItems={order?.items}
              inline
              washLabelOptionGroups={washLabelOptionGroups}
              washLabelTitle={washLabelUseCustomerTitle ? washLabelTitle : ''}
            />
          )}
        </DocHeaderProvider>
      </PrintDocPreview>

      {/* 备注信息 */}
      {order.remark && (
        <SectionCard title="备注记录">
          <div className="p-3 bg-neutral-50 rounded-lg">
            <p className="text-sm text-neutral-700 whitespace-pre-wrap">{order.remark}</p>
          </div>
        </SectionCard>
      )}

      {/* 订单关闭弹窗（issue #10182，管理员专用；原作废） */}
      <VoidOrderModal
        open={voidModalOpen}
        onClose={() => setVoidModalOpen(false)}
        onConfirm={handleConfirmVoid}
        loading={voidSubmitting}
      />

      {/* 关闭订单弹窗 */}
      <CloseOrderModal
        open={closeModalOpen}
        onClose={() => setCloseModalOpen(false)}
        onConfirm={handleConfirmClose}
        loading={closeSubmitting}
      />

      {/* 确认付款弹窗 */}
      <ConfirmModal
        open={confirmPaymentOpen}
        title="确认付款"
        message="确认已收到付款？确认后订单将进入待发货状态。"
        loading={paymentSubmitting}
        onClose={() => setConfirmPaymentOpen(false)}
        onConfirm={handleConfirmPayment}
      >
        <div className="mt-3">
          <PaymentMethodField
            idPrefix="confirm-payment"
            paymentMethod={confirmPaymentMethod}
            onPaymentMethodChange={setConfirmPaymentMethod}
            paymentMethodRemark={confirmPaymentMethodRemark}
            onPaymentMethodRemarkChange={setConfirmPaymentMethodRemark}
            historyOptions={paymentMethodHistory}
          />
        </div>
      </ConfirmModal>

      {/* 确认收货弹窗 */}
      <ConfirmModal
        open={confirmReceiveOpen}
        title="确认收货"
        message="确认客户已收到货物？确认后订单将标记为已完成。"
        loading={receiveSubmitting}
        onClose={() => setConfirmReceiveOpen(false)}
        onConfirm={handleConfirmReceive}
      />

      {/* 编辑物流弹窗 */}
      {showEditLogistics && (
        <LogisticsForm
          open={showEditLogistics}
          onClose={() => setShowEditLogistics(false)}
          onSubmit={handleSubmitLogistics}
          initialData={{
            company: order.logistics?.logisticsCompany || '',
            trackingNo: order.logistics?.trackingNo || '',
            // 🔴 未采集（NULL）**不再被读成 `logistics`**（issue #6254）：改前这里是一条
            // 「非 `none` ⇒ `logistics`」的兜底表达式，把「没采集过」静默解释成它的反面语义
            // ⇒ 弹窗保存时会把一条 NULL 记录凭空写成 `logistics`（造数据）。
            shippingMethod: shippingMethodForEdit(order.logistics?.shippingMethod),
            // 发货人可在此纠正（存量订单为空时填上；不动则后端保留原值，不会被编辑人顶替）
            shipperName: order.logistics?.shipperName || '',
          }}
        />
      )}

      {/* 退款弹窗 */}
      <RefundOrderModal
        open={refundModalOpen}
        order={order}
        onClose={() => {
          if (!refundSubmitting) setRefundModalOpen(false)
        }}
        onConfirm={handleConfirmRefund}
        loading={refundSubmitting}
      />
      {/* issue #10027：退款被审批闸门拦下时的就地申请入口 */}
      <RequestApprovalModal
        open={approvalOpen}
        onClose={() => setApprovalOpen(false)}
        draft={approvalDraft}
        onSubmitted={() => {
          setApprovalOpen(false)
          toast.success('已提交审批：管理员通过后再点一次退款')
        }}
      />
    </div>
  )
}

// 通用确认弹窗
interface ConfirmModalProps {
  open: boolean
  title: string
  message: string
  loading?: boolean
  onClose: () => void
  onConfirm: () => void
  children?: ReactNode
}

function ConfirmModal({ open, title, message, loading, onClose, onConfirm, children }: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={loading ? () => {} : onClose}
      title={title}
      maskClosable={!loading}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            取消
          </Button>
          <Button onClick={onConfirm} loading={loading}>
            确定
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-2 py-1">
        <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0" />
        <p className="text-sm text-neutral-700 leading-relaxed">{message}</p>
      </div>
      {children}
    </Modal>
  )
}

// ============== 子组件 ==============

/**
 * 订单详情可打印的单据与**展示顺序**（issue #7544；#7870 收窄为三份）—— 与订单状态**无关**：任何状态都能打这几份。
 *
 * 改前这里是一张「订单状态 × 可打单据」的矩阵（#6434），病在两头：
 * ① 已关闭 / 退款中的单子**一张都打不出来**（商家要补一张报价单给客户对账时是死路）；
 * ② 四个按钮常驻在状态卡上，单据一多就把操作行铺满 —— 而它们其实是**同一个动作**的四个选项。
 *
 * => 收敛成一个入口：页面上只有一个「打印」，进来后在预览层的单据标签里选。
 * 顺序 = 用得最频繁的那份在前（销售单随货），其余按纸型从大到小。
 *
 * 🔴 **加工单不在本清单里**（issue #7870）：那张 A4 纸是车间用的，已搬到「加工单生产明细」页，
 * 与洗水唛（任务卡）同层、同理收口成一个「打印」入口 —— 一份单据只有一个打印入口。
 */
/**
 * **发货单退场**（issue #7902，用户 2026-10-27 逐字「移除发货单打印」「统一到销售单上打印」）
 * ⇒ 本页可打印的单据由 `printDocs` 按**派单状态**动态给（报价单 / 销售单 / 加工单 / 水洗唛），
 * 不再是一张静态清单；发货页与发货记录页的打印入口同批撤掉。
 *
 * 原来这里是一张四份单据的静态清单（`['sales','processing','quotation','shipment']`）——
 * 静态清单回答不了「这单现在有没有加工单」，于是未派单的单子也能点开一张空白的加工单。
 */

/** 打开打印层时默认选中的单据：销售单（每一单都必然用到的那张） */
const DEFAULT_ORDER_PRINT_DOC: PrintTarget = 'quotation'

interface OperationSectionProps {
  order: Order
  /** 加工单（ProcessingOrderBlock 上报；null = 无加工单/未生成/查询失败） */
  processingOrder: ProcessingOrder | null
  /** 是否展示「关闭订单」（服务端能力位 voidOrder，仅管理员） */
  canVoidOrder: boolean
  onVoid: () => void
  onClose: () => void
  /** 修改订单内容（issue #5842）：跳转到 /orders/{id}/edit（issue #10387 起复用建单页） */
  onEditContent: () => void
  onShip: () => void
  onConfirmPayment: () => void
  onConfirmReceive: () => void
  onRefund: () => void
  /** 打印 = 页面级唯一入口（issue #7544），落在本区卡头、不跟订单状态挂钩 */
  onPrint: () => void
  /** 加急 / 到货日保存成功（2026-11-09 上收到本区）—— 父级重新拉单，徽标刷新为服务端真值 */
  onUrgencyChanged: () => void
}

/**
 * 可操作区域（issue #8838）：**订单整体操作** + **加急 / 到货日**（2026-11-09 用户口径：
 * 两者合并为同一个模块，加急/到货日从「基础信息」上收到页面顶部）。
 * 状态推进（确认付款 / 发货 / 确认收货）、退款、修改订单、关闭订单、打印；
 * 编辑物流仍贴「收货信息」、作业单动作留在「作业单」区。
 *
 * 位置在页面顶部（用户 2026-11-07 口径：「整体操作按钮展示在页面顶部或者页面底部悬浮都可以」）——
 * 选顶部而不是底部悬浮：不遮挡内容、不压住右下角常驻助手，且长页滚动前就能操作。
 */
function OperationSection({
  order,
  processingOrder,
  canVoidOrder,
  onVoid,
  onClose,
  onEditContent,
  onShip,
  onConfirmPayment,
  onConfirmReceive,
  onRefund,
  onPrint,
  onUrgencyChanged,
}: OperationSectionProps) {
  const status = normalizeOrderStatus(order.status as string)
  // issue #3889：producing（生产中）从 pending_shipment 展示中独立（向导第 2 步显示「生产中」）
  const producing = (order.status as string) === 'producing'
  // 发货入口守卫（issue #3889；issue #7079 第 5 包扩到卖布单）：**需要作业单**且作业单不是「已完成」
  // → 先引导去做作业单，不渲染可点的「发货」。判据 = 服务端读面键 `work_order_kind`
  // （后端 `OrderShipGuard.needsWork` = 含加工项 **或** 有卖布行 —— 与 assertProcessingCompletedBeforeShip
  // 「countCompleted==0 拦截」同一份），不再按 `processingItems` 单侧推。
  const needsWorkOrder = workOrderKindOf(order) !== null
  const processingBlocked = needsWorkOrder
    && processingOrder?.status !== 'completed'
    && processingOrder?.status !== 'outbound_completed'
  // 退款展示不再依赖 'refund' 状态：refundAmount > 0 即视为已退款（订单保持原状态）
  const refunded = (order.refundAmount ?? 0) > 0
  const activeStatus =
    status === 'pending_payment' ||
    status === 'pending_shipment' ||
    status === 'shipped' ||
    status === 'completed'

  /**
   * 主操作 = 这条订单**下一步**该做的事（2026-11-11 用户口径：主/次操作分层）。
   * 次操作（退款 / 修改 / 关闭）不跟主操作抢同一排。
   */
  const primaryAction = (() => {
    if (status === 'pending_payment') {
      return (
        <Button onClick={onConfirmPayment} className="w-full gap-1.5">
          确认付款
          <Zap className="w-4 h-4" />
        </Button>
      )
    }
    if (status === 'pending_shipment') {
      if (processingBlocked) {
        // 引导句**按型分岔**（issue #7079 第 5 包）：卖布单要的不是「加工单」而是「出库作业单」，
        // 套用加工单文案会让商家在错的单子里找那张纸。
        return (
          <span className="block text-sm text-amber-700">
            {WORK_ORDER_NEEDED_COPY[workOrderKindOf(order) ?? 'processing'].shipBlocked}
          </span>
        )
      }
      return (
        <Button onClick={onShip} className="w-full gap-1.5">
          发货
          <Zap className="w-4 h-4" />
        </Button>
      )
    }
    if (status === 'shipped') {
      return (
        <Button onClick={onConfirmReceive} className="w-full gap-1.5">
          确认收货
          <Zap className="w-4 h-4" />
        </Button>
      )
    }
    return <span className="block text-sm text-neutral-600">订单已完成，无需继续操作</span>
  })()

  const secondaryActions = (
    <>
      {/* 修改订单（issue #5842 / #10387）：待付款，或关联加工单仍是初始化态（已生成）时可改。
          入口跳转到 /orders/{id}/edit —— 与新增订单共用同一套表单，不再弹框。 */}
      {canEditOrderContent(order, processingOrder) && (
        <Button
          variant="secondary"
          data-testid="edit-order-content"
          onClick={onEditContent}
          className="w-full gap-1.5"
        >
          修改订单
        </Button>
      )}
      {/* issue #10610：管理员有「关闭订单」（原「作废订单」）入口时不再叠加普通关闭按钮，
          避免同一屏出现两个同名「关闭订单」；非管理员仍保留待付款关闭入口。 */}
      {status === 'pending_payment' && !canVoidOrder && (
        <Button variant="secondary" onClick={onClose} className="w-full gap-1.5">
          关闭订单
        </Button>
      )}
      {(status === 'pending_shipment' || status === 'shipped' || status === 'completed') && !refunded && (
        <Button variant="secondary" onClick={onRefund} className="w-full">
          退款
        </Button>
      )}
      {canVoidOrder && status !== 'closed' && status !== 'refund' && (
        <Button
          variant="secondary"
          data-testid="void-order-entry"
          onClick={onVoid}
          className="w-full text-red-600"
        >
          关闭订单
        </Button>
      )}
    </>
  )

  return (
    <SectionCard
      title="订单操作"
      testId="order-operation-region"
      rightAction={
        <Button
          variant="secondary"
          icon={<Printer className="w-4 h-4" />}
          data-testid="order-print-entry"
          onClick={onPrint}
        >
          打印
        </Button>
      }
    >
      {refunded && (
        <div className="mb-4 flex items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-600">
            已退款 {formatAmount(order.refundAmount)}
          </span>
          {order.refundAt && (
            <span className="text-xs text-neutral-600">
              退款时间：<DateTimeCell value={order.refundAt} />
            </span>
          )}
        </div>
      )}

      {activeStatus && (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          {/* 左：进度步骤（订单动线）；issue #10965：不再展示顶部状态标签（进度步骤已表达当前状态） */}
          <div data-testid="order-operation-flow" className="min-w-0 flex-1">
            <div>
              <OrderProgressSteps
                status={status}
                // issue #3916：producing（生产中）独立真实状态，向导第 2 步显示「生产中」
                producing={producing}
                paidAt={order.paidAt}
                shippedAt={order.shippedAt}
                receivedAt={order.receivedAt}
              />
            </div>
          </div>

          {/* 右：下一步主操作 + 次操作（不与主操作抢同一排） */}
          <div className="shrink-0 lg:w-60 lg:border-l lg:border-neutral-100 lg:pl-5">
            <div className="mb-2 text-xs font-medium text-neutral-600">
              {status === 'completed' ? '订单状态' : '下一步操作'}
            </div>
            <div data-testid="order-operation-primary">{primaryAction}</div>
            <div
              data-testid="order-operation-secondary"
              className="mt-3 flex flex-wrap gap-2 empty:hidden lg:flex-col"
            >
              {secondaryActions}
            </div>
          </div>
        </div>
      )}

      {status === 'closed' && (
        <div>
          <div className="mb-2 text-2xl font-semibold text-neutral-700">已关闭</div>
          {(order.voidReason || order.closeReason || order.voidedAt) && (
            <div className="space-y-1 text-sm text-neutral-600">
              {(order.voidReason || order.closeReason) && (
                <div>关闭原因：{order.voidReason || order.closeReason}</div>
              )}
              {order.voidedAt && (
                <div>
                  关闭时间：<DateTimeCell value={order.voidedAt} />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {status === 'refund' && (
        <div className="text-2xl font-semibold text-amber-700">退款/售后中</div>
      )}

      {/* 加急 / 要求到货日（issue #5177）：2026-11-09 用户口径 —— 从「基础信息」上收页面顶部，
          与「订单操作」合并为同一个模块。读写口径不变（PUT /api/admin/orders/{id}/urgency）；
          保存成功后父级 loadOrder 重新拉单，徽标刷新为服务端真值。 */}
      {order.voidedAt ? (
        <div className="mt-5 border-t border-neutral-100 pt-4 text-sm text-neutral-600">
          加急：{order.isUrgent ? '是' : '否'} · 交付日期：{order.requiredDeliveryDate || '未指定'}（已关闭，仅供查看）
        </div>
      ) : (
        <div className="mt-5 border-t border-neutral-100 pt-4">
          <OrderUrgencyPanel order={order} onChanged={onUrgencyChanged} />
        </div>
      )}
    </SectionCard>
  )
}

interface SectionCardProps {
  title: string
  rightAction?: React.ReactNode
  children: React.ReactNode
  /** 区域锚点（issue #8838）：三区判据按 testid 定位，不靠标题文案 */
  testId?: string
}

function SectionCard({ title, rightAction, children, testId }: SectionCardProps) {
  return (
    <div data-testid={testId} className="bg-white rounded-lg border border-neutral-200 shadow-card mb-5">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-b border-neutral-100">
        <div className="flex items-center gap-2">
          <span className="inline-block w-1 h-4 bg-primary-500 rounded-sm" />
          <h2 className="text-base font-semibold text-neutral-900">{title}</h2>
        </div>
        {rightAction}
      </div>
      <div className="px-6 py-5">{children}</div>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-neutral-600 shrink-0">{label}：</span>
      <span className="text-neutral-900 break-all">{value}</span>
    </div>
  )
}

/**
 * 区域内的子块标题（issue #8838）：比区域标题（h2）低一档，不单独成卡 ——
 * 「商品信息区域」内的基础信息 / 商品明细 / 收货信息三块共用同一张区域卡，避免卡内套卡。
 */
function SubSectionTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h3 className={cn('text-sm font-semibold text-neutral-700 mb-3', className)}>{children}</h3>
}

/**
 * 商品明细（issue #10511）：与「作业单」区块同一套版式 —— 用户 2026-12-25 口径
 * 「订单详情里面的商品明细能不能和作业单区块的设计保持一致」。
 *
 * 宽屏（lg+）= 左侧商品摘要列表 + 右侧当前选中商品完整明细（吸顶、超长内部滚动）；
 * 窄屏 = 摘要行 + 明细按外层网格 `order` 插到选中行之后。明细 DOM 始终只有一份。
 * 单商品 ⇒ 直接一张完整明细卡（与作业单区块单商品形态一致）。
 *
 * 只读展示：金额仍走 `getItemAmount` / `groupTotal`（订单级金额由 `OrderFeeBreakdown` 承载，
 * 本组件不重算）。
 */
function ProductTable({ groups }: { groups: ProductGroup[] }) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const detailId = useId()
  const entries = useMemo(
    () => groups.flatMap((group) => group.rows.map((row) => ({ group, row }))),
    [groups],
  )
  if (entries.length === 0) {
    return <div className="text-center text-neutral-600 py-8 text-sm">暂无商品</div>
  }
  const activeIndex =
    selectedIndex !== null && selectedIndex < entries.length ? selectedIndex : 0
  const active = entries[activeIndex]

  if (entries.length === 1) {
    return (
      <div
        className="rounded-md bg-neutral-50 p-3 text-sm"
        data-testid="order-product-detail"
        data-item-index="0"
      >
        <ProductItemDetail group={active.group} item={active.row} />
      </div>
    )
  }

  return (
    <>
      <div
        className="flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-600"
        data-testid="order-product-toolbar"
      >
        <span>共 {entries.length} 项</span>
      </div>
      <div
        className="mt-2 grid grid-cols-1 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] lg:items-start lg:gap-4"
        data-testid="order-product-master-detail"
      >
        <div
          className="contents lg:col-start-1 lg:row-start-1 lg:block"
          data-testid="order-product-list"
        >
          {entries.map((entry, index) => {
            const isActive = index === activeIndex
            const color = orderItemSku(entry.row).color
            return (
              <div
                key={entry.row.id || index}
                data-testid={`order-product-row-${index}`}
                style={{ order: index * 2 }}
                className="mb-2 lg:mb-1.5"
              >
                <button
                  type="button"
                  aria-expanded={isActive}
                  aria-controls={isActive ? detailId : undefined}
                  onClick={() => setSelectedIndex(index)}
                  className={cn(
                    'flex w-full items-start justify-between gap-2 rounded-md border px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                    isActive
                      ? 'border-primary-400 bg-primary-50 ring-1 ring-primary-500/20'
                      : 'border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="break-words text-sm font-medium text-neutral-900">
                        {entry.row.productName}
                      </span>
                      {color && <span className="text-xs text-primary-600">{color}</span>}
                      <span className="text-xs text-neutral-600">× {entry.row.quantity}</span>
                    </div>
                    <div className="mt-1 text-xs text-neutral-600 tabular-nums">
                      {formatAmount(getItemAmount(entry.row))}
                    </div>
                  </div>
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 text-neutral-400 transition-transform',
                      isActive && 'rotate-90 text-primary-600',
                    )}
                  />
                </button>
              </div>
            )
          })}
        </div>
        <div
          id={detailId}
          data-testid="order-product-detail"
          data-item-index={activeIndex}
          role="region"
          aria-label="商品明细"
          style={{ order: activeIndex * 2 + 1 }}
          className="min-w-0 rounded-md bg-neutral-50 p-3 text-sm lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto"
        >
          <ProductItemDetail group={active.group} item={active.row} />
        </div>
      </div>
    </>
  )
}

/** 售卖方式展示名（与作业单区块 / OrderItemList 同一份词表） */
const SELLING_METHOD_LABELS: Record<string, string> = {
  bulk_cut: '散剪',
  full_roll: '整卷',
  per_meter: '按米',
  per_piece: '按件',
}

/**
 * 单个商品行的完整明细（issue #10511）：品名/颜色、属性行、工艺规格多列网格、
 * 部位备注、安装位置、价格信息。缺值不渲染（与作业单区块同一口径）。
 */
function ProductItemDetail({ group, item }: { group: ProductGroup; item: OrderItem }) {
  const sku = orderItemSku(item)
  const info = (item.processingInfo ?? {}) as Record<string, unknown>
  // 售卖方式：订单行字段优先，历史单回落到 processingInfo.sellingMethod（与 OrderItemList 同口径）
  const rawSellingMethod =
    typeof item.sellingMethod === 'string' && item.sellingMethod !== ''
      ? item.sellingMethod
      : typeof info.sellingMethod === 'string'
        ? info.sellingMethod
        : undefined
  const sellingMethod = rawSellingMethod
    ? SELLING_METHOD_LABELS[rawSellingMethod] || rawSellingMethod
    : ''
  const attrParts = [
    sku.code ? `货号 ${sku.code}` : '',
    sellingMethod ? `方式 ${sellingMethod}` : '',
    sku.doorWidth ? `门幅 ${sku.doorWidth}` : '',
    item.width ? `宽 ${item.width}m` : '',
    item.height ? `高 ${item.height}m` : '',
    item.quantity != null ? `数量 ${item.quantity}` : '',
  ].filter(Boolean)
  const remark = typeof info.remark === 'string' && info.remark.trim() !== '' ? info.remark : ''
  const installRoom =
    typeof item.installRoom === 'string' && item.installRoom.trim() !== '' ? item.installRoom : ''
  return (
    <>
      <div className="font-medium text-neutral-900">
        {item.productName}
        {sku.color && <span className="ml-2 text-primary-600">{sku.color}</span>}
      </div>
      {attrParts.length > 0 && (
        <div className="mt-1 text-xs text-neutral-600" data-testid="order-item-attrs">
          {attrParts.join(' · ')}
        </div>
      )}
      {/* 整卷售卖（issue #5846）：与明细组件共用同一份渲染（含负差额告警） */}
      <RollAllocationNote item={item} withPrefix={false} />
      {/* 工艺规格（issue #4355 / 设计文档 §4.9 ②）：直读 processing_info，缺值行已丢弃；
          门幅只在属性行出现一次（#6893） */}
      <CraftFieldGrid rows={sku.specRows} testId="order-craft-spec" />
      {/* **备注**（issue #5685；#10300「订单只有帘种」对齐）：真值 = `processing_info.remark`，缺值不渲染 */}
      {remark && (
        <div data-testid="order-item-remark" className="mt-1 flex flex-wrap gap-x-1.5 text-xs">
          <span className="text-neutral-600">备注</span>
          <span className="text-neutral-700">{remark}</span>
        </div>
      )}
      {/* **安装位置**（issue #7856）：真值 = 后端投影的 `item.installRoom`，缺值不渲染 */}
      {installRoom && (
        <div
          data-testid="order-item-install-room"
          className="mt-1 flex flex-wrap gap-x-1.5 text-xs"
        >
          <span className="text-neutral-600">安装位置</span>
          <span className="text-neutral-700">{installRoom}</span>
        </div>
      )}
      <dl
        className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4"
        data-testid="order-item-pricing"
      >
        <div>
          <dt className="text-neutral-600">单价</dt>
          <dd className="font-medium text-red-600 tabular-nums">{formatAmount(item.unitPrice)}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">数量</dt>
          <dd className="font-medium text-primary-600 tabular-nums">{item.quantity}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">金额</dt>
          <dd className="font-medium text-primary-600 tabular-nums">
            {formatAmount(getItemAmount(item))}
          </dd>
        </div>
        {/* 同一商品多行时，商品合计 ≠ 行金额 ⇒ 单独列出；单行时与金额相同，不重复印（§31 P2） */}
        {group.rows.length > 1 && (
          <div>
            <dt className="text-neutral-600">商品合计</dt>
            <dd className="font-semibold text-primary-600 tabular-nums">
              {formatAmount(group.groupTotal)}
            </dd>
          </div>
        )}
      </dl>
    </>
  )
}
