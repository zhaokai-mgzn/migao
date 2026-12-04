import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 工作台「顾客档案」API（issue #9574）。
 *
 * 口径：**新客户 = 没有客户档案**；`POST customer/create` 或 `customer/bind` 成功后 stage=old。
 * 手机号来自客户档案；企微不提供手机号，未留就是 null。
 */

export interface AgentSessionCustomerOrder {
  orderNo: string
  totalAmount: number | null
  orderStatus: string
  createdAt: string | null
}

export interface AgentSessionCustomer {
  customerId: string | null
  name: string | null
  phone: string | null
  tags: unknown
  ownerName: string | null
  stage: 'new' | 'old'
  totalOrders: number | null
  lastOrderAt: string | null
  afterSalesCount: number | null
  recentOrders: AgentSessionCustomerOrder[]
  boundAt: string | null
}

export interface KfCustomerCandidate {
  customerId: string
  name: string | null
  phone: string | null
  totalOrders: number | null
  lastOrderAt: string | null
}

export interface KfCustomerCreateBody {
  name: string
  phone?: string
}

export const kfCustomerApi = {
  get: (sessionId: string) =>
    request.get<ApiResponse<AgentSessionCustomer>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer`,
    ),
  candidates: (sessionId: string, keyword: string) =>
    request.get<ApiResponse<KfCustomerCandidate[]>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer/candidates`,
      { params: { keyword } },
    ),
  bind: (sessionId: string, customerId: string) =>
    request.post<ApiResponse<AgentSessionCustomer>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer/bind`,
      { customerId },
    ),
  create: (sessionId: string, body: KfCustomerCreateBody) =>
    request.post<ApiResponse<AgentSessionCustomer>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer/create`,
      body,
    ),
}
