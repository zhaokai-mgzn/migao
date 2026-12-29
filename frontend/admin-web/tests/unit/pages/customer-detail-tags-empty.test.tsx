// case_ids: UI-133, CU-014, UI-219
/**
 * 2026-12-29（issue #10837）：客户详情页按用户要求去掉「标签」模块。
 * 原「标签空态引导」用例失去被测对象 ⇒ 改判为「标签模块不出入口」：
 * 即使后端仍返回 tags 数据，详情页也不渲染标签区、不给添加标签入口、不去拉标签定义。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  getCustomer: vi.fn(),
  getCustomerTags: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/lib/use-route-id', () => ({ useRouteId: () => 'cus-001' }))

vi.mock('@/lib/customer-payment-identity-api', () => ({
  customerPaymentIdentityApi: {
    list: vi.fn(async () => ({ data: { data: [] } })),
    add: vi.fn(async () => ({ data: { data: { id: 'i1' } } })),
    remove: vi.fn(async () => ({ data: { data: null } })),
  },
}))

vi.mock('@/lib/api', () => ({
  customerApi: {
    getCustomer: (...args: unknown[]) => h.getCustomer(...args),
    getCustomerTags: (...args: unknown[]) => h.getCustomerTags(...args),
    getCredit: vi.fn(async () => ({ data: { data: null } })),
    updateCustomer: vi.fn(async () => ({ data: { success: true } })),
  },
  orderApi: {
    getPaymentMethodOptions: vi.fn(async () => ({ data: { data: [] } })),
  },
}))

import CustomerDetailPage from '@/app/(dashboard)/customers/[id]/CustomerDetail'

describe('客户详情「标签」模块已移除（issue #10837）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getCustomer.mockResolvedValue({
      data: {
        data: {
          id: 'cus-001',
          profile: { id: 'cus-001', wechatNickname: '张三', phone: '13800138000' },
          tags: [{ id: 't1', name: '优质', color: '#48618f' }],
          orders: [],
          sessions: [],
        },
      },
    })
    h.getCustomerTags.mockResolvedValue({ data: { data: [{ id: 't1', name: '优质', color: '#48618f' }] } })
  })

  it('详情页不渲染标签区、不提供添加标签入口，也不拉取标签定义', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => expect(screen.getAllByText('张三').length).toBeGreaterThan(0))

    expect(screen.queryByRole('button', { name: '添加标签' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('customer-tag-empty')).not.toBeInTheDocument()
    expect(screen.queryByText('优质')).not.toBeInTheDocument()
    expect(h.getCustomerTags).not.toHaveBeenCalled()
    // 负控：新排版的核心模块仍在
    expect(screen.getByTestId('customer-info-card')).toBeInTheDocument()
    expect(screen.getByTestId('customer-payment-card')).toBeInTheDocument()
  })
})
