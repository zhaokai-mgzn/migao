/**
 * 列表页统一口径（issue #10561）。
 *
 * 用户 2026-12-26 裁定：所有列表页当前页固定展示 **20 条**，超出翻页查看；
 * 列表不再使用「固定高度 + 内部上下滚动」的交互，改为页面自然滚动。
 */
import { useEffect, useMemo, useState } from 'react'

/** 所有列表页统一的每页条数（服务端分页与客户端分页共用同一口径）。 */
export const LIST_PAGE_SIZE = 20

/**
 * 客户端分页（读接口一次返回全量数据时使用）：
 * - 每页固定 `LIST_PAGE_SIZE` 条；
 * - 数据被筛选/删除后条数变少时，当前页自动收回到最后一页（不出现空页）。
 */
export function useClientListPage<T>(items: T[], pageSize: number = LIST_PAGE_SIZE) {
  const [page, setPage] = useState(1)
  const total = items.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])
  const pageItems = useMemo(
    () => items.slice((page - 1) * pageSize, page * pageSize),
    [items, page, pageSize],
  )
  return { page, setPage, pageSize, total, pageItems }
}
