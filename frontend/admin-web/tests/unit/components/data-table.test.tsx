// case_ids: UI-109
// 本文件自初版就在（测 `components/ui/Table`），当时仓里还没有 `case_ids` 约定。本轮**没有**改任何
// 判据 —— 只把它的 `vi.mock('lucide-react')` 从**闭合集合**改成摊开真值（`...actual`），
// 归 issue #7007 的「lucide mock 闭集」类级处置 ⇒ 因此挂到那条类级用例 UI-109 上，
// **不是**声称「Table 组件由本条用例管」。Table 自身的行为判据就是本文件原有的 13 条。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Mock lucide-react
vi.mock('lucide-react', async (importOriginal) => {
  // ⚠️ 必须 spread `...actual`：本条**显式桩**只列了用到的图标，而模块一旦经 `@/components/ui`
  // 桶（如 `EmptyState`）加载，就会连带 import 它自己的图标（实测炸在缺 `Package`）——
  // 与「整模块 mock `@/components/ui`」同一种病（见 issue #7007）。桩在前 ⇒ 显式 testid 仍然赢。
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return {
    ...actual,
    ChevronUp: stub('chevron-up'),
    ChevronDown: stub('chevron-down'),
  }
})

import Table from '@/components/ui/Table'
import type { TableColumn } from '@/components/ui/Table'

interface TestRecord {
  id: string
  name: string
  price: number
  status: string
}

const testColumns: TableColumn<TestRecord>[] = [
  { key: 'name', title: '名称', dataIndex: 'name' },
  { key: 'price', title: '价格', dataIndex: 'price', align: 'right' },
  { key: 'status', title: '状态', render: (record) => <span data-testid={`status-${record.id}`}>{record.status}</span> },
]

const testData: TestRecord[] = [
  { id: '1', name: '商品A', price: 199, status: 'on_sale' },
  { id: '2', name: '商品B', price: 299, status: 'off_sale' },
  { id: '3', name: '商品C', price: 99, status: 'draft' },
]

describe('Table Component', () => {
  const user = userEvent.setup()

  it('should render table headers', () => {
    render(<Table columns={testColumns} dataSource={testData} rowKey="id" />)
    expect(screen.getByText('名称')).toBeInTheDocument()
    expect(screen.getByText('价格')).toBeInTheDocument()
    expect(screen.getByText('状态')).toBeInTheDocument()
  })

  it('should render table data', () => {
    render(<Table columns={testColumns} dataSource={testData} rowKey="id" />)
    expect(screen.getByText('商品A')).toBeInTheDocument()
    expect(screen.getByText('商品B')).toBeInTheDocument()
    expect(screen.getByText('商品C')).toBeInTheDocument()
  })

  it('should render data using dataIndex', () => {
    render(<Table columns={testColumns} dataSource={testData} rowKey="id" />)
    expect(screen.getByText('199')).toBeInTheDocument()
    expect(screen.getByText('299')).toBeInTheDocument()
  })

  it('should render data using custom render function', () => {
    render(<Table columns={testColumns} dataSource={testData} rowKey="id" />)
    expect(screen.getByTestId('status-1')).toHaveTextContent('on_sale')
    expect(screen.getByTestId('status-2')).toHaveTextContent('off_sale')
  })

  it('should show loading state', () => {
    render(<Table columns={testColumns} dataSource={[]} rowKey="id" loading={true} />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
  })

  it('should show empty text when no data', () => {
    render(<Table columns={testColumns} dataSource={[]} rowKey="id" />)
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
  })

  it('should show custom empty text', () => {
    render(<Table columns={testColumns} dataSource={[]} rowKey="id" emptyText="没有找到商品" />)
    expect(screen.getByText('没有找到商品')).toBeInTheDocument()
  })

  it('should handle row click', async () => {
    const onRowClick = vi.fn()
    render(<Table columns={testColumns} dataSource={testData} rowKey="id" onRowClick={onRowClick} />)
    await user.click(screen.getByText('商品A'))
    expect(onRowClick).toHaveBeenCalledWith(testData[0])
  })

  it('should support function rowKey', () => {
    render(
      <Table
        columns={testColumns}
        dataSource={testData}
        rowKey={(record) => `key-${record.id}`}
      />
    )
    expect(screen.getByText('商品A')).toBeInTheDocument()
  })

  it('should render sortable column headers', () => {
    const sortableColumns: TableColumn<TestRecord>[] = [
      { key: 'name', title: '名称', dataIndex: 'name', sortable: true },
      { key: 'price', title: '价格', dataIndex: 'price' },
    ]
    render(<Table columns={sortableColumns} dataSource={testData} rowKey="id" />)
    // Sort icons should be present for sortable columns
    expect(screen.getByTestId('icon-chevron-up')).toBeInTheDocument()
    expect(screen.getByTestId('icon-chevron-down')).toBeInTheDocument()
  })

  it('should call onSort when sortable header is clicked', async () => {
    const onSort = vi.fn()
    const sortableColumns: TableColumn<TestRecord>[] = [
      { key: 'name', title: '名称', dataIndex: 'name', sortable: true },
    ]
    render(<Table columns={sortableColumns} dataSource={testData} rowKey="id" onSort={onSort} />)
    await user.click(screen.getByText('名称'))
    expect(onSort).toHaveBeenCalledWith('name')
  })

  it('should handle empty dataSource gracefully', () => {
    render(<Table columns={testColumns} dataSource={[]} rowKey="id" />)
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
  })

  it('stickyRight：该列的表头与数据格都右缘冻结；不传的列不受影响', () => {
    const columns: TableColumn<TestRecord>[] = [
      { key: 'name', title: '名称', dataIndex: 'name' },
      { key: 'status', title: '操作', stickyRight: true, render: (r) => <button>{r.status}</button> },
    ]
    const { container } = render(<Table columns={columns} dataSource={testData} rowKey="id" />)
    const headers = container.querySelectorAll('thead th')
    const cells = container.querySelectorAll('tbody tr:first-child td')
    // 冻结列：sticky + right-0 + 不透明底色 + 左分隔线
    expect(headers[1].className).toMatch(/\bsticky\b/)
    expect(headers[1].className).toMatch(/\bright-0\b/)
    expect(headers[1].className).toMatch(/\bbg-neutral-50\b/)
    expect(cells[1].className).toMatch(/\bsticky\b/)
    expect(cells[1].className).toMatch(/\bright-0\b/)
    expect(cells[1].className).toMatch(/\bbg-white\b/)
    // 默认 false：普通列零影响（不是整表粘住）
    expect(headers[0].className).not.toMatch(/\bsticky\b/)
    expect(cells[0].className).not.toMatch(/\bsticky\b/)
  })

  it('should apply correct alignment classes', () => {
    const alignColumns: TableColumn<TestRecord>[] = [
      { key: 'name', title: '名称', dataIndex: 'name', align: 'left' },
      { key: 'price', title: '价格', dataIndex: 'price', align: 'right' },
      { key: 'status', title: '状态', dataIndex: 'status', align: 'center' },
    ]
    render(<Table columns={alignColumns} dataSource={testData} rowKey="id" />)
    // issue #10561：表头字段一律左对齐（列的 align 只作用于数据格）
    for (const th of Array.from(document.querySelectorAll('thead th'))) {
      expect(th.className).toContain('text-left')
      expect(th.className).not.toContain('text-center')
      expect(th.className).not.toContain('text-right')
    }
    // 数据格仍按列 align 对齐
    const statusCell = screen.getByText('on_sale').closest('td')
    expect(statusCell?.className).toContain('text-center')
  })
})
