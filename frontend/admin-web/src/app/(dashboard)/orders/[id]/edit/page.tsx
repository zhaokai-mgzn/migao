'use client'

/**
 * 修改订单页（issue #10387）—— 与新增订单页**同一套表单**（用户 2026-12-22 裁定：
 * 「参考修改商品的那种设计方式，直接复用创建订单的界面，而不是弹框」）。
 *
 * 本页只做「读订单 → 交给建单页（编辑模式）」两件事；表单/校验/金额联动/加工费试算
 * 全部复用 `orders/new/page.tsx`，不存在第二套改单表单。
 */
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import NewOrderPage from '@/app/(dashboard)/orders/new/page'
import { orderApi } from '@/lib/api'
import { toastRequestError } from '@/lib/api-error'
import { Button, Loading } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import { useRouteId } from '@/lib/use-route-id'
import type { Order } from '@/types'

export default function EditOrderPage() {
  const router = useRouter()
  const orderId = useRouteId('id')
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const loadOrder = useCallback(async () => {
    if (!orderId) return
    setLoading(true)
    setLoadError(false)
    try {
      const res = await orderApi.getOrder(orderId)
      setOrder(res.data?.data ?? null)
    } catch (e) {
      console.error('加载订单失败:', e)
      toastRequestError(e, '加载订单失败')
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [orderId])

  useEffect(() => {
    void loadOrder()
  }, [loadOrder])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loading size="lg" text="加载订单中…" />
      </div>
    )
  }

  if (!order) {
    if (loadError) {
      return (
        <div className="p-6 space-y-4">
          <ListLoadError
            testId="edit-order-load-error"
            message="订单加载失败 —— 不是「订单不存在」，是没读到。表单没有回填，请重试。"
            onRetry={() => void loadOrder()}
            retrying={loading}
          />
          <Button variant="secondary" onClick={() => router.push('/orders')}>
            返回订单列表
          </Button>
        </div>
      )
    }
    return (
      <div className="p-6 text-center py-12">
        <p className="text-neutral-500 mb-4">订单不存在或已被删除</p>
        <Button onClick={() => router.push('/orders')}>返回订单列表</Button>
      </div>
    )
  }

  return <NewOrderPage initialOrder={order} />
}
