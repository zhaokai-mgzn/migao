'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { formatYmd, resolveOrderDateWindow } from '@/lib/order-search-window'
import { extractApiErrorMessage, toastRequestError } from '@/lib/api-error'
import RequestApprovalModal from '@/components/approvals/RequestApprovalModal'
import { approvalRequiredFromMessage, refundDraft, type ApprovalDraft } from '@/lib/approval-request'
import { cn } from '@/lib/utils'
import { orderApi } from '@/lib/api'
import { OrderTable, CloseOrderModal, VoidOrderModal, RemarkModal, RefundOrderModal } from '@/components/orders'
import OrderColumnSettings, { useOrderColumnPrefs } from '@/components/orders/OrderColumnSettings'
import { visibleOrderColumnKeys } from '@/components/orders/order-columns'
import { Button, Modal, PageHeader, SearchPanel, SELECT_CONTROL, TableSkeleton } from '@/components/ui'
import type { SearchFieldSpec } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import PaymentMethodField from '@/components/orders/PaymentMethodField'
import { paymentMethodNeedsRemark, type OrderPaymentMethodFields } from '@/lib/payment-method'
import { useOrderPaymentMethodOptions } from '@/lib/use-payment-method-options'
import { usePermission } from '@/lib/permission'
import { useAuthStore } from '@/store/auth'
import type { OrderBrief, OrderStatus, OrderStatusTab } from '@/types'
import { FrontendToBackendStatus, OrderStatusTabs, ORDER_CATEGORIES, OrderStatusLabels, toBackendStatusParam } from '@/types'

interface SearchState {
  orderId: string
  receiver: string
  creator: string
  startDate: string
  endDate: string
  productCode: string
  productTitle: string
  hasProcessing: '' | 'true' | 'false'
}

// 将 Date 格式化为 YYYY-MM-DD（与 <input type="date"> 及后端 OrderListParams 一致）


// 默认下单时间范围：最近一个月（开始日期 = 今天往前推一个月，结束日期 = 今天）
function getDefaultDateRange(): { startDate: string; endDate: string } {
  const end = new Date()
  const start = new Date()
  start.setMonth(start.getMonth() - 1)
  return { startDate: formatYmd(start), endDate: formatYmd(end) }
}

const DEFAULT_DATE_RANGE = getDefaultDateRange()

const EMPTY_SEARCH: SearchState = {
  orderId: '',
  receiver: '',
  creator: '',
  startDate: DEFAULT_DATE_RANGE.startDate,
  endDate: DEFAULT_DATE_RANGE.endDate,
  productCode: '',
  productTitle: '',
  hasProcessing: '',
}

/**
 * 收起态摘要里点名的筛选字段（顺序 = 筛选区里的顺序；label 与筛选区同源，不另写一套口径）。
 * 「是否加工」与状态/分类组合在摘要里**单独显式命名**（见 `summarizeSearch`），不按字段名
 * 笼统写「是否加工」—— 否则收起的摘要说不清到底含不含加工（issue #10565 F25）。
 */
const SUMMARY_FIELDS: { key: 'orderId' | 'receiver' | 'creator' | 'productCode' | 'productTitle'; label: string }[] = [
  { key: 'orderId', label: '订单ID' },
  { key: 'receiver', label: '收货人' },
  { key: 'creator', label: '制单人' },
  { key: 'productCode', label: '商品货号' },
  { key: 'productTitle', label: '商品标题' },
]

/** 状态 tab 的中文名（与 tab 同一份定义，不另写一套口径） */
function tabLabel(tab: OrderStatusTab): string {
  return OrderStatusTabs.find((t) => t.key === tab)?.label ?? tab
}

/**
 * 筛选区收起时的一行摘要（issue #7388）：只读**已提交**的 `search`，不读表单草稿
 * （草稿还没点「查询」，写进摘要会骗人 —— 商家会以为列表已经按它筛过）。
 *
 * 时间范围必须显式说出来：收起态本就像「全部订单」，而列表其实一直只覆盖最近一个月。
 *
 * issue #10565 F5 / F25：**当前生命周期状态**与**正交分类「含加工订单」**都必须进摘要 ——
 * 改前收起态只有「近一个月」，看板深链进来的叠加条件完全不可见。
 */
function summarizeSearch(search: SearchState, activeTab: OrderStatusTab): string {
  const parts: string[] = []
  if (search.startDate === DEFAULT_DATE_RANGE.startDate && search.endDate === DEFAULT_DATE_RANGE.endDate) {
    parts.push('近一个月')
  } else if (search.startDate || search.endDate) {
    parts.push(`${search.startDate || '不限'} 至 ${search.endDate || '不限'}`)
  }
  if (activeTab !== 'all') parts.push(tabLabel(activeTab))
  if (search.hasProcessing === 'true') parts.push('含加工订单')
  else if (search.hasProcessing === 'false') parts.push('不含加工订单')
  const active = SUMMARY_FIELDS.filter(({ key }) => search[key]).map(({ label }) => label)
  if (active.length > 0) {
    // 一行摘要 ≠ 枚举全部：超过 3 项就点名前 3 个 + 计数（条数再多也不撑行）。
    parts.push(active.length > 3 ? `${active.slice(0, 3).join('、')} 等 ${active.length} 项` : active.join('、'))
  }
  return parts.join(' · ')
}

