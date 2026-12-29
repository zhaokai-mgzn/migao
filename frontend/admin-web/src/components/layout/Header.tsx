'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import {
  User,
  LogOut,
  ChevronDown,
  Briefcase,
  Building2,
  Menu,
  Info,
  LifeBuoy,
} from 'lucide-react'
import { useAuthStore } from '@/store/auth'
import { useChatStore } from '@/store/chat'
import { cn } from '@/lib/utils'
import NotificationBell from './NotificationBell'
import ApprovalBell from './ApprovalBell'
import MobileEntryHeader from './MobileEntry'

interface HeaderProps {
  title?: string
  breadcrumbs?: { label: string; href?: string }[]
  /** 移动端抽屉开关（issue #5271）；未传则按钮是空动作（不影响桌面端） */
  onOpenMobileNav?: () => void
}

// 路由 → 面包屑映射（与侧边栏菜单结构对齐）
// 🔴 issue #5271 重设计后，本表的**组名**必须与 `config/menu.ts` 的 `MenuGroup.name` 逐字一致：
//    商品管理 → **商品与加工项**；订单管理/客户管理 → **交易管理**（客户列表、财务对账并入）；
//    入库单 → **供应链**（issue #7369：采购到货的登记面，随供应链走）；余料台账/省料看板 → **仓储与物料**。
//    判据：tests/unit/lib/menu-breadcrumb-coverage.test.tsx（PG-038，逐菜单项断言末项 == 菜单名）。
// 顺序敏感：更具体的子路径放在前面，避免被父路径前缀匹配
const ROUTE_BREADCRUMB_MAP: Array<{
  match: (path: string) => boolean
  crumbs: { label: string; href?: string }[]
}> = [
  // 经营看板（2026-10-17 issue #7087：由「工作台」组升为**一级项**、并撤掉「工作台」组）
  // 🔴 一级项**没有父组** ⇒ 面包屑是**单级**（与「商品管理」「通知中心」同口径；#5877）。
  // 经营报表（issue #8852：「经营概览」+「报表中心」合并为一页；节点名 = 菜单名，逐字一致）。
  { match: (p) => p === '/' || p === '/dashboard', crumbs: [{ label: '经营报表' }] },
  // 旧 `/reports` 深链（现为重定向薄壳 → `/dashboard`）：面包屑仍给合并后的真实菜单名。
  { match: (p) => p === '/reports', crumbs: [{ label: '经营报表' }] },
  // 每日简报（issue #3468；2026-10-17 issue #7087 撤掉菜单项）：`/briefing` 现为**重定向薄壳**
  // → `/dashboard`（旧深链不 404）⇒ 本表不再为它保留条目 —— 面包屑的末项必须是**真实存在的
  // 侧边栏菜单名**（§15.2 的可执行定义在 `menu-breadcrumb-coverage.test.tsx`）。

  // 客户服务组（本轮 2026-09-29 用户裁定**新建**：原「智能客服」组 + 客户侧两项合并）
  // 🔴 首项 = 组名「客户服务」，与侧边栏 `config/menu.ts` 的 `customer-service` 组逐字一致
  // （判据 PG-038：末项 label == 菜单名）。
  { match: (p) => p.startsWith('/chat'), crumbs: [{ label: '客户服务' }, { label: '生意管家 · 在线对话' }] },
  { match: (p) => p.startsWith('/agent-workspace/human-sessions'), crumbs: [{ label: '客户服务' }, { label: '在线接待' }] },
  // 「会话监控」是**非菜单路由**（侧边栏无此项，属域内下钻）—— 首项仍取它所属的业务组名。
  { match: (p) => p.startsWith('/agent-workspace/sessions'), crumbs: [{ label: '客户服务' }, { label: '会话监控' }] },
  { match: (p) => p.startsWith('/agent-workspace'), crumbs: [{ label: '客户服务' }, { label: '客服工作台' }] },
  { match: (p) => p.startsWith('/knowledge'), crumbs: [{ label: '客户服务' }, { label: '知识库' }] },

  // 商品管理（2026-09-29 用户裁定：由「商品与加工项」组**升为一级菜单项**，菜单名 = 「商品管理」）。
  // 🔴 #5877（用户 2026-10-01 裁定）：一级项**没有父组** ⇒ 面包屑是**单级**（与「通知中心」同口径）——
  // 原实现给的是 `[商品管理, 商品管理]`（两个**同名**项，纯噪声）。
  // ⚠️ 面包屑取「有无父组」，与渲染位（`menu.ts` 的 `STANDALONE_TOP_AFTER_GROUP_KEY`）无关。
  // 🔴 2026-10-29（issue #8086）：商品管理已进「基础资料」组 ⇒ 面包屑带上组名
  { match: (p) => p.startsWith('/products'), crumbs: [{ label: '订单/商品' }, { label: '商品管理' }] },
  { match: (p) => p.startsWith('/categories'), crumbs: [{ label: '商品管理' }, { label: '商品分类管理' }] },
  // 顺序敏感：/processing-orders 必须先于 /processing（find 按数组序取首个命中）
  // issue #4357：加工单并入生产管理组 ⇒ 本目录下只剩「生产明细」子路由（列表页已重定向）
  { match: (p) => p.startsWith('/processing-orders'), crumbs: [{ label: '生产管理' }, { label: '生产明细' }] },
  // 🔴 2026-10-09（issue #6580）：旧「加工项管理」入口 `/processing` 的兜底面包屑已并入下方
  // 「生产设置」那条合并条目（三个旧前缀同一处理）—— 该菜单项已移除，面包屑末项必须仍是
  // **真实存在的侧边栏菜单名**（§15.2 的可执行定义在 `menu-breadcrumb-coverage.test.tsx`）。

  // 生产管理组（与侧边栏"生产管理"分组对齐，issue #4357 补 —— 此前本组**无任何面包屑条目**
  // ⇒ 落进兜底分支显示「工作台 > 经营看板」，§15.2「面包屑与侧边栏菜单名一致」不成立）
  // 顺序敏感：更具体的子路径必须先于 /production
  // 🔴 2026-10-09（issue #6580）：三个**旧深链**（菜单项已移除、页面保留为重定向薄壳）统一兜底到
  // 合并后的入口「生产设置」（**一级项** ⇒ 面包屑单级，与 `/products`、`/notifications` 同口径）：
  //   · `/production/processing`（原「加工项管理」）→ `/settings?domain=processing-fee`
  //   · `/production/processing-fees`（同上页的第二个 tab）→ 同前
  //   · `/production/routings`（原「工艺配置」）→ `/settings?domain=craft-route`
  //   · `/processing`（更早的旧路径）→ 同 `/production/processing`
  // ⚠️ 必须排在 `/production` 之前（本表 `find` 取首个命中，否则会被「作业看板」抢走）。
  {
    match: (p) =>
      p.startsWith('/production/processing') || p.startsWith('/production/routings') || p.startsWith('/processing'),
    crumbs: [{ label: '生产设置' }],
  },
  // 批量派单（issue #5177）：**必须排在 `/production` 之前** —— 本表是 `find` 取**首个命中**，
  // `/production` 那条会抢走 `/production/pool`（面包屑会退化成「作业看板」= §15.2 不成立）。
  // 组名/菜单名与 `config/menu.ts` 的 `production-pool`、服务端两处菜单节点逐字一致。
  { match: (p) => p.startsWith('/production/pool'), crumbs: [{ label: '生产管理' }, { label: '批量派单' }] },
  // 省料看板（issue #5159）：同样**必须排在 `/production` 之前**（本表 `find` 取首个命中，
  // `/production` 会抢走它 ⇒ 面包屑退化成「作业看板」= §15.2 不成立）。
  // 组名/菜单名与 `config/menu.ts` 的 `production-saving-board`、服务端两处菜单节点逐字一致。
  { match: (p) => p.startsWith('/production/saving-board'), crumbs: [{ label: '仓储/物料' }, { label: '省料分析' }] },
  // 余料台账（issue #5146 建页 / issue #5191 **进侧边栏**）：菜单项名 = 「余料台账」，
  // 与 `config/menu.ts` 的 `production-remnants`、服务端两处菜单节点**逐字一致**
  // （§15.2「面包屑末项 == 侧边栏菜单名」；守卫 tests/unit/lib/menu-breadcrumb-coverage.test.tsx）。
  // ⚠️ 必须排在下面的 `/production` 之前（本表 `find` 取首个命中，否则面包屑退化成「作业看板」）。
  // issue #5271：本页随「面料进出与消耗」动线**移入「仓储与物料」组**（原生产管理组）。
  { match: (p) => p.startsWith('/production/remnants'), crumbs: [{ label: '仓储/物料' }, { label: '余料台账' }] },
  { match: (p) => p.startsWith('/production/piecework'), crumbs: [{ label: '财务' }, { label: '计件工资' }] },
  // 质检记录（issue #7140）：菜单名与 `config/menu.ts` 的 `quality-inspections`、服务端两处菜单节点
  // **逐字一致**（§15.2「面包屑末项 == 侧边栏菜单名」，守卫 menu-breadcrumb-coverage.test.tsx）。
  { match: (p) => p.startsWith('/quality-inspections'), crumbs: [{ label: '质量管理' }, { label: '质检记录' }] },
  // 返工单（issue #7377）：与 `config/menu.ts` 的 `rework-orders`、服务端两处菜单节点同名同组
  { match: (p) => p.startsWith('/rework-orders'), crumbs: [{ label: '质量管理' }, { label: '返工单' }] },
  // 审批中心（issue #7593，用户 2026-10-24 裁定）：**侧边栏菜单项已撤除**，入口改到顶栏
  // `ApprovalBell`（图标 + 待审数徽标 + 面板）⇒ 它现在**没有父组**，面包屑是**单级**
  // （与「商品管理」「通知中心」同口径）。菜单名 / 页面名仍是「审批中心」，与 `/approvals` 页一致。
  { match: (p) => p.startsWith('/approvals'), crumbs: [{ label: '审批中心' }] },
  // /production = 作业单唯一入口（issue #4357 与原「加工单」菜单合并）
  { match: (p) => p.startsWith('/production'), crumbs: [{ label: '生产管理' }, { label: '作业单' }] },
  // 入库单（issue #5071）：V111（#5034）新增菜单项时**漏了本表这一处** ⇒ 面包屑只剩「工作台」一项。
  // 组名/菜单名与侧边栏 `config/menu.ts` 的 `inbound-orders` 逐字一致；
  // issue #5271：随「面料进出与消耗」动线**移入「仓储与物料」组**（原生产管理组）。
  // 供应商（issue #7369）：新增菜单项同批补面包屑（V111/#5034 漏过一次的教训）。
  // 🔴 issue #7369（用户 2026-10-20 裁定「得加个新大菜单」）：三项已从「仓储与物料」移到「供应链」
  // —— 面包屑的组名必须与菜单组名逐字一致（本文件文件头的硬约束），漏改就是「同页面两个组名」。
  { match: (p) => p.startsWith('/suppliers'), crumbs: [{ label: '供应链' }, { label: '供应商' }] },
  // 价格本（issue #7375 段 3）：归属「交易管理」组 —— 定价是交易前置。
  { match: (p) => p.startsWith('/price-books'), crumbs: [{ label: '订单/商品' }, { label: '价格本' }] },
  { match: (p) => p.startsWith('/purchase-orders'), crumbs: [{ label: '供应链' }, { label: '采购单' }] },
  { match: (p) => p.startsWith('/inbound-orders'), crumbs: [{ label: '仓储/物料' }, { label: '入库单' }] },
  // 发货单（issue #5939，用户 2026-10-02 裁定）：与「入库单」对称的出口单据，同属「仓储与物料」组。
  // 组名/菜单名与侧边栏 `config/menu.ts` 的 `shipments`、服务端两处菜单节点逐字一致（判据 PG-038）。
  { match: (p) => p.startsWith('/shipments'), crumbs: [{ label: '仓储/物料' }, { label: '发货单' }] },
  // 库存明细（issue #6404）：V111/#5034 那次**漏过本表一处**（入库单）的教训照抄在这里 ——
  // 新增菜单项必须同批补面包屑，否则末项退化成「工作台」。组名/菜单名与 `config/menu.ts` 的
  // `stock-ledger`、服务端两处菜单节点**逐字一致**（判据 PG-038 / §15.2）。
  { match: (p) => p.startsWith('/stock-ledger'), crumbs: [{ label: '仓储/物料' }, { label: '库存明细' }] },
  // 盘点单（issue #7373）：组名/菜单名与 `config/menu.ts` 的 `stocktakes`、服务端两处菜单节点逐字一致
  //（§15.2「面包屑末项 == 侧边栏菜单名」）。
  { match: (p) => p.startsWith('/stocktakes'), crumbs: [{ label: '仓储/物料' }, { label: '盘点单' }] },
  // 出库单（V194 / issue #7750）：与「入库单」对称的出口单据；组名/菜单名与 `config/menu.ts`
  // 的 `outbound-orders`、服务端两处菜单节点逐字一致（§15.2「面包屑末项 == 侧边栏菜单名」）。
  { match: (p) => p.startsWith('/outbound-orders'), crumbs: [{ label: '仓储/物料' }, { label: '出库单' }] },

  // 订单子路由（issue #10564 / F6）：**必须排在 `/orders` 前**（本表 find 取首个命中）——
  // 末级要反映实际路由：`/orders/new` → 新增订单；`/orders/[id]/edit` → 修改订单；
  // `/orders/[id]` → 订单详情。只改面包屑，**不恢复可见页面标题**（2026-12-20 用户裁定：
  // PageHeader 保持 sr-only）。`/orders/import` 是导入页，不误判成详情（负控见 Header.test）。
  { match: (p) => p.startsWith('/orders/new'), crumbs: [{ label: '订单/商品' }, { label: '订单管理' }, { label: '新增订单' }] },
  { match: (p) => /^\/orders\/[^/]+\/edit$/.test(p), crumbs: [{ label: '订单/商品' }, { label: '订单管理' }, { label: '修改订单' }] },
  { match: (p) => /^\/orders\/(?!new$|import$)[^/]+$/.test(p), crumbs: [{ label: '订单/商品' }, { label: '订单管理' }, { label: '订单详情' }] },
  // 交易管理组（本轮 2026-09-29 收窄为**「下单 → 收款」两项**：客户列表 / 售后工单已移入
  // 「客户服务」组 —— 用户原话「客户管理也不属于交易管理」「（售后）和客户管理……都属于服务客户的功能」）
  { match: (p) => p.startsWith('/orders'), crumbs: [{ label: '订单/商品' }, { label: '订单管理' }] },
  { match: (p) => p.startsWith('/finance'), crumbs: [{ label: '财务' }, { label: '财务对账' }] },

  // 客户服务组的两项业务页（与上面的 /agent-workspace、/knowledge 同组）
  { match: (p) => p.startsWith('/after-sales'), crumbs: [{ label: '客户服务' }, { label: '售后工单' }] },
  { match: (p) => p.startsWith('/customers'), crumbs: [{ label: '订单/商品' }, { label: '客户列表' }] },

  // 组织管理组（与侧边栏"组织管理"分组对齐，#2969 员工/岗位权限/企业信息归入本组）
  { match: (p) => p.startsWith('/employees'), crumbs: [{ label: '组织管理' }, { label: '员工管理' }] },
  { match: (p) => p.startsWith('/roles'), crumbs: [{ label: '组织管理' }, { label: '岗位权限' }] },
  // 参数总览（issue #6573）：**一级菜单项**（不属于任何组）⇒ 面包屑单级，与「商品管理」「通知中心」同口径。
  // ⚠️ 2026-10-09（issue #6580）：原 `/settings/params` 一级项已撤掉（内容回到 `/settings` 页内的
  // 配置域）⇒ 该条面包屑随之删除，`/settings` 的层级由「组织管理 > 企业基础信息」改为**单级**
  // 「生产设置」（它现在是尾部独立项，**没有父组**，与「通知中心」同口径）。
  // 企业资料（issue #10828）：二级菜单挂在「组织管理」下；必须排在 `/settings` 父前缀之前（find 取首个命中）。
  { match: (p) => p.startsWith('/settings/enterprise'), crumbs: [{ label: '组织管理' }, { label: '企业资料' }] },
  // 操作日志（issue #10561）：二级菜单挂在「组织管理」下；必须排在 `/settings` 父前缀之前（find 取首个命中）。
  { match: (p) => p.startsWith('/settings/audit-logs'), crumbs: [{ label: '组织管理' }, { label: '操作日志' }] },
  { match: (p) => p.startsWith('/settings'), crumbs: [{ label: '生产设置' }] },

  // 通知中心（独立菜单，全员可见，与顶栏铃铛一致）
  { match: (p) => p.startsWith('/notifications'), crumbs: [{ label: '通知中心' }] },
]

