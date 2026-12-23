/**
 * L2 单元测试 — 搜索区域左对齐验证
 *
 * 业务真值 D1：所有表单页搜索/筛选区左侧对齐（与订单页一致）
 * 验证各列表页搜索容器 className 不含水平居中类
 */
// case_ids: CH-005, CH-006, CH-007

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

// ============ 公共 Mocks ============

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

const mockReplace = vi.fn()
const mockPush = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

// 通用 UI Mock
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    // issue #7007：**先摊开真原语，再覆盖**（`...actual` 在前 ⇒ 显式 mock 仍然赢）。
    // 此前这里是**整模块** mock 且不合并真值，只列被替身的几个原语 ⇒ 页面一旦用上
    // **当时不存在的原语**（本轮加了 PageHeader / PageCard / SearchPanel）就报
    // `No "PageHeader" export is defined on the "@/components/ui" mock` ——
    // 报错离病灶很远（本轮 144 条红的根因，与页面改动对错无关）。
    // 摊开真值后，新增原语不必再逐个补 mock。口径与同目录
    // `production-remnants-paging.test.tsx` 既有写法同源。
    ...actual,
  Button: ({ children, onClick, ...props }: any) => (
    <button onClick={onClick} {...props}>{children}</button>
  ),
  Input: ({ label, ...props }: any) => (
    <div>
      {label && <label>{label}</label>}
      <input {...props} />
    </div>
  ),
  Select: ({ label, options, value, onChange, ...props }: any) => (
    <div>
      {label && <label>{label}</label>}
      <select value={value} onChange={onChange} {...props}>
        {(options || []).map((o: any) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  ),
  Modal: ({ open, title, children, footer }: any) =>
    open ? <div data-testid="modal" role="dialog"><h2>{title}</h2>{children}<div>{footer}</div></div> : null,
  Pagination: () => <div data-testid="pagination" />,
  Table: ({ columns, dataSource, loading, rowKey, onRowClick }: any) => (
    <div data-testid="data-table">
      {loading && <div data-testid="table-loading">加载中...</div>}
      {(dataSource || []).map((row: any) => (
        <div key={row[rowKey || 'id']} data-testid={`row-${row[rowKey || 'id']}`}>{row.name || row.id}</div>
      ))}
    </div>
  ),
  StatusBadge: ({ label, color, dot, className, onClick }: any) => React.createElement('span', { onClick, className, title: label }, dot ? React.createElement('span', { className: 'w-1.5 h-1.5 rounded-full' }) : null, label),
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
  SearchBar: ({ fields, onSearch, onReset, loading, className }: any) => (
    <div data-testid="search-area" className={className} role="search">
      {(fields || []).map((f: any) => (
        <div key={f.key}>
          <label>{f.label}</label>
          <input placeholder={f.placeholder} />
        </div>
      ))}
      <button onClick={onSearch} disabled={loading}>搜索</button>
      <button onClick={onReset} disabled={loading}>重置</button>
    </div>
  ),
  }
})

vi.mock('@/components/ui/TreeCheckbox', () => ({
  TreeCheckbox: () => <div data-testid="tree-checkbox" />,
}))

// ============ 辅助函数 ============

const CENTER_CLASSES = ['mx-auto', 'justify-center', 'text-center']

function assertNoCenterClasses(className: string | null) {
  for (const cls of CENTER_CLASSES) {
    const regex = new RegExp(`\\b${cls.replace('-', '\\-')}\\b`)
    expect(className).not.toMatch(regex)
  }
}

