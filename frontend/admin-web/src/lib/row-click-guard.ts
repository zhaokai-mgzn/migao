/**
 * 列表行点击守卫（issue #10561）。
 *
 * 用户裁定：列表页**只**在「点击这一行」或「点击操作里的查看详情」时跳转；
 * 横向滑动 / 拖拽（摸到滚动条、手指横滑表格、鼠标拖选文本）触发的 click **不得**跳转。
 *
 * 浏览器在拖拽后仍可能派发 click（触屏横滑也会合成 click）⇒ 用指针按下位置到 click 位置的
 * 位移做判定：超过阈值即认定为滑动，放弃这次行跳转。键盘触发的 click（`detail === 0`、无
 * pointerdown）不受影响；点在按钮 / 链接 / 输入框等交互元素上时一律不触发行跳转。
 */
import { useRef } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'

/** 判定为「滑动」的位移阈值（px）：小于它仍算一次正常点击（手抖容差）。 */
export const ROW_CLICK_MOVE_THRESHOLD = 8

interface Point {
  x: number
  y: number
}

/** 从按下到抬起移动超过阈值 ⇒ 这是滑动/拖拽，不是单击。 */
export function isMovedBeyondThreshold(start: Point, end: Point, threshold = ROW_CLICK_MOVE_THRESHOLD): boolean {
  return Math.abs(end.x - start.x) > threshold || Math.abs(end.y - start.y) > threshold
}

/** 事件目标是否位于可交互元素内（按钮 / 链接 / 表单控件 / 显式标记忽略行点击的节点）。 */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) return false
  return (
    target.closest(
      'button, a, input, select, textarea, label, [role="button"], [role="link"], [role="menu"], [data-row-click-ignore]',
    ) !== null
  )
}

export interface RowClickGuard<T> {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel: () => void
  handleRowClick: (record: T, event: ReactMouseEvent<HTMLElement>) => void
}

/**
 * 表格级行点击守卫：所有行共用一份「按下起点」引用（同一时刻只会按下一行）。
 * 同一 hook 可挂在 `<tr>` 上；`onActivate` 在确认是「单击」后才调用。
 */
export function useRowClickGuard<T>(onActivate: (record: T) => void): RowClickGuard<T> {
  const start = useRef<Point | null>(null)

  return {
    onPointerDown: (event) => {
      start.current = { x: event.clientX, y: event.clientY }
    },
    onPointerCancel: () => {
      start.current = null
    },
    handleRowClick: (record, event) => {
      const origin = start.current
      start.current = null
      if (isInteractiveTarget(event.target)) return
      if (origin && isMovedBeyondThreshold(origin, { x: event.clientX, y: event.clientY })) return
      onActivate(record)
    },
  }
}
