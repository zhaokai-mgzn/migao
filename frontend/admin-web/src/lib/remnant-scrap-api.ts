import request from './request'
import type { ApiResponse, PageResponse } from '@/types'
import type { RawScrapLine } from '@/types/remnant-scrap'

/** 报废原料台账读面（issue #10469）—— 余料台账页的「报废原料」分区。 */
export const remnantScrapApi = {
  list: (params?: { batchNo?: string; orderNo?: string; page?: number; size?: number }) =>
    request.get<ApiResponse<PageResponse<RawScrapLine>>>(
      '/api/admin/production/remnants/raw-scraps',
      { params }
    ),
}
