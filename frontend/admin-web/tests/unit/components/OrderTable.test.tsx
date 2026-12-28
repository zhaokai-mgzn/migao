/**
 * OrderTable 组件测试（issue #10594 版式）
 * 覆盖：10 列顺序、收货人信息三行、采购商品（名称/货号/加工项/单价/购买米数）、
 * 操作集合（无发货/关闭订单/确认收货）、空状态、加载状态、行点击。
 */
// case_ids: UI-002, UI-020, UI-019, UI-030, OR-072, UI-165, UI-175, UI-186, UI-195, UI-196
import { render, screen, within, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import OrderTable from '@/components/orders/OrderTable'
import type { Order, OrderStatus } from '@/types'

const mockOrder = {
  id: 'order-001',
  orderNo: 'ORD-001',
  status: 'pending_shipment' as const,
  totalAmount: 299,
  actualAmount: 299,
  customerName: '测试客户',
  customerPhone: '13800000000',
  customerAddress: '杭州市测试路 102 号',
  hasProcessing: false,
  createdAt: '2026-06-15T10:00:00Z',
  updatedAt: '2026-06-15T10:00:00Z',
  items: [
    {
      id: 'item-1',
      productId: 'prod-1',
      productName: '窗帘',
      productCode: 'CL-001',
      unitPrice: 99,
      quantity: 3,
      subtotal: 297,
      amount: 297,
      processingInfo: {
        processingItems: [{ name: '锁边', quantity: 2 }, { name: '定型', quantity: 2 }],
      },
    },
  ],
}

describe('OrderTable', () => {
  const defaultProps = {
    orders: [mockOrder],
    loading: false,
    onView: vi.fn(),
    onRemark: vi.fn(),
    onConfirmPayment: vi.fn(),
    onGoShipPage: vi.fn(),
  }

  it('按用户指定顺序渲染 10 列，已移除的列不再出现（issue #10594）', () => {
    render(<OrderTable {...defaultProps} />)
    const headers = screen.getAllByRole('columnheader').map((el) => (el.textContent ?? '').trim())
    expect(headers).toEqual([
      '订单号',
      '收货人信息',
      '采购商品',
      '订单金额',
      '下单时间',
      '交付日期',
      '订单状态',
      '备注',
      '制单人',
      '操作',
    ])
    for (const removed of ['加急', '打印', '采购明细', '累计金额(元)', '实收款(元)']) {
      expect(screen.queryByText(removed)).toBeNull()
    }
    expect(screen.getByTestId('order-row-order-001').querySelectorAll('td')).toHaveLength(10)
  })

  it('收货人信息按姓名 / 电话 / 地址展示三行', () => {
    render(<OrderTable {...defaultProps} />)
    const cell = screen.getByTestId('order-customer-order-001')
    const lines = Array.from(cell.querySelectorAll('div > div')).map((el) => el.textContent?.trim())
    expect(lines).toEqual(['姓名测试客户', '电话13800000000', '地址杭州市测试路 102 号'])
    // 姓名 / 电话 / 地址三个独立字段行，且带有可定位的 testid
    expect(screen.getByTestId('order-customer-name-order-001')).toBeInTheDocument()
    expect(screen.getByTestId('order-customer-phone-order-001')).toBeInTheDocument()
    expect(screen.getByTestId('order-customer-address-order-001')).toBeInTheDocument()
  })

  it('采购商品展示商品名称、货号、加工项、单价和购买米数', () => {
    render(<OrderTable {...defaultProps} />)
    const cell = screen.getByTestId('order-products-order-001')
    expect(cell).toHaveTextContent('窗帘')
    expect(cell).toHaveTextContent('货号 CL-001')
    expect(cell).toHaveTextContent('加工项：锁边、定型')
    // issue #10610：商品名称一行，「货号」换行后紧跟货号值（独立一行）
    const codeLine = within(cell).getByText('货号 CL-001')
    expect(codeLine.tagName).toBe('DIV')
    expect(within(cell).getByText('窗帘').tagName).toBe('DIV')
    expect(cell).toHaveTextContent('单价：99元')
    expect(cell).toHaveTextContent('购买米数：3米')
  })

  it('issue #10637：采购商品名称字号与收货人姓名 / 地址一致（text-sm，商品其余明细仍 text-xs）', () => {
    render(<OrderTable {...defaultProps} />)
    const products = screen.getByTestId('order-products-order-001')
    const name = within(products).getByText('窗帘')
    expect(name.className).toContain('text-sm')
    expect(name.className).not.toContain('text-xs')

    // 同一行的商品货号 / 加工项仍继承父级 text-xs，不随名称一起放大
    const code = within(products).getByText('货号 CL-001')
    expect(code.className).not.toContain('text-sm')

    // 收货人信息区（姓名 / 电话 / 地址）由表格 text-sm 继承；商品名称显式 text-sm 与之同号
    const customer = screen.getByTestId('order-customer-order-001')
    expect(customer.textContent).toContain('测试客户')
    expect(customer.textContent).toContain('杭州市测试路 102 号')
  })

  it('多商品订单逐条展示全部商品，不丢行', () => {
    const multi = {
      ...mockOrder,
      items: [
        mockOrder.items[0],
        {
          id: 'item-2',
          productId: 'prod-2',
          productName: '纱帘',
          productCode: 'CL-002',
          unitPrice: 50,
          quantity: 2,
          processingInfo: { processingItems: [{ name: '打孔' }] },
        },
      ],
    }
    render(<OrderTable {...defaultProps} orders={[multi as unknown as Order]} />)
    const cell = screen.getByTestId('order-products-order-001')
    expect(cell).toHaveTextContent('窗帘')
    expect(cell).toHaveTextContent('纱帘')
    expect(cell).toHaveTextContent('货号 CL-002')
    expect(cell).toHaveTextContent('加工项：打孔')
    expect(cell).toHaveTextContent('单价：50元')
    expect(cell).toHaveTextContent('购买米数：2米')
  })

  it('缺加工项显示「无」，缺单价/米数显示「—」（不编造 0）', () => {
    const noDetail = {
      ...mockOrder,
      items: [{ id: 'item-1', productName: '布料', productCode: '', quantity: undefined, unitPrice: undefined }],
    }
    render(<OrderTable {...defaultProps} orders={[noDetail as unknown as Order]} />)
    const cell = screen.getByTestId('order-products-order-001')
    expect(cell).toHaveTextContent('加工项：无')
    expect(cell).toHaveTextContent('单价：—')
    expect(cell).toHaveTextContent('购买米数：—')
  })

  it('订单金额展示订单金额（元）', () => {
    render(<OrderTable {...defaultProps} />)
    expect(screen.getByTestId('order-total-order-001')).toHaveTextContent('299元')
  })

  it('producing 订单状态徽标展示「生产中」而非「待发货」', () => {
    render(
      <OrderTable
        {...defaultProps}
        orders={[{ ...mockOrder, status: 'producing' as unknown as OrderStatus }]}
      />
    )
    expect(screen.getByTestId('order-status-order-001')).toHaveTextContent('生产中')
    expect(screen.queryByText('待发货')).toBeNull()
  })

  it('操作列水平排列且备注最后；没有发货 / 关闭订单 / 确认收货按钮', () => {
    render(<OrderTable {...defaultProps} />)
    const actions = screen.getByTestId('order-actions-order-001')
    expect(actions.className).toContain('items-center')
    expect(actions.className).not.toContain('flex-col')
    const labels = within(actions)
      .getAllByRole('button')
      .map((b) => (b.textContent || '').trim())
    expect(labels).toEqual(['去发货', '查看详情', '备注'])
    expect(labels[labels.length - 1]).toBe('备注')
    for (const removed of ['发货', '关闭订单', '确认收货']) {
      expect(within(actions).queryByText(removed)).toBeNull()
    }
    // 点击「去发货」走既有路由回调（issue #10610：按钮文案由「去发货页」改为「去发货」）
    fireEvent.click(screen.getByRole('button', { name: '去发货' }))
    expect(defaultProps.onGoShipPage).toHaveBeenCalledWith(mockOrder)
  })

  it('待付款行主行动为「收款」，保留查看详情 / 备注', () => {
    render(
      <OrderTable
        {...defaultProps}
        orders={[{ ...mockOrder, status: 'pending_payment' as OrderStatus }]}
      />
    )
    const actions = screen.getByTestId('order-actions-order-001')
    expect(
      within(actions)
        .getAllByRole('button')
        .map((b) => (b.textContent || '').trim()),
    ).toEqual(['收款', '查看详情', '备注'])
  })

  it('issue #10658：待付款「收款」为文字链样式；采购商品 / 订单金额列左右内边距与其它列统一', () => {
    render(
      <OrderTable
        {...defaultProps}
        orders={[{ ...mockOrder, status: 'pending_payment' as OrderStatus }]}
      />,
    )
    const pay = within(screen.getByTestId('order-actions-order-001')).getByRole('button', { name: '收款' })
    expect(pay.className).toMatch(/\btext-primary-600\b/)
    expect(pay.className).toMatch(/\bhover:underline\b/)
    expect(pay.className).not.toMatch(/\btext-neutral-600\b/)
    expect(pay.className).toContain('min-h-10')

    const products = screen.getByTestId('order-products-order-001')
    const amount = screen.getByTestId('order-total-order-001')
    for (const cell of [products, amount]) {
      expect(cell.className).toContain('px-4')
      expect(cell.className).not.toMatch(/(^|\s)pl-0(\s|$)/)
      expect(cell.className).not.toMatch(/\btext-right\b/)
    }
  })

  it('已发货 / 已完成行不再展示确认收货与发货入口', () => {
    for (const status of ['shipped', 'completed'] as OrderStatus[]) {
      const { unmount } = render(
        <OrderTable {...defaultProps} orders={[{ ...mockOrder, status }]} />,
      )
      const actions = screen.getByTestId('order-actions-order-001')
      expect(within(actions).queryByText('确认收货')).toBeNull()
      expect(within(actions).queryByText('发货')).toBeNull()
      expect(within(actions).getByRole('button', { name: '查看详情' })).toBeInTheDocument()
      unmount()
    }
  })

  it('空列表显示传入的空态文案', () => {
    render(<OrderTable {...defaultProps} orders={[]} emptyText="没有订单" />)
    expect(screen.getByTestId('orders-empty')).toHaveTextContent('没有订单')
  })

  it('加载中显示「加载中…」，空态 / 加载态的 colSpan 跟随可见列数（默认 10）', () => {
    const loading = render(<OrderTable {...defaultProps} loading orders={[]} />)
    const loadCell = loading.container.querySelector('tbody td') as HTMLElement
    expect(loadCell).toHaveTextContent('加载中…')
    expect(loadCell.getAttribute('colspan')).toBe('10')
    loading.unmount()

    const empty = render(<OrderTable {...defaultProps} orders={[]} />)
    const emptyCell = empty.container.querySelector('tbody td') as HTMLElement
    expect(emptyCell.getAttribute('colspan')).toBe('10')
  })

  it('没有全选 checkbox / 行内 checkbox 列', () => {
    render(<OrderTable {...defaultProps} />)
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.getByTestId('order-row-order-001').querySelectorAll('td')).toHaveLength(10)
  })

  it('订单号列 data cell / header 使用 pl-4（第一列留出左边距）', () => {
    render(<OrderTable {...defaultProps} />)
    const cell = screen.getByTestId('order-row-order-001').querySelector('td') as HTMLElement
    expect(cell.className).toContain('pl-4')
    const header = screen.getByRole('columnheader', { name: '订单号' })
    expect(header.className).toContain('px-4')
  })

  it('有备注时显示备注预览文本（去除时间戳前缀）', () => {
    const order = { ...mockOrder, remark: '[2026-08-01 10:00] 加急发货' }
    render(<OrderTable {...defaultProps} orders={[order as unknown as Order]} />)
    expect(screen.getByTestId('order-remark-order-001')).toHaveTextContent('加急发货')
  })

  it('无备注时显示 - 占位符', () => {
    render(<OrderTable {...defaultProps} />)
    expect(screen.getByTestId('order-remark-order-001').textContent?.trim()).toBe('-')
  })

  it('#1289: remarks 数组有数据但 remark 为空时，应显示最新备注预览', () => {
    const order = {
      ...mockOrder,
      remarks: [
        { id: 'r1', content: '旧备注', createdAt: '2026-08-01T09:00:00Z' },
        { id: 'r2', content: '最新备注', createdAt: '2026-08-02T09:00:00Z' },
      ],
    }
    render(<OrderTable {...defaultProps} orders={[order as unknown as Order]} />)
    expect(screen.getByTestId('order-remark-order-001')).toHaveTextContent('最新备注')
  })

  it('根节点只保留横向溢出，不再固定高度内部滚动', () => {
    const { container } = render(<OrderTable {...defaultProps} />)
    const scroller = container.firstChild as HTMLElement
    expect(scroller).toHaveAttribute('data-testid', 'orders-table-scroll')
    expect(scroller.className).toMatch(/\boverflow-x-auto\b/)
    expect(scroller.className).not.toMatch(/\boverflow-auto\b/)
  })

  it('行点击守卫：横向滑动不跳转；点击行或「查看详情」才进入订单详情', () => {
    const onView = vi.fn()
    render(<OrderTable {...defaultProps} onView={onView} />)
    const row = screen.getByTestId('order-row-order-001')
    fireEvent.pointerDown(row, { clientX: 100, clientY: 100 })
    fireEvent.click(row, { clientX: 200, clientY: 100 })
    expect(onView).not.toHaveBeenCalled()
    fireEvent.pointerDown(row, { clientX: 100, clientY: 100 })
    fireEvent.click(row, { clientX: 101, clientY: 100 })
    expect(onView).toHaveBeenCalledTimes(1)
    const viewBtn = screen.getByTestId('order-action-view-order-001')
    fireEvent.click(viewBtn)
    expect(onView).toHaveBeenCalledTimes(2)
  })

  it('F-02 收货人信息列不截断（issue #10335）', () => {
    const order = {
      ...mockOrder,
      customerName: '真机验收8-布局旧H5',
      customerPhone: '13900008833',
      customerAddress: '杭州市测试路 102 号',
    }
    render(<OrderTable {...defaultProps} orders={[order as unknown as Order]} />)
    const cell = screen.getByTestId('order-customer-order-001')
    expect(cell).toHaveTextContent('13900008833')
    expect(cell).toHaveTextContent('杭州市测试路 102 号')
    expect(cell.querySelector('.truncate')).toBeNull()
    expect(cell.innerHTML).toContain('whitespace-normal')
  })

  it('订单号字号与货号一致（text-xs），并收紧订单号列留白（issue #10610）', () => {
    render(<OrderTable {...defaultProps} />)
    const firstCell = screen.getByTestId('order-row-order-001').querySelector('td') as HTMLElement
    expect(firstCell.className).toContain('text-xs')
    expect(firstCell.className).toContain('pr-2')
    expect(firstCell.className).not.toContain('pr-4')
    // 货号仍是 text-xs（两者同字号）
    expect(screen.getByTestId('order-products-order-001').querySelector('.text-xs')).toBeTruthy()
  })

  it('授权作废（关闭）回调时，操作列显示「关闭订单」（issue #10610）', () => {
    render(<OrderTable {...defaultProps} onVoid={vi.fn()} />)
    const actions = screen.getByTestId('order-actions-order-001')
    expect(within(actions).getByRole('button', { name: '关闭订单' })).toBeInTheDocument()
    expect(within(actions).queryByRole('button', { name: '作废订单' })).toBeNull()
  })

  it('F-02 备注列不截断（issue #10343）', () => {
    const order = { ...mockOrder, remark: '#10219 小程序裁剪预填批次验收，备注很长也要完整显示不被省略号截断' }
    render(<OrderTable {...defaultProps} orders={[order as unknown as Order]} />)
    const cell = screen.getByTestId('order-remark-order-001')
    expect(cell).toHaveTextContent('#10219 小程序裁剪预填批次验收')
    expect(cell.querySelector('.truncate')).toBeNull()
    expect(cell.innerHTML).toContain('whitespace-normal')
  })
})

