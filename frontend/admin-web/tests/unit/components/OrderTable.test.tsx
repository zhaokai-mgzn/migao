/**
 * OrderTable 组件测试
 * 覆盖：基本渲染、采购商品列、采购明细列、加工项计费、空状态、加载状态
 */
// case_ids: UI-002, UI-020, UI-019, UI-030, OR-072, UI-165, UI-175, UI-186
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
    },
  ],
}

describe('OrderTable', () => {
  const defaultProps = {
    orders: [mockOrder],
    loading: false,
    onView: vi.fn(),
    onRemark: vi.fn(),
    onShip: vi.fn(),
  }

  it('应渲染订单列表表头', () => {
    render(<OrderTable {...defaultProps} />)
    expect(screen.getByText('订单ID')).toBeTruthy()
    expect(screen.getByText('采购商品')).toBeTruthy()
    expect(screen.getByText('采购明细')).toBeTruthy()
    expect(screen.getByText('状态')).toBeTruthy()
  })

  it('采购明细表头保持单行：说明文字只进 sr-only + title，不再撑高表头（issue #10587）', () => {
    const { container } = render(<OrderTable {...defaultProps} />)
    const th = screen.getByText('采购明细').closest('th') as HTMLElement
    expect(th).toBeTruthy()
    expect(th.className).not.toContain('flex-col')
    expect(th.querySelector('.flex-col')).toBeNull()
    expect(th.getAttribute('title')).toContain('名称:单价×数量+加工费')
    expect(th.querySelector('.sr-only')?.textContent).toContain('名称:单价×数量+加工费')
    // 表头行高由单行文本决定：每个 th 内不再渲染第二行可见说明
    expect(container.querySelector('th .flex-col')).toBeNull()
  })

  it('操作按钮纵向排列、备注固定在最后，关闭订单不再出现（issue #10591）', () => {
    render(<OrderTable {...defaultProps} />)
    const actions = screen.getByTestId('order-actions-order-001')
    expect(actions.className).toContain('flex-col')
    expect(actions.className).toContain('gap-1')
    expect(actions.className).not.toContain('gap-3')
    const labels = within(actions)
      .getAllByRole('button')
      .map((b) => (b.textContent || '').trim())
    expect(labels).toEqual(['发货', '查看详情', '备注'])
    expect(labels[labels.length - 1]).toBe('备注')
    expect(within(actions).queryByText('关闭订单')).toBeNull()
    const cell = actions.closest('td') as HTMLElement
    expect(cell.className).toContain('pl-2 pr-2')
  })

  it('应显示订单ID', () => {
    render(<OrderTable {...defaultProps} />)
    expect(screen.getByText('ORD-001')).toBeTruthy()
  })

  it('应显示采购商品名称和货号', () => {
    render(<OrderTable {...defaultProps} />)
    const names = screen.getAllByText('窗帘')
    expect(names.length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/货号/)).toBeTruthy()
  })

  // issue #4908（真库实证 20260921973550001 三个商品）：改前「采购商品」列只渲染 `items[0]`
  // ⇒ 多商品订单的其余商品在列表上完全看不见（同行的「采购明细」列却是 3 行）
  it('多商品订单：采购商品列逐条渲染全部商品（名称 + 货号），不是只渲染第一条', () => {
    const multiItemOrder = {
      ...mockOrder,
      items: [
        { ...mockOrder.items[0], id: 'item-1', productName: '2699系列雪尼尔窗帘面料', productCode: '2699' },
        { ...mockOrder.items[0], id: 'item-2', productName: '金刚棉', productCode: '金刚棉-02' },
        { ...mockOrder.items[0], id: 'item-3', productName: '9231 遮光窗帘', productCode: '9231-05' },
      ],
    }
    render(<OrderTable {...defaultProps} orders={[multiItemOrder]} />)

    // 「名称 + 货号」是采购商品列的形态 ⇒ 先用 `货号 X` 定位该列，再断言三条都落在**同一个单元格**里
    // （改前这里只有 1 条 —— 这正是红证）
    const skuLines = screen.getAllByText(/^货号 /)
    expect(skuLines).toHaveLength(3)
    const goodsCell = skuLines[0].closest('td')!
    expect(within(goodsCell).getByText('2699系列雪尼尔窗帘面料')).toBeTruthy()
    expect(within(goodsCell).getByText('金刚棉')).toBeTruthy()
    expect(within(goodsCell).getByText('9231 遮光窗帘')).toBeTruthy()
    expect(within(goodsCell).getByText('货号 9231-05')).toBeTruthy()
  })

  // issue #3889：producing（生产中）不再以「待发货」展示，避免用户误以为可直接发货
  it('producing 订单状态徽标展示「生产中」而非「待发货」', () => {
    render(
      <OrderTable
        {...defaultProps}
        orders={[{ ...mockOrder, status: 'producing' as unknown as OrderStatus }]}
      />
    )
    expect(screen.getByText('生产中')).toBeTruthy()
    expect(screen.queryByText('待发货')).toBeNull()
  })

  it('应显示采购明细（名称/单价×数量=金额）', () => {
    render(<OrderTable {...defaultProps} />)
    // 采购明细包含商品名称、单价、数量 — 使用 getAllByText 因为名称出现在两列
    const names = screen.getAllByText(/窗帘/)
    expect(names.length).toBeGreaterThanOrEqual(1)
  })

  it('采购明细分隔符应为 : 而非 /', () => {
    render(<OrderTable {...defaultProps} />)
    // 采购明细列在 min-w-[280px] 的 td 中，取该列文本验证分隔符
    const detailCells = document.querySelectorAll('td.min-w-\\[280px\\]')
    expect(detailCells.length).toBeGreaterThan(0)
    const cellText = detailCells[0].textContent || ''
    // 产品名后应紧跟 ' : 数字' 模式（如 窗帘 : 99元）
    expect(cellText).toMatch(/窗帘\s*:\s*\d/)
    // 不应出现 ' / 数字' 模式（在采购明细列上下文中）
    expect(cellText).not.toMatch(/窗帘\s*\/\s*\d/)
  })

  // #2916: 订单列表「采购明细」列漏掉加工项计费。
  // 根因：组件读 processingInfo.totalAmount/totalFee（字段从未写入），真实数据在
  // processingInfo.processingFee（该项加工费合计）+ processingInfo.processingItems（加工项明细）。
  describe('采购明细列加工项计费（#2916）', () => {
    const processingOrder = {
      ...mockOrder,
      items: [
        {
          ...mockOrder.items![0],
          processingInfo: {
            processingFee: 50,
            processingItems: [
              { id: 'pi-1', name: '打孔', unitPrice: 10, quantity: 5, subtotal: 50 },
            ],
          },
        },
      ],
    }
    const detailCell = () => document.querySelector('td.min-w-\\[280px\\]') as HTMLElement

    it('含加工项订单：商品行后展示 + 加工费{金额}元', () => {
      render(<OrderTable {...defaultProps} orders={[processingOrder]} />)
      const cellText = detailCell().textContent || ''
      // 商品行：窗帘 : 99元 × 3米 = 297元 + 加工费50元（加工费与商品行同行展示）
      expect(cellText).toMatch(/窗帘\s*:\s*99元\s*×\s*3米\s*=\s*297元/)
      expect(cellText).toMatch(/\+\s*加工费50元/)
    })

    it('#4882：加工项明细块**整块退场**（不再渲染 名称 × 单价元/米 × 数量米 = 金额元）', () => {
      render(<OrderTable {...defaultProps} orders={[processingOrder]} />)
      const cellText = detailCell().textContent || ''
      // 红证：旧形态是「打孔 × 10元/米 × 5米 = 50元」——把明细块加回来这两句即红
      expect(cellText).not.toMatch(/打孔\s*×\s*10元\/米/)
      expect(cellText).not.toMatch(/元\/米/)
      // 退场的是**逐项明细**，不是加工费本身：行尾 `+ 加工费50元` 聚合必须照旧
      expect(cellText).toMatch(/\+\s*加工费50元/)
    })

    it('不含加工项订单：采购明细列不出现加工费字样', () => {
      render(<OrderTable {...defaultProps} />)
      expect(detailCell().textContent).not.toMatch(/加工费/)
    })

    it('#2916 兼容旧数据：processingInfo 无 processingFee 但带加工项明细时按明细求和展示', () => {
      const noFeeFieldOrder = {
        ...mockOrder,
        items: [
          {
            ...mockOrder.items![0],
            processingInfo: {
              // #4882：明细条目只剩金额键（`amount` / `subtotal`）—— 逐项单价 / 数量已不落库
              processingItems: [{ id: 'pi-1', name: '定型', subtotal: 32 }],
            },
          },
        ],
      }
      render(<OrderTable {...defaultProps} orders={[noFeeFieldOrder]} />)
      const cellText = detailCell().textContent || ''
      expect(cellText).toMatch(/\+\s*加工费32元/)
    })
  })

  // issue #7138：列表「采购明细」的加工费必须与订单详情**同一份权威值**
  // （`processingInfo.processingFeeDetail.amount`，服务端取价落库）。
  // `processingInfo.processingFee` 是**客户端副本**（下单页 / 探针脚本写进来，服务端既不校验
  // 也不覆盖）⇒ 采信它就会与详情自相矛盾（dev 实证：副本 15 元 / 权威 0 元·unpriced）。
  describe('采购明细列加工费口径（#7138：权威 detail 优先）', () => {
    const detailCell = () => document.querySelector('td.min-w-\\[280px\\]') as HTMLElement
    const orderWith = (processingInfo: Record<string, unknown>) => ({
      ...mockOrder,
      items: [{ ...mockOrder.items![0], processingInfo }],
    })

    it('副本 15 元 / 权威 0 元·未定价 ⇒ 不渲染「加工费15元」（与详情「未定价」同口径）', () => {
      render(
        <OrderTable
          {...defaultProps}
          orders={[
            orderWith({
              processingFee: 15,
              processingItems: [{ id: 'pi-1', name: '锁边', quantity: 2 }],
              processingFeeDetail: { fee_source: 'unpriced', amount: 0, composition: '锁边' },
            }),
          ]}
        />
      )
      const cellText = detailCell().textContent || ''
      // 红证：改前这里渲染「+ 加工费15元」——那正是与详情「未定价」打架的那一行
      expect(cellText).not.toMatch(/加工费/)
      expect(cellText).not.toMatch(/15/)
    })

    it('权威命中（amount 15 元）⇒ 渲染「+ 加工费15元」，不采信副本里的别的数', () => {
      render(
        <OrderTable
          {...defaultProps}
          orders={[
            orderWith({
              processingFee: 99,
              processingFeeDetail: {
                fee_source: 'matched',
                amount: 15,
                unit_price: 7.5,
                meters: 2,
              },
            }),
          ]}
        />
      )
      const cellText = detailCell().textContent || ''
      expect(cellText).toMatch(/\+\s*加工费15元/)
      // 副本里的 99 不得被当成加工费（`99元` 只允许出现在商品单价位）
      expect(cellText).not.toMatch(/加工费99元/)
    })
  })

  // issue #7138（第二处）：空数据态下表头「采购明细」被压成一字一行（竖排）。
  // 有数据时是数据格的 `min-w-[280px]` 撑住列宽 ⇒ 规则必须是**表头与数据格共用同一宽度下限**。
  it('空数据态：采购明细表头与数据格共用同一宽度下限（不被压成竖排）', () => {
    render(<OrderTable {...defaultProps} orders={[]} />)
    const th = screen.getByText('采购明细').closest('th') as HTMLElement
    expect(th).toBeTruthy()
    expect(th.className).toContain('min-w-[280px]')
    expect(th.className).toContain('whitespace-nowrap')
  })

  it('空列表显示"暂无数据"', () => {
    render(<OrderTable {...defaultProps} orders={[]} />)
    expect(screen.getByText('暂无数据')).toBeTruthy()
  })

  it('加载中显示"加载中..."', () => {
    render(<OrderTable {...defaultProps} orders={[]} loading={true} />)
    expect(screen.getByText('加载中…')).toBeTruthy()
  })

  // issue #8052：选择列（表头全选 + 每行勾选框）是**假动作** —— 选完没有任何批量动作消费它
  // ⇒ 按用户裁定先移除（`migao-dev-flow` §31 P1：常驻控件必须真的能做事；重启条件见 issue）。
  describe('选择列已移除（issue #8052）', () => {
    it('🔴 表头没有全选 checkbox、行内没有 checkbox 单元格（整表零 checkbox）', () => {
      const { container } = render(<OrderTable {...defaultProps} />)
      // 红证：把 `<th>` 里的全选 `input[type="checkbox"]`（或行内勾选框）注回去 ⇒ 本组当场红
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
      expect(container.querySelectorAll('table input[type="checkbox"]')).toHaveLength(0)
      // 首列表头必须是「订单ID」—— 不是留一个空 `<th>` 占位（那等于「只删了控件、没删列」）
      const headerCells = Array.from(container.querySelectorAll('thead th'))
      expect(headerCells[0].textContent?.trim()).toBe('订单ID')
    })

    it('🔴 列数 = 14，加载态 / 空态 / 行内录入行的 colSpan 一并收敛（列数变了 colSpan 没跟上 = 表格错位）', () => {
      const loading = render(<OrderTable {...defaultProps} loading orders={[]} />)
      expect(loading.container.querySelectorAll('thead th')).toHaveLength(14)
      expect(loading.container.querySelector('tbody td')!.getAttribute('colspan')).toBe('14')
      loading.unmount()

      const empty = render(<OrderTable {...defaultProps} orders={[]} />)
      expect(empty.container.querySelectorAll('thead th')).toHaveLength(14)
      expect(empty.container.querySelector('tbody td')!.getAttribute('colspan')).toBe('14')
      empty.unmount()

      const rows = render(<OrderTable {...defaultProps} />)
      expect(rows.container.querySelectorAll('thead th')).toHaveLength(14)
      expect(rows.container.querySelectorAll('tbody tr:first-child td')).toHaveLength(14)
      rows.unmount()

      // 行内录入区（issue #8013）的展开行是**整行一格** ⇒ 同样要跟列数走
      const expanded = render(
        <OrderTable {...defaultProps} onToggleShip={vi.fn()} shippingOrderId="order-001" />,
      )
      const shipRow = expanded.container.querySelector('[data-testid="ship-inline-row-order-001"] td')
      expect(shipRow!.getAttribute('colspan')).toBe('14')
    })
  })

  // issue #10364：订单ID 是第一列，左侧留 16px，避免贴着卡片边
  it('订单ID 列 data cell 应为 pl-4（第一列留出左边距，issue #10364）', () => {
    render(<OrderTable {...defaultProps} />)
    const orderIdCell = screen.getByText('ORD-001').closest('td')
    expect(orderIdCell).toBeTruthy()
    expect(orderIdCell!.className).toMatch(/\bpl-4\b/)
  })

  // #1290: 商品货号行顶格 — 左侧无 padding
  it('采购商品列 data cell 应为 pl-0（顶格）', () => {
    render(<OrderTable {...defaultProps} />)
    const skuCell = screen.getByText(/货号/).closest('td')
    expect(skuCell).toBeTruthy()
    expect(skuCell!.className).toMatch(/\bpl-0\b/)
    expect(skuCell!.className).not.toMatch(/\bpx-4\b/)
  })

  // issue #10364：header 与 data 同一左边距
  it('订单ID 列 header 应为 pl-4（与 data 对齐，issue #10364）', () => {
    render(<OrderTable {...defaultProps} />)
    const headerCell = screen.getByText('订单ID').closest('th')
    expect(headerCell).toBeTruthy()
    expect(headerCell!.className).toMatch(/\b(pl-4|px-4)\b/)
  })

  it('有备注时显示备注预览文本（去除时间戳前缀）', () => {
    const orderWithRemark = {
      ...mockOrder,
      remark: '[2026-07-01 10:00] 客户催单',
    }
    render(<OrderTable {...defaultProps} orders={[orderWithRemark]} />)
    // 应该显示去除时间戳前缀后的内容
    expect(screen.getByText(/客户催单/)).toBeTruthy()
    // 不应直接显示原始时间戳
    expect(screen.queryByText(/2026-07-01 10:00/)).toBeNull()
  })

  it('无备注时显示 - 占位符', () => {
    const orderNoRemark = {
      ...mockOrder,
      remark: undefined,
    }
    render(<OrderTable {...defaultProps} orders={[orderNoRemark]} />)
    expect(screen.getByText('-')).toBeTruthy()
  })

  // #2539: 采购明细列与采购商品列的 items 为空时渲染「暂无数据」，整表无裸 '-' 占位
  // （原判据文字写「采购商品列无 firstItem」—— 该实现期局部变量已随 issue #4908 的修复删除，
  //   2026-09-25 随 #4916 一并改为按 `items` 判空，文案不再引用已不存在的实现标识符）
  it('采购明细列与采购商品列的 items 为空时渲染「暂无数据」，无裸 - 占位', () => {
    const emptyItemsOrder = {
      ...mockOrder,
      items: [],
      processingItems: [],
      remark: '有备注',
      customerAddress: '测试地址',
    }
    render(<OrderTable {...defaultProps} orders={[emptyItemsOrder]} />)
    const emptyLabels = screen.getAllByText('暂无数据')
    expect(emptyLabels.length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText('-')).toBeNull()
  })

  // #1289: 订单有 remarks[] 数组但 remark 字符串为空时，触发显示最新备注预览
  it('#1289: remarks 数组有数据但 remark 为空时，应显示最新备注预览', () => {
    const orderWithRemarksArray = {
      ...mockOrder,
      remark: undefined,
      remarks: [
        { id: '1', content: '最新备注内容', createdAt: '2026-07-13T10:00:00Z', operator: '张三' },
        { id: '2', content: '旧备注', createdAt: '2026-07-10T09:00:00Z' },
      ],
    }
    render(<OrderTable {...defaultProps} orders={[orderWithRemarksArray]} />)
    // 应显示最新备注的预览内容（按 createdAt 降序取第一条）
    expect(screen.getByText(/最新备注内容/)).toBeTruthy()
    // 备注列不应显示 - 占位符
    expect(screen.queryByText('-')).toBeNull()
  })

describe('OrderTable 退款按钮（基于真实状态 + refundAmount）', () => {
  const refundProps = {
    ...defaultProps,
    onRefund: vi.fn(),
    onConfirmPayment: vi.fn(),
    onConfirmReceive: vi.fn(),
  }

  /**
   * 2026-11-07 用户裁定：操作按钮**平铺**，不再收进「⋯」菜单 ⇒ 退款动作直接可见。
   * 🔴 负控（不可退状态）必须真的看整行文本：`queryByText('处理退款')` 若因「整列没渲染」
   * 而恒为 null，会**空跑通过** ⇒ 下面每条都带正控（`查看详情` 在）。
   */
  const expectsFlatRefund = (status: OrderStatus, refundAmount: number, visible: boolean) => {
    render(
      <OrderTable
        {...refundProps}
        orders={[{ ...mockOrder, status: status as unknown as OrderStatus, refundAmount }]}
      />,
    )
    // 正控：平铺形态仍在（防止「整行没渲染」让负控空跑通过）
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
})

/**
 * 「打印」列（issue #7902）—— 列表要能一眼看出这单打过没有。
 *
 * 读数**全部来自服务端聚合**（`printedAt` / `printCount` / `printedDocTypes`，真值 = print_logs
 * 里 status='fired' 的行）⇒ 换台电脑打过的纸也看得见；前端不拿本地状态冒充。
 */
describe('打印列（issue #7902）', () => {
  const baseProps = {
    orders: [] as never[],
    loading: false,
    onView: () => {},
    onRemark: () => {},
    onShip: () => {},
  }

  it('已打印 ⇒ 勾 + 最近打印时间；悬浮说明有次数与打过的单据', () => {
    render(
      <OrderTable
        {...baseProps}
        orders={[
          {
            ...mockOrder,
            id: 'order-printed',
            // 🔴 用**本机时区**构造（CI 跑在 UTC）：直接写 `+08:00` 的串会让「15:22」在
            // UTC runner 上渲染成 07:22 ⇒ 判据在本地绿、CI 红（本判据只关心"显示的是哪个时刻"，
            // 不关心时区本身；时刻身份由 `new Date(...)` 的本地分量固定）
            printedAt: new Date(2026, 9, 27, 15, 22).toISOString(),
            printCount: 3,
            printedDocTypes: ['sales', 'processing', 'labels'],
          } as never,
        ]}
      />,
    )

    const cell = screen.getByTestId('order-printed-order-printed')
    expect(cell).toHaveTextContent('已打印')
    // 今年内的紧凑形态：MM-DD HH:mm（与完整时间戳分开：列表列宽有限，"多久以前"才是要看的那一面）
    expect(cell).toHaveTextContent('10-27 15:22')
    const title = cell.querySelector('span')?.getAttribute('title') ?? ''
    expect(title).toContain('已打印 3 次')
    expect(title).toContain('销售单')
    expect(title).toContain('加工单')
    expect(title).toContain('水洗唛')
  })

  it('从未打印 ⇒ 灰字「未打印」（不是空白，也不是 0 次）', () => {
    render(<OrderTable {...baseProps} orders={[{ ...mockOrder, id: 'order-fresh' } as never]} />)

    const cell = screen.getByTestId('order-printed-order-fresh')
    expect(cell).toHaveTextContent('未打印')
    expect(cell).not.toHaveTextContent('已打印')
  })
})

describe('OrderTable 列表统一形态（issue #10561）', () => {
  it('根节点不再固定高度内部滚动：只保留横向溢出，表头不吸顶', () => {
    const { container } = render(
      <OrderTable orders={[mockOrder]} loading={false} onView={vi.fn()} onRemark={vi.fn()} />
    )
    const scroller = container.firstChild as HTMLElement
    expect(scroller).toHaveAttribute('data-testid', 'orders-table-scroll')
    expect(scroller.className).toMatch(/\boverflow-x-auto\b/)
    expect(scroller.className).not.toMatch(/\bmin-h-0\b/)
    expect(scroller.className).not.toMatch(/\boverflow-auto\b/)
    const header = container.querySelector('thead th') as HTMLElement
    expect(header.className).not.toMatch(/\bsticky\b/)
    expect(header.className).not.toMatch(/\btop-0\b/)
  })

  it('行点击守卫：横向滑动不跳转；点击行或「查看详情」才进入订单详情（issue #10561）', () => {
    const onView = vi.fn()
    render(<OrderTable orders={[mockOrder]} loading={false} onView={onView} onRemark={vi.fn()} />)
    const row = screen.getByTestId(`order-row-${mockOrder.id}`)
    fireEvent.pointerDown(row, { clientX: 100, clientY: 100 })
    fireEvent.click(row, { clientX: 200, clientY: 100 })
    expect(onView).not.toHaveBeenCalled()
    fireEvent.pointerDown(row, { clientX: 100, clientY: 100 })
    fireEvent.click(row, { clientX: 101, clientY: 100 })
    expect(onView).toHaveBeenCalledTimes(1)
    // 操作里的「查看详情」仍可跳转
    const viewBtn = screen.getByTestId(`order-action-view-${mockOrder.id}`)
    fireEvent.click(viewBtn)
    expect(onView).toHaveBeenCalledTimes(2)
  })
})

describe('F-02 收货人信息列不截断（issue #10335）', () => {
  it('长收货人/电话/地址完整留在格内并允许换行（无 truncate）', () => {
    const order = {
      ...mockOrder,
      customerName: '真机验收8-布局旧H5',
      customerPhone: '13900008833',
      customerAddress: '杭州市测试路 102 号',
    }
    render(
      <OrderTable
        orders={[order as unknown as Order]}
        loading={false}
        onView={vi.fn()}
        onRemark={vi.fn()}
       
        onShip={vi.fn()}
      />
    )
    const cell = screen.getByTestId('order-customer-order-001')
    expect(cell).toHaveTextContent('13900008833')
    expect(cell).toHaveTextContent('杭州市测试路 102 号')
    expect(cell.querySelector('.truncate')).toBeNull()
    expect(cell.innerHTML).toContain('whitespace-normal')
  })
})


describe('F-02 备注列不截断（issue #10343）', () => {
  it('长备注完整留在格内并允许换行（无 truncate）', () => {
    const order = { ...mockOrder, remark: '#10219 小程序裁剪预填批次验收，备注很长也要完整显示不被省略号截断' }
    render(
      <OrderTable orders={[order as unknown as Order]} loading={false} onView={vi.fn()} onRemark={vi.fn()} onShip={vi.fn()} />
    )
    const cell = screen.getByTestId('order-remark-order-001')
    expect(cell).toHaveTextContent('#10219 小程序裁剪预填批次验收')
    expect(cell.querySelector('.truncate')).toBeNull()
    expect(cell.innerHTML).toContain('whitespace-normal')
  })
})

/**
 * 收货人信息按字段分行 + token 安全换行（issue #10565 F20）。
 *
 * 改前是一个 `break-words` 字符串：「姓名：验收-1225-B-425334 电话：13976462327 地址：…」
 * ⇒ 姓名在 `-B-` 后断、电话/地址在 token 中间断，每行约 4 行、61 单时 1440×900 仅约 5 行。
 * 改后：姓名 / 电话 / 地址各自带标签成行；电话 `whitespace-nowrap`（token 不被折断）、
 * 地址 `break-words`（中文自然换行）；**全部信息仍在**（不截断）。
 * 验收复核追补（issue #10565）：姓名曾锁 `whitespace-nowrap` ⇒ 长姓名把「加急 / 打印 / 采购商品」等列
 * 压叠并撑出整页。现在姓名改为 `whitespace-normal break-words`（允许安全换行），并保持在 min-w-0 链内。
 */
describe('F20 收货人信息分带标签的行 + token 安全换行（issue #10565）', () => {
  it('三个字段各自成行并带标签，信息完整（姓名/电话/地址一个不少）', () => {
    const order = {
      ...mockOrder,
      customerName: '验收-1225-B-425334',
      customerPhone: '13976462327',
      customerAddress: '杭州市验收路 1225 号',
    }
    render(
      <OrderTable
        orders={[order as unknown as Order]}
        loading={false}
        onView={vi.fn()}
        onRemark={vi.fn()}
        onShip={vi.fn()}
      />,
    )
    const cell = screen.getByTestId('order-customer-order-001')
    const nameLine = screen.getByTestId('order-customer-name-order-001')
    const phoneLine = screen.getByTestId('order-customer-phone-order-001')
    const addressLine = screen.getByTestId('order-customer-address-order-001')

    expect(nameLine).toHaveTextContent('姓名')
    expect(nameLine).toHaveTextContent('验收-1225-B-425334')
    expect(phoneLine).toHaveTextContent('电话')
    expect(phoneLine).toHaveTextContent('13976462327')
    expect(addressLine).toHaveTextContent('地址')
    expect(addressLine).toHaveTextContent('杭州市验收路 1225 号')
    // 三行是**独立块**（不是一条字符串在任意位置折断）
    expect(nameLine.contains(phoneLine)).toBe(false)
    expect(phoneLine.contains(addressLine)).toBe(false)
    expect(cell).toContainElement(nameLine)
    expect(cell).toContainElement(addressLine)
  })

  it('token 安全：姓名可安全换行（不再 nowrap）、电话 `whitespace-nowrap`、地址 `break-words`', () => {
    const order = {
      ...mockOrder,
      customerName: '验收-1225-B-425334',
      customerPhone: '13976462327',
      customerAddress: '杭州市验收路 1225 号',
    }
    render(
      <OrderTable
        orders={[order as unknown as Order]}
        loading={false}
        onView={vi.fn()}
        onRemark={vi.fn()}
        onShip={vi.fn()}
      />,
    )
    const valueOf = (line: HTMLElement) => line.querySelectorAll('span')[line.querySelectorAll('span').length - 1]
    const nameValue = valueOf(screen.getByTestId('order-customer-name-order-001'))
    // 姓名允许安全换行（不再锁 nowrap —— 长姓名会压叠相邻列 / 撑出页面）
    expect(nameValue.className).toContain('whitespace-normal')
    expect(nameValue.className).toContain('break-words')
    expect(nameValue.className).toContain('min-w-0')
    expect(nameValue.className).not.toContain('whitespace-nowrap')
    expect(nameValue.className).not.toContain('break-all')
    // 电话仍不允许折断 token；地址中文自然换行
    expect(valueOf(screen.getByTestId('order-customer-phone-order-001')).className).toContain('whitespace-nowrap')
    expect(valueOf(screen.getByTestId('order-customer-phone-order-001')).className).toContain('tabular-nums')
    expect(valueOf(screen.getByTestId('order-customer-address-order-001')).className).toContain('break-words')

    // 旧形态（**整格**一个 break-words 容器把三段连起来）不得回流
    const cell = screen.getByTestId('order-customer-order-001')
    expect(cell.querySelector('.break-all')).toBeNull()
    expect(cell.firstElementChild?.className).not.toContain('break-words')
  })

  it('真实长姓名：允许换行并被约束在 min-w-0 链内；其他列仍在（验收复核回归）', () => {
    const LONG_NAME = '欧阳娜娜-窗帘定制旗舰店-超长客户名称-ACME-20261226-验收样本'
    const order = {
      ...mockOrder,
      customerName: LONG_NAME,
      customerPhone: '13976462327',
      customerAddress: '浙江省杭州市西湖区文三路 100 号 3 幢 2 单元 1801 室（超长收货地址验收样本）',
    }
    const { container } = render(
      <OrderTable
        orders={[order as unknown as Order]}
        loading={false}
        onView={vi.fn()}
        onRemark={vi.fn()}
        onShip={vi.fn()}
      />,
    )
    const cell = screen.getByTestId('order-customer-order-001')
    const nameLine = screen.getByTestId('order-customer-name-order-001')
    const valueOf = (line: HTMLElement) => line.querySelectorAll('span')[line.querySelectorAll('span').length - 1]
    const nameValue = valueOf(nameLine)

    // 长姓名不锁 nowrap、走 token 安全换行；全部信息仍在（不截断）
    expect(nameValue.className).not.toContain('whitespace-nowrap')
    expect(nameValue.className).toContain('break-words')
    expect(nameValue.className).toContain('min-w-0')
    expect(nameLine).toHaveTextContent(LONG_NAME)
    // min-w-0 链：单元格内层 / 姓名行 / 值 span
    expect(cell.firstElementChild?.className).toContain('min-w-0')
    expect(cell.firstElementChild?.className).toContain('whitespace-normal')
    expect(nameLine.className).toContain('min-w-0')
    // 表格根是宽表横向滚动容器（受 min-w-0 约束，不撑页面）
    const scroller = container.querySelector('[data-testid="orders-table-scroll"]') as HTMLElement
    expect(scroller.className).toContain('min-w-0')
    expect(scroller.className).toContain('overflow-x-auto')
    // 长姓名不会把其他列挤掉 / 渲染丢：加急 / 打印 / 操作列仍在
    expect(screen.getByTestId('order-urgent-order-001')).toBeInTheDocument()
    expect(screen.getByTestId('order-printed-order-001')).toBeInTheDocument()
    expect(screen.getByTestId('order-actions-order-001')).toBeInTheDocument()
  })
})
