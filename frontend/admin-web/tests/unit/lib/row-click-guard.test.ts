// case_ids: UI-086, UI-165
/**
 * 列表行点击守卫（issue #10561）：只有真正的单击才触发行跳转；横向滑动 / 拖拽不跳转。
 */
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  ROW_CLICK_MOVE_THRESHOLD,
  isInteractiveTarget,
  isMovedBeyondThreshold,
  useRowClickGuard,
} from '@/lib/row-click-guard'

const point = (x: number, y: number) => ({ x, y })
const pointer = (x: number, y: number) => ({ clientX: x, clientY: y })

describe('行点击守卫（issue #10561）', () => {
  it('位移阈值判定：小于等于 8px 算单击，超过 8px 算滑动', () => {
    expect(ROW_CLICK_MOVE_THRESHOLD).toBe(8)
    expect(isMovedBeyondThreshold(point(100, 100), point(108, 100))).toBe(false)
    expect(isMovedBeyondThreshold(point(100, 100), point(109, 100))).toBe(true)
    expect(isMovedBeyondThreshold(point(100, 100), point(100, 109))).toBe(true)
  })

  it('交互元素（按钮 / 链接 / 表单 / 标记忽略）不触发行跳转', () => {
    const button = document.createElement('button')
    const span = document.createElement('span')
    const marked = document.createElement('div')
    marked.setAttribute('data-row-click-ignore', '')
    button.appendChild(span)
    document.body.append(button, marked)
    expect(isInteractiveTarget(span)).toBe(true)
    expect(isInteractiveTarget(button)).toBe(true)
    expect(isInteractiveTarget(marked)).toBe(true)
    expect(isInteractiveTarget(document.body)).toBe(false)
    button.remove()
    marked.remove()
  })

  it('同一位置的单击触发行跳转；位移超过阈值不触发', () => {
    const onActivate = vi.fn()
    const { result } = renderHook(() => useRowClickGuard<{ id: string }>(onActivate))
    const record = { id: 'o-1' }

    act(() => result.current.onPointerDown(pointer(100, 100) as never))
    act(() => result.current.handleRowClick(record, { ...pointer(104, 102), target: document.body } as never))
    expect(onActivate).toHaveBeenCalledWith(record)

    onActivate.mockClear()
    act(() => result.current.onPointerDown(pointer(100, 100) as never))
    act(() => result.current.handleRowClick(record, { ...pointer(180, 100), target: document.body } as never))
    expect(onActivate).not.toHaveBeenCalled()
  })

  it('键盘单击（没有 pointerdown）仍然跳转', () => {
    const onActivate = vi.fn()
    const { result } = renderHook(() => useRowClickGuard<{ id: string }>(onActivate))
    const record = { id: 'o-2' }
    act(() => result.current.handleRowClick(record, { ...pointer(0, 0), target: document.body } as never))
    expect(onActivate).toHaveBeenCalledWith(record)
  })
})
