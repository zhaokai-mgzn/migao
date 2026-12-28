import request from './request'
import type { ApiResponse } from '@/types'
import type { BatchLossStats } from '@/types/batch-loss'

/** 批次损耗统计读面（V277 / issue #10745）：已结清批次的损耗汇总 + 逐批次行 */
export const batchLossApi = {
  stats: (params: { productId?: string; skuId?: number }) =>
    request.get<ApiResponse<BatchLossStats>>('/api/admin/batch-stock/loss-stats', { params }),
}
