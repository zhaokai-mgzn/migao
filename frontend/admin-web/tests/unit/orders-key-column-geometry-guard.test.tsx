// case_ids: UI-086, UI-186, OR-084
// 类级元守卫·第二层（issue #6717）：订单列表列序 / 操作列冻结的几何判据。
//
// issue #10594（2026-12-26 用户裁定）把列表字段固定为 10 列：
//   订单号 / 收货人信息 / 采购商品 / 订单金额 / 下单时间 / 交付日期 / 制单人 / 备注 / 订单状态 / 操作。
// 旧「状态前置到第 2 列」的判据作废；这里钉住新列序 + 前 3 列在默认视口内 + 操作列右缘冻结。
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import OrderTable from '@/components/orders/OrderTable'
import type { Order } from '@/types'

const VIEWPORTS = [
  { label: '1440×980', width: 1440 },
  { label: '1280×800', width: 1280 },
] as const

/** 横向滚动容器的可视宽度（与 issue #6717 验收口径同源）。 */
const containerWidth = (viewport: number) => (viewport >= 1440 ? 1044 : 884)

/** 列宽模型（只用于前 3 列可达性；值取偏大一侧）。 */
const COLUMN_WIDTH_PX: Record<string, number> = {
  订单号: 190,
  收货人信息: 200,
  采购商品: 320,
  订单金额: 110,
  下单时间: 130,
  交付日期: 130,
  制单人: 110,
  备注: 160,
  订单状态: 100,
  操作: 250,
}

const ORDER_COLUMNS_AFTER = [
  '订单号',
  '收货人信息',
  '采购商品',
  '订单金额',
  '下单时间',
  '交付日期',
  '制单人',
  '备注',
  '订单状态',
  '操作',
]

const ORDER: Order = {
  id: 'o1',
  orderNo: 'MG202610110001',
  customerName: '张先生',
  customerPhone: '13800138000',
  customerAddress: '浙江省杭州市西湖区文三路 100 号',
  status: 'pending_shipment',
  totalAmount: 1280.5,
  actualAmount: 1280.5,
  createdAt: '2026-10-11T10:30:00+08:00',
  items: [
    {
      id: 'i1',
      productId: 'p1',
      productName: '北欧简约遮光窗帘',
      productCode: 'CL-GY-001',
      unitPrice: 256.1,
      quantity: 5,
      amount: 1280.5,
      subtotal: 1280.5,
    },
  ],
} as unknown as Order

const noop = () => {}

function renderOrderTable() {
  const { container } = render(
    <OrderTable orders={[ORDER]} loading={false} onView={noop} onRemark={noop} />,
  )
  const table = container.querySelector('table') as HTMLTableElement
  const headerCells = Array.from(table.querySelectorAll('thead th')) as HTMLElement[]
  const bodyCells = Array.from(table.querySelectorAll('tbody tr:first-child td')) as HTMLElement[]
  const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ').trim() || '~'
  return { columns: headerCells.map(text), headerCells, bodyCells }
}

function hidesAnyKeyColumn(columns: string[], viewportWidth: number, keyColumns: string[]) {
  let left = 0
  const hidden: string[] = []
  for (const text of columns) {
    const right = left + (COLUMN_WIDTH_PX[text] ?? 120)
    if (keyColumns.includes(text) && right > containerWidth(viewportWidth) + 0.5) hidden.push(text)
    left = right
  }
  return hidden
}

afterEach(() => cleanup())

describe('订单列表列序与操作列几何判据（issue #10594）', () => {
  it('① 真渲染出来的列序 = 用户指定的 10 列，逐字一致', () => {
    const { columns } = renderOrderTable()
    expect(columns).toEqual(ORDER_COLUMNS_AFTER)
    expect(screen.getAllByRole('columnheader')).toHaveLength(10)
  })

  it('② 两档默认视口下前 3 列（订单号 / 收货人信息 / 采购商品）在可视区内', () => {
    const { columns } = renderOrderTable()
    for (const vp of VIEWPORTS) {
      expect(
        hidesAnyKeyColumn(columns, vp.width, ['订单号', '收货人信息', '采购商品']),
        `${vp.label}：前 3 列按列宽模型应落在默认视口内`,
      ).toEqual([])
    }
  })

  it('③ 末列（操作）的表头与数据格必须 sticky + right-0，且有不透明背景', () => {
    const { columns, headerCells, bodyCells } = renderOrderTable()
    const idx = columns.indexOf('操作')
    expect(idx).toBeGreaterThanOrEqual(0)
    const headerCls = headerCells[idx].className
    const bodyCls = bodyCells[idx].className
    expect(headerCls).toMatch(/\bsticky\b/)
    expect(headerCls).toMatch(/\bright-0\b/)
    expect(bodyCls).toMatch(/\bsticky\b/)
    expect(bodyCls).toMatch(/\bright-0\b/)
    expect(
      bodyCls + ' ' + (bodyCells[idx].parentElement?.className ?? ''),
      '操作列数据格与其行必须有背景来源（防横滚穿透）',
    ).toMatch(/bg-(inherit|white|neutral-50)/)
  })

  it('④ 旧列（加急 / 打印 / 采购明细 / 实收款）不再渲染', () => {
    const { columns } = renderOrderTable()
    for (const removed of ['加急', '打印', '采购明细(名称:单价×数量+加工费)', '累计金额(元)', '实收款(元)', '状态']) {
      expect(columns).not.toContain(removed)
    }
    expect(screen.queryByTestId('order-urgent-o1')).toBeNull()
    expect(screen.queryByTestId('order-printed-o1')).toBeNull()
  })
})