/**
 * 解析 URL 分类深链：生命周期分类 ⇒ 状态 tab；「含加工订单」⇒ 独立分类开关（issue #10565 F25）。
 * 兼容旧形态：`?category=processing` / `?category=has_processing` / `?category=含加工订单`。
 */
function resolveCategoryParam(raw: string | null): { tab: OrderStatusTab | null; processing: boolean } {
  if (!raw) return { tab: null, processing: false }
  if (raw === 'processing' || raw === 'has_processing') return { tab: null, processing: true }
  if (raw === 'all') return { tab: 'all', processing: false }
  // 按 ORDER_CATEGORIES label 匹配
  const cat = ORDER_CATEGORIES.find(c => c.label === raw)
  if (cat) {
    return cat.key === 'has_processing'
      ? { tab: null, processing: true }
      : { tab: cat.key as OrderStatusTab, processing: false }
  }
  return { tab: null, processing: false }
}

/** 将 URL 中的状态标签（中文或英文）映射为内部 OrderStatus */
function resolveStatusParam(raw: string | null): OrderStatus | null {
  if (!raw) return null
  // 直接匹配 OrderStatus 枚举值
  const allStatuses: OrderStatus[] = ['pending_payment', 'pending_shipment', 'shipped', 'completed', 'closed', 'refund']
  if (allStatuses.includes(raw as OrderStatus)) return raw as OrderStatus
  // 按 OrderStatusLabels label 匹配
  const entry = Object.entries(OrderStatusLabels).find(([, label]) => label === raw)
  if (entry) return entry[0] as OrderStatus
  return null
}

/** 筛选控件统一形态：与 `SearchPanel` 的 `CONTROL_CLASS` 同口径（h-9 / 暖色描边 / 聚焦环） */
const SEARCH_CONTROL =
  'flex-1 min-w-0 w-full h-9 px-3 rounded border border-neutral-300 bg-white text-sm text-neutral-900 ' +
  'focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 ' +
  'placeholder:text-neutral-600'

