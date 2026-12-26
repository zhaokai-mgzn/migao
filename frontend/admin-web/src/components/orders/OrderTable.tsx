'use client'

import { Fragment } from 'react'
import { ArrowDown, Copy } from 'lucide-react'
import { useRowClickGuard } from '@/lib/row-click-guard'
import { toast } from 'sonner'
import type { OrderBrief, OrderBriefItem } from '@/types'
import { normalizeOrderStatus } from '@/types'
import { Button, RowActionLink } from '@/components/ui'
import DateTimeCell from '@/components/common/DateTimeCell'
import OrderStatusBadge from './OrderStatusBadge'
import RemarkPopover from './RemarkPopover'
import {
  DEFAULT_ORDER_COLUMN_PREFS,
  visibleOrderColumnKeys,
  type OrderColumnKey,
  type OrderColumnPrefs,
} from './order-columns'

/**
 * #1289: 获取备注列触发器的预览文本。
 * 优先使用 order.remark（旧字符串），否则从 order.remarks[] 取最新一条的 content。
 */
function getRemarkPreview(order: OrderBrief): string {
  if (order.remark) {
    return order.remark.replace(/^\[[\d\-:\s]+\]\s*/gm, '')
  }
  if (order.remarks && order.remarks.length > 0) {
    const sorted = [...order.remarks].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )
    return sorted[0].content
  }
  return ''
}

export interface OrderTableProps {
  /** 🔴 issue #6882：列表行是**列表形态**（明细没有 `id`/`skuCode`，但有 `productCode`= 真货号）。 */
  orders: OrderBrief[]
  loading: boolean
  onView: (order: OrderBrief) => void
  onRemark: (order: OrderBrief) => void
  /** 订单作废（issue #10182）：管理员专用；缺省/无权限 ⇒ 不渲染入口 */
  onVoid?: (order: OrderBrief) => void
  /** 去发货页（既有整页发货表单）：待发货行展示 */
  onGoShipPage?: (order: OrderBrief) => void
  onRefund?: (order: OrderBrief) => void
  onConfirmPayment?: (order: OrderBrief) => void
  /**
   * 表体空态文案（issue #6733）。
   *
   * 🔴 本组件用的是**自有表体空态行**（不是共享 `ui/Table`），而「这次读到底成没成」是**页面**的事
   * （`/orders` 的 `loadError`）—— 组件自己看不见它。默认 `'暂无数据'` 保持改前行为不变；
   * 页面在读失败时传**空串**（失败原因由常驻失败面说），否则一屏会出现三种说法打架。
   */
  emptyText?: string
  /**
   * 列顺序 / 显隐（issue #10303）。缺省 = issue #10594 用户指定的 10 列默认列序。
   * 订单号 / 操作两列固定，由 `visibleOrderColumnKeys` 归一化保证。
   */
  columnPrefs?: OrderColumnPrefs
}

