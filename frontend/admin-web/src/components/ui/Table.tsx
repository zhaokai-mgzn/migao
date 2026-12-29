'use client'

import { cn } from '@/lib/utils'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { ReactNode } from 'react'
import { useRowClickGuard } from '@/lib/row-click-guard'

export interface TableColumn<T> {
  key: string
  title: string
  dataIndex?: keyof T
  width?: string
  sortable?: boolean
  /**
   * 允许数据格折行（issue #7217）。
   *
   * 默认 **false = 不折行**（`whitespace-nowrap`）：`table-layout: auto` 下中文数据格的
   * min-content = 一个汉字，表格被容器压窄时姓名 / 操作按钮会逐字竖排（用户实测截图）。
   * ⇒ 只有**长文本列**（知识卡片标题 / 商品标题）显式 `wrap: true`；其余列一律单行，
   * 表格过宽由外层 `overflow-x-auto` 横向滚动（与表头同一口径）。
   */
  wrap?: boolean
  /**
   * 右缘冻结（`sticky right-0`）：宽表横向滚动时**本列始终可见**。
   *
   * 消费点 = 商品列表的「操作」列（2026-11-09 用户裁定平铺后动作变宽，1440 视口下最后几个
   * 动作会被卡片右缘裁掉）。其余原生表（销售订单 / 审批 / 返工）早已各自 `sticky right-0`，
   * 本 prop 把同一形态接进共享表；**默认 false = 其它消费方零影响**。
   */
  stickyRight?: boolean
  /**
   * 自定义表头内容（可选）。用于需要交互控件的表头列（如商品列表的「全选」复选框）——
   * 渲染在 `<th>` 内与数据格同一 `px-4` 起点，天然与列内控件对齐；不使用覆盖层/绝对定位，
   * 因此横向滚动时随表头一起滚动，不会被固定悬浮。
   */
  headerRender?: () => ReactNode
  render?: (record: T, index: number) => ReactNode
}

interface TableProps<T> {
  columns: TableColumn<T>[]
  dataSource: T[]
  loading?: boolean
  rowKey: keyof T | ((record: T) => string)
  onRowClick?: (record: T) => void
  sortField?: string
  sortOrder?: 'asc' | 'desc'
  onSort?: (field: string) => void
  emptyText?: string
  minWidth?: number
  /** 高亮定位指定行（如写操作后的成果物），匹配行加 primary 底色（#3080） */
  highlightRowKey?: string | null
  /** 透传 wrapper 的 data-testid（列表定位用） */
  testId?: string
}

function Table<T extends Record<string, any>>({
  columns,
  dataSource,
  loading,
  rowKey,
  onRowClick,
  sortField,
  sortOrder,
  onSort,
  emptyText = '暂无数据',
  minWidth,
  highlightRowKey,
  testId,
}: TableProps<T>) {
  const data = dataSource || []
  // issue #10561：行点击守卫 —— 滑动/拖拽不触发行跳转（只认真正的单击）。
  const rowClickGuard = useRowClickGuard<Record<string, any>>((record) => onRowClick?.(record as T))

  const getRowKey = (record: T): string => {
    if (typeof rowKey === 'function') {
      return rowKey(record)
    }
    return String(record[rowKey])
  }

  const getCellValue = (record: T, column: TableColumn<T>): ReactNode => {
    if (column.render) {
      return column.render(record, data.indexOf(record))
    }
    if (column.dataIndex) {
      const value = record[column.dataIndex]
      return value as ReactNode
    }
    return null
  }

  return (
    <div data-testid={testId} className="w-full overflow-x-auto">
      <table
        className="list-table w-full border-collapse"
        style={minWidth ? { minWidth: `${minWidth}px` } : undefined}
      >
        <thead>
          <tr className="bg-neutral-50 border-b border-neutral-200">
            {columns.map((column) => (
              <th
                key={column.key}
                title={column.title}
                className={cn(
                  'px-4 py-3 text-left text-sm font-semibold text-neutral-600 bg-neutral-50',
                  'whitespace-nowrap',
                  // issue #10561：表头字段一律左对齐（列数据的 align 只作用于数据格）
                  // 右缘冻结列：不透明背景 must（否则横滚时下层内容穿透），左分隔线给出边界
                  column.stickyRight && 'sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50',
                  column.sortable && 'cursor-pointer select-none hover:bg-neutral-100'
                )}
                style={{ width: column.width }}
                onClick={() => column.sortable && onSort?.(column.key)}
              >
                <div className="flex items-center gap-1 min-w-0">
                  {column.headerRender ? (
                    column.headerRender()
                  ) : (
                    <span className="whitespace-nowrap truncate" title={column.title}>{column.title}</span>
                  )}
                  {column.sortable && (
                    <span className="flex flex-col flex-shrink-0">
                      <ChevronUp className={cn('w-3 h-3 -mb-1', sortField === column.key && sortOrder === 'asc' ? 'text-primary-600' : 'text-neutral-300')} />
                      <ChevronDown className={cn('w-3 h-3', sortField === column.key && sortOrder === 'desc' ? 'text-primary-600' : 'text-neutral-300')} />
                    </span>
                  )}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-neutral-600">
                <div className="flex items-center justify-center gap-2">
                  <div className="w-5 h-5 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
                  加载中...
                </div>
              </td>
            </tr>
          ) : data.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-neutral-600">
                {emptyText}
              </td>
            </tr>
          ) : (
            data.map((record) => (
              <tr
                key={getRowKey(record)}
                className={cn(
                  'border-b border-neutral-100 transition-colors',
                  onRowClick && 'cursor-pointer hover:bg-primary-50/60',
                  highlightRowKey === getRowKey(record) && 'bg-primary-50'
                )}
                onPointerDown={onRowClick ? rowClickGuard.onPointerDown : undefined}
                onPointerCancel={onRowClick ? rowClickGuard.onPointerCancel : undefined}
                onClick={onRowClick ? (event) => rowClickGuard.handleRowClick(record, event) : undefined}
              >
                {columns.map((column) => (
                  <td
                    key={`${getRowKey(record)}-${column.key}`}
                    className={cn(
                      'px-4 py-0.5 text-sm text-neutral-700',
                      !column.wrap && 'whitespace-nowrap',
                      // 右缘冻结：不透明底色（挡住横滚经过的格）+ 与表头同一条左分隔线
                      column.stickyRight && 'sticky right-0 z-10 border-l border-neutral-200 bg-white'
                    )}
                  >
                    {getCellValue(record, column)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

export default Table
