// 菜单图标注册表（issue #5271 从 `Sidebar.tsx` 抽出的单源）
//
// ## 为什么单独成一个模块
//
// 原实现把 `iconMap` 内联在 `Sidebar.tsx` 里，后果是**漏注册不报错**：
// `iconMap[item.icon] || BarChart3` 会**静默回落**成柱状图 —— 菜单照常渲染、没有任何东西变红，
// 只是图标不对（`remnants-menu-isomorphic.test.tsx` 的注释里逐字记着这个形态）。
// 抽成模块后，「`menu.ts` 出现的每个图标名都在这里注册」是可判定的（纯数据 + 纯函数），
// 判据见 `frontend/admin-web/tests/unit/lib/menu-icons.test.ts`。
//
// ⚠️ **新增图标必须同时登记进 `frontend/admin-web/tests/setup.ts` 的 lucide 白名单** ——
// 该文件用显式白名单 mock 了 `lucide-react`，未登记的图标会让任何渲染 Sidebar 的用例
// **当场抛错**（`No "X" export is defined on the "lucide-react" mock`），不是静默。

import {
  BadgeCheck,
  BarChart3,
  Tags,
  Bell,
  Coins,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  // 财务组（2026-11-06 用户裁定新建「财务」组）：钞票（「财务对账」项的图标）
  Banknote,
  ClipboardCheck,
  ClipboardList,
  Factory,
  Handshake,
  Headphones,
  // 操作日志（issue #10561）：挂在组织管理下的二级菜单，时钟回溯形
  History,
  // 企业资料（issue #10828）：挂在组织管理下的二级菜单
  FileText,
  // 质量（issue #8086）：质检与返工的告警盾牌（与「岗位权限」的 ShieldCheck 不同形）
  ShieldAlert,
  Layers,
  LayoutDashboard,
  MessageSquare,
  Package,
  PackageMinus,
  PackageOpen,
  Recycle,
  Route,
  ScanLine,
  Wrench,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  UserCircle,
  Users,
  LifeBuoy,
  Settings,
  TrendingDown,
  Truck,
  type LucideIcon,
} from 'lucide-react'

/** 图标名（`menu.ts` 里的字符串）→ lucide 组件 */
export const menuIconMap: Record<string, LucideIcon> = {
  // 质检记录（issue #7140）：质检 = 「合格判定」⇒ 徽章 + 对勾（与其它三枚工序/生产图标互不同形）
  BadgeCheck,
  BarChart3,
  Tags,
  Bell,
  Coins,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  // 财务组（2026-11-06）：钞票（「财务对账」项的图标；组图标是 Calculator）
  Banknote,
  ClipboardCheck,
  ClipboardList,
  Factory,
  Handshake,
  Headphones,
  // 操作日志（issue #10561）：挂在组织管理下的二级菜单，时钟回溯形
  History,
  // 企业资料（issue #10828）：挂在组织管理下的二级菜单
  FileText,
  ShieldAlert,
  Layers,
  MessageSquare,
  Package,
  PackageOpen,
  Recycle,
  Route,
  ScanLine,
  Wrench,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  UserCircle,
  Users,
  LifeBuoy,
  Settings,
  TrendingDown,
  // 出库单（V194 / issue #7750）：与「入库单」的 PackageOpen 对称的**减号**版本（出 = 减）
  PackageMinus,
  // 发货单（issue #5939）：与「入库单」的 PackageOpen 对称的出口图标
  Truck,
  // 🔴 2026-10-09（issue #6580）：`Route`（工艺配置）/ `Scissors`（加工项管理）/
  // `SlidersHorizontal`（参数总览）三枚图标随各自菜单项**移除**而销账 —— 判据② 要求
  // 「注册表 ⇄ `menu.ts` 用到的图标名」**双向相等**：留着就是死映射（会把用不到的名字
  // 也算进注册面）。
  // 🔴 2026-10-17（issue #7087，同一条口径再执行一次）：`Newspaper`（「每日简报」菜单项删除）
  // 与 `LayoutDashboard`（「工作台」组**整组撤销**后无人再用）两枚同样销账。
  // ⚠️ `LayoutDashboard` **仍**是 `resolveMenuIcon` 的默认兜底（下方 `fallback` 形参直接引用
  // lucide 组件，**不**经本注册表）⇒ 它的 import 保留，只是不再占注册表一格。
}

/**
 * 取图标组件。
 *
 * `fallback` 默认 `LayoutDashboard`：**只为兜底不崩**，不代表「回落是对的」——
 * 注册缺失由 `menu-icons.test.ts` 判红（此处不做运行时告警，避免每次渲染都刷日志）。
 */
export function resolveMenuIcon(name: string, fallback: LucideIcon = LayoutDashboard): LucideIcon {
  return menuIconMap[name] || fallback
}

/** 已注册的图标名（判据用：`menu.ts` 的图标名集合 ⊆ 本集合） */
export function registeredIconNames(): string[] {
  return Object.keys(menuIconMap)
}