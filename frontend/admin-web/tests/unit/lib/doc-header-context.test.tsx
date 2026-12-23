// case_ids: ST-026, UI-053
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { DocHeaderProvider, useDocHeader } from '@/lib/doc-header-context'
import type { DocHeader } from '@/lib/doc-header'

const header: DocHeader = {
  id: 2,
  companyName: '分店',
  address: '杭州',
  phone: '0571-1',
  isDefault: false,
}

describe('DocHeaderProvider（issue #10373）', () => {
  it('没有 provider ⇒ null（调用方回落登录态企业名）', () => {
    const { result } = renderHook(() => useDocHeader())
    expect(result.current).toBeNull()
  })

  it('provider 内拿到当前抬头；provider 值为 null ⇒ null', () => {
    const { result, rerender } = renderHook(() => useDocHeader(), {
      wrapper: ({ children }) => <DocHeaderProvider header={header}>{children}</DocHeaderProvider>,
    })
    expect(result.current).toEqual(header)

    rerender()
    const nullView = renderHook(() => useDocHeader(), {
      wrapper: ({ children }) => <DocHeaderProvider header={null}>{children}</DocHeaderProvider>,
    })
    expect(nullView.result.current).toBeNull()
  })
})
