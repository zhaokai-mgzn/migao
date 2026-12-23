import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 下单时的**批次库存预览**（issue #10422）。
 *
 * `frontend/admin-web/src/lib/api.ts` 有只许向下的行数棘轮 ⇒ 新接口面放新文件。
 * 入参是「即将提交的那一份」明细（与创建订单同一形状），服务端用与派单同一个快照构建器 /
 * 可满足性判据逐行回读数；不落库，只用于下单界面提前提醒「这一行有没有能裁出它的批次」。
 */
export interface OrderStockPreviewItemPayload {
  productId?: string
  productName?: string
  quantity?: number
  width?: number
  height?: number
  sellingMethod?: string
  rollCount?: number
  rollLengthM?: number
  processingInfo?: unknown
}

export interface OrderStockPreviewLine {
  index: number
  productName?: string | null
  needsBatch: boolean
  requiredMeters?: number | null
  maxBatchRemaining?: number | null
  batchSufficient: boolean
  message?: string | null
}

export interface OrderStockPreviewResult {
  items: OrderStockPreviewLine[]
}

/** 下单库存预览（`order:list`；**不落库**）—— 批次能否满足这一行 */
export const orderStockPreviewApi = {
  preview: (data: { items: OrderStockPreviewItemPayload[] }) =>
    request.post<ApiResponse<OrderStockPreviewResult>>('/api/admin/orders/stock-preview', data),
}
