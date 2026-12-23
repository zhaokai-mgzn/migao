// case_ids: ST-026, UI-053
// @vitest-environment jsdom
/**
 * 打印预览的抬头选择（issue #10373）：
 * 打开预览才读、默认选默认抬头、切换只影响本次、关层重置、读失败回落（error 标记）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'

const list = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-doc-headers', () => ({
  docHeaderApi: { list: (...a: unknown[]) => list(...a) },
}))

import { useDocHeaders } from '@/lib/use-doc-headers'

const headers = [
  { id: 1, companyName: '总店', address: '总店地址', phone: '0571-1', isDefault: true },
  { id: 2, companyName: '分店', address: '分店地址', phone: '0571-2', isDefault: false },
]

describe('useDocHeaders（issue #10373）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    list.mockResolvedValue({ data: { data: headers } })
  })

  it('关闭时不发请求；打开后读一次并默认选中默认抬头', async () => {
    const { result, rerender } = renderHook(({ open }) => useDocHeaders(open), {
      initialProps: { open: false },
    })
    expect(list).not.toHaveBeenCalled()
    expect(result.current.headers).toEqual([])
    expect(result.current.active).toBeNull()

    rerender({ open: true })
    await waitFor(() => expect(result.current.headers).toHaveLength(2))
    expect(list).toHaveBeenCalledTimes(1)
    expect(result.current.selectedId).toBe(1)
    expect(result.current.active?.companyName).toBe('总店')
    expect(result.current.error).toBe(false)
  })

  it('切换只改本次选择；不存在的 id 回落默认抬头；关闭后重置、再开回默认', async () => {
    const { result, rerender } = renderHook(({ open }) => useDocHeaders(open), {
      initialProps: { open: true },
    })
    await waitFor(() => expect(result.current.headers).toHaveLength(2))

    act(() => result.current.select(2))
    expect(result.current.selectedId).toBe(2)
    expect(result.current.active?.companyName).toBe('分店')

    act(() => result.current.select(999))
    expect(result.current.active?.companyName).toBe('总店')

    rerender({ open: false })
    await waitFor(() => expect(result.current.selectedId).toBeNull())
    rerender({ open: true })
    await waitFor(() => expect(result.current.selectedId).toBe(1))
  })

  it('读失败 ⇒ error=true、列表为空（不编抬头，打印回落企业名称）', async () => {
    list.mockRejectedValueOnce(new Error('500'))
    const { result } = renderHook(() => useDocHeaders(true))
    await waitFor(() => expect(result.current.error).toBe(true))
    expect(result.current.headers).toEqual([])
    expect(result.current.active).toBeNull()
  })
})
