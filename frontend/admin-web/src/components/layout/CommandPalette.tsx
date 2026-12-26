'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { LifeBuoy, Search } from 'lucide-react'
import { useAuthStore } from '@/store/auth'
import { useChatStore } from '@/store/chat'
import { cn } from '@/lib/utils'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { menuGroups, standaloneHeadItems, standaloneTopItems, standaloneItems } from '@/config/menu'
import { resolveMenuIcon } from '@/config/menu-icons'
import {
  filterMenuItems,
  visibleMenuGroups,
  flattenMenu,
  searchMenu,
  type FlatMenuItem,
} from '@/lib/menu-nav'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

/**
 * 固定帮助入口（issue #10564 / F23）：**不是菜单数据**（不进 RBAC / 菜单三源），
 * 打开既有「生意管家」助手（不新建帮助页/路由）；不受菜单权限过滤。
 */
const HELP_ITEM: FlatMenuItem = {
  key: 'help',
  name: '使用帮助',
  icon: 'LifeBuoy',
  path: '',
  keywords: ['help', 'bangzhu', 'shiyong', 'zhinan', '帮助', '使用帮助', '使用指引'],
  groupKey: '',
  groupName: '',
}

/**
 * 菜单命令面板（⌘K / Ctrl+K，issue #5271）。
 *
 * ## 为什么需要它
 *
 * 重设计前侧边栏 21 项**全部平铺**、没有任何检索入口 ⇒ 找菜单只能靠眼扫 + 滚动
 * （`nav` 还带 `maxHeight: calc(100vh - 7rem)`）。本面板把「找入口」变成一次键入。
 *
 * ## 口径
 *
 *   · 命中面 = 菜单名 ∪ 组名 ∪ `menu.ts` 的 `keywords`（拼音首字母 / 常见叫法），
 *     排序规则见 `@/lib/menu-nav` 的 `searchMenu`（纯函数，有穷举判据）；
 *   · **只列当前用户有权访问的项**（复用侧边栏同一套过滤纯函数）—— 搜索不是绕过权限的口子；
 *   · 空查询时**列出全部可访问项**（不是空白页）：移动端抽屉收起时它就是一份完整菜单索引；
 *   · 键盘：↑/↓ 选择、Enter 跳转、Esc 关闭；点击遮罩关闭。
 *   · F23（issue #10564）：末尾固定挂「使用帮助」—— 打开既有生意管家助手，不是新路由；
 *   · F26（issue #10564）：打开时焦点进输入框、Tab 焦点陷阱、关闭后返回 trigger；
 *     键盘处理挂在**对话框层**（焦点落进结果项也生效）；combobox/listbox +
 *     `aria-activedescendant` 暴露当前高亮、无结果用 `role=status` 公告；遮罩是 button。
 *
 * ## 边界（如实登记）
 *
 *   不做模糊匹配 / 拼音全拼切分（无依赖可用，且 `keywords` 已覆盖常用别名）；
 *   不做「最近访问」排序（需要持久化，本轮不做）。
 */
