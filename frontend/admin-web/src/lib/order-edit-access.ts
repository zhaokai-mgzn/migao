/**
 * 订单内容是否可修改的前端显示判据（issue #10387）—— 与后端
 * `OrderStatusTransitions.assertContentEditable` / `OrderEntityWriteService.updatePendingOrderContent`
 * 同一口径（界面不给死路；真正闸门仍在服务端）：
 *
 * - 待付款（`pending`）：可改（若已加载到活跃加工单，则要求它是初始化态 `generated`；
 *   未加载到（无权限/尚未读到）时维持既有行为，交给服务端兜底）；同理待付款/已确认/生产中/已打包；
 * - 其他状态：只有关联的活跃加工单仍是 `generated`（初始化态）时才可改；
 * - 已作废、已发货、已完成、已取消：不可改。
 */
import type { Order, ProcessingOrder } from '@/types'

const PENDING = new Set(['pending', 'pending_payment'])
const EDITABLE_WITH_INITIAL_WORK_ORDER = new Set([
  'pending',
  'pending_payment',
  'confirmed',
  'pending_shipment',
  'producing',
  'packed',
])

export function canEditOrderContent(
  order: Pick<Order, 'status' | 'voidedAt'> | null | undefined,
  processingOrder: Pick<ProcessingOrder, 'status'> | null | undefined,
): boolean {
  if (!order || order.voidedAt) return false
  const status = String(order.status ?? '').toLowerCase()
  if (PENDING.has(status)) {
    return !processingOrder || processingOrder.status === 'generated'
  }
  return (
    processingOrder?.status === 'generated' && EDITABLE_WITH_INITIAL_WORK_ORDER.has(status)
  )
}
