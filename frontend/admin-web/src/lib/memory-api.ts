import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 管理端 AI 记忆（issue #9725 F2）。
 *
 * 与 ai-agent 的 `GET/DELETE /memories`（顾客自助面）区分：这里走 admin-api，
 * 身份是管理员，按 `userId` 查删，权限 `system:manage`、删除写审计。
 */
export interface MemoryRow {
  id: string
  userId: string
  agentType: string
  type: string
  key: string
  value: string
  importance: number | null
  createdAt: string | null
  updatedAt: string | null
}

export interface MemoryStats {
  total: number
  byAgentType: { agentType: string; count: number }[]
  topKeys: { agentType: string; key: string; count: number }[]
}

export const memoryApi = {
  list: (userId: string, agentType?: string) =>
    request.get<ApiResponse<MemoryRow[]>>('/api/admin/settings/memories', {
      params: { userId, ...(agentType ? { agentType } : {}) },
    }),

  /** F4 读数（issue #9725）：只回聚合，不含任何记忆值。 */
  stats: () => request.get<ApiResponse<MemoryStats>>('/api/admin/settings/memories/stats'),

  remove: (id: string) =>
    request.delete<ApiResponse<{ deleted: boolean }>>(`/api/admin/settings/memories/${id}`),
}
