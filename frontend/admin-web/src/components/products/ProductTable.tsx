'use client'

import { useState } from 'react'
import { Table, Badge, StatusBadge, Pagination, Button, RowActionLink } from '@/components/ui'
import type { TableColumn } from '@/components/ui'
import Image from 'next/image'
import { cn, resolveImageUrl } from '@/lib/utils'
import type { Product, ProductStatus } from '@/types'
import DateTimeCell from '@/components/common/DateTimeCell'
import { ProductStatusLabels } from '@/types'
// 🔴 issue #6669 追加任务 3：涉钱读数口径收敛到 `@/lib/money` 一处真值（与财务域/计件域同源）
import { money } from '@/lib/money'

export type ProductSortField = 'stock' | 'salesCount' | 'salesAmount' | 'createdAt'
export type ProductSortOrder = 'asc' | 'desc'

interface ProductTableProps {
  products: Product[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  selectedIds: string[]
  sortField?: ProductSortField
  sortOrder?: ProductSortOrder
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onSelectChange: (ids: string[]) => void
  onSortChange: (field: ProductSortField) => void
  onView: (product: Product) => void
  onEdit: (product: Product) => void
  onPutOnShelf: (product: Product) => void
  onTakeOffShelf: (product: Product) => void
  onRecommend: (product: Product) => void
  onUnrecommend: (product: Product) => void
  onDelete: (product: Product) => void
  /**
   * 表体空态文案（**透传**给共享 `ui/Table`）。
   *
   * 🔴 issue #6728：本组件渲染的是共享表（默认 `emptyText = '暂无数据'`），而**失败态是页面的事**
   * （`/products` 的 `loadFailed`）—— 组件自己看不见它 ⇒ 由页面**显式传入**（失败态传空串，
   * 不让「读不到」被说成「没有商品」）。不传 = 沿用共享默认值（其它消费方不受影响）。
   */
  emptyText?: string
}

// 状态底色框颜色映射（A2: 出售中=绿/已下架=灰/审核中=橙/草稿=蓝）
const STATUS_BADGE_COLORS: Record<ProductStatus, string> = {
  on_sale: 'bg-green-50 text-green-700 border-green-200',
  under_review: 'bg-amber-50 text-amber-700 border-amber-200',
  draft: 'bg-primary-50 text-primary-700 border-primary-200',
  off_sale: 'bg-neutral-50 text-neutral-700 border-neutral-200',
}

// 数字千分位
function formatNumber(value?: number): string {
  if (value === undefined || value === null) return '0'
  return value.toLocaleString('zh-CN')
}

/**
 * 「销售额」= **钱** ⇒ 走唯一口径 `@/lib/money`（千分位 + **固定**两位小数）。
 *
 * 修前是 `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}` —— **只给上限没给下限**
 * ⇒ 同一列并存 `¥25,049`（整数不带两位）与 `¥26,099.8`（小数跟实际值截断）两种形态
 * （issue #6669 追加任务 3 的真机读图证据）。
 */
function formatCurrency(value?: number): string {
  if (value === undefined || value === null) return money(0)
  return money(value)
}

export default function ProductTable({
  products,
  loading,
  total,
  page,
  pageSize,
  selectedIds,
  sortField,
  sortOrder,
  onPageChange,
  onPageSizeChange,
  onSelectChange,
  onSortChange,
  onView,
  onEdit,
  onPutOnShelf,
  onTakeOffShelf,
  onRecommend,
  onUnrecommend,
  onDelete,
  emptyText,
}: ProductTableProps) {
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set())

  const allChecked = products.length > 0 && products.every((p) => selectedIds.includes(p.id))
  const partialChecked = !allChecked && products.some((p) => selectedIds.includes(p.id))

  const handleSelectAll = () => {
    if (allChecked) {
      // 取消所有当前页选择
      const currentIds = new Set(products.map((p) => p.id))
      onSelectChange(selectedIds.filter((id) => !currentIds.has(id)))
    } else {
      // 选中当前页所有
      const merged = Array.from(new Set([...selectedIds, ...products.map((p) => p.id)]))
      onSelectChange(merged)
    }
  }

