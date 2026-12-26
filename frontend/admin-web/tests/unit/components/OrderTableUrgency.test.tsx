// case_ids: PR-079, OR-084
//
// PR-079（issue #5177）时期订单列表曾展示「加急徽标 + 到货日」。
// issue #10594（2026-12-26 用户裁定）：列表字段固定为 10 列，加急 / 打印 / 采购明细等列已下线；
// 交付日期列仍保留。本文件保留执行点，钉住新的可见面。
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import OrderTable from '@/components/orders/OrderTable'
import type { Order } from '@/types'

const noop = () => {}

const order = (over: Partial<Order>): Order =>
  ({
    id: 'order-001',
    orderNo: 'MG-0001',
    status: 'pending_shipment',
    totalAmount: 299,
    actualAmount: 299,
    customerName: '测试客户',
    customerPhone: '13800000000',
    hasProcessing: false,
    createdAt: '2026-06-15T10:00:00Z',
    items: [],
    ...over,
  }) as Order

const renderTable = (orders: Order[]) =>
  render(
    <OrderTable
      orders={orders}
      loading={false}
      onView={noop}
      onRemark={noop}
    />,
  )

describe('OrderTable · 列表不再展示加急列，交付日期仍在（issue #10594）', () => {
  it('表头没有「加急」；「交付日期」仍在', () => {
    renderTable([order({})])
    expect(screen.queryByRole('columnheader', { name: '加急' })).toBeNull()
    expect(screen.getByRole('columnheader', { name: '交付日期' })).toBeInTheDocument()
  })

  it('加急单在列表上没有加急徽标；交付日期按服务端值显示', () => {
    renderTable([
      order({ isUrgent: true, requiredDeliveryDate: '2026-09-30' }),
    ])
    expect(screen.queryByText('加急')).toBeNull()
    expect(screen.getByTestId('order-delivery-order-001')).toHaveTextContent('2026-09-30')
  })

  it('未指定交付日期仍显示「未指定」；缺省 isUrgent 不编造加急标记', () => {
    renderTable([order({ isUrgent: false, requiredDeliveryDate: null })])
    expect(screen.queryByText('加急')).toBeNull()
    expect(screen.getByTestId('order-delivery-order-001')).toHaveTextContent('未指定')
  })
})
