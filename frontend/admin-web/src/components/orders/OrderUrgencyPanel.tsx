'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Zap } from 'lucide-react'
import { toast } from 'sonner'
import { toastRequestError } from '@/lib/api-error'
import { orderApi } from '@/lib/api'
import { Badge, Button } from '@/components/ui'
import { cn } from '@/lib/utils'
import { deliveryDateMinOf, isUrgentFlag, urgentBadgeText } from '@/lib/order-urgency'
import DateField from './DateField'
import type { Order } from '@/types'

/**
 * 订单**加急 / 要求到货日**（issue #5177）—— 做在**订单详情页**上，**不是售后页**。
 *
 * 写面 = `PUT /api/admin/orders/{id}/urgency`（冻结契约）：
 * `{ isUrgent, requiredDeliveryDate }`；`requiredDeliveryDate === ''` ⇒ **清空**。
 *
 * ## 口径（两条红线）
 *
 * 1. **缺省不变**：初值取**服务端值**（`order.isUrgent` / `order.requiredDeliveryDate`），
 *    `isUrgent` 缺省即 `false` = 不加急 —— **不做客户端默认**、**不得默认勾上**；
 *    `requiredDeliveryDate` 缺省即 `''` = 未指定（不猜一个日期）。
 * 2. **零联动**：这里只读写**订单**的加急字段，与售后工单的 `priority` **无任何关系**
 *    （不 import、不显示、不同步 —— 两者只是命名风格相近）。
 *
 * ## 为什么徽标读 `order.isUrgent` 而不是本地 `isUrgent`
 *
 * 徽标代表**库里的事实**、勾选框代表**这次要改成什么** —— 保存成功后由父级重新拉单
 * （`onChanged`）把徽标刷新成服务端真值。这样「点了保存但服务端没变」在屏幕上是**看得见**的
 * （徽标不动），而不是被本地 state 假装成成功。
 */
export default function OrderUrgencyPanel({
  order,
  onChanged,
}: {
  order: Order
  onChanged: () => void
}) {
  const [isUrgent, setIsUrgent] = useState(order.isUrgent === true)
  const [isOutsourced, setIsOutsourced] = useState(order.isOutsourced === true)
  const [deliveryDate, setDeliveryDate] = useState(order.requiredDeliveryDate ?? '')
  const [saving, setSaving] = useState(false)

  // 订单重新加载（或切到另一张单）⇒ 控件同步回**服务端真值**
  useEffect(() => {
    setIsUrgent(order.isUrgent === true)
    setIsOutsourced(order.isOutsourced === true)
    setDeliveryDate(order.requiredDeliveryDate ?? '')
  }, [order.id, order.isUrgent, order.isOutsourced, order.requiredDeliveryDate])

  const handleSave = async () => {
    setSaving(true)
    try {
      // 两个键都**显式给**：本次保存把加急与到货日都改成控件的值
      // （`''` ⇒ 服务端按「清空到货日」处理，不会误解成「不改」）。
      await orderApi.updateUrgency(order.id, {
        isUrgent,
        isOutsourced,
        requiredDeliveryDate: deliveryDate,
      })
      toast.success('生产标记已更新')
      onChanged()
    } catch (e) {
      toastRequestError(e, '更新加急 / 交付日期失败')
    } finally {
      setSaving(false)
    }
  }

  // 2026-11-09 用户口径：本控件从「基础信息」上收到页面顶部，与「订单操作」同一张区域卡
  // ⇒ 不自带 Card 外壳（会变成卡内套卡），标题仍是控件自己的「加急 / 到货日」。
  return (
    <div data-testid="order-urgency-panel">
      <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-1.5 text-sm font-medium text-neutral-900">
            <Zap className="w-4 h-4 text-neutral-500" aria-hidden="true" />
            加急 / 交付日期
          </div>
          {/* 徽标 = 库里的事实（服务端值），不是本地草稿 */}
          <span data-testid="order-urgency-badge">
            {isUrgentFlag(order) ? (
              <Badge variant="warning">{urgentBadgeText(order)}</Badge>
            ) : (
              <span className="text-xs text-neutral-600">{urgentBadgeText(order)}</span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          {/* issue #10594：交付日期排在加急前面，标签在日期选择器前面同一行；可选范围 = 订单创建日期及以后。 */}
          <div className="flex items-center gap-2">
            <label
              htmlFor="order-required-delivery-date"
              className="text-sm text-neutral-600 whitespace-nowrap"
            >
              交付日期
            </label>
            {/* issue #10563 F16：共享 DateField（固定 YYYY-MM-DD 展示、ISO 值、可清空） */}
            <DateField
              id="order-required-delivery-date"
              value={deliveryDate}
              onChange={setDeliveryDate}
              min={deliveryDateMinOf(order.createdAt)}
            />
          </div>

          {/* 开关用 `role="switch"`（**不是**原生 checkbox）：订单详情页上其它区块也有勾选框，
              原生 checkbox 会让既有的 `getByRole('checkbox')` 变成「命中多个」。
              issue #10563 F17：标签文字收进按钮内 + 点击区 ≥44px（原 36×20 太小、旁边字点不动）。 */}
          <div className="flex items-center">
            <button
              type="button"
              role="switch"
              aria-checked={isUrgent}
              aria-label="加急"
              onClick={() => setIsUrgent((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg pr-1 text-left transition-colors hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
                  isUrgent ? 'bg-primary-600' : 'bg-neutral-300'
                )}
              >
                <span
                  className={cn(
                    'ml-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
                    isUrgent && 'translate-x-4'
                  )}
                />
              </span>
              <span className="text-sm text-neutral-700">加急（插队）</span>
            </button>
          </div>

          {/* 外发加工（V194，issue #7746 后续）：与加急同款「不参与合并、逐单立即派」，
              区别是派单时**必须**选承接方（加工厂）。用 role="switch"（同「加急」的理由）。 */}
          <div className="flex items-center">
            <button
              type="button"
              role="switch"
              aria-checked={isOutsourced}
              aria-label="外发加工"
              onClick={() => setIsOutsourced((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg pr-1 text-left transition-colors hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
                  isOutsourced ? 'bg-primary-600' : 'bg-neutral-300'
                )}
              >
                <span
                  className={cn(
                    'ml-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
                    isOutsourced && 'translate-x-4'
                  )}
                />
              </span>
              <span className="text-sm text-neutral-700">外发加工（交给加工厂）</span>
            </button>
          </div>

          {/* issue #10563 F11：本控件不是订单的下一步动作 ⇒ 降为 secondary，把 primary 留给确认付款 / 发货 */}
          <Button variant="secondary" onClick={handleSave} loading={saving}>
            保存
          </Button>
          {/* issue #10563 F22：把「去哪儿派单」变成可点击的下一步（既有路由 /production/pool） */}
          <span className="text-xs text-neutral-600 pb-2.5">
            留空 = 未指定（清空后不再参与派单排序）；加急 / 外发单都不参与合并，请到
            <Link
              href="/production/pool"
              className="mx-1 font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800"
            >
              批量派单
            </Link>
            单独派单（外发必须先选承接方）
          </span>
        </div>
      </div>
  )
}
