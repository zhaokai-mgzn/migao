'use client'

import { useEffect, useRef, type RefObject } from 'react'

/**
 * 浮层焦点陷阱（issue #10564 / F26）—— `Modal` / `CommandPalette` 共用。
 *
 * 三件事（缺一不可）：
 *   ① **初始焦点**：打开时把焦点移进浮层（优先 `initialFocusRef`，否则首个可聚焦控件，否则容器自身）；
 *   ② **焦点陷阱**：Tab / Shift+Tab 在浮层内循环，不逃到背景；多层浮层只有最上层响应；
 *   ③ **焦点返回**：关闭 / 卸载时把焦点还给打开前的元素（若它还在文档里）。
 *
 * 边界：只处理 Tab 键；Esc 关闭仍由各浮层自己处理（Modal 的 window 监听 / 命令面板的
 * 对话框级 onKeyDown）—— 这里不重复挂 Esc，避免一次按键触发两次 onClose。
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** 当前打开的焦点陷阱容器（挂载顺序即层级；末尾 = 最上层） */
const trapStack: HTMLElement[] = []

function focusableWithin(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.hasAttribute('disabled') &&
      el.getAttribute('aria-hidden') !== 'true',
  )
}

interface FocusTrapOptions {
  /** 打开时优先聚焦的元素（如命令面板的搜索框）；不传则取容器内首个可聚焦控件 */
  initialFocusRef?: RefObject<HTMLElement | null>
}

export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  options: FocusTrapOptions = {},
) {
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)
  const initialFocusRef = options.initialFocusRef
  // ref 对象本身是稳定值（不在 effect 依赖里列它 —— React 19 的 react-hooks/refs 会把它判成
  // 渲染期访问 ref；列它又会触 exhaustive-deps）。改在 effect 里同步最新入参，主 effect 只依赖
  // active；这也是 React 官方「latest ref」模式。
  const latestRefs = useRef({ containerRef, initialFocusRef })
  useEffect(() => {
    latestRefs.current = { containerRef, initialFocusRef }
  })

  useEffect(() => {
    if (!active) return
    const currentRefs = latestRefs.current
    const container = currentRefs.containerRef.current
    if (!container) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    previouslyFocusedRef.current = previous

    const explicit = currentRefs.initialFocusRef?.current
    // 子内容自带 autoFocus（如弹窗里的搜索/新建输入框）时 React 已在提交期聚焦它 ⇒ 不抢走；
    // 显式 initialFocusRef（命令面板输入框）优先于一切。
    const activeOnOpen = document.activeElement
    const childAlreadyFocused =
      activeOnOpen instanceof HTMLElement && activeOnOpen !== container && container.contains(activeOnOpen)
    if (!childAlreadyFocused || explicit) {
      const target =
        explicit && container.contains(explicit) ? explicit : focusableWithin(container)[0] ?? container
      if (target === container && !container.hasAttribute('tabindex')) {
        container.setAttribute('tabindex', '-1')
      }
      target.focus()
    }
    trapStack.push(container)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const currentContainer = latestRefs.current.containerRef.current
      if (!currentContainer) return
      // 多层浮层同时打开：只有最上层（栈顶）做 Tab 循环
      if (trapStack[trapStack.length - 1] !== currentContainer) return

      const focusables = focusableWithin(currentContainer)
      if (focusables.length === 0) {
        event.preventDefault()
        currentContainer.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const activeEl = document.activeElement
      const inside = activeEl instanceof Node && currentContainer.contains(activeEl)
      if (event.shiftKey) {
        if (!inside || activeEl === first) {
          event.preventDefault()
          last.focus()
        }
      } else if (!inside || activeEl === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      const index = trapStack.lastIndexOf(container)
      if (index >= 0) trapStack.splice(index, 1)
      const previousEl = previouslyFocusedRef.current
      previouslyFocusedRef.current = null
      if (previousEl && previousEl.isConnected) previousEl.focus()
    }
  }, [active])
}
