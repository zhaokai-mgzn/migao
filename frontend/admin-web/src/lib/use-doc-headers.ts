'use client'

import { useCallback, useEffect, useState } from 'react'
import { docHeaderApi } from './api-doc-headers'
import { defaultDocHeader, pickDocHeader, type DocHeader } from './doc-header'

/**
 * 打印预览用的抬头列表 + 本次选中的抬头（issue #10373）。
 *
 * 口径：
 * - 预览打开时才发一次读请求（关着不打扰订单详情页）；
 * - 读回来默认选**默认抬头**（`isDefault`）；用户切换只改本次打印的 `selectedId`，不回写默认；
 * - 关闭预览 ⇒ 清空选择，下次打开重新回到默认抬头；
 * - 读失败 ⇒ 列表为空、`error=true`，纸面回落 `useCompanyName()`（不编抬头）。
 */
export function useDocHeaders(open: boolean) {
  const [headers, setHeaders] = useState<DocHeader[] | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      const res = await docHeaderApi.list()
      const list = Array.isArray(res.data?.data) ? res.data.data : []
      setHeaders(list)
      setSelectedId((prev) => {
        if (prev != null && list.some((header) => header.id === prev)) return prev
        return defaultDocHeader(list)?.id ?? null
      })
    } catch {
      setError(true)
      // 读失败按「没有抬头」处理（纸面回落企业名称）；保留已有读数，不清掉别的会话的缓存
      setHeaders((prev) => prev ?? [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      // 关层 = 重置到「下次默认用默认抬头」
      setSelectedId(null)
      return
    }
    void load()
  }, [open, load])

  const active = headers ? pickDocHeader(headers, selectedId) : null
  return {
    headers: headers ?? [],
    loading,
    error,
    selectedId,
    active,
    select: setSelectedId,
    reload: load,
  }
}
