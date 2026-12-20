import { cn } from '@/lib/utils'
import { ReactNode } from 'react'

interface PageHeaderProps {
  /** 页面名。**必须与侧边栏菜单名 / 顶栏面包屑同名**（issue #5877 的口径：一页不许三名） */
  title: ReactNode
  /** 一句话副标题（可省）。只写**这一页能做什么**，不重复标题、不摆内部标识 */
  subtitle?: ReactNode
  /** 右侧动作区（主操作在最右）。**`canWrite` 类权限门仍在调用方**，原语不判权限 */
  actions?: ReactNode
  className?: string
}

/**
 * 页面头（issue #7007；2026-12-20 用户裁定「每个页面都有个页面标题浪费了很多空间，
 * 应该移除这种设计，把空间省出来」）。
 *
 * 顶栏面包屑已经显示当前页面名（`components/layout/Header.tsx` 的 `h1`）⇒ 这里**不再视觉渲染**
 * 标题/副标题，只保留 `sr-only` 语义（读屏大纲与页面单测仍可查到），把垂直空间让给列表。
 * 有动作区时只渲染一行右对齐的动作区；没有动作区时整块不占位（`sr-only` 是绝对定位，不参与 flex 间距）。
 *
 * 边界（照实登记，§19.1）：
 * - 原语**不吃权限码**：`canWrite ? <Button/> : null` 留在调用方（与 `AccessDenied` 同族口径）；
 * - 它不决定「这一页该不该有副标题」；副标题的文案口径见
 *   `docs/design/user-facing-copy-standard.md` 与
 *   `frontend/admin-web/tests/unit/user-copy-jargon-guard.test.ts`；
 * - 纯展示、无状态 ⇒ 非 `'use client'`。
 */
export default function PageHeader({ title, subtitle, actions, className }: PageHeaderProps) {
  const heading = (
    <>
      <h1 className="text-2xl font-semibold text-neutral-900">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-neutral-500">{subtitle}</p>}
    </>
  )
  if (!actions) {
    return <div className={cn('sr-only', className)}>{heading}</div>
  }
  return (
    <div className={cn('flex items-center justify-end gap-4', className)}>
      <div className="sr-only">{heading}</div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  )
}