export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const router = useRouter()
  const { user } = useAuthStore()
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  const items = useMemo<FlatMenuItem[]>(() => {
    // 🔴 2026-10-17（issue #7087）：`briefingToggle` 随「每日简报」菜单项撤掉 ⇒ 本面板不再拉简报配置
    //（过滤条件只剩权限那一维）；同时**必须**把最前席位（「经营看板」）并入索引，否则 ⌘K 搜不到它。
    const opts = { permissions: user?.permissions || [], roles: user?.roles }
    return flattenMenu(
      visibleMenuGroups(menuGroups, opts),
      filterMenuItems(standaloneHeadItems, opts),
      filterMenuItems(standaloneTopItems, opts),
      filterMenuItems(standaloneItems, opts),
    )
  }, [user?.permissions, user?.roles])

  // 空查询 = 全量索引 + 固定帮助入口（移动端就是靠这个当菜单用）
  // 查询非空时帮助入口也过同一把检索尺（搜不到就不出现）
  const results = useMemo(() => {
    if (!query.trim()) return [...items, HELP_ITEM]
    return [...searchMenu(items, query), ...searchMenu([HELP_ITEM], query)]
  }, [items, query])

  // 查询变化 ⇒ 高亮归零（否则会停在越界/错位的下标上）
  useEffect(() => {
    setHighlight(0)
  }, [query])

  // 打开时清空上次查询；焦点由 useFocusTrap 收到输入框（F26）
  useEffect(() => {
    if (!open) return
    setQuery('')
    setHighlight(0)
  }, [open])

  // F26：初始焦点 / Tab 焦点陷阱 / 关闭后焦点返回 trigger
  useFocusTrap(dialogRef, open, { initialFocusRef: inputRef })

  if (!open) return null

  const activate = (item: FlatMenuItem) => {
    onClose()
    if (item.key === HELP_ITEM.key) {
      // F23：打开既有「生意管家」助手（不新建帮助页/路由）
      useChatStore.getState().openAssistant()
      return
    }
    router.push(item.path)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => (results.length === 0 ? 0 : (h + 1) % results.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => (results.length === 0 ? 0 : (h - 1 + results.length) % results.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = results[highlight]
      if (target) activate(target)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  const activeItem = results[highlight]
  const activeOptionId = activeItem ? `${listboxId}-${activeItem.key}` : undefined

  return (
    // 层级（issue #10564 / F23+F26 复核）：`FloatingAssistant` 面板同为 z-[60] 且 layout 后渲染它
    // ⇒ 助手打开时按 ⌘K 会被助手压住（看不到/点不到）。命令面板整层提到 z-[70] 才真正在上层
    //（z-50 遮罩 / z-40 Header / z-50 侧栏都在下面）；关闭面板后助手维持原状。
    <div
      ref={dialogRef}
      data-testid="command-palette-dialog"
      className="fixed inset-0 z-[70]"
      role="dialog"
      aria-modal="true"
      aria-label="搜索菜单"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      {/* 遮罩（可点击的 button，不是裸 div onClick；tabIndex=-1 不占 Tab 顺序） */}
      <button
        type="button"
        data-testid="command-palette-mask"
        aria-label="关闭搜索菜单"
        tabIndex={-1}
        className="absolute inset-0 bg-black/45"
        onClick={onClose}
      />

      <div
        data-testid="command-palette"
        className="absolute left-1/2 top-24 w-[92vw] max-w-lg -translate-x-1/2 overflow-hidden rounded-2xl bg-white shadow-modal"
      >
        {/* 输入区 */}
        <div className="flex items-center gap-2 border-b border-neutral-200 px-4 py-3">
          <Search className="h-4 w-4 flex-shrink-0 text-neutral-400" aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            aria-label="搜索菜单"
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索菜单 / 功能…"
            className="flex-1 rounded bg-transparent text-sm text-neutral-900 outline-none placeholder:text-neutral-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/15"
          />
          <kbd className="rounded border border-neutral-200 px-1.5 py-0.5 text-[10px] text-neutral-600">ESC</kbd>
        </div>

        {/* 结果区 */}
        <ul
          id={listboxId}
          role="listbox"
          aria-label="菜单结果"
          className="max-h-80 overflow-y-auto py-1"
        >
          {results.map((item, i) => {
            const Icon = item.key === HELP_ITEM.key ? LifeBuoy : resolveMenuIcon(item.icon)
            const active = i === highlight
            return (
              <li key={item.key} role="presentation">
                <button
                  type="button"
                  id={`${listboxId}-${item.key}`}
                  role="option"
                  aria-selected={active}
                  data-testid={`command-palette-item-${item.key}`}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => activate(item)}
                  className={cn(
                    'flex w-full items-center gap-3 px-4 py-2 text-left text-sm transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500/40',
                    active ? 'bg-primary-50 text-primary-700' : 'text-neutral-700 hover:bg-neutral-50',
                  )}
                >
                  <Icon className="h-4 w-4 flex-shrink-0 text-neutral-400" aria-hidden="true" />
                  <span className="flex-1 truncate">{item.name}</span>
                  {item.groupName && (
                    <span
                      className={cn(
                        'flex-shrink-0 text-xs',
                        active ? 'text-primary-700' : 'text-neutral-600',
                      )}
                    >
                      {item.groupName}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
          {results.length === 0 && (
            <li
              role="status"
              aria-live="polite"
              className="px-4 py-6 text-center text-sm text-neutral-600"
            >
              没有匹配的菜单
            </li>
          )}
        </ul>
      </div>
    </div>
  )
}
