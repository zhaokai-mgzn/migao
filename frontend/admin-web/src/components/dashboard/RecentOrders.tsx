'use client'

import Link from 'next/link'
import { ArrowRight, ClipboardList } from 'lucide-react'
import StatusBadge from '@/components/ui/StatusBadge'
import type { Order } from '@/types'
import { chipToneClasses, orderStatusChipFor } from '@/lib/status-chip'

interface RecentOrdersProps {
  orders: Order[]
  loading?: boolean
  /**
   * 这一块的读面**失败了**（issue #6715）：读不到 ⇒ **不印**「暂无近期订单」
   * （那是把「读不到」说成「本来就没有订单」；与失败横幅那句承诺同屏会互相打架）。
   * 默认 `false`：读成功但真为空 ⇒ 照旧走空态。
   */
  readFailed?: boolean
  /** 空态主文案（默认「暂无订单数据」）。 */
  emptyText?: string
  /** 空态辅助说明（默认无）。 */
  emptyHint?: string
}

function formatAmount(amount: number): string {
  return '¥' + amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatTime(dateStr?: string): string {
  if (!dateStr) return '--'
  const d = new Date(dateStr)
  return `${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
}

export default function RecentOrders({ orders, loading, readFailed = false, emptyText = '暂无订单数据', emptyHint }: RecentOrdersProps) {
  return (
    <div className="bg-white rounded-xl border border-neutral-200 shadow-card p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-neutral-800">近期订单</h3>
        <Link
          href="/orders"
          className="flex items-center gap-1 text-xs text-primary-600 hover:text-primary-700 font-medium"
        >
          查看全部
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {loading ? (
        <div className="h-40 flex items-center justify-center">
          <div className="animate-spin w-6 h-6 border-2 border-primary-500 border-t-transparent rounded-full" />
        </div>
      ) : readFailed ? (
        /* issue #6715：读失败 ⇒ 不印「暂无近期订单」（读不到 ≠ 没有订单） */
        <div data-testid="recent-orders-read-failed" className="flex items-center justify-center h-40 text-sm text-neutral-600">
          近期订单没读到
        </div>
      ) : orders.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-primary-50 to-accent-50 flex items-center justify-center mb-3">
            <ClipboardList className="w-5 h-5 text-primary-400" />
          </div>
          <p className="text-sm font-medium text-neutral-600">{emptyText}</p>
          {emptyHint && <p className="text-xs text-neutral-600 mt-1">{emptyHint}</p>}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="list-table w-full text-sm">
            <thead>
              <tr className="border-b border-neutral-100">
                <th className="text-left py-2.5 px-2 text-xs font-medium text-neutral-600">订单号</th>
                <th className="text-left py-2.5 px-2 text-xs font-medium text-neutral-600">客户</th>
                <th className="text-right py-2.5 px-2 text-xs font-medium text-neutral-600">金额</th>
                <th className="text-center py-2.5 px-2 text-xs font-medium text-neutral-600">状态</th>
                <th className="text-right py-2.5 px-2 text-xs font-medium text-neutral-600">时间</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const chip = orderStatusChipFor(order.status)
                return (
                  <tr key={order.id} className="border-b border-neutral-100 last:border-0 hover:bg-neutral-50/50">
                    <td className="py-2.5 px-2">
                      <Link href={`/orders/${order.id}`} className="text-primary-600 hover:underline font-mono text-xs">
                        {order.orderNo}
                      </Link>
                    </td>
                    <td className="py-2.5 px-2 text-neutral-700">{order.customerName}</td>
                    <td className="py-2.5 px-2 text-right font-medium text-neutral-900 tabular-nums">
                      {formatAmount(order.totalAmount)}
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <StatusBadge label={chip.label} color={chipToneClasses[chip.tone]} />
                    </td>
                    <td className="py-2.5 px-2 text-right text-neutral-600 text-xs tabular-nums">
                      {formatTime(order.createdAt)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
