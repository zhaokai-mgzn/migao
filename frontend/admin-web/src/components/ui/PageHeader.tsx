import { cn } from '@/lib/utils'
import { ReactNode } from 'react'

interface PageHeaderProps {
  /** 页面名。**必须与侧边栏菜单名 / 顶栏面包屑同名**（issue #5877 的口径：一页不许三名） */
  title: ReactNode
  /** 一句话副标题（可省）。只写**这一页能做什么**，不重复标题、不摆内部标识 */
  subtitle?: ReactNode
  className?: string
}

/**
 * 页面头（issue #7007；2026-12-20 用户裁定移除视觉标题；2026-12-28 issue #10726 移除页面级操作槽位）。
 *
 * 顶栏面包屑已经显示当前页面名（`components/layout/Header.tsx` 的 `h1`）⇒ 这里**不再视觉渲染**
 * 标题/副标题，只保留 `sr-only` 语义（读屏大纲与页面单测仍可查到），整块不占位。
 *
 * 页面级操作**不再由它渲染**：若保留一个只放按钮的槽位，就会独占一行（左侧全空）⇒ 结构上删除。
 * 列表操作统一走 `ListToolbar`（与 Tab / 筛选摘要 / 列表卡片头同行），有筛选的页面可直接用
 * `SearchPanel` 的操作槽位 —— 那里保证 `leading` 同行内容存在，按钮不再单独占一行。
 *
 * 边界（照实登记，§19.1）：
 * - 原语**不吃权限码**：`canWrite ? <Button/> : null` 留在调用方（与 `AccessDenied` 同族口径）；
 * - 它不决定「这一页该不该有副标题」；副标题的文案口径见
 *   `docs/design/user-facing-copy-standard.md` 与
 *   `frontend/admin-web/tests/unit/user-copy-jargon-guard.test.ts`；
 * - 纯展示、无状态 ⇒ 非 `'use client'`。
 */
export default function PageHeader({ title, subtitle, className }: PageHeaderProps) {
  return (
    <div className={cn('sr-only', className)}>
      <h1 className="text-2xl font-semibold text-neutral-900">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-neutral-500">{subtitle}</p>}
    </div>
  )
}