function formatNumber(value: number | undefined): string {
  if (value === undefined || value === null) return '0'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

/** 金额展示：`formatNumber(x) + '元'` 的拼接写法避免触发币符重复守卫（formatNumber 不带 ¥）。 */
function formatYuan(value: number | undefined): string {
  return formatNumber(value) + '元'
}

function formatOptionalYuan(value: number | undefined): string {
  return typeof value === 'number' && !Number.isNaN(value) ? formatYuan(value) : '—'
}

function formatOptionalMeters(value: number | undefined): string {
  return typeof value === 'number' && !Number.isNaN(value) ? `${formatNumber(value)}米` : '—'
}

/** 从订单行 `processingInfo` 取加工项名称（唯一数据源，不另算加工费）。 */
function processingItemNames(info: unknown): string[] {
  if (info === null || typeof info !== 'object' || Array.isArray(info)) return []
  const blob = info as Record<string, unknown>
  const raw = Array.isArray(blob.processingItems)
    ? blob.processingItems
    : Array.isArray(blob.processing_items)
      ? blob.processing_items
      : []
  const names: string[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const name = (entry as Record<string, unknown>).name
    if (typeof name === 'string' && name.trim() !== '' && !names.includes(name.trim())) {
      names.push(name.trim())
    }
  }
  return names
}

/** 订单号复制（issue #8011）：17 位纯数字手抄必错，给一个**明确的**复制入口 */
async function copyOrderNo(orderNo: string) {
  try {
    await navigator.clipboard.writeText(orderNo)
    toast.success('订单号已复制')
  } catch {
    // 复制失败不能静默（否则用户以为已复制、粘出来是旧内容）—— 给出可执行的手动路径
    toast.error('复制失败，请手动选中订单号复制')
  }
}

export default function OrderTable({
  orders,
  loading,
  onView,
  onRemark,
  onVoid,
  onGoShipPage,
  onRefund,
  onConfirmPayment,
  emptyText = '暂无数据',
  columnPrefs,
}: OrderTableProps) {
  // 可见列（顺序 + 显隐）是表头 / 数据格 / 空态 colSpan 的唯一来源（issue #10303）。
  // 订单号 / 操作固定在首、末（归一化保证），其余列参与自定义。
  const visibleColumnKeys = visibleOrderColumnKeys(columnPrefs ?? DEFAULT_ORDER_COLUMN_PREFS)
  const visibleColumnCount = visibleColumnKeys.length
  const middleColumnKeys = visibleColumnKeys.filter(
    (key) => key !== 'orderNo' && key !== 'actions',
  )

  // issue #10561：行点击守卫 —— 横向滑动/拖拽不触发行跳转，只认真正的单击。
  const rowClickGuard = useRowClickGuard(onView)

  /**
   * 行内操作（issue #10594）：只保留用户指定的可执行动作，按钮纵向排列、备注固定最后。
   *
   * 主行动只有待付款的「收款」；发货不再从列表直接发起（保留「去发货页」），
   * 确认收货 / 关闭订单不在列表展示（订单详情页仍保留）。权限与业务条件不变。
   */
  const renderActions = (order: OrderBrief) => {
    const displayStatus = normalizeOrderStatus(order.status as string)
    // 后端允许退款的状态：confirmed / producing / shipped / completed
    // （前端展示态 pending_shipment 同时覆盖 confirmed + producing）
    const refundable = ['pending_shipment', 'shipped', 'completed'].includes(displayStatus)
    // 已退款标记：refundAmount > 0（退款不再把订单置为 cancelled，订单保持原状态）
    const alreadyRefunded = (order.refundAmount ?? 0) > 0

    const primary: { key: string; label: string; onClick: () => void } | null =
      displayStatus === 'pending_payment' && onConfirmPayment
        ? { key: 'payment', label: '收款', onClick: () => onConfirmPayment(order) }
        : null

    const actions: { key: string; label: string; onClick: () => void }[] = []
    if (displayStatus === 'pending_shipment' && onGoShipPage) {
      actions.push({ key: 'ship-page', label: '去发货页', onClick: () => onGoShipPage(order) })
    }
    actions.push({ key: 'view', label: '查看详情', onClick: () => onView(order) })
    if (onVoid && displayStatus !== 'closed' && displayStatus !== 'refund') {
      actions.push({ key: 'void', label: '作废订单', onClick: () => onVoid(order) })
    }
    if (refundable && !alreadyRefunded && onRefund) {
      actions.push({ key: 'refund', label: '处理退款', onClick: () => onRefund(order) })
    }
    // 已作废订单仅展示：备注是写操作（后端 422），这里也不再给出可点入口。
    // issue #10591：备注固定排在操作列表最后；关闭订单按钮不再出现在列表（详情页仍可关闭）。
    if (!order.voidedAt) {
      actions.push({ key: 'remark', label: '备注', onClick: () => onRemark(order) })
    }

    return (
      <div className="flex flex-col items-start gap-1 whitespace-nowrap" data-testid={`order-actions-${order.id}`}>
        {primary && (
          // 行内主行动走 `ghost`（§32.2 / §32.4：表格行内不用实心主色 —— 一屏至多一个 primary，
          // 那一个是页面头的「新增订单」）
          <span data-testid={`order-primary-${order.id}`}>
            <Button
              variant="ghost"
              size="sm"
              // issue #10565 F14：主行动也一起到 ≥40px 命中区（Button 的 sm 只有 h-8 = 32px）
              className="px-2 min-h-10"
              type="button"
              onClick={(e) => {
                // 整行点击进详情：操作按钮自己的点击不得冒泡成一次跳转
                e.stopPropagation()
                primary.onClick()
              }}
            >
              {primary.label}
            </Button>
          </span>
        )}
        {primary && (
          // issue #10565 F14：主行动与其余动作之间加装饰分隔线（不进无障碍树、不算按钮）
          <span
            aria-hidden="true"
            data-testid="order-actions-separator"
            className="h-px self-stretch bg-neutral-200"
          />
        )}
        {actions.map((action) => (
          <Fragment key={action.key}>
            {/* issue #10565 F14：不可逆的「作废订单」走 danger tone，并在它之前加分隔线——
                危险动作与普通动作在权重与分组上都能区分（改前与「查看详情」同色）。 */}
            {action.key === 'void' && (
              <span
                aria-hidden="true"
                data-testid="order-actions-separator"
                className="h-px self-stretch bg-neutral-200"
              />
            )}
            <RowActionLink
              size="sm"
              hitArea="comfortable"
              tone={action.key === 'void' ? 'danger' : 'primary'}
              data-testid={`order-action-${action.key}-${order.id}`}
              onClick={action.onClick}
            >
              {action.label}
            </RowActionLink>
          </Fragment>
        ))}
      </div>
    )
  }

  return (
    // issue #10565 F20 追补：`min-w-0` 让宽表只在本容器内横向滚动，不把页面根 / 卡片撑宽
    <div data-testid="orders-table-scroll" className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-neutral-50 text-neutral-600">
          <tr className="bg-neutral-50 text-left text-neutral-600">
            {/* 选择列已移除（issue #8052）。订单号固定首列（issue #10594）。 */}
            <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">订单号</th>
            {/* 中间列（收货人信息 / 采购商品 / 订单金额 / 下单时间 / 交付日期 / 制单人 / 备注 /
                订单状态）：顺序与显隐来自列偏好（issue #10303），表头与数据格同源。 */}
            {middleColumnKeys.map((key) => renderOrderColumnHeader(key))}
            {/* 操作（issue #6717）：**右缘冻结**，保证行操作在任意横向滚动位置可达。 */}
            <th className="sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作</th>
          </tr></thead>

        <tbody>
          {loading ? (
            <tr>
              <td colSpan={visibleColumnCount} className="px-4 py-16 text-center text-neutral-600">
                加载中…
              </td>
            </tr>
          ) : orders.length === 0 ? (
            <tr>
              <td data-testid="orders-empty" colSpan={visibleColumnCount} className="px-4 py-16 text-center text-neutral-600">
                {/* 🔴 issue #6733：`emptyText` 由页面传入 —— 读失败时传空串（别把「读不到」说成「没有订单」）。 */}
                {emptyText}
              </td>
            </tr>
          ) : (
            orders.map((order) => (
              // issue #6717：行背景**显式**声明在 `<tr>` 上（`sticky right-0` 的「操作」列
              // 横滚时不得让下层内容穿透）。
              // 整行点击进详情（2026-11-07 用户裁定）：非操作区域点击 ⇒ 跳 `/orders/{id}`。
              <tr
                key={order.id}
                data-testid={`order-row-${order.id}`}
                className="border-b border-neutral-100 bg-white align-top transition-colors hover:bg-neutral-50 cursor-pointer"
                onPointerDown={rowClickGuard.onPointerDown}
                onPointerCancel={rowClickGuard.onPointerCancel}
                onClick={(event) => rowClickGuard.handleRowClick(order, event)}
              >
                {/* 订单号（issue #8011：手抄必错 ⇒ 单元格内给复制入口） */}
                <td className="pl-4 pr-4 py-1 font-mono text-neutral-800 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    {order.orderNo || order.id}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-1"
                      aria-label="复制订单号"
                      data-testid={`order-copy-${order.id}`}
                      onClick={(e) => {
                        // 复制不是进详情：别让一次复制顺手把当前页跳走
                        e.stopPropagation()
                        void copyOrderNo(order.orderNo || order.id)
                      }}
                      icon={<Copy className="h-3.5 w-3.5" />}
                    />
                  </span>
                </td>

                {/* 中间列（顺序 / 显隐与表头同源 —— issue #10303） */}
                {middleColumnKeys.map((key) => renderOrderColumnCell(key, order))}

                {/* 操作（issue #6717）：右缘冻结；issue #6729：冻结格自己声明不透明底色，防穿透。 */}
                <td
                  className="sticky right-0 z-10 border-l border-neutral-100 bg-white pl-2 pr-2 py-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  {renderActions(order)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 中间列的**表头**（issue #10303）：列序 / 显隐由 `columnPrefs` 决定。
 * 各列的表头口径注释随函数保留。
 */
function renderOrderColumnHeader(key: OrderColumnKey) {
  switch (key) {
    case 'customer':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          收货人信息
        </th>
      )
    case 'products':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap min-w-[240px]">
          采购商品
        </th>
      )
    case 'totalAmount':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          订单金额
        </th>
      )
    case 'createdAt':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          <span className="inline-flex items-center gap-1">
            下单时间
            <ArrowDown className="w-3.5 h-3.5 text-neutral-400" />
          </span>
        </th>
      )
    case 'creator':
      // 制单人（issue #5835）：建单的 B 端操作者（`orders.created_by_name` 快照）。
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          制单人
        </th>
      )
    case 'deliveryDate':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          交付日期
        </th>
      )
    case 'remark':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          备注
        </th>
      )
    case 'status':
      return (
        <th key={key} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
          订单状态
        </th>
      )
    default:
      return null
  }
}

