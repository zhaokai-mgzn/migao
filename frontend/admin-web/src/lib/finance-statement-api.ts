import request from './request'
import type { ApiResponse, PageResponse } from '@/types'

export type StatementChannel = 'wechat' | 'alipay' | 'bank'

export interface StatementRecognizedRow {
  transactionTime?: string | null
  transactionNo?: string | null
  amount?: number | null
  direction?: string | null
  payerName?: string | null
  payerAccount?: string | null
  payerAccountHash?: string | null
  summary?: string | null
  confidence?: number | null
  lowConfidence?: boolean
  warnings?: string[]
}

export interface StatementRecognitionResult {
  degraded: boolean
  message?: string | null
  rows: StatementRecognizedRow[]
}

export interface StatementRowInput {
  transactionTime?: string | null
  transactionNo?: string | null
  amount: number
  direction?: string | null
  payerName?: string | null
  payerAccount?: string | null
  payerAccountHash?: string | null
  summary?: string | null
  confidence?: number | null
}

export interface StatementImportResult {
  importId: string
  recognizedCount: number
  insertedCount: number
  duplicateCount: number
  skippedCount: number
  message?: string | null
}

export interface StatementCandidate {
  orderId: string
  orderNo?: string | null
  customerName?: string | null
  amount?: number | null
  createdAt?: string | null
  status?: string | null
  score: number
  withinDefaultWindow: boolean
  reasons: string[]
}

export interface StatementLine {
  id: string
  importId: string
  channel: StatementChannel
  transactionNo?: string | null
  transactionTime?: string | null
  amount: number
  direction: string
  payerName?: string | null
  payerAccount?: string | null
  summary?: string | null
  status: 'draft' | 'confirmed' | 'ignored'
  matchStatus: 'unmatched' | 'suggested' | 'proposed' | 'matched'
  matchedOrderId?: string | null
  matchedOrderNo?: string | null
  matchedCustomerName?: string | null
  matchMode?: 'auto' | 'manual' | null
  matchScore?: number | null
  matchReason?: string | null
  candidates?: StatementCandidate[]
  confirmedAt?: string | null
}

export interface StatementAutoMatchResult {
  total: number
  proposed: number
  suggested: number
  unmatched: number
  message?: string | null
}

export interface StatementFinalizeResult {
  confirmedCount: number
  paymentConfirmedCount: number
  identitySavedCount: number
  warnings: string[]
}

/** 账单流水对账（issue #10479）：图片识别、导入草稿、自动/人工匹配、最终确认。 */
export const financeStatementApi = {
  recognize: (channel: StatementChannel, imageUrls: string[]) =>
    request.post<ApiResponse<StatementRecognitionResult>>('/api/admin/finance/statement-imports/recognize', {
      channel,
      imageUrls,
    }),

  importRows: (payload: {
    channel: StatementChannel
    imageUrls: string[]
    rows: StatementRowInput[]
  }) =>
    request.post<ApiResponse<StatementImportResult>>('/api/admin/finance/statement-imports', payload),

  list: (params: { page?: number; size?: number; status?: string; channel?: string; keyword?: string }) =>
    request.get<ApiResponse<PageResponse<StatementLine>>>('/api/admin/finance/statement-lines', { params }),

  autoMatch: () =>
    request.post<ApiResponse<StatementAutoMatchResult>>('/api/admin/finance/statement-lines/auto-match'),

  manualMatch: (lineId: string, orderId: string, savePaymentIdentity: boolean) =>
    request.post<ApiResponse<{ message: string }>>(
      `/api/admin/finance/statement-lines/${lineId}/match`,
      { orderId, savePaymentIdentity },
    ),

  unmatch: (lineId: string) =>
    request.post<ApiResponse<{ message: string }>>(`/api/admin/finance/statement-lines/${lineId}/unmatch`),

  ignore: (lineId: string) =>
    request.post<ApiResponse<{ message: string }>>(`/api/admin/finance/statement-lines/${lineId}/ignore`),

  searchOrders: (keyword: string) =>
    request.get<ApiResponse<StatementCandidate[]>>('/api/admin/finance/statement-lines/order-search', {
      params: { keyword },
    }),

  finalize: (items: { lineId: string; confirmPayment: boolean }[], savePaymentIdentities: boolean) =>
    request.post<ApiResponse<StatementFinalizeResult>>('/api/admin/finance/statement-lines/finalize', {
      items,
      savePaymentIdentities,
    }),
}
