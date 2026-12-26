import request from './request'
import type { ApiResponse, PageResponse, ReceivableReconciliationItem } from '@/types'

export interface FinanceReconciliationQuery {
  page?: number
  size?: number
  startDate?: string
  endDate?: string
  keyword?: string
  creator?: string
  paymentMethod?: string
}

export interface FinanceReconciliationExportQuery {
  startDate?: string
  endDate?: string
  keyword?: string
  creator?: string
  paymentMethod?: string
}

export interface ReconciliationConfirmFailure {
  orderId: string
  orderNo?: string | null
  reason: string
}

export interface ReconciliationConfirmResult {
  successCount: number
  failedCount: number
  failures: ReconciliationConfirmFailure[]
}

/**
 * 应收对账（issue #10465）：列表筛选、全量 Excel 导出、对账后批量确认收款。
 * `lib/api.ts` 有只许向下的行数棘轮 ⇒ 新接口面放独立文件，再由 api.ts 映射到 financeApi。
 */
export const financeReconciliationApi = {
  getReconciliation: (params?: FinanceReconciliationQuery) =>
    request.get<ApiResponse<PageResponse<ReceivableReconciliationItem>>>(
      '/api/admin/finance/reconciliation',
      { params },
    ),

  exportReconciliation: (params?: FinanceReconciliationExportQuery) =>
    request.get<Blob>('/api/admin/finance/reconciliation/export', { params, responseType: 'blob' }),

  confirmReconciliationPayments: (orderIds: string[]) =>
    request.post<ApiResponse<ReconciliationConfirmResult>>(
      '/api/admin/finance/reconciliation/confirm-payments',
      { orderIds },
    ),
}