/**
 * 各页搜索容器的选择器。
 *
 * 🔴 2026-10-16（issue #7007）改判：由**类名选择器**改为**语义锚点**
 * `[data-testid="search-area"]`。
 *
 * 病根：类名选择器把「搜索区的**外观写法**」钉成了契约 ——
 *   · `employees: '.bg-neutral-50.p-4.rounded-lg'` 是 `SearchBar`（旧共享件）的底色 + 内边距；
 *   · `orders` / `products: '.bg-white.rounded-lg.border'` 是**任何**白卡都能命中的泛类名；
 *   · `after-sales: '.border-x'` 同理。
 * ⇒ 只要版式统一动一下（本包把搜索区收敛到 `PageCard` / `SearchPanel`），这些选择器就
 * **静默匹配不到** —— 而表现是 **5s 超时**（`waitFor` 等一个永远不出现的元素），
 * 报错信息只说「超时」，指不到「选择器过期」。这正是「用外观当契约」的代价。
 *
 * 现在锚点 = 各页**本来就有的** `data-testid="search-area"`（订单 / 商品 / 员工 / 售后四处是
 * 页面显式写的，客户页由共享原语 `SearchPanel` 的默认 `testId` 提供）。
 * **判据强度不变**：仍然断言「那个容器在」+「它的 className 不含居中类」，只是定位方式
 * 从「长什么样」换成「叫什么」。
 */
const SEARCH_SELECTORS: Record<string, string> = {
  orders: '[data-testid="search-area"]',
  products: '[data-testid="search-area"]',
  'after-sales': '[data-testid="search-area"]',
  customers: '[data-testid="search-area"]',
  employees: '[data-testid="search-area"]',
}

async function waitForSearchContainer(pageKey: string, container?: HTMLElement) {
  const selector = SEARCH_SELECTORS[pageKey]
  return await waitFor(() => {
    const el = (container || document).querySelector(selector)
    expect(el).toBeTruthy()
    return el as HTMLElement
  })
}

// ============ 测试 ============

