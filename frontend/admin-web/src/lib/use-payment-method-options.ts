'use client'

/**
 * 历史收款方式候选（issue #10357）：历史用过的（方式 + 银行 / 自定义备注）供下拉直接选择。
 * 取不到只是少了候选提示，不影响手动输入（fail-soft，不弹错误）。
 */

import { useEffect, useState } from 'react'
import { orderApi } from '@/lib/api'
import type { OrderPaymentMethodOption } from '@/lib/payment-method'

export function useOrderPaymentMethodOptions(): OrderPaymentMethodOption[] {
  const [options, setOptions] = useState<OrderPaymentMethodOption[]>([])
  useEffect(() => {
    let alive = true
    const load = orderApi?.getPaymentMethodOptions
    // 部分单测替身只 mock 用到的 orderApi 方法；没有该方法时跳过（不制造真实网络请求）
    if (typeof load !== 'function') return
    void Promise.resolve(load())
      .then((res) => {
        if (!alive) return
        const items = res?.data?.data
        if (Array.isArray(items)) setOptions(items)
      })
      .catch(() => {
        // 历史候选是增强项，取不到不提示
      })
    return () => {
      alive = false
    }
  }, [])
  return options
}
