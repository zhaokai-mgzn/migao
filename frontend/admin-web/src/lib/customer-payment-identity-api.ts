import request from './request'
import type { ApiResponse } from '@/types'

export type CustomerPaymentIdentityChannel = 'wechat' | 'alipay' | 'bank' | 'all'

export interface CustomerPaymentIdentity {
  id: string
  channel: CustomerPaymentIdentityChannel
  payerName: string
  accountTail?: string | null
  note?: string | null
  source: 'manual' | 'learned'
  createdAt?: string | null
}

export interface CustomerPaymentIdentityInput {
  channel: CustomerPaymentIdentityChannel
  payerName: string
  payerAccount?: string
  note?: string
}

/** 客户付款身份（issue #10479）。 */
export const customerPaymentIdentityApi = {
  list: (customerId: string) =>
    request.get<ApiResponse<CustomerPaymentIdentity[]>>(
      `/api/admin/customers/${customerId}/payment-identities`,
    ),

  add: (customerId: string, input: CustomerPaymentIdentityInput) =>
    request.post<ApiResponse<CustomerPaymentIdentity>>(
      `/api/admin/customers/${customerId}/payment-identities`,
      input,
    ),

  remove: (customerId: string, identityId: string) =>
    request.delete<ApiResponse<void>>(
      `/api/admin/customers/${customerId}/payment-identities/${identityId}`,
    ),
}