describe('搜索区域左对齐 — 无居中 CSS 类', () => {
  describe('[orders] 订单页', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.doMock('@/lib/api', () => ({
        orderApi: {
          getOrders: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }),
          createOrder: vi.fn(),
          getOrder: vi.fn(),
        },
        productApi: { getProducts: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }) },
        customerApi: { getCustomers: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }) },
      }))
    })

    it('搜索容器 className 不含 mx-auto / justify-center / text-center', async () => {
      const { default: OrdersPage } = await import('@/app/(dashboard)/orders/page')
      const { container } = render(<OrdersPage />)
      const el = await waitForSearchContainer('orders', container)
      assertNoCenterClasses(el.className)
    })
  })

  describe('[products] 商品页（参照组）', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.doMock('@/lib/api', () => ({
        productApi: {
          getProducts: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }),
          deleteProduct: vi.fn(),
          updateProductStatus: vi.fn(),
        },
        categoryApi: { getCategories: vi.fn().mockResolvedValue({ data: { data: [] } }) },
      }))
      vi.doMock('@/components/products/ProductTable', () => ({
        default: () => <div data-testid="product-table" />,
      }))
    })

    it('搜索容器 className 不含 mx-auto / justify-center / text-center', async () => {
      const { default: ProductsPage } = await import('@/app/(dashboard)/products/page')
      const { container } = render(<ProductsPage />)
      const el = await waitForSearchContainer('products', container)
      assertNoCenterClasses(el.className)
    })
  })

  describe('[after-sales] 售后页', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.doMock('@/lib/api', () => ({
        afterSalesApi: {
          getTickets: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }),
          createTicket: vi.fn(),
        },
        orderApi: { getOrders: vi.fn().mockResolvedValue({ data: { data: { items: [] } } }) },
      }))
    })

    it('flex 布局搜索容器 className 不含 mx-auto / justify-center / text-center', async () => {
      const { default: AfterSalesPage } = await import('@/app/(dashboard)/after-sales/page')
      const { container } = render(<AfterSalesPage />)
      // issue #10218：售后页筛选区默认收起（#7388 原语），先展开再检查内部栅格的对齐口径。
      fireEvent.click(await screen.findByTestId('search-panel-toggle'))
      const el = await waitForSearchContainer('after-sales', container)
      assertNoCenterClasses(el.className)
      // 🔴 issue #7116：售后页筛选区已由裸 `div.flex.flex-wrap` 迁到共享原语 `SearchPanel`
      // ⇒ 内层不再是那个 flex 容器，而是**单一栅格**（`grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4`）。
      // 判据意图不变（「筛选区内部也不许有居中类」），锚点换成新结构里那个栅格。
      const innerGrid = await waitFor(() => {
        const grid = el.querySelector('.grid')
        if (!grid) throw new Error('筛选区内部栅格未渲染')
        return grid as HTMLElement
      })
      assertNoCenterClasses(innerGrid.className)
    })
  })

  describe('[customers] 客户页', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.doMock('@/lib/api', () => ({
        customerApi: {
          getCustomers: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }),
          getCustomerTags: vi.fn().mockResolvedValue({ data: { data: [] } }),
          createCustomerTag: vi.fn(),
          updateCustomerTag: vi.fn(),
          deleteCustomerTag: vi.fn(),
        },
      }))
    })

    it('SearchBar 外层容器 className 不含 mx-auto / justify-center / text-center', async () => {
      const { default: CustomersPage } = await import('@/app/(dashboard)/customers/page')
      render(<CustomersPage />)
      const el = await waitForSearchContainer('customers')
      assertNoCenterClasses(el.className)
    })
  })

  describe('[employees] 员工页', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.doMock('@/lib/api', () => ({
        employeeApi: {
          loadPositions: vi.fn().mockResolvedValue({ data: { data: [] } }),
          getEmployees: vi.fn().mockResolvedValue({ data: { data: { items: [], total: 0 } } }),
          createEmployee: vi.fn(),
          updateEmployee: vi.fn(),
          deleteEmployee: vi.fn(),
          toggleEmployeeStatus: vi.fn(),
        },
        roleApi: { getAllRoles: vi.fn().mockResolvedValue({ data: { data: [] } }) },
      }))
      vi.doMock('@/lib/request', () => ({
        default: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
      }))
    })

    it('搜索容器 className 不含 mx-auto / justify-center / text-center', async () => {
      const { default: EmployeesPage } = await import('@/app/(dashboard)/employees/page')
      const { container } = render(<EmployeesPage />)
      const el = await waitForSearchContainer('employees', container)
      assertNoCenterClasses(el.className)
    })
  })

  describe('[processing] 加工页 — 无搜索区域', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.doMock('@/lib/api', () => ({
        processingItemApi: {
          getProcessingItems: vi.fn().mockResolvedValue({ data: { data: { items: [] } } }),
          createProcessingItem: vi.fn(),
          updateProcessingItem: vi.fn(),
          deleteProcessingItem: vi.fn(),
        },
        processingCategoryApi: { getProcessingCategories: vi.fn().mockResolvedValue({ data: { data: [] } }) },
        categoryApi: { getCategories: vi.fn().mockResolvedValue({ data: { data: [] } }) },
        // issue #4490：合并页同一组件里还有加工费组合半边（挂载时拉数据）
        productionApi: {
          getFeeCombinations: vi.fn().mockResolvedValue({ data: { data: { combinations: [] } } }),
          getFeeGaps: vi.fn().mockResolvedValue({ data: { data: { unpriced_combinations: [] } } }),
        },
      }))
    })

    it('页面不含 search-area 元素（无搜索区域，不受影响）', async () => {
      // issue #4490：合并后唯一入口（默认 tab「加工项」）；#4542 起页面标题/菜单名 =「加工项管理」
      const { default: ProcessingPage } = await import('@/app/(dashboard)/production/processing/page')
      render(<ProcessingPage />)
      await waitFor(() => {
        expect(screen.getByText('加工项管理')).toBeInTheDocument()
      })
      expect(screen.queryByTestId('search-area')).toBeNull()
    })
  })
})
