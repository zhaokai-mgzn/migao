import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 工作台坐席（issue #9567）。
 *
 * 「坐席」= 有 `agent:session` 权限的登录用户；后端首次访问 `/me` 时按
 * `(tenant_id, user_id)` 懒开通一行 `agent_employees`，所以前端不需要"开通坐席"入口。
 *
 * 值班状态的语义是**接单开关**，不是装饰：只有 `online` 参与分配/认领。
 */

export type AgentSeatStatus = 'online' | 'busy' | 'offline'

export interface AgentSeat {
  id: string
  name: string
  status: AgentSeatStatus | string
  activeCount: number
  maxConcurrent: number
}

export const SEAT_STATUS_LABEL: Record<string, string> = {
  online: '接单中',
  busy: '忙碌',
  offline: '离线',
}

export const kfSeatApi = {
  /** 当前登录人的坐席（首次访问会开通）。 */
  me: () => request.get<ApiResponse<AgentSeat>>('/api/admin/agent-sessions/me'),
  /** 切换本人值班状态。 */
  updateStatus: (status: AgentSeatStatus) =>
    request.put<ApiResponse<AgentSeat>>('/api/admin/agent-sessions/me/status', { status }),
  /** 本租户坐席列表（转接选人用）。 */
  list: () => request.get<ApiResponse<AgentSeat[]>>('/api/admin/agent-sessions/agents'),
}