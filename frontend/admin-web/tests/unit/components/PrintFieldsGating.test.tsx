// case_ids: UI-189, UI-234, UI-235
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const fieldsByDoc = vi.hoisted(() => ({
  quotation: new Set<string>(),
  sales: new Set<string>(),
  processing: new Set<string>(),
  fabric: new Set<string>(),
}))
vi.mock('@/lib/print-fields-context', () => ({
  usePrintFields: (doc: 'quotation' | 'sales' | 'processing' | 'fabric') => fieldsByDoc[doc],
}))
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => '米高布艺' }))
vi.mock('@/lib/use-payment-qrcodes', () => ({
  usePaymentQrcodes: () => ({
    wechat: { paymentType: 'wechat', imageUrl: '/qr.png', payeeName: '米高' },
  }),
  peekPaymentQrcodes: () => null,
}))

import ProcessingDoc from '@/components/orders/ProcessingDoc'
import QuotationDoc from '@/components/orders/QuotationDoc'
import SalesDoc from '@/components/orders/SalesDoc'
import { resolveFieldIds } from '@/lib/print-fields'
import type { Order } from '@/types'

const order = {
  id: 'o-1',
  orderNo: 'ORD-1',
  customerName: '张三',
  customerPhone: '13800000000',
  customerAddress: '杭州市西湖区',
  totalAmount: 300,
  actualAmount: 300,
  discountAmount: 0,
  status: 'processing',
  createdAt: '2026-12-01T10:00:00+08:00',
  items: [
    {
      id: 'item-1',
      skuCode: '0012',
      quantity: 3,
      unitPrice: 100,
      amount: 300,
      subtotal: 300,
      width: 3.2,
      height: 2.6,
      processingInfo: {
        colorName: '米白',
        doorWidth: '2.8米',
        remark: '行备注',
        processingItems: [{ name: '定型', quantity: 3 }],
      },
    },
  ],
} as unknown as Order

afterEach(cleanup)

describe('打印字段勾选生效（issue #10475）', () => {
  it('加工单：未勾选的表头字段 / 明细列 / 附加信息不上纸', () => {
    fieldsByDoc.processing = new Set(
      resolveFieldIds('processing', [
        'docNo',
        'customer',
        'col.code',
        'col.color',
        'col.doorWidth',
        'col.size',
        'col.processing',
        'col.pleats',
        'col.quantity',
        'col.batch',
        'setLabel',
      ])
    )
    render(
      <ProcessingDoc
        order={order}
        processingOrder={{ id: 'po-1', processingOrderNo: 'JG-1', order_kind: 'processing' } as never}
      />
    )
    const head = Array.from(document.querySelectorAll('.processing-doc-table thead th')).map(
      (th) => th.textContent?.trim()
    )
    expect(head).not.toContain('备注')
    expect(head).not.toContain('帘种')
    const text = document.querySelector('.processing-print-area')?.textContent ?? ''
    expect(text).not.toContain('地址')
    expect(text).not.toContain('安装位置')
    expect(text).not.toContain('电话')
  })

  it('面料单（outbound）只消费面料单字段配置，不套用加工单配置（issue #10554）', () => {
    fieldsByDoc.processing = new Set(resolveFieldIds('processing', ['docNo', 'customer', 'col.code']))
    fieldsByDoc.fabric = new Set(resolveFieldIds('fabric', ['docNo', 'col.code']))
    const outboundOrder = {
      ...order,
      id: 'o-2',
    } as unknown as Order
    render(
      <ProcessingDoc
        order={outboundOrder}
        processingOrder={{ id: 'po-2', processingOrderNo: 'FL-1', order_kind: 'outbound' } as never}
      />
    )
    const area = document.querySelector('.processing-print-area')
    expect(area?.textContent ?? '').not.toContain('客户')
    const head = Array.from(document.querySelectorAll('.processing-doc-table thead th')).map(
      (th) => th.textContent?.trim()
    )
    expect(head).toContain('门幅货号')
    expect(head).not.toContain('帘种')
  })

  it('加工单只消费加工单字段配置：面料单里关掉的字段不影响加工单（issue #10554）', () => {
    fieldsByDoc.processing = new Set(resolveFieldIds('processing', ['docNo', 'customer', 'col.code']))
    fieldsByDoc.fabric = new Set(resolveFieldIds('fabric', ['docNo', 'col.code']))
    render(
      <ProcessingDoc
        order={order}
        processingOrder={{ id: 'po-1', processingOrderNo: 'JG-1', order_kind: 'processing' } as never}
      />
    )
    expect(document.querySelector('.processing-print-area')?.textContent ?? '').toContain('客户')
  })

  it('销售单：未勾选的列 / 汇总 / 页脚不上纸', () => {
    fieldsByDoc.sales = new Set(
      resolveFieldIds('sales', [
        'docNo',
        'customer',
        'col.curtainType',
        'col.code',
        'col.color',
        'col.doorWidth',
        'col.quantity',
      ])
    )
    render(<SalesDoc order={order} shipments={null} media="a4" />)
    const head = Array.from(document.querySelectorAll('.sales-doc-table thead th')).map((th) =>
      th.textContent?.trim()
    )
    expect(head).toEqual(['帘种', '货号', '颜色', '门幅', '数量'])
    expect(document.querySelector('[data-testid="sales-summary"]')).toBeNull()
    expect(document.querySelector('.sales-print-area')?.textContent).not.toContain('收到货后先验货')
  })

  it('报价单：未勾选的收款码 / 备注不上纸', () => {
    fieldsByDoc.quotation = new Set(
      resolveFieldIds('quotation', ['docNo', 'customer', 'col.code', 'col.color'])
    )
    render(
      <QuotationDoc
        order={order}
        paymentQrcodes={{ wechat: { paymentType: 'wechat', imageUrl: '/qr.png', payeeName: '米高' } } as never}
      />
    )
    expect(document.querySelector('[data-testid="quotation-payment-qr"]')).toBeNull()
    expect(document.querySelector('[data-testid="quotation-remark"]')).toBeNull()
    const head = Array.from(document.querySelectorAll('.quotation-set thead th')).map((th) =>
      th.textContent?.trim()
    )
    expect(head).toEqual(['门幅货号'])
  })
})
