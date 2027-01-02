// case_ids: UI-062, UI-065, UI-253
// @vitest-environment jsdom
/**
 * 加工类型销售单（issue #11086）—— 报价单版式、只保留针式一版、后续联不重复抬头。
 *
 * 用户 2027-01-02 逐字：「加工类型的销售单先按报价单的格式改」「销售单 A4 版本可以移除，
 * 只保留针式版本即可」「针式版保留商家地址/联系电话」「后面的不要起重复抬头」。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'

const companyNameStub = vi.hoisted(() => ({ value: '' }))
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => companyNameStub.value }))
const mockUsePaymentQrcodes = vi.fn((..._args: unknown[]) => ({}))
vi.mock('@/lib/use-payment-qrcodes', () => ({
  usePaymentQrcodes: (...args: unknown[]) => mockUsePaymentQrcodes(...args),
}))
const fieldsHint = vi.hoisted(() => ({ omit: new Set<string>() }))
vi.mock('@/lib/print-fields-context', async () => {
  const { allFieldIds } = await import('@/lib/print-fields')
  return {
    usePrintFields: (doc: 'quotation' | 'sales' | 'processing' | 'fabric') =>
      new Set(allFieldIds(doc).filter((id) => !fieldsHint.omit.has(id))),
  }
})

import ProcessingSalesDoc from '@/components/orders/ProcessingSalesDoc'
import { FABRIC_QUOTATION_COLUMN_META } from '@/lib/quotation-columns'
import { DocHeaderProvider } from '@/lib/doc-header-context'
import {
  assertNoPaperZeroFill,
  assertPaperKeepsMissingDistinct,
} from '@/lib/print-doc-paper'
import type { Order, OrderItem } from '@/types'

afterEach(() => {
  cleanup()
  fieldsHint.omit.clear()
  companyNameStub.value = ''
})

function buildItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: 'item-1',
    productId: 'p-1',
    productName: '布艺遮光帘A',
    skuCode: '0012',
    quantity: 12.5,
    unitPrice: 100,
    amount: 1250,
    subtotal: 1250,
    processingFee: 0,
    width: 3.2,
    height: 2.6,
    processingInfo: {
      curtainType: '布帘',
      colorName: '米白',
      doorWidth: '2.8米',
    },
    ...overrides,
  } as OrderItem
}

function buildOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    orderNo: 'CSO270102-0001',
    customerName: '张三',
    customerPhone: '13800000000',
    customerAddress: '浙江省杭州市余杭区某路 1 号',
    logisticsCompany: '顺丰速运',
    totalAmount: 1250,
    actualAmount: 1250,
    status: 'shipped' as Order['status'],
    hasProcessing: true,
    items: [buildItem()],
    createdAt: '2027-01-02T10:00:00+08:00',
    ...overrides,
  }
}

function renderDoc(order: Order, opts: { printTarget?: 'sales' | null; processingOrder?: null } = {}) {
  return render(
    <DocHeaderProvider
      header={{
        id: 1,
        companyName: '亿家纺织',
        address: '绍兴市柯桥区 88 号',
        phone: '0575-88886666',
        isDefault: true,
      }}
    >
      <ProcessingSalesDoc
        order={order}
        inline
        printTarget={opts.printTarget ?? null}
        processingOrder={opts.processingOrder ?? null}
      />
    </DocHeaderProvider>
  )
}

describe('加工类型销售单 · 报价单版式（issue #11086）', () => {
  it('每套一段 + 报价单同款 8 列 + 逐行用料/费用', () => {
    const order = buildOrder({
      items: [
        buildItem({ id: 'i1', installRoom: '书房' }),
        buildItem({
          id: 'i2',
          width: 4,
          height: 2.7,
          processingInfo: { curtainType: '纱帘', colorName: '象牙白', doorWidth: '3.0米' },
        }),
      ],
    })
    const { container } = renderDoc(order)
    const headers = Array.from(container.querySelectorAll('th')).map((th) => th.textContent?.trim())
    expect(headers.length).toBe(16)
    expect(headers.slice(0, 8)).toEqual([
      '帘种',
      '宽*高',
      '工艺加工',
      '门幅货号',
      '用料项目',
      '用料数量',
      '单价',
      '小计',
    ])
    expect(screen.getByText('第1套/共2套')).toBeTruthy()
    expect(screen.getByText('第2套/共2套')).toBeTruthy()
    expect(screen.getByTestId('processing-sales-set-0').textContent).toContain('安装位置：书房')
    expect(screen.getByTestId('processing-sales-special-options-0')).toBeTruthy()
    // 每套都有「本套金额」+ 明细的 主布 / 加工费（报价单同源）
    expect(screen.getAllByText(/本套金额/).length).toBe(2)
    expect(screen.getAllByText('主布').length).toBeGreaterThanOrEqual(1)
  })

  it('表头/元信息/汇总/页脚：单号 · 下单日期（不印加工单号）、金额、商家地址电话、温馨提示', () => {
    renderDoc(buildOrder())
    const text = document.body.textContent || ''
    expect(text).toContain('单号 CSO270102-0001')
    expect(text).toContain('下单日期 2027-01-02')
    expect(text).not.toContain('加工单号')
    expect(text).toContain('客户')
    expect(text).toContain('电话')
    expect(text).toContain('地址')
    expect(screen.getByTestId('processing-sales-summary')).toBeTruthy()
    expect(screen.getByTestId('processing-sales-footer').textContent).toContain('商家地址：绍兴市柯桥区 88 号')
    expect(screen.getByTestId('processing-sales-footer').textContent).toContain('联系电话：0575-88886666')
    expect(screen.getByTestId('processing-sales-footer').textContent).toContain('温馨提示：')
    // 销售单不印收款码（issue #7589 既有口径）——本单据也不读码
    expect(mockUsePaymentQrcodes).not.toHaveBeenCalled()
  })

  it('只保留针式一版：@page 241×140、可用内缩、续联不重复抬头（自然续印，非定高裁剪）', () => {
    const { container } = renderDoc(buildOrder(), { printTarget: 'sales' })
    const styleText = Array.from(container.querySelectorAll('style'))
      .map((node) => node.textContent || '')
      .join('\n')
    expect(styleText).toContain('@page { size: 241mm 140mm; margin: 0; }')
    expect(styleText).toContain('padding: 6mm 12mm;')
    expect(styleText).toContain('break-inside: avoid')
    // 抬头只出现一次（续联不重复）；根节点标记为自然续印
    expect(screen.getAllByTestId('doc-title').length).toBe(1)
    const root = container.querySelector('.processing-sales-print-area') as HTMLElement
    expect(root.getAttribute('data-print-flow')).toBe('continuous')
    expect(root.getAttribute('data-print-target')).toBe('sales')
    expect(root.getAttribute('style') ?? '').not.toContain('overflow: hidden')
    // 没有 A4 介质入口
    expect(root.getAttribute('data-print-media')).toBe('continuous-241x140')
  })

  it('字段配置：报价单列被关掉时相应列不上纸（与报价单同一份字段口径）', () => {
    fieldsHint.omit.add('col.material')
    const { container } = renderDoc(buildOrder())
    const headers = Array.from(container.querySelectorAll('th')).map((th) => th.textContent?.trim())
    expect(headers).not.toContain('用料项目')
    expect(headers).toContain('用料数量')
  })

  it('缺值印 — 不印 0.00（纸面缺值口径）', () => {
    const { container } = renderDoc(
      buildOrder({
        items: [buildItem({ unitPrice: null as unknown as number, amount: null as unknown as number })],
      })
    )
    const row = container.querySelector('[data-testid="processing-sales-row-0"]') as HTMLElement
    const cells = Array.from(row.querySelectorAll('td')).map((td) => (td.textContent || '').trim())
    // 用料项目 / 用料数量 / 单价 / 小计 —— 单价缺值显式印 —（真 0 仍印 0.00 由不变量守着）
    const priceCell = cells[cells.length - 2]
    expect(priceCell).toBe('—')
    assertNoPaperZeroFill([priceCell], {
      label: '单据：加工类型销售单 ProcessingSalesDoc',
      presence: ['缺 unitPrice'],
    })
    assertPaperKeepsMissingDistinct(['—', '0.00'], {
      label: '单据：加工类型销售单 ProcessingSalesDoc',
      presence: ['缺值行 + 真 0 行'],
    })
  })
})

describe('布料单销售单 · 与布料单报价单同列（issue #11098）', () => {
  const fabricItem = (overrides: Partial<OrderItem> = {}) =>
    buildItem({
      id: 'fabric-1',
      skuCode: '2659',
      quantity: 40,
      unitPrice: 12.5,
      amount: 500,
      subtotal: 500,
      width: undefined,
      height: undefined,
      processingInfo: {
        saleForm: '布料',
        sellingMethod: 'bulk_cut',
        colorName: '半糖蛋奶',
        doorWidth: '2.8米',
      },
      ...overrides,
    })

  it('列头与布料报价单完全一致：售卖方式/门幅货号/用料项目/用料数量/单价/小计', () => {
    const { container } = renderDoc(buildOrder({ items: [fabricItem()] }))
    const headers = Array.from(container.querySelectorAll('th')).map((th) => th.textContent?.trim())
    expect(headers).toEqual(FABRIC_QUOTATION_COLUMN_META.map((column) => column.label))
    expect(headers).toEqual(['售卖方式', '门幅货号', '用料项目', '用料数量', '单价', '小计'])
    const text = document.body.textContent || ''
    expect(text).toContain('散剪')
    expect(text).toContain('2.8米')
    expect(text).toContain('2659—半糖蛋奶')
    expect(text).toContain('面料')
    expect(text).toContain('40米')
    expect(text).toContain('12.50')
    expect(text).toContain('500.00元')
    expect(text).toContain('第1项/共1项')
    expect(text).toContain('本项金额')
    expect(text).not.toContain('安装位置')
    expect(text).not.toContain('特殊加工')
    expect(text).not.toContain('加工费')
  })

  it('整卷行：用料数量带卷数 × 卷长；布料单销售单仍是针式一版', () => {
    const { container } = renderDoc(
      buildOrder({
        items: [
          fabricItem({
            quantity: 140,
            unitPrice: 10,
            amount: 1400,
            subtotal: 1400,
            rollCount: 2,
            rollLengthM: 70,
            processingInfo: {
              saleForm: '布料',
              sellingMethod: 'full_roll',
              colorName: '半糖蛋奶',
              doorWidth: '2.8米',
            },
          }),
        ],
      }),
      { printTarget: 'sales' }
    )
    const text = document.body.textContent || ''
    expect(text).toContain('整卷')
    expect(text).toContain('140米（整卷 2 卷 × 70 米）')
    const root = container.querySelector('.processing-sales-print-area') as HTMLElement
    expect(root.getAttribute('data-print-media')).toBe('continuous-241x140')
  })
})
