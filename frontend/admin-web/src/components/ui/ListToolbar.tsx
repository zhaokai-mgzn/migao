import { cn } from '@/lib/utils'
import { ReactNode } from 'react'

interface ListToolbarProps {
  /** 与操作同行的内容：Tab 行 / 筛选摘要 / 条数或标题。**必填**，没有它整行不渲染。 */
  leading: ReactNode
  /** 右侧动作区（主操作在最右）。`canWrite` 类权限门留在调用方 */
  actions?: ReactNode
  className?: string
}

/**
 * 列表操作条（issue #10726）。
 *
 * 硬约束：**操作必须与同一行的内容一起出现**。`leading` 为空时整行不渲染 —— 从结构上杜绝
 * 「按钮独占一行、左侧全空」的浪费。落位优先级：
 * 1. 有 Tab → 与 Tab 同行；
 * 2. 有折叠筛选 → 与筛选摘要同行（`SearchPanel` 的 `actions` 槽位）；
 * 3. 有其它常驻行（状态条 / 摘要行 / 指标条）→ 并入该行；
 * 4. 都没有 → 放进列表卡片的头部（左=条数或摘要，右=操作）。
 *
 * 纯展示、无状态 ⇒ 非 `'use client'`。
 */
export default function ListToolbar({ leading, actions, className }: ListToolbarProps) {
  if (!leading) return null
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-2', className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{leading}</div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
