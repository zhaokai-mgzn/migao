'use client'

import { useState, useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import Sidebar from '@/components/layout/Sidebar'
import Header from '@/components/layout/Header'
import CommandPalette from '@/components/layout/CommandPalette'
import { usePermission } from '@/lib/permission'
import { useChatStore } from '@/store/chat'
import { cn } from '@/lib/utils'
import FloatingAssistant from '@/components/ai-assistant/FloatingAssistant'
import FeatureGuide from '@/components/onboarding/FeatureGuide'
import AccessDenied from '@/components/common/AccessDenied'
import { PrintFieldsProvider } from '@/lib/print-fields-context'

// 路由 → 所需权限码映射（与后端 @RequirePermission 口径一致，前端作为第二道防线；
// 后端仍会 403 拒绝无权限请求，此处仅优化体验避免空白/报错页）。
// 顺序敏感：更具体的子路径放在前面。
const ROUTE_PERMISSION_MAP: Array<{ prefix: string; code: string }> = [
  { prefix: '/chat', code: 'agent:session:view' },
  // issue #5977：`/agent-workspace` 子树（根 = 重定向占位页 / `sessions` = 会话监控 / `human-sessions`
  // = 在线接待）**整棵同域同一码** —— 该域（含 `/chat`）唯一的权限码就是 `agent:session`
  //（菜单节点「在线接待」的码 = `AgentSessionController` 的类级码）⇒ 一条**父前缀**覆盖三个路径，
  // 不必逐条登记（子路径与父前缀**同码**，故不触发判据 11① 的遮蔽）。
  // 此前只有 `/chat` 一项 ⇒ 销售（无 `agent:session`）直达 `/agent-workspace/human-sessions`
  // 不被 403 拦截（#5977 的现场形态）。
  { prefix: '/agent-workspace', code: 'agent:session:view' },
  // issue #5246：售后工单页是**读**页（建单/改状态是页内动作，后端按写码 order:refund 拦截）
  // ⇒ 页面守卫改用读码 after_sales:view，与 config/menu.ts 的节点码、后端 @RequirePermission 同源。
  { prefix: '/after-sales', code: 'after_sales:view' },
  { prefix: '/orders', code: 'order:view' },  // RBAC v2（#10023）：读码两态化；旧码由 usePermission 的别名兼容
  { prefix: '/products', code: 'product:view' },
  // issue #5291：分类读端点改挂读码 `product:category:view` ⇒ 页面守卫同码
  //（增删改分类仍由后端 `product:category` 拦，前端不重复表达写权限）。
  { prefix: '/categories', code: 'product:category:view' },
  // 顺序敏感：必须在 /processing 之前（前缀匹配会先命中 /processing）
  { prefix: '/processing-orders', code: 'production:view' },
  { prefix: '/processing', code: 'production:view' },
  // issue #4357：作业单唯一入口（作业看板）此前**没有**前端权限守卫，而它承接的
  // 原 /processing-orders 是有的 ⇒ 合并后守卫必须跟着入口走，否则等于砍掉既有护栏。
  // 🔴 issue #5291：生产域拆出**读**码 `production:view` ⇒ 作业看板 / 工艺配置 / 计件工资按读码；
  // **批量派单 / 余料台账 / 省料看板仍是 `processing:manage`**（同组不同权）⇒ 更具体的子路径
  // 必须排在 `/production` 之前（前缀匹配先命中），否则会把它们一起收权。
  // issue #5699（P4）：与 menu.ts 的节点码同批收敛到页面读码（节点码 ≠ 页面读码 = 判据 12 的残留）。
  { prefix: '/production/pool', code: 'processing:view' },
  { prefix: '/production/remnants', code: 'processing:manage' },
  // issue #5699（P4）：同上 —— 省料看板页面码 = product:list。
  { prefix: '/production/saving-board', code: 'product:list' },
  // issue #6282：缺料风险页守卫码 = 菜单节点码 = `MaterialShortageController` 的 `product:list`。
  { prefix: '/production/material-shortage', code: 'product:list' },
  // 🔴 2026-10-09（issue #6580）：下面两条是**旧入口兼容**前缀（对应菜单项已移除）——
  // 「加工项管理」`/production/processing`、「工艺配置」`/production/routings` 的功能体已并入
  // `/settings` 生产设置页 ⇒ 路由保留（旧深链不 404）、守卫码取新入口的页面码 `production:view`。
  // ⚠️ 它们**必须排在父前缀 `/production` 之前**（本表用 `find()` + `startsWith`；更宽的父前缀在前会让
  // 子路径成为**永不命中的死条目** ⇒ 判据 11① 判红）。菜单项已移除 ⇒ 无节点可钉，
  // 故同批登记在 `tests/unit_ci_workflows/test_agent_permission_parity.py` 的 `ROUTE_WITHOUT_MENU_NODE`。
  { prefix: '/production/processing', code: 'production:view' },
  { prefix: '/production/routings', code: 'production:view' },
  { prefix: '/production', code: 'production:view' },
  // 质检记录（issue #7140）：页面守卫码 = 菜单节点码 = 该页三个端点的**方法级**
  // `production:inspect`（读待检清单 / 读流水 / 录判定同码）—— 取**既有**码、零新造。
  // 没有这一条就只有菜单一道防线：无该码者地址栏直达 `/quality-inspections` 不被拦
  //（同 #5976 入库单、#6404 库存明细的现场形态）。
  { prefix: '/quality-inspections', code: 'production:inspect' },
  // 返工单（issue #7377）：读 `after_sales:view`（与售后工单同码）——
  // 没有这一条就只有菜单一道防线：无该码者地址栏直达 `/rework-orders` 不被拦
  { prefix: '/rework-orders', code: 'after_sales:view' },
  // 审批中心（issue #7374；2026-10-24 issue #7593 撤掉侧边栏菜单项、入口改顶栏 `ApprovalBell`）：
  // 读 `finance:view`（与财务对账同码）—— 没有这一条就只剩顶栏入口一道防线（无该码者不渲染入口），
  // 地址栏直达 `/approvals` 也就不被拦
  { prefix: '/approvals', code: 'finance:view' },
  // 旧「报表中心」入口（issue #8852 起是重定向薄壳 → `/dashboard`「经营报表」）：守卫码与合并后的
  // 菜单节点同码 `dashboard:view`（`ReportController` 类级码同码）—— 旧深链不 404，也不会绕过门控。
  // 没有这一条就只有菜单一道防线：无该码者地址栏直达 `/reports` 不被拦（同 #5976 的现场形态）。
  { prefix: '/reports', code: 'dashboard:view' },
  // 价格本（issue #7375 段 3）：守卫码 = 菜单节点码 = 该页第一屏读码（`GET /api/admin/pricing/books`
  // 的类级 `order:list`）—— 三处**同一个码**（repo 规则「每页恰好一个码」），零授权 delta：
  // `order:list` 是现网四个岗位已持有的读码，不新造码。
  { prefix: '/price-books', code: 'order:list' },
  { prefix: '/customers', code: 'customer:view' },
  { prefix: '/finance', code: 'finance:view' },
  // 发货单（issue #5939）：页面守卫码 = 菜单节点码 = 该页第一屏读端点码（GET /api/admin/shipments）
  // = `order:list` —— 取**既有**码，与 /orders 同一把尺子（#5699 判据 12 的口径）。
  { prefix: '/shipments', code: 'order:list' },
  // issue #5976：入库单（菜单节点码 `inbound:view` = 该页 `gate` = `InboundOrderController` 的读码）
  // 此前只有菜单一道防线 ⇒ 无 `inbound:view` 者地址栏直达 `/inbound-orders` 不被拦。
  // 一条前缀同时覆盖 `/inbound-orders/new`（**不单列** —— 更宽的父前缀排在前面会让子路径成为
  // `find()` 永不命中的死条目，判据 11① 判红）。
  // 🔴 issue #8087（用户 2026-10-29 裁定 C）：供应商 / 采购单 / 库存单证各取独立读码 ——
  // 页面守卫码 = 菜单节点码 = 该页第一屏读端点码（三处同码，判据 12 的口径）。
  { prefix: '/suppliers', code: 'supplier:view' },
  { prefix: '/purchase-orders', code: 'purchase:view' },
  { prefix: '/inbound-orders', code: 'inbound:view' },
  // 库存明细（issue #6404）：页面守卫码 = 菜单节点码 = 该页第一屏读端点码
  //（`StockLedgerController` 的**方法级** `product:list`）—— 取**既有**码，不新造。
  // 没有这一条就只有菜单一道防线：无 `product:list` 者地址栏直达 `/stock-ledger` 不被拦
  //（同 #5976 入库单的现场形态）。
  { prefix: '/stock-ledger', code: 'product:list' },
  // 盘点单（issue #7373 / 改码 issue #8087）：守卫码 = 菜单节点码 = 该页第一屏读端点码（`stock:view`）
  { prefix: '/stocktakes', code: 'stock:view' },
  // 出库单（V194 / issue #7750 / 改码 issue #8087）：同上，`stock:view`
  { prefix: '/outbound-orders', code: 'stock:view' },
  { prefix: '/employees', code: 'employee:view' },
  // 🔴 2026-10-09（issue #6580）：`/settings/params`（原「参数总览」一级项）是**旧入口兼容**前缀
  // —— 该一级项已撤掉（内容回到 `/settings` 页内的配置域）⇒ 路由保留、守卫码取新入口的页面码。
  // ⚠️ 必须排在父前缀 `/settings` **之前**（`find()` + `startsWith`；否则它是永不命中的死条目 ⇒ 判据 11① 判红）。
  { prefix: '/settings/params', code: 'production:view' },
  // 企业资料（issue #10828）：从生产设置目录摘出，作为「组织管理」二级菜单（/settings/enterprise）；
  // 守卫码 = 菜单节点码 = 读端点码 `system:manage`。必须排在 `/settings` 父前缀之前。
  { prefix: '/settings/enterprise', code: 'system:manage' },
  // 🔴 2026-10-09（issue #6580）：`/settings` 的守卫码由 `system:manage` 改为 `production:view` ——
  // 与菜单节点码、该页第一屏生产域读码同源（合并后的入口必须对真实配置者可见：operator /
  // product_manager 持该读码、不持 `system:manage`）。经营域（企业信息 / AI 客服 /
  // 通知设置）仍由各自的 `system:manage` **域级**门控 —— 该有意不一致已具名登记在
  // `tests/unit_ci_workflows/test_agent_permission_parity.py` 的 `MENU_READ_PARITY_RESIDUALS`。
  // 微信客服接入（issue #9230）：设置子页，无侧边栏节点；写/读 secret 属系统设置权限。
  { prefix: '/settings/wechat-kf', code: 'system:manage' },
  // 打印站（issue #9871）：设置子页、无侧边栏节点，入口从 `/settings` 的「企业信息」域进入；
  // 守卫码 `system:manage` 与打印站管理面端点同码。
  { prefix: '/settings/print-stations', code: 'system:manage' },
  // 操作日志（issue #10561）：从生产设置页内摘出，作为「组织管理」二级菜单；
  // 守卫码 = 菜单节点码 = 读端点码 `system:manage`。必须排在 `/settings` 父前缀之前。
  { prefix: '/settings/audit-logs', code: 'system:manage' },
  { prefix: '/settings', code: 'production:view' },
  // issue #5246：知识库页同理 —— 页面本身的守卫用读码 knowledge:view
  //（增删改/发布/归档等写动作由后端 knowledge:manage 拦截，前端不重复表达写权限）。
  { prefix: '/knowledge', code: 'knowledge:view' },
  // issue #5291：岗位权限节点/页面按**读**码 `system:view`（改岗位仍由后端 system:manage 拦）。
  { prefix: '/roles', code: 'system:view' },
  { prefix: '/briefing', code: 'dashboard:view' },
  { prefix: '/dashboard', code: 'dashboard:view' },
  // 🔴 `/notifications`（通知中心）**有意不登记**（issue #5977 点名的 6 条未覆盖路由里的第 6 条）：
  // 菜单节点**无 `permissionCode`**（全员可见，与顶栏铃铛同源）；单一真值源 `rbac/manifest.json` 的
  // `_note` 逐字登记「**顶层无码项**（通知中心，根本没有权限门控）……本清单照现值填写（**不补、不猜**）」
  //（该类项的真实性由 `tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py` 的
  // 「一级项层 / 独立项层」判据守着），且读端点无 `@RequirePermission`（只有「发送」挂 `system:manage`）
  // ⇒ **不凭空造码**。「它没有守卫码」这件事由 `tests/unit_ci_workflows/test_rbac_derived_pages.py`
  // 的 C5② 从**单一真值源**派生豁免（不是手写台账）；塞一个空码进来反而会让 C4（守卫码 == 该页 `gate`）判红。
  // 三层门控里它仍受「**登录即可见**」那一层保护 —— 未登录访问由 `components/auth-guard.tsx` 的
  // `protectedRoutePrefixes` 送回登录页（**不是**权限码那一层，两件事不混写）。
]

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const { has: hasPermission } = usePermission()
  const [collapsed, setCollapsed] = useState(false)
  const manualToggle = useRef(false)
  // 移动端抽屉（issue #5271）：小屏下侧边栏是浮层，默认收起
  const [mobileOpen, setMobileOpen] = useState(false)
  // 命令面板（⌘K，issue #5271）
  const [paletteOpen, setPaletteOpen] = useState(false)

  // 路由权限校验：无权限时展示 403 提示（不重定向，避免无 dashboard 权限时循环跳转）
  const requiredPermission = ROUTE_PERMISSION_MAP.find((r) => pathname.startsWith(r.prefix))?.code
  const permissionDenied = requiredPermission ? !hasPermission(requiredPermission) : false

  // 进入 /chat（会话页面）时自动收拢侧边栏，离开时自动恢复
  useEffect(() => {
    const isChatConversation = pathname.startsWith('/chat')
    if (isChatConversation) {
      manualToggle.current = false
      setCollapsed(true)
    } else if (!manualToggle.current) {
      setCollapsed(false)
    }
  }, [pathname])

  // 命令面板快捷键：⌘K / Ctrl+K（issue #5271）
  // 用 window 级监听（不是输入框内）—— 侧边栏与 Header 都可能不在视口内（移动端抽屉收起时）。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 跳页后收掉浮层（移动端抽屉 / 命令面板），否则新页面顶上还挂着旧浮层
  useEffect(() => {
    setMobileOpen(false)
    setPaletteOpen(false)
  }, [pathname])

  // 主动新手引导（issue #5989 · P2）：**首次进入某个已登记页面** ⇒ 递一轮「进页」事件，
  // 生意管家在对话区主动发一条**导航提示**（在哪一页 / 这页能做什么）。
  // 前端**不做任何判定**（哪一页能推、推什么、推几次：唯一真值在服务端
  // `backend/ai-agent-service/app/context/menu_navigator.py` + `app/api/chat.py`）；
  // 服务端回静默流时这里什么都不渲染。`/chat` 是生意管家自己的会话页，不推。
  useEffect(() => {
    if (permissionDenied || pathname.startsWith('/chat')) return
    void useChatStore.getState().notifyPageEnter(pathname)
  }, [pathname, permissionDenied])

  const handleToggle = () => {
    manualToggle.current = true
    setCollapsed(prev => !prev)
  }

  /**
   * **整屏应用型**页面（issue #9793）：
   * - 在线接待（左列表 + 右对话 + 固定输入框）必须夹在视口内；
   *
   * 🔴 2026-12-26（issue #10561，用户裁定）：**列表页不再整屏定高 + 内部上下滚动** ——
   * 所有列表页回到页面自然滚动（根容器 `space-y-4 p-6`），当前页固定 20 条、超出翻页。
   * 因此这里只剩在线接待一个整屏路由；`h-dvh + overflow-hidden` 会把超出视口的列表内容裁掉。
   * 新增整屏页时再按需加入（列表页不要加回来）。
   */
  const isFullHeightPage = pathname.startsWith('/agent-workspace/human-sessions')

  return (
    <PrintFieldsProvider>
    <div className="min-h-screen bg-neutral-50">
      {/* 侧边栏（issue #5271：桌面端常驻栏 / 移动端抽屉） */}
      <Sidebar
        collapsed={collapsed}
        onToggle={handleToggle}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        onOpenSearch={() => setPaletteOpen(true)}
      />

      {/* 移动端抽屉遮罩：点击关闭（z 低于侧边栏、高于内容与 Header） */}
      {mobileOpen && (
        <div
          data-testid="sidebar-mask"
          className="fixed inset-0 z-[45] bg-black/45 xl:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* 主内容区 —— ⚠️ 边距只在 xl+ 生效：1024~1279 侧边栏是抽屉，不占内容宽度（issue #5271 / #10364） */}
      <div
        // issue #10873：把侧边栏展开/收起态交给后代（Modal 按「侧边栏右侧主内容区」居中，
        // 不能写死偏移 —— 收起后主区左边界从 15rem 变 4rem；<xl 侧边栏是抽屉不占位）。
        data-sidebar-state={collapsed ? 'collapsed' : 'expanded'}
        className={cn(
          'transition-all duration-300 flex flex-col',
          // issue #9793 / #10218：整屏工作台 / 列表页用 `h-dvh` 定高 + 隐藏窗口滚动；
          // 其它页保持 `min-h-screen`（窗口随内容滚动，行为不变）。
          isFullHeightPage ? 'h-dvh overflow-hidden' : 'min-h-screen',
          collapsed ? 'xl:ml-16' : 'xl:ml-60'
        )}
      >
        {/* 顶部 Header */}
        <Header onOpenMobileNav={() => setMobileOpen(true)} />

        {/* 页面内容 —— 高度链是**真 flex 链**（issue #9629）：
            `main`（纵向 flex）→ 卡片（`flex-1 flex flex-col`）→ 页面根（`flex-1`）
            ⇒ 内容不足一屏时卡片自己撑到视口底部；不再用 `min-h-[calc(100vh-184px)]` 这类魔法数
            （曾与页面自己的 `h-[calc(100vh-180px)]` 各算一套 ⇒ 扣两次 ⇒ 底部白留约 100px）。
            ⚠️ 卡片必须是 `flex flex-col`：它的高度由 flex 分配而来（**不是** definite height）
            ⇒ 页面根只能用 `flex-1`，`h-full`（百分比高）在卡片里解不出来。

            ⚠️ **底部不再预留 FAB 空间**（原 `pb-24`，issue #3070 的形态）：#6687 之后右侧有 `pr-20`
            （80px）安全区，浮球 `fixed right-6` 宽 40 ⇒ 浮球矩形**完全落在右侧安全区内、与卡片水平不相交**
            ⇒ 底部那 96px 预留是纯空白（#9629 实测：1419×566 视口下卡片底边距视口底约 98px）。
            几何判据 = `tests/e2e/specs/dashboard/layout-height-geometry.spec.ts`（底部留白 / 不相交 / 球宽）。

            ⚠️ 勿改回 `p-4 sm:p-6`：Tailwind 中 padding 简写会覆盖 `padding-bottom`。

            🔴 issue #6687：**右侧**安全区 —— FAB 现在是 `fixed bottom-6 right-6 w-10 h-10`（40×40，
            见 frontend/admin-web/src/components/ai-assistant/FloatingAssistant.tsx），
            而满宽表格的「操作」列正好落在它那个矩形里（命中测试实测：点「推荐」被浮球吃掉）。
            `pr-20`（= 80px ≥ 40px FAB 宽 + 16px 余量）把内容右边界推到 FAB 左侧之外。
            ⚠️ **`sm:pr-20` 不能省**：`sm:px-6` 在媒体查询里、**排在 `pr-*` 之后** ⇒ 宽屏下会把
            `pr-20` 覆盖回 24px（实测：只写 `pr-20` 时滚动容器 clientWidth 仍是 1100 = 未生效）。
            判据钉的是「**所有断点下**右侧安全区 ≥ FAB 宽度 + 16px」（见同页测试），别随手改小。 */}
        {/* 🔴 issue #10564（F23/F26 复核 P1-2）：主列必须**可收缩 + 是定位/裁切容器**。
            宽表（如订单列表）里绝对定位的 `.sr-only` 旁支会逃出 `orders-table-scroll` 的
            `overflow-x-auto`（它没有 position，不能做绝对定位后代的包含块）⇒ 把整页撑宽
            （实测 1440/390 的 documentElement.scrollWidth 超出视口）。`relative` 让主列成为
            这些后代的包含块、`overflow-x-clip` 横向裁掉旁溢（`overflow-y` 仍是 visible，
            纵向滚动不变；只裁不滚，不新建滚动容器）；表格仍在自己的容器内横向滚动。
            `min-w-0` 防止 flex 子项被宽内容的 min-content 撑大。 */}
        <main
          className={cn(
            // issue #10170：外壳内边距按「14 寸笔记本 + 浏览器 chrome ≈ 1440×700 可视区」收紧
            // （垂直 24→12、左侧 24→16；右侧 80px 是 FAB 安全区，不动）
            // ⇒ 第一步给所有页面多释出约 24px 高度，表单页再把默认态收进一屏。
            'relative min-w-0 overflow-x-clip flex-1 flex flex-col px-3 sm:px-4 pr-20 sm:pr-20 pt-3 pb-3',
            isFullHeightPage && 'min-h-0',
          )}
        >
          <div
            data-testid="page-card"
            className={cn(
              // 主列 flex 子项同样要 `min-w-0`（issue #10564）：宽表/长内容的 min-content 不得把卡片撑宽
              'min-w-0 flex-1 flex flex-col rounded-2xl border border-neutral-200/80 bg-white shadow-card',
              isFullHeightPage && 'min-h-0',
            )}
          >
            {/* 🔴 issue #6758：403 **只替换主内容区**，不再吞掉整个外壳。
                修前这里是 `if (permissionDenied) return <AccessDenied />`（早于 Sidebar 渲染）⇒
                缺 `dashboard:view` 的账号（客服岗位 / 员工个人权限没勾「经营看板」）登录后落
                `/dashboard` 时**整页只剩一张 403 卡片**：侧边栏、Header 全没了 ⇒ 该员工明明持
                `agent:session` / `knowledge:view` / `after_sales:view` / `customer:view`，
                **却没有任何导航出口**（只能手输 URL）。
                外壳留住 ⇒ 菜单照常渲染、照常按权限过滤，用户从侧边栏能走到自己有权限的功能。
                🔴 issue #6669 第 6 条：403 终态面 = `@/components/common/AccessDenied`
                （**纯展示、不吃权限码** —— 结构上就没有回显内部标识的入口）；权限码仍只在上面
                `ROUTE_PERMISSION_MAP` 的判定里用，**不上商家屏**。 */}
            {permissionDenied ? <AccessDenied /> : children}
          </div>
        </main>
      </div>

      {/* 菜单命令面板（⌘K，issue #5271） */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      {/* AI 助手悬浮组件 — 聊天相关页面不显示（已有完整对话界面） */}
      {!pathname.startsWith('/chat') && <FloatingAssistant />}

      {/* 首次登录功能使用引导（issue #8925）：登录成功后的首个业务页自动弹出；
          403 面不弹（用户当前连这一页都进不去）。关闭 / 不再提醒的语义与存储见
          `frontend/admin-web/src/lib/feature-guide.ts`。放在 FloatingAssistant 之后 ⇒ 弹窗盖在浮球之上。 */}
      <FeatureGuide enabled={!permissionDenied} />
    </div>
    </PrintFieldsProvider>
  )
}