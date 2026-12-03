import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 知识缺口（issue #9523）：顾客/同事问过但知识库没答上的问题。
 *
 * 读写分属两层：**写面在 ai-agent**（`knowledge_search` 未命中时旁路 upsert），
 * 本客户端只消费商家端读面与「忽略」。独立成文件而不是塞 `lib/api.ts`
 * （后者在 LOC 棘轮冻结清单里）。
 */
export interface KnowledgeGap {
  id: number | string
  queryText: string
  category?: string | null
  /** 被问次数（同 query upsert 累加） */
  hitCount: number
  status: 'open' | 'ignored'
  firstSeenAt?: string | null
  lastSeenAt?: string | null
}

export const knowledgeGapApi = {
  /** 待补清单：窗口内出现过、未忽略，按被问次数倒序。 */
  list: (params: { days?: number; limit?: number } = {}) =>
    request.get<ApiResponse<KnowledgeGap[]>>('/api/admin/knowledge/gaps', {
      params: { days: 30, limit: 50, ...params },
    }),

  /** 忽略：不删除（留行可追溯），只从清单里拿掉。 */
  ignore: (id: number | string) =>
    request.post<ApiResponse<KnowledgeGap>>(`/api/admin/knowledge/gaps/${id}/ignore`),
}