  const handleSelectOne = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectChange(selectedIds.filter((x) => x !== id))
    } else {
      onSelectChange([...selectedIds, id])
    }
  }

  /**
   * 行内动作（2026-11-09 用户裁定：**逐条平铺**，不再收进「⋯」）。
   *
   * 用户逐字：「操作一列：把商品对应的可操作按钮直接展示出来，不要收在“...”里面」。
   * 主行动**按状态派生**（取该行「最可能需要的一步」，与 `/orders` 的取法同源）：
   * - `on_sale` → **编辑**（在架商品最常用的一步）；
   * - `off_sale` → **上架**（下架行唯一能推进状态的动作）；
   * - `under_review` → **查看**（审核中只读，没有其它动作）；
   * - `draft` → **编辑**（草稿的下一步就是补全内容）。
   * 其余动作逐条以共享原语 `RowActionLink` 同屏展示；**动作集合与条件逐条保持改前**。
   *
   * 🔴 **硬边界**：本函数只决定「谁是主行动 / 其余怎么排」，**一个回调都没改** —— 危险动作
   * （下架 / 删除）仍走页面既有的 `setSingleConfirm(...)` ⇒ 二次确认弹框一字未动（改容器不改语义）。
   */
  const renderActions = (record: Product) => {
    const view = { key: 'view', label: '查看', onClick: () => onView(record) }
    const edit = { key: 'edit', label: '编辑', onClick: () => onEdit(record) }
    const remove = {
      key: 'delete',
      label: '删除',
      onClick: () => onDelete(record),
      danger: true,
    }
    let primary = edit
    let items: Array<{ key: string; label: string; onClick: () => void; danger?: boolean }> = []
    if (record.status === 'on_sale') {
      items = [
        view,
        record.recommended
          ? { key: 'unrecommend', label: '取消推荐', onClick: () => onUnrecommend(record) }
          : { key: 'recommend', label: '推荐', onClick: () => onRecommend(record) },
        { key: 'off_shelf', label: '下架', onClick: () => onTakeOffShelf(record), danger: true },
        remove,
      ]
    } else if (record.status === 'off_sale') {
      primary = { key: 'on_shelf', label: '上架', onClick: () => onPutOnShelf(record) }
      items = [view, edit, remove]
    } else if (record.status === 'under_review') {
      primary = view as typeof primary
      items = []
    } else {
      // draft：下一步 = 补全内容（删除是破坏性）
      items = [remove]
    }

    return (
      <div
        className="flex items-center gap-1 whitespace-nowrap"
        data-testid={`product-actions-${record.id}`}
      >
        {/* 行内主行动走 ghost（§32.2：一屏至多一个 primary，那一个是页面头的「新增商品」） */}
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            // 整行可点击进详情：操作按钮自己的点击不得冒泡成一次跳转
            e.stopPropagation()
            primary.onClick()
          }}
        >
          {primary.label}
        </Button>
        {items.map((item) => (
          <RowActionLink
            key={item.key}
            size="sm"
            tone={item.danger ? 'danger' : 'primary'}
            data-testid={`product-action-${item.key}-${record.id}`}
            onClick={item.onClick}
          >
            {item.label}
          </RowActionLink>
        ))}
      </div>
    )
  }

  const columns: TableColumn<Product>[] = [
    {
      key: '__select',
      title: '',
      width: '48px',
      align: 'center',
      render: (record) => (
        <input
          type="checkbox"
          checked={selectedIds.includes(record.id)}
          onClick={(e) => e.stopPropagation()}
          onChange={() => handleSelectOne(record.id)}
          className="w-4 h-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
        />
      ),
    },
    // 🔴 #5877（用户 2026-10-01 裁定「列表中的商品ID移除，不要展示在列表」）：
    // 「商品ID」列**整列删除**（表头 + 行内 `<td>` 由 `Table` 按 `columns` 渲染 ⇒ 一并消失）。
    // ⚠️ 列数由 11 → 10：`Table` 的加载态/空态 `colSpan={columns.length}` 是**动态**的 ⇒ 自动跟上
    //（判据 = ProductTable.test.tsx 的「列数 = 10 + colSpan = 10」）。
    // ⚠️ 搜索区里的「商品ID」筛选**同日被追加裁定整条移除**（用户 2026-10-01 追加原话
    //    「搜索区的商品ID筛选也要移除」，issue #5877）—— 本行此前写的「筛选项保留」是**追加裁定之前**
    //    的口径，已作废。两处口径必须一致，对应注释见
    //    `frontend/admin-web/src/app/(dashboard)/products/page.tsx` 的 #5877 说明。
    {
      key: 'name',
      title: '商品标题',
      // 长文本列显式允许折行；其余列由 Table 原语默认 nowrap（issue #7217）
      wrap: true,
      render: (record) => (
        <div className="flex items-start gap-3 min-w-[200px]">
          <div className="w-10 h-10 rounded-md overflow-hidden bg-neutral-100 flex-shrink-0 border border-neutral-200">
            {(() => {
              const rawUrl = record.images?.[0]
              const imgUrl = rawUrl ? resolveImageUrl(rawUrl) : ''
              if (imgUrl && !brokenImages.has(imgUrl)) {
                return (
                  <Image
                    src={imgUrl}
                    alt={record.name}
                    width={40}
                    height={40}
                    className="w-full h-full object-cover"
                    unoptimized
                    onError={() => setBrokenImages(prev => new Set(prev).add(imgUrl))}
                  />
                )
              }
              return <div className="w-full h-full flex items-center justify-center text-neutral-300 text-[10px]">无图</div>
            })()}
          </div>
          <div className="flex-1 min-w-0">
            {/* issue #6662 判据 ⑤：`line-clamp-2` 会截断长标题 —— 给 `title` 让鼠标悬停可读全 */}
            <div
              className="text-sm text-neutral-900 leading-snug break-words line-clamp-2"
              title={record.name || undefined}
            >
              {record.name}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'skuCode',
      title: '商品货号',
      width: '100px',
      render: (record) => {
        const code = record.skuCode || record.sku || ''
        const display = code && code.length > 10 ? `${code.slice(0, 10)}...` : code
        return (
          <span
            className="text-neutral-700 text-sm font-mono"
            title={code || undefined}
          >
            {display || '-'}
          </span>
        )
      },
    },
    {
      key: 'colorCount',
      title: '在售颜色',
      width: '80px',
      align: 'center',
      render: (record) => (
        <span className="text-neutral-700 text-sm">共{record.colorCount ?? 0}色</span>
      ),
    },
    {
      key: 'stock',
      title: '库存',
      width: '80px',
      align: 'left',
      sortable: true,
      render: (record) => {
        const stock = record.stock ?? 0
        // #1200: 库存 ≤ 阈值时飘红，库存 = 0 加粗；优先使用商品级预警阈值，默认 5
        const threshold = record.stockWarningThreshold ?? 5
        const isLow = stock <= threshold
        const isZero = stock === 0
        return (
          <span className={cn(
            'text-sm font-medium',
            isLow ? 'text-red-600' : 'text-neutral-700',
            isZero && 'font-bold'
          )}>
            {formatNumber(stock)}
          </span>
        )
      },
    },
    {
      key: 'salesCount',
      title: '销量',
      width: '80px',
      align: 'left',
      sortable: true,
      render: (record) => (
        <span className="text-neutral-700 text-sm">{formatNumber(record.salesCount)}</span>
      ),
    },
    {
      key: 'salesAmount',
      title: '销售额',
      width: '100px',
      align: 'left',
      sortable: true,
      render: (record) => (
        <span className="text-neutral-700 text-sm">{formatCurrency(record.salesAmount)}</span>
      ),
    },
    {
      key: 'createdAt',
      title: '创建时间',
      width: '150px',
      align: 'left',
      sortable: true,
      render: (record) => <DateTimeCell value={record.createdAt} />,
    },
    {
      key: 'status',
      title: '状态',
      width: '80px',
      align: 'left',
      render: (record) => (
        <StatusBadge
          label={ProductStatusLabels[record.status] || record.status}
          color={STATUS_BADGE_COLORS[record.status]}
        />
      ),
    },
    {
      key: 'actions',
      title: '操作',
      align: 'left',
      // 平铺后动作变宽（在架 5 个）：1440 视口下会被卡片右缘裁掉 ⇒ 右缘冻结，始终可见
      // （销售订单 / 审批 / 返工的「操作」列早已 sticky right-0，本页现在同口径）。
      stickyRight: true,
      render: (record) => renderActions(record),
    },
  ]

  return (
    // issue #10225：商品列表纳入整屏高度链 —— 根/表格区吃剩余高度，分页固定在底部。
    <div className="flex min-h-0 flex-1 flex-col bg-white rounded-lg border border-neutral-200 shadow-card">
      {/* 自定义表头第一列：全选复选框（覆盖 Table 内部默认表头中的空标题） */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Table<Product>
          columns={columns}
          dataSource={products}
          loading={loading}
          rowKey="id"
          // 2026-11-09 用户裁定：**非操作区域整行点击** ⇒ 商品详情页（页面把它接到 `router.push`）。
          // 行内交互元素（复选框 / 操作按钮）各自 `stopPropagation`，不误触跳转。
          onRowClick={onView}
          sortField={sortField}
          sortOrder={sortOrder}
          onSort={(field) => onSortChange(field as ProductSortField)}
          // 🔴 issue #6728：透传页面给的 `emptyText`（`undefined` ⇒ 共享表用默认「暂无数据」，
          // 对不传的消费方 = 改前行为，零影响）。
          emptyText={emptyText}
          // 🔴 issue #6687：最小宽度由 1200 收窄到 1120 —— 1200 是**硬撑出来的**宽度：
          // 在 1440×980 上容器只有 ~1100px，多出来的 100px 全部落在横向滚动区里，
          // 而「操作」列正好在表尾 ⇒ **滚到右端时那一列被右下角生意管家浮球（56×56，fixed z-50）压住**
          // （命中测试实测：点「推荐」被浮球吃掉）。layout 的 `<main>` 同时预留 `pr-20` 安全区；
          // 两者合起来把「操作」列的可点区域推到浮球矩形之外（几何判据见
          // frontend/admin-web/tests/unit/floating-assistant-safe-zone.test.ts）。
          minWidth={1120}
          fill
          stickyHeader
          testId="products-table-scroll"
        />
        {/* 浮动定位的全选 checkbox（落在第一列表头里） */}
        {products.length > 0 && (
          <div className="absolute top-0 left-0 z-40 h-[45px] w-12 flex items-center justify-center pointer-events-none">
            <input
              type="checkbox"
              checked={allChecked}
              ref={(el) => {
                if (el) el.indeterminate = partialChecked
              }}
              onChange={handleSelectAll}
              className="w-4 h-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500 cursor-pointer pointer-events-auto"
            />
          </div>
        )}
      </div>
      {total > 0 && (
        <Pagination
          current={page}
          pageSize={pageSize}
          total={total}
          onChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          showTotal
          showSizeChanger
        />
      )}
    </div>
  )
}