describe('OrderTable 退款按钮（基于真实状态 + refundAmount）', () => {
  const refundProps = {
    orders: [mockOrder] as Order[],
    loading: false,
    onView: vi.fn(),
    onRemark: vi.fn(),
    onRefund: vi.fn(),
  }

  const expectsFlatRefund = (status: OrderStatus, refundAmount: number, visible: boolean) => {
    render(
      <OrderTable
        {...refundProps}
        orders={[{ ...mockOrder, status: status as unknown as OrderStatus, refundAmount }]}
      />,
    )
    expect(screen.getByRole('button', { name: '查看详情' })).toBeTruthy()
    if (visible) expect(screen.getByRole('button', { name: '处理退款' })).toBeTruthy()
    else expect(screen.queryByText('处理退款')).toBeNull()
  }

  it('confirmed 订单（未退款）：平铺可见 处理退款', () => {
    expectsFlatRefund('confirmed' as unknown as OrderStatus, 0, true)
  })

  it('shipped 订单（未退款）：平铺可见 处理退款', () => {
    expectsFlatRefund('shipped' as unknown as OrderStatus, 0, true)
  })

  it('completed 订单（未退款）：平铺可见 处理退款', () => {
    expectsFlatRefund('completed' as unknown as OrderStatus, 0, true)
  })

  it('已退款订单（refundAmount > 0）：没有 处理退款', () => {
    expectsFlatRefund('completed' as unknown as OrderStatus, 99, false)
  })

  it('pending（待付款）订单：没有 处理退款', () => {
    expectsFlatRefund('pending_payment' as unknown as OrderStatus, 0, false)
  })

  it('cancelled（已关闭）订单：没有 处理退款', () => {
    expectsFlatRefund('closed' as unknown as OrderStatus, 0, false)
  })
})
