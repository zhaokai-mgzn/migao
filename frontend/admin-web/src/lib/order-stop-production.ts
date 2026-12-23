import request from './request'
import type { ApiResponse } from '@/types'

/** POST /api/admin/orders/{id}/stop-production 响应（issue #10418） */
export interface OrderStopProductionResult {
  old_processing_order_id?: string
  old_processing_order_no?: string
  new_processing_order_id?: string
  new_processing_order_no?: string
  revoked_operation_ids?: string[]
  carried_operations?: Array<{
    operation_id: string
    operation_name?: string | null
    order_item_id?: string | null
    set_no?: string | null
    done_qty?: number
  }>
  unmatched_operations?: Array<{
    operation_id: string
    operation_name?: string | null
    order_item_id?: string | null
    set_no?: string | null
    done_qty?: number
  }>
}

/**
 * 改单后截停生产流程并重新生成加工单（issue #10418）。
 * `revokeOperationIds` = 操作员勾选要撤销已报工、重新报工的工序实例 id；不传 = 全部继承进度。
 */
export function stopProduction(id: string, revokeOperationIds: string[]) {
  return request.post<ApiResponse<OrderStopProductionResult>>(
    `/api/admin/orders/${id}/stop-production`,
    { revokeOperationIds },
  )
}