function resolveBreadcrumbs(pathname: string | null): { label: string; href?: string }[] {
  if (!pathname) return [{ label: '经营报表' }]
  const matched = ROUTE_BREADCRUMB_MAP.find((m) => m.match(pathname))
  // 兜底（未知路径）：给一条**真实存在的入口**回得来 —— 2026-10-17（issue #7087）「工作台」组撤销后，
  // 兜底项 = 一级项「经营报表」（与 `/`、`/dashboard` 同一条；#8852 合并后名字随菜单），
  // 不再是已不存在的组名。
  return matched ? matched.crumbs : [{ label: '经营报表', href: '/dashboard' }]
}

export default function Header({ title, breadcrumbs, onOpenMobileNav }: HeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { user, logout } = useAuthStore()
  // #3099: 用户下拉卡片改为点击展开（原 group-hover 悬停触发）
  const [userMenuOpen, setUserMenuOpen] = useState(false)

  // #6339: 「点击外部收起」用**文档级 mousedown** 实现，不用全屏遮罩 —— 原实现是一个
  // `fixed inset-0` 透明遮罩，而它所在的 `<header>` 带 `backdrop-blur-sm`；CSS 规定
  // `backdrop-filter` 非 none 的元素是 `position: fixed` 后代的**包含块**
  // ⇒ 那个遮罩的 `inset-0` 相对的是**顶栏盒子（h-14 = 56px）**、不是视口，
  // 内容区点击落不到它上面（卡片永不收起），顶栏那一带反而被它吃掉点击。
  // 同形态的既有实现见 components/layout/NotificationBell.tsx（§5 复用优先）。
  const userMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!userMenuOpen) return
    function handleClickOutside(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [userMenuOpen])

  const displayName = user?.name || user?.nickname || user?.username || '管理员'

  const handleLogout = async () => {
    setUserMenuOpen(false)
    await logout()
    router.push('/login')
  }

  // F23（issue #10564）：最小帮助入口 —— 打开既有「生意管家」助手（不新建帮助页 / 路由 / 独立帮助系统）
  const handleHelp = () => {
    setUserMenuOpen(false)
    useChatStore.getState().openAssistant()
  }

  // 优先级：显式 breadcrumbs > 显式 title > 基于路由的动态面包屑
  const resolvedBreadcrumbs = breadcrumbs ?? (title ? null : resolveBreadcrumbs(pathname))
  const pageTitle = title || resolvedBreadcrumbs?.[resolvedBreadcrumbs.length - 1]?.label || '经营概览'

  return (
    <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-neutral-200/80 bg-white/85 px-6 backdrop-blur-sm">
      {/* 左侧：面包屑 / 页面标题 */}
      <div className="flex min-w-0 items-center">
        {/* 移动端抽屉开关（issue #5271）：小屏下侧边栏是浮层（默认藏在屏外），需要一个入口。
            ⚠️ 用 <button> 而不是 <nav> —— 本页首个 <nav> 必须仍是面包屑容器
            （menu-breadcrumb-coverage.test.tsx 靠 container.querySelector('nav') 取面包屑）。 */}
        {onOpenMobileNav && (
          <button
            type="button"
            aria-label="打开菜单"
            data-testid="mobile-nav-trigger"
            onClick={onOpenMobileNav}
            className="mr-2 flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-700 xl:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        {resolvedBreadcrumbs ? (
          <nav className="flex min-w-0 items-center text-sm">
            {resolvedBreadcrumbs.map((crumb, index) => {
              const isLast = index === resolvedBreadcrumbs.length - 1
              return (
                // 窄屏只保留当前页末项，避免多级面包屑一字一行把顶栏撑破（390 验收 UI-03）。
                <div
                  key={`${crumb.label}-${index}`}
                  className={cn('flex min-w-0 items-center', !isLast && 'hidden sm:flex')}
                >
                  {index > 0 && (
                    <span aria-hidden="true" className="mx-2 hidden text-neutral-300 sm:inline">/</span>
                  )}
                  {crumb.href && !isLast ? (
                    <a
                      href={crumb.href}
                      className="text-neutral-600 transition-colors hover:text-primary-600"
                    >
                      {crumb.label}
                    </a>
                  ) : (
                    <span
                      className={cn(
                        isLast
                          ? 'truncate font-medium text-neutral-900'
                          : 'text-neutral-600'
                      )}
                    >
                      {crumb.label}
                    </span>
                  )}
                </div>
              )
            })}
          </nav>
        ) : (
          <h1 className="text-base font-medium text-neutral-900">{pageTitle}</h1>
        )}
      </div>

      {/* 右侧：手机端入口 + 待审批 + 通知 + 用户信息 */}
      <div className="flex shrink-0 items-center gap-3">
        {/* 手机端入口（issue #7198）：扫码是**跨设备交接的工具**（不是一条配置）⇒ 常驻面只占
            一个图标，点开才画码（§31 P1 常驻面克制；旧落位埋在设置页 3~4 步深处）。 */}
        <MobileEntryHeader />

        {/* 待审批（issue #7593，用户 2026-10-24 裁定「审批中心菜单放置到右上角…不要单独搞个菜单」）：
            审批是「有人在等你」的待办 ⇒ 图标 + 待审数徽标；侧边栏那一行已撤掉（静态菜单项没有信号）。
            组件内部按 `finance:view` 门控 ⇒ 无该码的岗位不渲染这个图标。 */}
        <ApprovalBell />

        {/* 通知铃铛 */}
        <NotificationBell />

        {/* 用户下拉菜单（#3099: 点击展开 + 姓名默认展示 + 卡片信息丰富） */}
        <div className="relative" ref={userMenuRef}>
          <button
            aria-label="用户菜单"
            aria-expanded={userMenuOpen}
            onClick={() => setUserMenuOpen((v) => !v)}
            className="relative z-50 flex items-center gap-2 rounded-lg p-1.5 pr-3 transition-colors hover:bg-neutral-100"
          >
            {/* 头像：有 avatar 用图片，否则姓名首字 */}
            {user?.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.avatar}
                alt="用户头像"
                className="h-8 w-8 rounded-full object-cover shadow-sm"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-primary-400 to-primary-600 text-sm font-semibold text-white shadow-sm">
                {displayName.charAt(0) || <User className="h-4 w-4 text-white" />}
              </div>
            )}
            {/* 默认展示当前登录用户名称（#3099） */}
            <span className="hidden text-sm text-neutral-700 sm:block">{displayName}</span>
            <ChevronDown className="hidden h-4 w-4 text-neutral-400 sm:block" />
          </button>

          {/* 点击展开的下拉卡片（非 hover） */}
          {userMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-1 w-64 rounded-xl border border-neutral-200 bg-white shadow-card-hover">
              {/* 卡片头部：头像 + 姓名 + 账号/邮箱 */}
              <div className="flex items-center gap-3 border-b border-neutral-100 px-4 py-3">
                {user?.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={user.avatar}
                    alt="用户头像"
                    className="h-10 w-10 rounded-full object-cover shadow-sm"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary-400 to-primary-600 text-base font-semibold text-white shadow-sm">
                    {displayName.charAt(0) || <User className="h-5 w-5 text-white" />}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-neutral-900">{displayName}</p>
                  <p className="truncate text-xs text-neutral-600">{user?.email || ''}</p>
                </div>
              </div>

              {/* 丰富信息：#3099 账号名 / 岗位 / 所属企业
                  issue #7272：这一行取值是 `user.username`（登录账号，`/me` 不提供 phone）⇒ 标签不能写「手机号」，
                  否则 `reg_sales` 这类非手机号账号会被标成手机号（用户 2026-10-18 截图逐字「手机号展示成账号了」）。 */}
              <div className="space-y-2 px-4 py-3 text-sm">
                <div className="flex items-center gap-2 text-neutral-600">
                  <User className="h-3.5 w-3.5 text-neutral-400" />
                  <span className="w-14 shrink-0 text-neutral-600">账号名</span>
                  <span className="truncate text-neutral-800">{user?.username || '-'}</span>
                </div>
                <div className="flex items-center gap-2 text-neutral-600">
                  <Briefcase className="h-3.5 w-3.5 text-neutral-400" />
                  <span className="w-14 shrink-0 text-neutral-600">岗位</span>
                  <span className="truncate text-neutral-800">{user?.position || '-'}</span>
                </div>
                <div className="flex items-center gap-2 text-neutral-600">
                  <Building2 className="h-3.5 w-3.5 text-neutral-400" />
                  <span className="w-14 shrink-0 text-neutral-600">所属企业</span>
                  <span className="truncate text-neutral-800">{user?.tenantName || '-'}</span>
                </div>
              </div>

              {/* 关于生意管家（issue #7491）：公司名 / 产品介绍的去处 —— 按需查看，不占租户工作台的常驻面。
                  新标签页打开，不把商家从当前工作台带走（target=_blank + noopener）。 */}
              <a
                href="/about"
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center gap-2 border-t border-neutral-100 px-4 py-2.5 text-sm text-neutral-600 transition-colors hover:bg-neutral-50"
              >
                <Info className="h-4 w-4 text-neutral-400" aria-hidden="true" />
                关于生意管家
              </a>

              {/* 使用帮助（issue #10564 / F23）：最小帮助入口 —— 打开既有生意管家助手（不新建帮助页/路由） */}
              <button
                type="button"
                onClick={handleHelp}
                className="flex w-full items-center gap-2 border-t border-neutral-100 px-4 py-2.5 text-sm text-neutral-600 transition-colors hover:bg-neutral-50"
              >
                <LifeBuoy className="h-4 w-4 text-neutral-400" aria-hidden="true" />
                使用帮助
              </button>

              <button
                onClick={handleLogout}
                className="flex w-full items-center gap-2 border-t border-neutral-100 px-4 py-2.5 text-sm text-red-600 transition-colors hover:bg-red-50"
              >
                <LogOut className="h-4 w-4" />
                退出登录
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