export default function OrdersPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // issue #5983：列表页**写按钮随权限显隐** —— 与员工页同范式（`canWrite = hasPermission('employee:create')`）。
  // 路由守卫取的是**读**码 `order:list`（页面可进），而建单入口 `/orders/new` 的提交要 `order:create`
  // ⇒ 无码时若把按钮渲染出来，用户点进去、填完表单才吃 403（"白点一下"）。
  const { has: hasPermission } = usePermission()
  const canWrite = hasPermission('order:create')
  // 列顺序 / 显隐（issue #10303）：本机偏好，页面级持有 —— 表格与加载骨架共用同一份可见列数。
  const { prefs: columnPrefs, setPrefs: setColumnPrefs } = useOrderColumnPrefs()

  // 从 URL 读取初始参数（#387: Dashboard 卡片跳转）
  const urlCategory = searchParams.get('category')
  const urlStatus = searchParams.get('status')
  const urlHasProcessing = searchParams.get('has_processing')

  // issue #10565 F25：分类（生命周期 or 含加工）与状态分离 ——
  // 含加工订单是正交分类（落到独立开关），`?category=含加工订单&status=待发货` 的 status 落到
  // 生命周期 tab（既有下钻口径不变：hasProcessing=true + status=多值）；生命周期分类则仍占 tab。
  const resolvedCategory = resolveCategoryParam(urlCategory)
  const initialStatus = resolveStatusParam(urlStatus)
  const initialTab: OrderStatusTab = resolvedCategory.tab ?? initialStatus ?? 'all'
  const rawUrlHasProcessing: '' | 'true' | 'false' =
    urlHasProcessing === 'true' ? 'true' : urlHasProcessing === 'false' ? 'false' : ''
  // 分类「含加工订单」优先于表单同维度参数（沿用「分类 tab 优先」的历史口径）
  const initialHasProcessing: '' | 'true' | 'false' = resolvedCategory.processing ? 'true' : rawUrlHasProcessing

  // 表单输入状态（未提交）
  const [orderId, setOrderId] = useState('')
  const [receiver, setReceiver] = useState('')
  /**
   * 制单人（issue #5835）：文本框**模糊**匹配 —— 只走独立查询参数 `creator`，
   * **不并入**下面那个 `keyword`（keyword 后端匹配的是客户姓名 / 电话 / 订单号，
   * 塞进去会把「制单人姓张」变成「客户姓张」⇒ 筛错对象）。
   */
  const [creator, setCreator] = useState('')
  const [startDate, setStartDate] = useState(DEFAULT_DATE_RANGE.startDate)
  const [endDate, setEndDate] = useState(DEFAULT_DATE_RANGE.endDate)
  const [productCode, setProductCode] = useState('')
  const [productTitle, setProductTitle] = useState('')
  const [hasProcessing, setHasProcessing] = useState<'' | 'true' | 'false'>(initialHasProcessing)

  // 实际提交的搜索参数
  const initialSearch: SearchState = {
    ...EMPTY_SEARCH,
    hasProcessing: initialHasProcessing,
  }
  const [search, setSearch] = useState<SearchState>(initialSearch)

  // Tab（只放生命周期状态）
  const [activeTab, setActiveTab] = useState<OrderStatusTab>(initialTab)

  /**
   * 空态分流（issue #8040）：只读**已提交**的 `search`（草稿不参与，与 `summarizeSearch` 同口径），
   * 把「筛选下为空」与「近一个月真的没有单」分成两句话 ——
   * 后者必须说清「默认只覆盖近一个月」，否则商家会把「没筛到」读成「单子丢了」。
   *
   * issue #10565 F25：判「有没有筛」必须把含加工维度也算进来（改前看 tab，含加工不在 tab 里）。
   */
  const processing = search.hasProcessing === 'true'
  const hasActiveFilter =
    activeTab !== 'all' ||
    search.hasProcessing !== '' ||
    SUMMARY_FIELDS.some(({ key }) => Boolean(search[key]))

  // 分页
  const [current, setCurrent] = useState(1)
  const pageSize = 20
  const [total, setTotal] = useState(0)
  /**
   * 读面失败标记（issue #6703）：`total` 初值 0，读失败时若照旧印「共 0 条」，
   * 商家回到屏幕会把它读成「今天没有订单」—— 与 #6691「读面故障不得画成空态」同族。
   * 失败 ⇒ 计数位印 `—` + 常驻失败锚点（`orders-load-error`）+ 真重发出口。
   */
  const [loadError, setLoadError] = useState(false)

  // 列表（🔴 issue #6882：**列表形态**，不是详情形态 —— `orderApi.getOrders` 回的是 brief）
  const [orders, setOrders] = useState<OrderBrief[]>([])
  const [loading, setLoading] = useState(false)
  /**
   * 行内快捷发货（issue #8013）：当前展开了录入区的订单 id（`null` = 全部收起）。
   *
   * 列表即队列 —— 点「发货」就地展开，不跳页；同一时刻只展开一行（连录运单号时不丢位置）。
   */
  const [shippingOrderId, setShippingOrderId] = useState<string | null>(null)

  // 弹窗
  const [closeModalOpen, setCloseModalOpen] = useState(false)
  // 订单作废（issue #10182）：仅管理员（服务端能力位 voidOrder）可见/可用
  const canVoidOrder = useAuthStore((s) => s.user?.capabilities?.voidOrder) === true
  const [voidModalOpen, setVoidModalOpen] = useState(false)
  const [remarkModalOpen, setRemarkModalOpen] = useState(false)
  const [refundModalOpen, setRefundModalOpen] = useState(false)
  // issue #10027：退款被审批闸门拦下时就地发起申请（ref = 订单号，与后端同码）
  const [approvalDraft, setApprovalDraft] = useState<ApprovalDraft | null>(null)
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<OrderBrief | null>(null)
  const [actionLoading, setActionLoading] = useState(false)
  /**
   * 确认动作弹框（issue #6664 第 4 条）：改前这两个动作走 `window.confirm` ——
   * 与仓内自研 `Modal`（UI-048 家族）**同一个动作两个世界观**，且**没有在飞行态**。
   * 现在统一走 Modal，弹框就是**闸门**（取消 ⇒ 一个请求都不发）。
   */
  const [confirmAction, setConfirmAction] = useState<{ kind: 'payment' | 'receive'; order: OrderBrief } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [confirmPaymentMethod, setConfirmPaymentMethod] = useState('')
  const [confirmPaymentMethodRemark, setConfirmPaymentMethodRemark] = useState('')
  const paymentMethodHistory = useOrderPaymentMethodOptions()

  const loadOrders = useCallback(async (pageOverride?: number) => {
    const pageNum = pageOverride ?? current
    if (pageOverride !== undefined) setCurrent(pageOverride)
    setLoading(true)
    try {
      // 后端列表接口仅支持 page/size/status/keyword/followStatus。
      // 前端 6 字段搜索合并为 keyword（取第一个非空值）。
      const apiParams: Record<string, unknown> = {
        page: pageNum,
        size: pageSize,
      }

      // 下单时间范围（YYYY-MM-DD）
      if (search.startDate) apiParams.startDate = search.startDate
      if (search.endDate) apiParams.endDate = search.endDate

      // 多字段搜索：分别传递各字段，后端支持 keyword 模糊匹配
      // 优先使用第一个非空字段作为 keyword（后端当前限制），后续可升级为多字段
      const keywordCandidates = [
        search.orderId,
        search.receiver,
        search.productCode,
        search.productTitle,
      ].filter(Boolean)
      if (keywordCandidates.length > 0) {
        apiParams.keyword = keywordCandidates[0]
      }
      // 同时传递各字段供后端精确匹配（后端如支持则优先使用）
      if (search.orderId) apiParams.orderId = search.orderId
      if (search.receiver) apiParams.receiver = search.receiver
      if (search.productCode) apiParams.productCode = search.productCode
      if (search.productTitle) apiParams.productTitle = search.productTitle
      // 制单人（issue #5835）：独立参数，后端按 `created_by_name` 快照列模糊匹配
      if (search.creator) apiParams.creator = search.creator

      // 状态映射：前端枚举 → 后端枚举（`all` 不传 status）。
      // issue #10565 F25：状态 tab 只放生命周期状态；「含加工订单」不再靠 tab 传 hasProcessing。
      if (activeTab !== 'all') {
        apiParams.status = toBackendStatusParam(activeTab as OrderStatus)
      }

      // 「含加工订单」分类与表单「是否加工」共用同一维度（issue #10565 F25）：
      // true / false 才下发，'' = 全部。深链 `?category=含加工订单` 已折进 initialSearch。
      if (search.hasProcessing === 'true') {
        apiParams.hasProcessing = true
      } else if (search.hasProcessing === 'false') {
        apiParams.hasProcessing = false
      }

      const res = await orderApi.getOrders(apiParams as Parameters<typeof orderApi.getOrders>[0])
      const pageData = res.data?.data
      const items = pageData?.items || []

      setOrders(items)
      setTotal(pageData?.total || 0)
      setLoadError(false)
    } catch (e) {
      console.error(e)
      // 读不到 ⇒ 屏上必须留一处**常驻**的失败面（toast 约 4s 就没了）
      setLoadError(true)
      toastRequestError(e, '加载订单失败')
    } finally {
      setLoading(false)
    }
  }, [current, pageSize, search, activeTab])

  useEffect(() => {
    loadOrders()
  }, [loadOrders])

  /**
   * 把当前筛选组合写回 URL（issue #10565 F5 / F25）。
   * 深链兼容：`?category=含加工订单`（正交分类）与 `?status=<生命周期>` 可并存；
   * 顺序固定 = 先分类后状态（同一组合同一 URL，便于判据与分享）。
   */
  const syncUrl = (tab: OrderStatusTab, hasProcessingValue: '' | 'true' | 'false') => {
    const url = new URLSearchParams()
    if (hasProcessingValue === 'true') url.set('category', '含加工订单')
    if (tab !== 'all') url.set('status', tab)
    const query = url.toString()
    router.replace(query ? `/orders?${query}` : '/orders', { scroll: false })
  }

  const handleSearch = () => {
    // issue #7404：下单时间两端都清空时不允许「查全部」——兜底最近 3 年，并把输入框回填成
    // **实际查询的窗口**（否则界面空着、结果却是 3 年，等于骗人）。
    const window = resolveOrderDateWindow(startDate, endDate)
    if (window.filled) {
      setStartDate(window.startDate)
      setEndDate(window.endDate)
      toast.info('未选择下单时间，已按最近 3 年查询')
    }
    setCurrent(1)
    setSearch({
      orderId: orderId.trim(),
      receiver: receiver.trim(),
      creator: creator.trim(),
      startDate: window.startDate,
      endDate: window.endDate,
      productCode: productCode.trim(),
      productTitle: productTitle.trim(),
      hasProcessing,
    })
    // 表单里的「是否加工」与独立开关同源 ⇒ URL 的 category 随之一致（不留假深链）
    syncUrl(activeTab, hasProcessing)
  }

  /** 把查询表单的输入与已提交条件恢复默认（不动状态 tab / 含加工分类，供两个入口复用） */
  const resetSearchFields = () => {
    setOrderId('')
    setReceiver('')
    setCreator('')
    setStartDate(DEFAULT_DATE_RANGE.startDate)
    setEndDate(DEFAULT_DATE_RANGE.endDate)
    setProductCode('')
    setProductTitle('')
    setHasProcessing('')
    setCurrent(1)
    setSearch(EMPTY_SEARCH)
  }

  const handleReset = () => {
    resetSearchFields()
    syncUrl(activeTab, '')
  }

  const handleTabChange = (tab: OrderStatusTab) => {
    setActiveTab(tab)
    setCurrent(1)
    // issue #10565 F25：切换生命周期 tab 不再清空叠加条件 —— 含加工是正交分类，组合显式保留
    syncUrl(tab, hasProcessing)
  }

  /** 含加工订单独立开关（issue #10565 F25）：与表单「是否加工」同源，立即生效并写回 URL */
  const handleToggleProcessing = () => {
    const next: '' | 'true' | 'false' = hasProcessing === 'true' ? '' : 'true'
    setHasProcessing(next)
    setSearch((prev) => ({ ...prev, hasProcessing: next }))
    setCurrent(1)
    syncUrl(activeTab, next)
  }

  /** 移除叠加的生命周期状态（保留含加工等其它条件）—— issue #10565 F5 */
  const handleClearStatus = () => {
    setActiveTab('all')
    setCurrent(1)
    syncUrl('all', hasProcessing)
  }

  /** 清除全部筛选（状态 + 含加工 + 搜索字段）—— issue #10565 F5 */
  const handleClearFilters = () => {
    resetSearchFields()
    setActiveTab('all')
    syncUrl('all', '')
  }

  const handleView = (order: OrderBrief) => {
    router.push(`/orders/${order.id}`)
  }

  const handleOpenRemark = (order: OrderBrief) => {
    setSelectedOrder(order)
    setRemarkModalOpen(true)
  }

  const handleOpenClose = (order: OrderBrief) => {
    setSelectedOrder(order)
    setCloseModalOpen(true)
  }

  const handleOpenVoid = (order: OrderBrief) => {
    setSelectedOrder(order)
    setVoidModalOpen(true)
  }

  const handleOpenRefund = (order: OrderBrief) => {
    setSelectedOrder(order)
    setRefundModalOpen(true)
  }

  /**
   * 行内快捷发货（issue #8013）：主行动「发货」⇒ **就地展开 / 收起**录入区，**不跳页**。
   *
   * 改前这里是 `router.push('/orders/{id}/ship')` ⇒ 49 单待发货 = 49 次整页往返；
   * 商家实际是「连着录运单号」，不是「一单一趟出远门」。
   */
  const handleToggleShip = (order: OrderBrief) => {
    setShippingOrderId((prev) => (prev === order.id ? null : order.id))
  }

  /** 兜底路径：既有整页发货表单（想看商品 / 收货人再发货时，操作列的平铺「去发货页」有入口） */
  const handleGoShipPage = (order: OrderBrief) => {
    router.push(`/orders/${order.id}/ship`)
  }

  /**
   * 录入区提交成功 ⇒ 收起 + **按既有方式刷新列表**（`loadOrders`）。
   *
   * 🔴 「已发货」这个行状态**只**来自服务端刷新结果，不做前端乐观改写 —— 否则服务端没写成功时
   * 界面会替它撒谎（issue #8013 的缺口形态：商家以为发完了，实际仍是待发货）。
   */
  const handleInlineShipped = () => {
    setShippingOrderId(null)
    loadOrders()
  }

  const handleConfirmPayment = (order: OrderBrief) => {
    const payment = order as OrderBrief & OrderPaymentMethodFields
    setConfirmPaymentMethod(payment.paymentMethod ?? '')
    setConfirmPaymentMethodRemark(payment.paymentMethodRemark ?? '')
    setConfirmAction({ kind: 'payment', order })
  }

  const handleConfirmReceive = (order: OrderBrief) => {
    setConfirmAction({ kind: 'receive', order })
  }

  /** 弹框里点「确认」才真发请求（在飞时按钮 disabled，防连点重复请求） */
  const runConfirmAction = async () => {
    if (!confirmAction || confirming) return
    const { kind, order } = confirmAction
    setConfirming(true)
    const toastId = toast.loading('操作中…')
    try {
      if (kind === 'payment') {
        await orderApi.confirmPayment(order.id, {
          paymentMethod: confirmPaymentMethod,
          paymentMethodRemark: paymentMethodNeedsRemark(confirmPaymentMethod)
            ? confirmPaymentMethodRemark.trim()
            : '',
        })
        toast.success('付款已确认', { id: toastId })
      } else {
        await orderApi.updateOrderStatus(order.id, { status: 'completed' })
        toast.success('订单已完成', { id: toastId })
      }
      setConfirmAction(null)
      loadOrders()
    } catch (e) {
      console.error(e)
      toastRequestError(e, kind === 'payment' ? '确认付款失败' : '确认收货失败', { id: toastId })
    } finally {
      setConfirming(false)
    }
  }

  const handleConfirmClose = async (reason: string) => {
    if (!selectedOrder) return
    setActionLoading(true)
    try {
      await orderApi.closeOrder(selectedOrder.id, { reason })
      toast.success('订单已关闭')
      setCloseModalOpen(false)
      setSelectedOrder(null)
      loadOrders()
    } catch (e) {
      console.error(e)
      toastRequestError(e, '关闭订单失败')
    } finally {
      setActionLoading(false)
    }
  }

  const handleConfirmVoid = async (reason: string) => {
    if (!selectedOrder) return
    setActionLoading(true)
    try {
      await orderApi.voidOrder(selectedOrder.id, { reason })
      toast.success('订单已作废')
      setVoidModalOpen(false)
      setSelectedOrder(null)
      loadOrders()
    } catch (e) {
      console.error(e)
      toastRequestError(e, '作废订单失败')
    } finally {
      setActionLoading(false)
    }
  }

  const handleConfirmRemark = async (content: string) => {
    if (!selectedOrder) return
    setActionLoading(true)
    try {
      await orderApi.addRemark(selectedOrder.id, content)
      toast.success('备注添加成功')
      setRemarkModalOpen(false)
      setSelectedOrder(null)
      loadOrders()
    } catch (e) {
      console.error(e)
      toastRequestError(e, '添加备注失败')
    } finally {
      setActionLoading(false)
    }
  }

  // 提交退款（后端 PUT /api/admin/orders/{id}/refund，退款不改变订单状态）
  const handleConfirmRefund = async (data: { refundAmount: number; refundReason: string }) => {
    if (!selectedOrder) return
    setActionLoading(true)
    try {
      await orderApi.refundOrder(selectedOrder.id, data)
      toast.success('退款成功')
      setRefundModalOpen(false)
      setSelectedOrder(null)
      loadOrders()
    } catch (e) {
      console.error(e)
      // issue #10027：没有管理员审批 ⇒ 服务端 409「退款需要企业管理员审批」⇒ 就地发起申请
      if (approvalRequiredFromMessage(extractApiErrorMessage(e, ''))) {
        setApprovalDraft(refundDraft({ orderNo: selectedOrder.orderNo, amount: data.refundAmount ?? null }))
        setApprovalOpen(true)
      }
      toastRequestError(e, '退款失败')
    } finally {
      setActionLoading(false)
    }
  }

  // 简易分页器
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const pageList: (number | '...')[] = (() => {
    const list: (number | '...')[] = []
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) list.push(i)
    } else {
      const left = Math.max(2, current - 1)
      const right = Math.min(totalPages - 1, current + 1)
      list.push(1)
      if (left > 2) list.push('...')
      for (let i = left; i <= right; i++) list.push(i)
      if (right < totalPages - 1) list.push('...')
      list.push(totalPages)
    }
    return list
  })()

  const searchPanelFields: SearchFieldSpec[] = [
    {
      key: 'dateRange',
      label: '下单时间',
      span: 2,
      control: (
        <div className="flex items-center gap-1.5 min-w-0">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            placeholder="开始日期"
            className={SEARCH_CONTROL}
          />
          <span className="shrink-0 text-neutral-600 text-sm">至</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            placeholder="结束日期"
            className={SEARCH_CONTROL}
          />
        </div>
      ),
    },
    {
      key: 'orderId',
      label: '订单ID',
      control: (
        <input type="text" placeholder="请输入订单ID" value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()} className={SEARCH_CONTROL} />
      ),
    },
    {
      key: 'receiver',
      label: '收货人',
      control: (
        <input type="text" placeholder="请输入收货人姓名或手机号" value={receiver}
          onChange={(e) => setReceiver(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()} className={SEARCH_CONTROL} />
      ),
    },
    {
      // 制单人（issue #5835）：文本框模糊匹配（与同区其它输入一致，回车即搜）
      key: 'creator',
      label: '制单人',
      control: (
        <input type="text" placeholder="请输入制单人姓名" value={creator}
          onChange={(e) => setCreator(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()} className={SEARCH_CONTROL} />
      ),
    },
    {
      key: 'productCode',
      label: '商品货号',
      control: (
        <input type="text" placeholder="请输入商品货号" value={productCode}
          onChange={(e) => setProductCode(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()} className={SEARCH_CONTROL} />
      ),
    },
    {
      key: 'productTitle',
      label: '商品标题',
      control: (
        <input type="text" placeholder="请输入商品标题" value={productTitle}
          onChange={(e) => setProductTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()} className={SEARCH_CONTROL} />
      ),
    },
    {
      key: 'hasProcessing',
      label: '是否加工',
      control: (
        <select value={hasProcessing}
          onChange={(e) => setHasProcessing(e.target.value as '' | 'true' | 'false')}
          className={cn(SELECT_CONTROL, 'flex-1 min-w-0 w-full')}>
          <option value="">全部</option>
          <option value="true">是</option>
          <option value="false">否</option>
        </select>
      ),
    },
  ]


  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-6 py-4">
      {/* 标题（issue #10225：订单列表纳入整屏高度链，框架一屏、数据区内部滚动） */}
      <PageHeader
        title="销售订单"
        className="shrink-0"
        actions={
          canWrite && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => router.push('/orders/import')}>导入历史订单</Button>
              <button
                type="button"
                onClick={() => router.push('/orders/new')}
                className="h-9 px-4 rounded bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 active:bg-primary-800 transition-colors inline-flex items-center gap-1.5 shadow-sm"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                新增订单
              </button>
            </div>
          )
        }
      />

      {/* 查询区域（issue #5880：**纯版式重构、零行为变更**）——
          **单一响应式 grid**：列由轨道定义 ⇒ 行与行**天然对齐**。改前是**两行各自一个 flex 容器**
          （`flex-1` vs `flex-[1.5]` + 各格**不同的** `min-w-[…]`）⇒ 换行点与格宽都随视口漂移、列不对齐。
          列梯 1 / 2 / 4（<768 一列、≥768 两列、≥1536 四列）：大轨道数只放在 ≥1536 —— #5850 的病根就是
          窄屏轨道太多、只能把控件**压扁**。每格 `min-w-0`：宽度由**轨道**给，不再靠 `min-w-[…]` 撑（#5841 的溢出）。
          排布：第 1 行 = 下单时间（跨 2 轨）· 订单ID · 收货人；第 2 行 = 制单人 · 商品货号 · 商品标题 · 是否加工；
          第 3 行 = 按钮行（`col-span-full` 独占一行 + `justify-end` 右对齐）—— 主操作不再埋在第 2 行末尾。

          issue #7388（用户 2026-10-20 截图圈出整块查询区「默认折叠起来」）：这块 3 行的常驻面把首屏真正要看的
          列表推到了折叠线以下 ⇒ 走原语的 `collapsible`（**默认收起**），收起态只占一行：标题 + 摘要 + 展开入口。
          展开/收起只是版式（字段折叠态不进 DOM），查询行为、默认时间范围、URL 参数一律不变。 */}
      <SearchPanel
        fields={searchPanelFields}
        onSearch={handleSearch}
        onReset={handleReset}
        onRefresh={() => loadOrders()}
        loading={loading}
        collapsible
        summary={summarizeSearch(search, activeTab)}
        className="shrink-0"
      />

      {/* 表格 + Tab */}
      <div className="flex min-h-0 flex-1 flex-col bg-white rounded-lg border border-neutral-200 shadow-card">
        {loadError && (
          // 失败态 ≠ 空态（issue #6703 / #6691）：说清「不是今天没有订单，是没读到」+ 真重发出口
          <div className="shrink-0 p-4 pb-0">
            <ListLoadError
              testId="orders-load-error"
              message="订单加载失败 —— 没读到数据，下面的条数与列表都不可信。请检查网络后重试。"
              onRetry={() => void loadOrders()}
              retrying={loading}
            />
          </div>
        )}
        {/* Tab 栏（issue #10565 F25）：状态 tab 只放生命周期状态；「含加工订单」是独立分类开关 */}
        <div className="flex shrink-0 items-center gap-6 px-5 pt-3 border-b border-neutral-200 overflow-x-auto">
          <div data-testid="order-status-tabs" className="flex shrink-0 items-center gap-6">
            {OrderStatusTabs.map((tab) => {
              const active = activeTab === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-testid={`order-status-tab-${tab.key}`}
                  onClick={() => handleTabChange(tab.key)}
                  className={cn(
                    'relative pb-3 text-sm whitespace-nowrap transition-colors',
                    active ? 'text-primary-600 font-medium' : 'text-neutral-600 hover:text-neutral-900'
                  )}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-primary-600 rounded-full" />
                  )}
                </button>
              )
            })}
          </div>
          {/* 正交分类「含加工订单」：与生命周期状态平级、但不是 tab —— 胶囊开关（按下态 + × 可移除） */}
          <button
            type="button"
            data-testid="order-processing-toggle"
            aria-pressed={processing}
            onClick={handleToggleProcessing}
            title={processing ? '含加工订单：点击移除该分类' : '只看含加工订单'}
            className={cn(
              'shrink-0 inline-flex h-7 items-center gap-1 rounded-full border px-3 text-sm whitespace-nowrap transition-colors',
              processing
                ? 'border-primary-300 bg-primary-50 font-medium text-primary-700 hover:bg-primary-100'
                : 'border-neutral-300 bg-white text-neutral-600 hover:border-neutral-400 hover:text-neutral-900'
            )}
          >
            {processing && <X className="h-3.5 w-3.5" aria-hidden="true" />}
            含加工订单
          </button>
          {/* 显示列（issue #10303）：放在 Tab 栏右缘，不额外占一行高度；窄屏时随 Tab 栏横向滚动。 */}
          <div className="sticky right-0 ml-auto shrink-0 bg-white pl-2">
            <OrderColumnSettings prefs={columnPrefs} onChange={setColumnPrefs} />
          </div>
        </div>

        {/* 当前筛选组合（issue #10565 F5 / F25）：
            改前 `?category=含加工订单&status=待发货` 只高亮分类 tab、摘要只有「近一个月」，
            叠加的状态没有任何 chip / 计数 / 清除入口 ⇒ 商家会以为「订单少了」。
            现在：叠加状态是**可见可移除**的 chip，含加工是独立 chip，计数复用列表响应 total（不新增接口），
            并提供「清除筛选」把状态 + 含加工 + 搜索字段一起恢复默认。 */}
        {(activeTab !== 'all' || processing) && (
          <div
            data-testid="orders-active-filters"
            className="flex shrink-0 flex-wrap items-center gap-2 border-b border-neutral-100 px-5 py-2 text-sm"
          >
            <span className="text-neutral-600">当前筛选</span>
            {activeTab !== 'all' && (
              <span
                data-testid="orders-filter-chip-status"
                className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border border-primary-200 bg-primary-50 pl-2.5 pr-1 text-neutral-800"
              >
                {tabLabel(activeTab)}
                <button
                  type="button"
                  data-testid="orders-filter-status-remove"
                  aria-label="移除状态筛选"
                  title="移除状态筛选"
                  onClick={handleClearStatus}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-neutral-600 hover:bg-primary-100 hover:text-neutral-900"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            )}
            {processing && (
              <span
                data-testid="orders-filter-chip-processing"
                className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border border-primary-200 bg-primary-50 pl-2.5 pr-1 text-neutral-800"
              >
                含加工订单
                <button
                  type="button"
                  data-testid="orders-filter-processing-remove"
                  aria-label="移除加工筛选"
                  title="移除含加工订单筛选"
                  onClick={handleToggleProcessing}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-neutral-600 hover:bg-primary-100 hover:text-neutral-900"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            )}
            <span data-testid="orders-filter-count" className="text-neutral-600">
              共 {loadError ? '—' : total} 条
            </span>
            <button
              type="button"
              data-testid="orders-clear-filters"
              onClick={handleClearFilters}
              className="ml-auto inline-flex h-7 shrink-0 items-center rounded px-2 text-sm text-neutral-600 underline underline-offset-2 hover:bg-neutral-50 hover:text-neutral-900"
            >
              清除筛选
            </button>
          </div>
        )}

        {/* 表格 */}
        {/* issue #8048：加载态 = **通用表格骨架**（#8036 已验收口径：页面级三元），与 `OrderTable`
            的可见列数对齐（issue #10303：隐藏列后骨架不许多出占位格）；不再让表格组件内部印
            裸「加载中…」+ 空白表体。只改加载分支 —— 取数 / 分页 / 筛选 / 组件 props 一字未动。
            🔴 **只在首次加载**（`orders.length === 0`）出骨架：行内发货 / 确认收款等动作会触发刷新，
            刷新时已有读数 ⇒ 表格照旧在场（不换骨架、行按钮不被摘掉）。否则 #8027 的焦点归位
            会因目标节点被卸载而丢焦点（CI 实测红：orders-inline-ship ⑥）。
            同 `quality-inspections` 的 `recordsLoading && pagedRecords.length === 0` 口径。 */}
        {loading && orders.length === 0 ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <TableSkeleton rows={pageSize} columns={visibleOrderColumnKeys(columnPrefs).length} />
          </div>
        ) : (
        <OrderTable
          orders={orders}
          loading={loading}
          columnPrefs={columnPrefs}
          onView={handleView}
          onRemark={handleOpenRemark}
          onClose={handleOpenClose}
          onVoid={canVoidOrder ? handleOpenVoid : undefined}
          /* issue #8013：列表即队列 —— 主行动「发货」**就地展开**录入区（不跳页）；
             兜底路径（既有整页发货表单）是操作列平铺的「去发货页」（2026-11-07 起不再收在菜单里）。 */
          shippingOrderId={shippingOrderId}
          onToggleShip={handleToggleShip}
          onGoShipPage={handleGoShipPage}
          onShipped={handleInlineShipped}
          onRefund={handleOpenRefund}
          onConfirmPayment={handleConfirmPayment}
          onConfirmReceive={handleConfirmReceive}
          /* 🔴 issue #6733：读失败 ⇒ 表体**不得**印空态文案（那是「今天没有订单」的事实性断言，
             而真相是**没读到** —— 上面那行「共 — 条」已经在诚实地说"不可知"，横幅也说了读失败；
             三处说法不能打架）。读成功才印下面的空态文案。
             issue #8040：空态**分流**（筛选下为空 / 近一个月真为空）+ 说清下一步 —— 不再是一句裸「暂无数据」。 */
          emptyText={
            loadError
              ? ''
              : hasActiveFilter
                ? '没有符合当前筛选的订单 —— 换个关键词或把日期范围放宽再查一次'
                : '最近一个月还没有订单 —— 点右上角「新增订单」开始；要看更早的单子，把日期范围往前调'
          }
        />
        )}

        {/* 分页 */}
        <div data-testid="orders-pagination" className="flex shrink-0 items-center justify-end gap-2 px-5 py-4 border-t border-neutral-100">
          <span className="text-sm text-neutral-600 mr-2">共 {loadError ? '—' : total} 条</span>
          <button
            type="button"
            onClick={() => setCurrent(Math.max(1, current - 1))}
            disabled={current <= 1}
            className="h-8 w-8 inline-flex items-center justify-center rounded border border-neutral-300 text-neutral-600 text-sm hover:bg-neutral-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ‹
          </button>
          {pageList.map((p, idx) =>
            p === '...' ? (
              <span key={`dots-${idx}`} className="px-1 text-neutral-600 text-sm">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => setCurrent(p)}
                className={cn(
                  'min-w-[32px] h-8 px-2 rounded text-sm transition-colors',
                  p === current
                    ? 'bg-primary-600 text-white'
                    : 'text-neutral-600 hover:bg-neutral-50 border border-neutral-300'
                )}
              >
                {p}
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setCurrent(Math.min(totalPages, current + 1))}
            disabled={current >= totalPages}
            className="h-8 w-8 inline-flex items-center justify-center rounded border border-neutral-300 text-neutral-600 text-sm hover:bg-neutral-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ›
          </button>
        </div>
      </div>

      {/* 弹窗 */}
      <VoidOrderModal
        open={voidModalOpen}
        onClose={() => {
          if (!actionLoading) {
            setVoidModalOpen(false)
            setSelectedOrder(null)
          }
        }}
        onConfirm={handleConfirmVoid}
        loading={actionLoading}
      />
      <CloseOrderModal
        open={closeModalOpen}
        onClose={() => {
          if (!actionLoading) {
            setCloseModalOpen(false)
            setSelectedOrder(null)
          }
        }}
        onConfirm={handleConfirmClose}
        loading={actionLoading}
      />
      <RemarkModal
        open={remarkModalOpen}
        onClose={() => {
          if (!actionLoading) {
            setRemarkModalOpen(false)
            setSelectedOrder(null)
          }
        }}
        onConfirm={handleConfirmRemark}
        loading={actionLoading}
      />
      <RefundOrderModal
        open={refundModalOpen}
        order={selectedOrder}
        onClose={() => {
          if (!actionLoading) {
            setRefundModalOpen(false)
            setSelectedOrder(null)
          }
        }}
        onConfirm={handleConfirmRefund}
        loading={actionLoading}
      />
      <RequestApprovalModal
        open={approvalOpen}
        onClose={() => setApprovalOpen(false)}
        draft={approvalDraft}
        onSubmitted={() => {
          setApprovalOpen(false)
          toast.success('已提交审批：管理员通过后再点一次退款')
        }}
      />

      {/* 确认动作弹框（issue #6664 第 4 条）：与仓内自研 Modal 同一世界观；
          取消 ⇒ 不发请求；在飞 ⇒ 按钮 disabled（防连点重复请求） */}
      <Modal
        open={confirmAction !== null}
        onClose={() => {
          if (!confirming) setConfirmAction(null)
        }}
        title={confirmAction?.kind === 'payment' ? '确认已收到客户付款' : '确认客户已收到货物'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAction(null)} disabled={confirming}>
              取消
            </Button>
            <Button onClick={() => void runConfirmAction()} loading={confirming}>
              确认
            </Button>
          </>
        }
      >
        <p className="text-sm text-neutral-600">
          {confirmAction?.kind === 'payment'
            ? `将订单 ${confirmAction?.order.orderNo ?? ''} 标记为「已付款」，并进入待发货。`
            : `将订单 ${confirmAction?.order.orderNo ?? ''} 标记为「已完成」。`}
        </p>
        <p className="mt-2 text-sm text-neutral-600">
          该动作会写入订单状态、不可撤销，请确认后再提交。
        </p>
        {confirmAction?.kind === 'payment' && (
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
        )}
      </Modal>
    </div>
  )
}