/**
 * 中间列的**数据格**（issue #10303）：与 `renderOrderColumnHeader` 同序。
 */
function renderOrderColumnCell(key: OrderColumnKey, order: OrderBrief) {
  switch (key) {
    case 'customer':
      return (
        <td key={key} className="px-4 py-1 min-w-[200px] max-w-[320px]" data-testid={`order-customer-${order.id}`}>
          {/* issue #10335：收货人信息不再省略号截断（电话/地址被截断后看不到全貌）。
              issue #10565 F20：拆成「姓名 / 电话 / 地址」三个带标签的独立行。
              ⚠️ 验收复核追补（issue #10565）：姓名**不得**锁 `whitespace-nowrap` —— 长姓名会把
              「加急 / 打印 / 采购商品」等列压叠，并把订单页撑出页面级横向溢出（1440 / 390 实测）。
              现在：姓名 `whitespace-normal break-words`（安全换行，中文自然断行 / 超长 token 仅在放不下时断）、
              电话保持 `whitespace-nowrap`（号码不被折断）、地址 `break-words`（中文自然换行）；
              全部信息保留（不截断）；整条链（卡片 / 表格滚动容器 / 姓名行 / 值 span）都在 `min-w-0` 约束内，
              宽表只在 `orders-table-scroll` 内横向滚动，不撑宽页面。 */}
          <div
            className="flex min-w-0 flex-col gap-0.5 whitespace-normal leading-snug text-neutral-700"
            title={`姓名：${order.customerName || '—'} 电话：${order.customerPhone || '—'} 地址：${order.customerAddress || '—'}`}
          >
            <div className="flex min-w-0 items-start gap-1" data-testid={`order-customer-name-${order.id}`}>
              <span className="shrink-0 text-neutral-600">姓名</span>
              <span className="min-w-0 whitespace-normal break-words text-neutral-800">{order.customerName || '—'}</span>
            </div>
            <div className="flex min-w-0 items-start gap-1" data-testid={`order-customer-phone-${order.id}`}>
              <span className="shrink-0 text-neutral-600">电话</span>
              <span className="min-w-0 whitespace-nowrap tabular-nums text-neutral-800">{order.customerPhone || '—'}</span>
            </div>
            <div className="flex min-w-0 items-start gap-1" data-testid={`order-customer-address-${order.id}`}>
              <span className="shrink-0 text-neutral-600">地址</span>
              <span className="min-w-0 whitespace-normal break-words text-neutral-800">{order.customerAddress || '—'}</span>
            </div>
          </div>
        </td>
      )
    case 'products':
      // issue #10594：商品名称 + 货号 + 加工项 + 单价 + 购买米数。
      return (
        <td key={key} className="pl-0 pr-4 py-1 min-w-[240px]" data-testid={`order-products-${order.id}`}>
          {order.items?.length ? (
            <div className="space-y-1 max-w-[360px]">
              {order.items.map((item: OrderBriefItem, itemIdx) => {
                const names = processingItemNames(item.processingInfo)
                return (
                  <div
                    key={item.id ?? `${order.id}-product-${itemIdx}`}
                    className="text-xs leading-snug whitespace-normal break-words"
                  >
                    <div>
                      <span className="text-neutral-900 font-medium">{item.productName}</span>{' '}
                      <span className="text-neutral-600">货号 {item.productCode || '-'}</span>
                    </div>
                    <div className="text-neutral-600">加工项：{names.length > 0 ? names.join('、') : '无'}</div>
                    <div className="text-neutral-600">
                      单价：{formatOptionalYuan(item.unitPrice)}；购买米数：{formatOptionalMeters(item.quantity)}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <span className="text-neutral-600">暂无数据</span>
          )}
        </td>
      )
    case 'totalAmount':
      return (
        <td key={key} className="px-4 py-1 text-right font-mono text-neutral-900 whitespace-nowrap" data-testid={`order-total-${order.id}`}>
          {formatYuan(order.totalAmount)}
        </td>
      )
    case 'createdAt':
      return (
        <td key={key} className="px-4 py-1 whitespace-nowrap" data-testid={`order-created-${order.id}`}>
          <DateTimeCell value={order.createdAt} />
        </td>
      )
    case 'creator':
      // 制单人（issue #5835）：`null` = 未采集 ⇒ 渲染「—」（不静默留空）
      return (
        <td key={key} className="px-4 py-1 whitespace-nowrap text-neutral-700" data-testid={`order-creator-${order.id}`}>
          {order.createdByName || <span className="text-xs text-neutral-600">—</span>}
        </td>
      )
    case 'deliveryDate':
      // 交付日期：`null` = 未指定（不猜、不写死默认）
      return (
        <td key={key} className="px-4 py-1 whitespace-nowrap text-neutral-700" data-testid={`order-delivery-${order.id}`}>
          {order.requiredDeliveryDate || <span className="text-xs text-neutral-600">未指定</span>}
        </td>
      )
    case 'remark':
      return (
        <td key={key} className="px-4 py-1 min-w-[100px] max-w-[160px]" data-testid={`order-remark-${order.id}`}>
          <RemarkPopover remark={order.remark} remarks={order.remarks}>
            {order.remark || (order.remarks && order.remarks.length > 0) ? (
              <span className="text-xs text-neutral-600 block whitespace-normal break-words">
                💬 {getRemarkPreview(order)}
              </span>
            ) : (
              <span className="text-xs text-neutral-600">-</span>
            )}
          </RemarkPopover>
        </td>
      )
    case 'status':
      return (
        <td key={key} className="px-4 py-1 whitespace-nowrap" data-testid={`order-status-${order.id}`}>
          {/* 传原始后端状态（issue #3889）：producing 展示为「生产中」而非归一为待发货 */}
          <OrderStatusBadge status={order.status} voided={!!order.voidedAt} />
        </td>
      )
    default:
      return null
  }
}
