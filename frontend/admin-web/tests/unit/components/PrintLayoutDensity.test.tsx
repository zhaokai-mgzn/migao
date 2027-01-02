// case_ids: UI-190, UI-234, UI-235, UI-248
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

// 单据组件会读企业名 / 收款码；这里只判版式结构，打掉这两个旁路读面
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => '米高布艺' }))
vi.mock('@/lib/use-payment-qrcodes', () => ({
  usePaymentQrcodes: () => ({}),
  peekPaymentQrcodes: () => null,
}))

import ProcessingDoc, {
  PROCESSING_DOC_COLUMNS,
} from '@/components/orders/ProcessingDoc'
import QuotationDoc from '@/components/orders/QuotationDoc'
import SalesDoc from '@/components/orders/SalesDoc'
import type { Order, OrderItem } from '@/types'

const item = (i: number): OrderItem =>
  ({
    id: `item-${i}`,
    productId: `p-${i}`,
    productName: `窗帘${i}`,
    skuCode: `00${i}`,
    quantity: 3,
    unitPrice: 100,
    amount: 300,
    subtotal: 300,
    processingFee: 50,
    width: 3.2,
    height: 2.6,
    processingInfo: {
      colorName: '米白',
      doorWidth: '2.8米',
      formulaText: '韩褶公式：窗宽×褶倍−余量',
      pleat_count: 52,
      processingItems: [{ name: '定型', quantity: 3 }],
      remark: '备注',
    },
  }) as unknown as OrderItem

const order = (count: number): Order =>
  ({
    id: 'order-1',
    orderNo: 'ORD-1',
    customerName: '张三',
    customerPhone: '13800000000',
    customerAddress: '杭州市西湖区',
    totalAmount: count * 350,
    actualAmount: count * 350,
    discountAmount: 0,
    status: 'processing',
    createdAt: '2026-12-01T10:00:00+08:00',
    items: Array.from({ length: count }, (_, i) => item(i + 1)),
  }) as unknown as Order

afterEach(cleanup)

describe('A4 单据自适应版式（issue #10475）', () => {
  it('10 套加工单：套数多 ⇒ compact；每套一份表头 + 20 行数据（主布 + 加工费，issue #11069）', () => {
    render(
      <ProcessingDoc
        order={order(10)}
        processingOrder={{ id: 'po-1', processingOrderNo: 'JG-1', order_kind: 'processing' } as never}
      />
    )
    const root = document.querySelector('.processing-print-area') as HTMLElement
    expect(root.getAttribute('data-density')).toBe('compact')
    expect(document.querySelectorAll('.processing-doc-table thead')).toHaveLength(10)
    expect(document.querySelectorAll('.processing-doc-table thead th')).toHaveLength(
      PROCESSING_DOC_COLUMNS.length * 10
    )
    expect(document.querySelectorAll('.processing-set')).toHaveLength(10)
    expect(document.querySelectorAll('.processing-data-row')).toHaveLength(20)
    expect(root.textContent).toContain('第10套/共10套')
  })

  it('10 套报价单：每套一段（套标题 + 表头 + 用料/费用拆行），compact', () => {
    render(<QuotationDoc order={order(10)} />)
    const root = document.querySelector('.quotation-print-area') as HTMLElement
    expect(root.getAttribute('data-density')).toBe('compact')
    expect(document.querySelectorAll('.quotation-set')).toHaveLength(10)
    expect(document.querySelectorAll('.quotation-set thead th')).toHaveLength(80)
    // 每套 4 行（主布 + 4 条费用明细）
    expect(document.querySelectorAll('[data-testid^="quotation-set-row-"]')).toHaveLength(20)
    expect(document.querySelectorAll('[data-testid^="quotation-set-remark-"]')).toHaveLength(10)
    // 每套一张表、列宽由 colgroup 保持（套与套对齐）
    expect(document.querySelectorAll('.quotation-set colgroup')).toHaveLength(10)
  })

  it('10 套销售单：compact，附加信息合并为每条详情子行', () => {
    render(<SalesDoc order={order(10)} shipments={null} media="a4" />)
    const root = document.querySelector('.sales-print-area') as HTMLElement
    expect(root.getAttribute('data-density')).toBe('compact')
    expect(document.querySelectorAll('.sales-doc-table tbody tr[data-testid^="sales-item-"]')).toHaveLength(10)
    expect(document.querySelectorAll('[data-testid^="sales-detail-"]')).toHaveLength(10)
  })
})
