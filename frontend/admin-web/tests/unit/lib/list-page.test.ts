// case_ids: UI-086, UI-165
/**
 * 列表页统一口径（issue #10561）：当前页固定 20 条、超出一页翻页查看，页码随数据收缩自动收回。
 */
import { describe, it, expect } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { LIST_PAGE_SIZE, useClientListPage } from '@/lib/list-page'

const makeItems = (count: number) => Array.from({ length: count }, (_, i) => i + 1)

describe('列表页统一口径（issue #10561）', () => {
  it('统一每页条数 = 20', () => {
    expect(LIST_PAGE_SIZE).toBe(20)
  })

  it('45 条 ⇒ 第 1 页 20 条 / 第 2 页 20 条 / 第 3 页 5 条', () => {
    const { result } = renderHook(() => useClientListPage(makeItems(45)))
    expect(result.current.pageSize).toBe(20)
    expect(result.current.total).toBe(45)
    expect(result.current.pageItems).toEqual(makeItems(20))

    act(() => result.current.setPage(2))
    expect(result.current.pageItems).toEqual(makeItems(45).slice(20, 40))

    act(() => result.current.setPage(3))
    expect(result.current.pageItems).toEqual([41, 42, 43, 44, 45])
  })

  it('数据变少后当前页自动收回到最后一页（不出现空页）', async () => {
    const { result, rerender } = renderHook(({ items }) => useClientListPage(items), {
      initialProps: { items: makeItems(45) },
    })
    act(() => result.current.setPage(3))
    expect(result.current.page).toBe(3)

    rerender({ items: makeItems(11) })
    await waitFor(() => expect(result.current.page).toBe(1))
    expect(result.current.pageItems).toEqual(makeItems(11))
  })
})
