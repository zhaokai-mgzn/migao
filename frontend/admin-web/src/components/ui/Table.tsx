'use client'

import { cn } from '@/lib/utils'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { ReactNode } from 'react'

export interface TableColumn<T> {
  key: string
  title: string
  dataIndex?: keyof T
  width?: string
  align?: 'left' | 'center' | 'right'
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
  /**
   * 让表格自己承担列表数据区的纵向滚动（issue #10225）：
   * 外层 flex-col 的剩余高度由 wrapper 吃掉并 `overflow-auto`；表头配合 `stickyHeader` 吸顶。
   * 不传 = 存量行为（只 `overflow-x-auto`），其它消费方零变化。
   */
  fill?: boolean
  /** 数据区纵向滚动时表头保持可见（配合 fill；独立开关以便逐页灰度）。 */
  stickyHeader?: boolean
  /** 透传 wrapper 的 data-testid（列表一屏几何判据定位滚动容器用） */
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
  fill = false,
  stickyHeader = false,
  testId,
}: TableProps<T>) {
  const data = dataSource || []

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
    <div
      data-testid={testId}
      className={cn('w-full', fill ? 'min-h-0 flex-1 overflow-auto' : 'overflow-x-auto')}
    >
      <table
        className="w-full border-collapse"
        style={minWidth ? { minWidth: `${minWidth}px` } : undefined}
      >
        <thead>
          <tr className="bg-neutral-50 border-b border-neutral-200">
            {columns.map((column) => (
              <th
                key={column.key}
                title={column.title}
                className={cn(
                  'px-4 py-2 text-left text-sm font-semibold text-neutral-600',
                  'whitespace-nowrap',
                  column.align === 'center' && 'text-center',
                  column.align === 'right' && 'text-right',
                  // 数据区滚动时表头吸顶（issue #10225）；背景必须不透明，否则行内容会穿透。
                  stickyHeader && !column.stickyRight && 'sticky top-0 z-10 bg-neutral-50',
                  // 右缘冻结列：不透明背景 must（否则横滚时下层内容穿透），左分隔线给出边界
                  column.stickyRight && !stickyHeader && 'sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50',
                  // 同时需要「纵向吸顶 + 右缘冻结」时两个方向都 sticky，层级高于普通吸顶列。
                  column.stickyRight && stickyHeader && 'sticky top-0 right-0 z-30 border-l border-neutral-200 bg-neutral-50',
                  column.sortable && 'cursor-pointer select-none hover:bg-neutral-100'
                )}
                style={{ width: column.width }}
                onClick={() => column.sortable && onSort?.(column.key)}
              >
                <div className={cn('flex items-center gap-1 min-w-0', column.align === 'center' && 'justify-center', column.align === 'right' && 'justify-end')}>
                  <span className="whitespace-nowrap truncate" title={column.title}>{column.title}</span>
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
              <td colSpan={columns.length} className="px-4 py-12 text-center text-neutral-500">
                <div className="flex items-center justify-center gap-2">
                  <div className="w-5 h-5 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
                  加载中...
                </div>
              </td>
            </tr>
          ) : data.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-neutral-500">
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
                onClick={() => onRowClick?.(record)}
              >
                {columns.map((column) => (
                  <td
                    key={`${getRowKey(record)}-${column.key}`}
                    className={cn(
                      'px-4 py-0.5 text-sm text-neutral-700',
                      !column.wrap && 'whitespace-nowrap',
                      column.align === 'center' && 'text-center',
                      column.align === 'right' && 'text-right',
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
