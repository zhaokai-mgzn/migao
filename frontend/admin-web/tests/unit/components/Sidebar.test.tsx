// case_ids: HR-001, DF-007, UI-005, UI-011, UI-028, PR-038, PR-106, UI-067, KF-063, UI-205, UI-217
/**
 * 侧边栏（`Sidebar.tsx`）——**既有能力不许退化**的判据（issue #5271 按新 IA 重写期望文案）。
 *
 * ## 与 `SidebarRedesign.test.tsx` 的分工
 *
 * 本文件守**能力面**：27 项一项不少不减（逐项名 + href + `data-menu-key` 序列）、
 * 图标、`bg-primary-600` 高亮与互斥单高亮、权限过滤正负控、空组整组隐藏、
 * 折叠态不渲染组名。新交互面（默认展开态 / 路由联动 / 折叠态分组锚点 / 移动端抽屉 / ⌘K 入口）
 * 在 `tests/unit/components/SidebarRedesign.test.tsx`。
 *
 * 🔴 issue #7140 起：**8 组 20 项 + 1 个一级项**（最前席位「经营看板」
 * / 尾席位「商品管理」「生产设置」）+ 尾部独立项「通知中心」= **27 项**；
 * （issue #7369：新增「供应链」组，把入库单 / 供应商 / 采购单 从「仓储与物料」搬出 ⇒ 组数 5 → 6，
 *  组内项总数不变）
 * 「工作台」组整组撤销、「每日简报」菜单项删除（企业开关只驱动经营看板上的结论卡）。
 *
 * ## ⚠️ 重设计带来的一处**结构性**变化（不是判据放宽）
 *
 * 新 IA 下**分组默认只展开当前路由所在组** ⇒ 想断言「其它组的项在不在」就必须
 * **先展开该组**（`data-testid="sidebar-group-toggle-<key>"`）。因此下列用例里凡断言
 * 非当前组项的，都先调 `expandGroups(...)` / `expandAll()` —— 断言本身**一条没删、没放宽**
 * （有 `expect(links).toHaveLength(28)` 这类**更强**的新钉子作反向证明）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { gold } from '@/lib/brand-palette'

// Mock useAuthStore
const mockUseAuthStore = vi.fn()
vi.mock('@/store/auth', () => ({
  useAuthStore: (...args: any[]) => mockUseAuthStore(...args),
}))

// Mock next/link
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

// Mock next/navigation
const mockUsePathname = vi.fn()
vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}))

// Mock Logo component
vi.mock('@/components/ui/Logo', () => ({
  default: (props: any) => <span data-testid="logo" {...props} />,
}))

// 🔴 2026-10-17（issue #7087）：侧边栏**不再**拉企业简报配置（`briefingToggle` 随「每日简报」菜单项
// 一起撤掉；企业开关从此只驱动经营看板上的结论卡）。这里保留 `@/lib/api` 的替身并**计数** ——
// 「一次都没调用」本身就是新形态的判据（旧接线回潮 ⇒ 当场红），比直接删掉替身更有判别力。
const mockBriefingGetConfig = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { data: { enabled: true } } })))
// issue #9793：「待接待」角标的数据源（侧栏不在工作台页面时的兜底轮询）
const mockGetWaitingSessions = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({
  briefingApi: { getConfig: mockBriefingGetConfig },
  agentSessionApi: { getSessions: mockGetWaitingSessions },
}))

import Sidebar from '@/components/layout/Sidebar'
import { markWaitingSeen, publishWaiting } from '@/lib/kf-waiting-badge'
// #5877：一级项的插入位（席位常量 = 三源同批表达的同一件事）
// 2026-11-07：图标层级类级守卫从 `menu.ts` 现取全量名单（新增菜单项自动进面）
import {
  STANDALONE_TOP_AFTER_GROUP_KEY,
  menuGroups,
  standaloneHeadItems,
  standaloneTopItems,
  standaloneItems,
} from '@/config/menu'

/**
 * 类名「整词」判定（issue #8025）：`shrink-0` / `min-w-0` / `truncate` 必须**逐词**命中，
 * 不许被 `flex-shrink-0`、`min-w-[4.5em]` 这类同前缀串蒙过（同族坑见 `PageCard.test.ts` 的注释）。
 * 🔴 用法约定：**判据 + 负控成对出现** —— 同一节点摘掉该 token 后判据必须翻 `false`，
 * 否则那条 `expect(...).toBe(true)` 是恒真的空断言（`migao-acceptance`「不会红的断言=空断言」）。
 */
const classTokens = (el: Element): string[] => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
const hasToken = (el: Element, token: string): boolean => classTokens(el).includes(token)

/** 🔴 2026-10-29（issue #8086）新 IA：**8 组**（新增「基础资料」「质量」两组；「商品管理」由一级项降入组内） */
const GROUPS: { key: string; name: string; items: [string, string][] }[] = [
  {
    key: 'customer-service',
    name: '客户服务',
    // 2026-11-06（用户裁定）：在线接待 → 售后工单 → 知识库
    items: [
      ['human-sessions', '在线接待'],
      ['after-sales', '售后工单'],
      ['knowledge', '知识库'],
    ],
  },
  {
    // 订单/商品（2026-11-06 新组：旧「交易管理」+「基础资料」合并）
    key: 'orders-products',
    name: '订单/商品',
    items: [
      ['orders', '订单管理'],
      ['products', '商品管理'],
      ['price-books', '价格本'],
      ['customers', '客户列表'],
    ],
  },
  {
    key: 'production-center',
    name: '生产管理',
    // 2026-11-06：计件工资移出（→ 财务）⇒ 本组 2 项
    items: [
      ['production-board', '作业单'],
      ['production-pool', '批量派单'],
    ],
  },
  // 质量管理（#8086 拆出 / 2026-11-06 正名）
  {
    key: 'quality',
    name: '质量管理',
    items: [
      ['quality-inspections', '质检记录'],
      ['rework-orders', '返工单'],
    ],
  },
  {
    key: 'inventory-center',
    name: '仓储/物料',
    // 2026-11-06：入库单移入并排第一；组名正名
    items: [
      ['inbound-orders', '入库单'],
      ['stocktakes', '盘点单'],
      ['outbound-orders', '出库单'],
      ['shipments', '发货单'],
      ['stock-ledger', '库存明细'],
      ['production-remnants', '余料台账'],
      ['production-saving-board', '省料分析'],
    ],
  },
  // 财务（2026-11-06 新组）
  {
    key: 'finance-center',
    name: '财务',
    items: [
      ['finance', '财务对账'],
      ['production-piecework', '计件工资'],
    ],
  },
  {
    key: 'supply-chain',
    name: '供应链',
    // 2026-11-06：入库单移出、供应商移入 ⇒ 采购单 → 供应商
    items: [
      ['purchase-orders', '采购单'],
      ['suppliers', '供应商'],
    ],
  },
  {
    key: 'org-center',
    name: '组织管理',
    items: [['employees', '员工管理'], ['roles', '岗位权限'], ['audit-logs', '操作日志'], ['enterprise-profile', '企业资料']],
  },
]
/**
 * **最前席位**一级项（`standaloneHeadItems`，issue #7087）：`renderStandaloneBlock` 渲染在
 * **所有分组之前**、块 `data-testid="sidebar-standalone-head"`、**无星标**。
 */
const STANDALONE_HEAD_KEYS = ['dashboard']
const STANDALONE_HEAD_TESTID = 'sidebar-standalone-head'
/**
 * 一级项（**不占组**）：#5778 起「商品管理」不再占一个单成员组；
 * #6573（2026-10-08 用户裁定方案 C）起**并列第二个**一级项；**#6580 起该席位改为「生产设置」**
 *（原「参数总览」随本页并入而撤掉，`/settings`，由组织管理组的组内项升为一级项）。
 * **用户 2026-10-06 裁定**起二者都渲染在 `STANDALONE_TOP_AFTER_GROUP_KEY`（现取**最后一个组**）之后
 * ⇒ 排在**所有分组之后**、尾部独立项之前（顺序 = 数组顺序：products → settings）。
 */
const STANDALONE_TOP_KEYS = ['settings']
/** 一级项的插入位（本表独立写死，不从实现反推） */
const TOP_SLOT_KEY = 'supply-chain'
const GROUP_KEYS = GROUPS.map((g) => g.key)
/**
 * 展开全部组后应渲染的 **27 项**（**最前席位 → 全部分组 → 尾席位 → 尾部独立项**，== `flattenMenu` 顺序）。
 * 🔴 🔊 2026-10-17（issue #7087）：`STANDALONE_HEAD_KEYS`（「经营看板」）在**最前**；
 * 尾席位一级项仍落在**末尾附近**（`TOP_SLOT_KEY` = 最后一个组 ⇒ 通知中心之前）。
 */
// 🔴 2026-11-06：尾席位插在 `TOP_SLOT_KEY`（供应链）**之后**、其余分组之前 ——
// 所以序列不能写成「全部组 → 尾席位」。
const SLOT_INDEX = GROUPS.findIndex((g) => g.key === TOP_SLOT_KEY)
const ALL_MENU_KEYS = [
  ...STANDALONE_HEAD_KEYS,
  ...GROUPS.slice(0, SLOT_INDEX + 1).flatMap((g) => g.items.map(([k]) => k)),
  ...STANDALONE_TOP_KEYS,
  ...GROUPS.slice(SLOT_INDEX + 1).flatMap((g) => g.items.map(([k]) => k)),
  'notifications',
]

const groupButton = (key: string) => screen.getByTestId(`sidebar-group-toggle-${key}`)
/** 展开指定组（幂等：已展开则不点）—— 新 IA 默认只展开当前路由所在组 */
function expandGroups(...keys: string[]) {
  for (const key of keys) {
    const btn = groupButton(key)
    if (btn.getAttribute('aria-expanded') === 'false') fireEvent.click(btn)
  }
}
const expandAll = () => expandGroups(...GROUP_KEYS)
const menuKeys = () =>
  Array.from(document.querySelectorAll('[data-menu-key]')).map((el) => el.getAttribute('data-menu-key'))
const activeKeys = () =>
  Array.from(document.querySelectorAll('nav a'))
    .filter((a) => a.className.includes('bg-primary-600'))
    .map((a) => a.getAttribute('data-menu-key'))
const linkFor = (name: string) => screen.getByText(name).closest('a')!

describe('Sidebar', () => {
  const user = userEvent.setup()
  const mockOnToggle = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockUsePathname.mockReturnValue('/dashboard')
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: ['admin'] },
    })
    // 默认没有待接待（既有用例不受角标影响；角标本身见文件末尾的 KF-063 用例）
    mockGetWaitingSessions.mockResolvedValue({ data: { success: true, data: { items: [], total: 0 } } })
  })

  // ── 基础结构 ──

  it('should render the sidebar with logo', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.getByTestId('logo')).toBeInTheDocument()
  })

  // issue #7476（用户 2026-10-22 裁定）：左上角那一格的语义位是**租户身份**，品牌与企业名并列会被
  // 读成「两个主体并列」（商家上传自家 Logo 后尤甚）⇒ 顶部只留企业身份，平台品牌沉到底部署名。
  it('左上角只留企业身份，平台品牌沉到侧边栏底部署名（issue #7476）', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], permissions: ['*'], tenantName: '测试企业' },
    })
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 顶部主位：逐字只有企业名（品牌不再作为第二行与企业名并列）
    expect(screen.getByText('测试企业').parentElement?.textContent).toBe('测试企业')
    // 底部署名：逐字「生意管家」，且整栏只出现这一次
    expect(screen.getByTestId('sidebar-brand-name').textContent).toBe('生意管家')
    expect(screen.getAllByText('生意管家')).toHaveLength(1)
  })

  it('企业名缺失时品牌占主位，且全栏只出现一次（issue #7476）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.getAllByText('生意管家')).toHaveLength(1)
    // 主位已经是品牌名 ⇒ 底部不再重复署名
    expect(screen.queryByTestId('sidebar-brand')).toBeNull()
  })

  // issue #7480（用户 2026-10-22：「这样放置设计的太丑陋了，让我们品牌高大上一点」）：
  // 品牌不是一行孤零零的灰字 —— 它和折叠控制同处**页脚一行**，且带品牌图形。
  it('品牌署名与折叠控制同处页脚一行（issue #7480）', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], permissions: ['*'], tenantName: '测试企业' },
    })
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const footer = screen.getByTestId('sidebar-footer')
    const brand = screen.getByTestId('sidebar-brand')
    const collapse = within(footer).getByTitle('收起侧边栏')
    // 同一行：署名与折叠按钮同父、互为相邻兄弟（退回「两行各居一侧」即红）
    expect(brand.parentElement).toBe(collapse.parentElement)
    expect(brand.nextElementSibling).toBe(collapse)
    // 品牌图形在位**且取品牌金**（删掉星标 / 改色都会红 —— 不写成「非空」那种空断言）
    expect(brand.querySelector('svg path')?.getAttribute('fill')).toBe(gold[400])
    expect(within(brand).getByTestId('sidebar-brand-name').textContent).toBe('生意管家')
    // issue #7487：MIGAO 已移除（生意管家 = 米高，同一个名字不说两遍）
    expect(within(footer).queryByText('MIGAO')).toBeNull()
    // issue #7491：公司法定名**撤出侧边栏**（侧边栏是租户的地盘，不挂供应商名）——
    // 它改到顶栏用户菜单「关于生意管家」按需查看；这里出现即红。
    expect(screen.queryByTestId('sidebar-company')).toBeNull()
    expect(screen.queryByText('杭州词元通达科技有限公司')).toBeNull()
  })

  // issue #8025（2026-10-28 真栈截图实证）：页脚左下角只剩「N 星台」——「生意管家」被右侧「‹ 收起」压住/裁掉。
  // 机制 = 同一 flex 行里**两边都可压缩**：品牌块没有 `min-w-0`（flex 项 min-width:auto ⇒ 缩不下来）、
  // 名称没有截断（只能被挤/被遮），收起按钮没有 `shrink-0`（跟着一起被挤）⇒ 窄侧栏里互相压。
  // ⚠️ jsdom 量不了真实重叠（`getBoundingClientRect` 恒 0）⇒ 本用例钉的是**让重叠不可能发生的那两类类名**；
  // 「真机上还压不压」由集成侧截图复核（issue #8025 的边界节）。
  it('🔴 #8025：页脚品牌可收缩且单行截断、收起按钮不可压缩（不再被按钮压住）', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], permissions: ['*'], tenantName: '测试企业' },
    })
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const footer = screen.getByTestId('sidebar-footer')
    const brand = screen.getByTestId('sidebar-brand')
    const name = within(brand).getByTestId('sidebar-brand-name')
    const collapse = within(footer).getByTitle('收起侧边栏')

    // ① 名称节点单行截断（`truncate` = overflow-hidden + text-overflow-ellipsis + whitespace-nowrap）
    expect(hasToken(name, 'truncate')).toBe(true)
    // ① 的机制前提：品牌块**自己**可收缩 —— 否则 flex 项的 `min-width: auto` 让截断永不生效
    //    （「祖先里随便哪个有 min-w-0」不算，必须是这一块）
    expect(hasToken(brand, 'min-w-0')).toBe(true)
    // ② 收起按钮不可压缩：永不被品牌挤扁，始终完整可点
    expect(hasToken(collapse, 'shrink-0')).toBe(true)

    // ③ 负控（量具自证）：把同一节点的 token 摘掉后判据必须翻 `false` —— 证明 ①② 不是恒真的空断言。
    //    （**真红证**另跑：实现里删掉 `shrink-0` / `min-w-0` / `truncate` 后本用例整条红，PR body 记读数。）
    const withoutToken = (el: Element, token: string) => {
      const clone = el.cloneNode(false) as HTMLElement
      clone.className = classTokens(el).filter((t) => t !== token).join(' ')
      return clone
    }
    expect(hasToken(withoutToken(collapse, 'shrink-0'), 'shrink-0')).toBe(false)
    expect(hasToken(withoutToken(brand, 'min-w-0'), 'min-w-0')).toBe(false)
    expect(hasToken(withoutToken(name, 'truncate'), 'truncate')).toBe(false)

    // ④ 负控（本次不动的东西）：文案与折叠入口逐字不变（版式修复不许顺手改文案/删按钮文字）
    expect(collapse.textContent).toContain('收起')
    expect(name.textContent).toBe('生意管家')
  })

  it('折叠态不渲染品牌文本（issue #7476）', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], permissions: ['*'], tenantName: '测试企业' },
    })
    render(<Sidebar collapsed={true} onToggle={mockOnToggle} />)
    expect(screen.queryByTestId('sidebar-brand')).toBeNull()
    expect(screen.queryByTestId('sidebar-company')).toBeNull()
    expect(screen.queryByText('生意管家')).toBeNull()
  })

  it('未设置企业 Logo 时回退生意管家默认 Logo', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], permissions: ['*'], tenantName: '测试企业' },
    })
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.getByTestId('logo')).toBeInTheDocument()
    expect(screen.queryByAltText('企业 Logo')).not.toBeInTheDocument()
  })

  it('已设置企业 Logo 时展示 img，加载失败后回退默认 Logo', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], permissions: ['*'], tenantLogo: 'https://oss.example.com/logo.png' },
    })
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const img = screen.getByAltText('企业 Logo')
    expect(img).toHaveAttribute('src', 'https://oss.example.com/logo.png')
    expect(screen.queryByTestId('logo')).not.toBeInTheDocument()

    // Logo URL 失效 → 回退默认 Logo，避免空白
    fireEvent.error(img)
    expect(screen.getByTestId('logo')).toBeInTheDocument()
    expect(screen.queryByAltText('企业 Logo')).not.toBeInTheDocument()
  })

  it('should render all menu items（issue #7140 + #7369 新 IA：8 组 + 1 个一级项 + 独立项 = 27 项）', async () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 🔴 分组标题 = **8 组**（2026-11-06 用户裁定的八大组：客户服务 / 订单/商品 / 生产管理 /
    // 质量管理 / 仓储/物料 / 财务 / 供应链 / 组织管理）
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('订单/商品')).toBeInTheDocument()
    expect(screen.getByText('生产管理')).toBeInTheDocument()
    expect(screen.getByText('质量管理')).toBeInTheDocument()
    expect(screen.getByText('仓储/物料')).toBeInTheDocument()
    expect(screen.getByText('财务')).toBeInTheDocument()
    expect(screen.getByText('供应链')).toBeInTheDocument()
    expect(screen.getByText('组织管理')).toBeInTheDocument()
    // 旧组名（2026-11-06 合并/正名前）不得残留
    expect(screen.queryByText('交易管理')).not.toBeInTheDocument()
    expect(screen.queryByText('基础资料')).not.toBeInTheDocument()
    expect(screen.queryByText('仓储与物料')).not.toBeInTheDocument()
    expect(screen.queryByText('质量')).not.toBeInTheDocument()
    // 🔴 旧组名不再出现：「工作台」组（2026-10-17 issue #7087 整组撤销）、#5778 起「商品与加工项」撤销、
    // 「智能客服」改判为「客户服务」，且「商品管理」不再是**组名**（它是一级项，不渲染组标题）。
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
    expect(screen.queryByText('商品与加工项')).not.toBeInTheDocument()
    expect(screen.queryByText('智能客服')).not.toBeInTheDocument()
    expect(screen.queryByText('订单管理')).not.toBeInTheDocument()
    expect(screen.queryByText('客户管理')).not.toBeInTheDocument()

    // 非当前组（/dashboard 属**最前席位**、不入任何组 ⇒ 默认**全部组收起**）的项必须先展开该组才可见
    expandAll()
    // 子菜单项：27 项**一项不少不减**
    expect(menuKeys()).toEqual(ALL_MENU_KEYS)
    for (const [, name] of GROUPS.flatMap((g) => g.items)) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
    // UI-005/UI-011: **客户服务**分组下 在线接待 + 知识库（#3094 生意管家·在线对话 菜单入口已移除，对话经右下角 FAB）；#2969 知识库并入本组；#3081 AI 客服配置已合并进企业基础信息
    // #5778：客户列表 / 售后工单也并入本组
    expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
    // 🔴「每日简报」菜单项**已删除**（issue #7087：结论本来就在经营看板上，企业开关只驱动那张卡）
    expect(screen.queryByText('每日简报')).not.toBeInTheDocument()
    // 最前席位一级项「经营报表」在（不是「跟着旧组一起消失」）
    expect(screen.getByText('经营报表')).toBeInTheDocument()
    // #1403: 商品分类管理已移出侧边栏，入口内嵌到新增商品页
    expect(screen.queryByText('商品分类管理')).not.toBeInTheDocument()
    // 旧菜单名（#4490 的合并名，用码点构造以免在源码里再写出它）不再出现在侧边栏（issue #4542 改名）
    expect(screen.queryByText('\u52a0\u5de5\u9879\u4e0e\u52a0\u5de5\u8d39')).not.toBeInTheDocument()
    // UI-005: 「机器人设置」已更名为「AI 客服配置」，不再出现旧名
    expect(screen.queryByText('机器人设置')).not.toBeInTheDocument()
    // #2969: 「角色权限」已改名「岗位权限」，旧名不再出现
    expect(screen.queryByText('角色权限')).not.toBeInTheDocument()
  })

  it('27 项一项不少不减：`data-menu-key` 序列逐值 == 新 IA（最前席位 → 全部分组 → 尾席位 → 独立项）', async () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 🔴 /dashboard 属**最前席位**（不入任何组）⇒ 冷加载时 6 个组**全部收起**（新形态的直接读数）
    await waitFor(() => expect(screen.getByTestId(STANDALONE_HEAD_TESTID)).toBeInTheDocument())
    expect(
      Object.fromEntries(GROUP_KEYS.map((k) => [k, groupButton(k).getAttribute('aria-expanded')])),
    ).toEqual(Object.fromEntries(GROUP_KEYS.map((k) => [k, 'false'])))
    expandAll()
    // 🔴 2026-10-17（issue #7087）：最前席位「经营看板」在**第 1 位**；
    // 尾席位一级项（商品管理 / 生产设置）仍排在**所有分组之后**、通知中心之前。
    expect(menuKeys()).toEqual([
      'dashboard',
      // 客户服务（2026-11-06）：在线接待 → 售后工单 → 知识库
      'human-sessions', 'after-sales', 'knowledge',
      // 订单/商品（2026-11-06）：订单管理 / 商品管理 / 价格本 / 客户列表
      'orders', 'products', 'price-books', 'customers',
      'production-board', 'production-pool',
      'quality-inspections', 'rework-orders',
      // 仓储/物料（2026-11-06）：单据（进 → 盘 → 出 → 发）→ 账 → 台账 → 分析
      'inbound-orders', 'stocktakes', 'outbound-orders', 'shipments', 'stock-ledger',
      'production-remnants', 'production-saving-board',
      // 财务（2026-11-06 新组）
      'finance', 'production-piecework',
      // 供应链（2026-11-06）：采购单 → 供应商
      'purchase-orders', 'suppliers',
      // 尾席位「生产设置」（2026-11-06：插在供应链之后、组织管理之前）
      'settings',
      'employees', 'roles', 'audit-logs', 'enterprise-profile',
      'notifications',
    ])
    expect(menuKeys()).toHaveLength(29)
  })

  // ── 🔴 issue #7087 新形态（会红的那几条）────────────────────────────────────────

  it('🔴 最前席位「经营报表」渲染在**所有分组之前**，且**不渲染星标**（#7087 + #8852）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const head = screen.getByTestId(STANDALONE_HEAD_TESTID)
    // ① issue #8852：原两页合并 ⇒ 最前席位只剩「经营报表」一项
    expect(within(head).getByText('经营报表')).toBeInTheDocument()
        const links = head.querySelectorAll('[data-menu-key]')
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('data-menu-key')).toBe('dashboard')

    // ② 位置判据：它在**任何** `[data-group-key]` 之前（DOM 顺序，不是「渲染了就算」）
    const follows = (a: Element, b: Element) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    const firstGroup = document.querySelector('[data-group-key]')!
    expect(firstGroup).toBeTruthy()
    expect(follows(head, firstGroup)).toBe(true)
    // 判别力：旧形态（一级项块在分组之后）会让这两条红
    expect(follows(firstGroup, head)).toBe(false)
    // ③ 它在**尾席位**一级项之前（两个席位不是同一处）
    // 尾席位只剩「生产设置」（商品管理已在「订单/商品」组内）
    expect(follows(head, linkFor('生产设置'))).toBe(true)

    // ④ **无星标**：一级项不可收藏（否则「常用」里会出现第二条一模一样的入口）
    expect(within(head).queryByTestId('sidebar-pin-dashboard')).toBeNull()
    expect(screen.queryByTestId('sidebar-pin-dashboard')).toBeNull()
    // 对照（不是「星标整体被删」）：组内项照旧有星标
    expandGroups('orders-products')
    expect(screen.getByTestId('sidebar-pin-orders')).toBeInTheDocument()
  })

  it('🔴 侧边栏取不到「工作台」与「每日简报」；分组数 = 8（issue #8086）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 分组数 = **6**（`data-group-key`；未钉任何项 ⇒ 「常用」合成组不渲染）
    expect(document.querySelectorAll('[data-group-key]')).toHaveLength(8)
    expect(GROUP_KEYS).toHaveLength(8)
    // 组名「工作台」与菜单项「每日简报」都不在。`queryByText` 是**精确**文本匹配
    // （整段文本相等），因此不会误命中含「工作台」三字的其它文案（如别处的「客服工作台」）。
    expect(screen.queryByText('工作台')).toBeNull()
    expect(screen.queryByText('每日简报')).toBeNull()
    // 双路径再判一次：文案若被拆成多个节点，文本匹配会失灵 ⇒ 用 `data-menu-key` 兜底
    expect(document.querySelector('[data-menu-key="briefing"]')).toBeNull()
    // 反恒真：同一把尺子对**存在**的项会命中（否则上面两条可能是「整块没渲染」的假绿）
    expect(document.querySelector('[data-menu-key="dashboard"]')).toBeTruthy()
    expect(document.querySelector('[data-menu-key="notifications"]')).toBeTruthy()
  })

  it('🔴 侧边栏**不再**拉企业简报配置（issue #7087：旧接线回潮 ⇒ 当场红）', async () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    await waitFor(() => expect(screen.getByText('经营报表')).toBeInTheDocument())
    // 旧形态：挂载时调一次 `briefingApi.getConfig()`，用返回值决定「每日简报」是否渲染。
    // 菜单项与菜单级开关机制一起撤掉后，这次请求必须**消失**（企业开关只驱动经营看板上的 BriefingCard）。
    expect(mockBriefingGetConfig).not.toHaveBeenCalled()
  })

  it('should render navigation links with correct paths', async () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expandAll()
    expect(linkFor('经营报表')).toHaveAttribute('href', '/dashboard')
    expect(linkFor('商品管理')).toHaveAttribute('href', '/products')
    // #6580：第二个一级项「生产设置」→ /settings（「加工项管理」「工艺配置」已不是菜单项）
    expect(linkFor('生产设置')).toHaveAttribute('href', '/settings')
    expect(linkFor('订单管理')).toHaveAttribute('href', '/orders')
    expect(linkFor('售后工单')).toHaveAttribute('href', '/after-sales')
    expect(linkFor('客户列表')).toHaveAttribute('href', '/customers')
    expect(linkFor('财务对账')).toHaveAttribute('href', '/finance')
    expect(linkFor('作业单')).toHaveAttribute('href', '/production')
    expect(linkFor('批量派单')).toHaveAttribute('href', '/production/pool')
    expect(linkFor('计件工资')).toHaveAttribute('href', '/production/piecework')
    // issue #5271：面料进出与消耗移入「仓储与物料」（原生产管理组）；
    // issue #7369：单据三项（入库单 / 供应商 / 采购单）再拆到新组「供应链」，余料/省料仍留仓储组
    expect(linkFor('入库单')).toHaveAttribute('href', '/inbound-orders')
    expect(linkFor('余料台账')).toHaveAttribute('href', '/production/remnants')
    expect(linkFor('省料分析')).toHaveAttribute('href', '/production/saving-board')
    expect(linkFor('员工管理')).toHaveAttribute('href', '/employees')
    expect(linkFor('岗位权限')).toHaveAttribute('href', '/roles')
    // #3094: 生意管家 · 在线对话 菜单入口已移除（侧边栏不再渲染 /chat 链接）
    expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
    expect(linkFor('在线接待')).toHaveAttribute('href', '/agent-workspace/human-sessions')
    expect(linkFor('知识库')).toHaveAttribute('href', '/knowledge')
    expect(linkFor('通知中心')).toHaveAttribute('href', '/notifications')
  })

  // ── 折叠状态 ──

  it('should hide text labels when collapsed', () => {
    render(<Sidebar collapsed={true} onToggle={mockOnToggle} />)
    for (const g of GROUPS) {
      expect(screen.queryByText(g.name)).not.toBeInTheDocument()
    }
    expect(screen.queryByText('生意管家')).not.toBeInTheDocument()
    // 菜单名文本同样不渲染（此态下只有图标）
    expect(screen.queryByText('商品列表')).not.toBeInTheDocument()
    expect(screen.queryByText('经营报表')).not.toBeInTheDocument()
  })

  it('should show expand button when collapsed', () => {
    render(<Sidebar collapsed={true} onToggle={mockOnToggle} />)
    expect(screen.getByTitle('展开侧边栏')).toBeInTheDocument()
  })

  it('should show collapse button when expanded', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.getByText('收起')).toBeInTheDocument()
  })

  it('should call onToggle when collapse button is clicked', async () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    await user.click(screen.getByText('收起'))
    expect(mockOnToggle).toHaveBeenCalledTimes(1)
  })

  // ── 高亮激活 ──

  function getActiveClass(el: HTMLElement) {
    return el.className
  }

  it('should highlight active menu item for /dashboard', () => {
    mockUsePathname.mockReturnValue('/dashboard')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const link = linkFor('经营报表')
    expect(getActiveClass(link)).toContain('bg-primary-600')
  })

  it('should highlight active menu item for /products', () => {
    mockUsePathname.mockReturnValue('/products')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 商品管理在「订单/商品」组内 ⇒ 先展开该组
    expandGroups('orders-products')
    const link = linkFor('商品管理')
    expect(getActiveClass(link)).toContain('bg-primary-600')
  })

  it('should not highlight inactive menu items', () => {
    mockUsePathname.mockReturnValue('/dashboard')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 非当前组默认收起 ⇒ 先展开「订单/商品」（客户列表已移入）再断言它**不高亮**
    expandGroups('orders-products')
    const link = linkFor('客户列表')
    expect(getActiveClass(link)).not.toContain('bg-primary-600')
  })

  it('should highlight nested route for /products/123', () => {
    mockUsePathname.mockReturnValue('/products/123')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const link = linkFor('商品管理')
    expect(getActiveClass(link)).toContain('bg-primary-600')
  })

  it('should highlight for root path as dashboard', () => {
    mockUsePathname.mockReturnValue('/')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const link = linkFor('经营报表')
    expect(getActiveClass(link)).toContain('bg-primary-600')
  })

  // ── 前缀嵌套路由互斥单高亮（#3094 生意管家菜单已移除：/chat 无侧边栏入口，在线接待不重复高亮）──

  it('/chat 时无侧边栏菜单高亮（生意管家入口已移除，对话经右下角 FAB）', () => {
    mockUsePathname.mockReturnValue('/chat')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
    // /chat 不属于任何菜单项 ⇒ 无组可展开；展开智能客服后「在线接待」仍在 DOM 且不得高亮
    expandGroups('customer-service')
    const humanLink = linkFor('在线接待')
    expect(getActiveClass(humanLink)).not.toContain('bg-primary-600')
  })

  it('/chat 时侧边栏无高亮菜单项（#3094 生意管家入口已移除）', async () => {
    mockUsePathname.mockReturnValue('/chat')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // /chat 不属于任何菜单项 ⇒ **全部组默认收起**（这本身就是「无高亮」的一种形态）；
    // 展开全部组后再断言「27 项都在 DOM 里，仍然一个都不高亮」
    expandAll()
    await waitFor(() => expect(document.querySelectorAll('nav a')).toHaveLength(29))
    expect(activeKeys()).toEqual([])
  })

  it('/orders/new 时「订单管理」高亮（嵌套路由前缀匹配回归保护）', () => {
    mockUsePathname.mockReturnValue('/orders/new')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 2026-11-06：「订单/商品」组的同组对照项换成「商品管理」
    //（财务对账已移入「财务」组）—— 断言**强度一条没减**（仍是「前缀命中只高亮订单管理」）。
    expandGroups('orders-products')
    const ordersLink = linkFor('订单管理')
    const productsLink = linkFor('商品管理')
    expect(getActiveClass(ordersLink)).toContain('bg-primary-600')
    expect(getActiveClass(productsLink)).not.toContain('bg-primary-600')
  })

  it('前缀同时命中（/production/pool ↔ /production）时**只有一项**高亮 —— 最长前缀胜出', () => {
    mockUsePathname.mockReturnValue('/production/pool')
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(activeKeys()).toEqual(['production-pool'])
    expect(getActiveClass(linkFor('批量派单'))).toContain('bg-primary-600')
    expect(getActiveClass(linkFor('作业单'))).not.toContain('bg-primary-600')
  })

  // ── 分组折叠/展开 ──

  it('should toggle group expansion when clicking group header', async () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // /dashboard ⇒ 「组织管理」默认**收起**（新交互 ①），故先点开、再点收。
    // ⚠️ #5778：原锚点「商品与加工项」组已撤销（商品列表升为一级项 ⇒ 不再有单成员组），
    // 本用例改用「组织管理」（3 项、非当前路由所在组）—— 断言的**强度一条没减**。
    expect(screen.queryByText('员工管理')).not.toBeInTheDocument()
    expect(groupButton('org-center').getAttribute('aria-expanded')).toBe('false')

    await user.click(screen.getByText('组织管理'))
    expect(screen.getByText('员工管理')).toBeInTheDocument()
    expect(groupButton('org-center').getAttribute('aria-expanded')).toBe('true')

    await user.click(screen.getByText('组织管理'))
    expect(screen.queryByText('员工管理')).not.toBeInTheDocument()
    expect(groupButton('org-center').getAttribute('aria-expanded')).toBe('false')
  })

  // ── 独立菜单项 ──

  it('should render standalone items exactly once each', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 2026-11-06：「订单/商品」是**唯一的**合并组（旧「交易管理」+「基础资料」两组）
    expect(screen.getAllByText('订单/商品').length).toBe(1)
    // 商品管理在「订单/商品」组内（展开后恰一次）
    expandGroups('orders-products')
    expect(screen.getAllByText('商品管理').length).toBe(1)
    // #3081: AI 客服配置已移除（合并进企业基础信息），不再渲染
    expect(screen.queryByText('AI 客服配置')).not.toBeInTheDocument()
    // #2969: 岗位权限归入组织管理组（唯一）—— 该组默认收起，先展开；通知中心仍为独立菜单（唯一）
    expandGroups('org-center')
    expect(screen.getAllByText('岗位权限').length).toBe(1)
    expect(screen.getAllByText('通知中心').length).toBe(1)
  })

  // ── UI-005: 智能客服大类分组与图标 ──

  it('（2026-11-06 用户裁定）**尾席位**一级项「生产设置」插在**供应链之后、组织管理之前**、「通知中心」之前（DOM 顺序）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const follows = (a: HTMLElement, b: HTMLElement) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    const settingsItem = linkFor('生产设置')
    const customerService = screen.getByText('客户服务')
    const supplyChain = screen.getByText('供应链')
    const org = screen.getByText('组织管理')
    const notifications = screen.getByText('通知中心')
    const supplyHeader = supplyChain.closest('[data-group-key]') as HTMLElement
    const orgHeader = org.closest('[data-group-key]') as HTMLElement
    // 🔴 位置 = **供应链之后、组织管理之前**（用户 2026-11-06 逐字：十 生产设置 / 十一 组织管理）
    expect(follows(customerService, settingsItem)).toBe(true)
    expect(follows(supplyHeader, settingsItem)).toBe(true)
    expect(follows(settingsItem, orgHeader)).toBe(true)
    expect(follows(settingsItem, notifications)).toBe(true)
    // 组顺序不受影响（判别力：这条与「一级项的位置」是两件事）
    expect(follows(customerService, supplyChain)).toBe(true)
    // 判别力：旧口径（一级项沉到所有分组之后）在这条上会给出 true ⇒ 现在就红
    expect(follows(org, settingsItem)).toBe(false)
    // 席位常量与渲染位必须同源（改常量而不改判据 = 无声漂移）
    expect(STANDALONE_TOP_AFTER_GROUP_KEY).toBe(TOP_SLOT_KEY)
  })

  it('（2026-10-28 层次 + 2026-11-07 图标）组标题/一级项 14px + 名称前 18px 图标；叶子项 14px 更轻更暗、展开态**无图标**、折叠态保留 16px 图标', () => {
    const { rerender } = render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // ① 组标题（一级菜单的分组形态）：2026-10-28 起 14px/600 亮色（修前 `text-xs` 12px）；
    //    2026-11-07 用户裁定「一级菜单前面都加上图标」⇒ 名称**前**挂 18px 组图标（与直达一级项同规格）。
    const header = groupButton('customer-service')
    const groupLabel = within(header).getByText('客户服务')
    expect(groupLabel.className).toContain('text-sm')
    expect(groupLabel.className).toContain('font-semibold')
    expect(groupLabel.className).not.toContain('text-xs')
    const groupIcon = within(header).getByTestId('icon-message-square')
    expect(groupIcon.getAttribute('class')).toContain('h-[18px]')
    expect(groupIcon.getAttribute('class')).toContain('w-[18px]')
    // 位置判据（不是存在性）：图标在名称**之前**（DOM 顺序）
    expect(
      groupIcon.compareDocumentPosition(groupLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // ② 一级项（三个席位同一套）：14px/600 + 18px 图标 + 36px 行（比组标题更高）+ 右端**无** chevron
    const top = linkFor('生产设置')
    const topLabel = within(top).getByText('生产设置')
    expect(topLabel.className).toContain('text-sm')
    expect(topLabel.className).toContain('font-semibold')
    expect(top.className).toContain('h-9')
    expect(top.className).toContain('text-neutral-50')
    expect(top.className).toContain('hover:bg-white/5')
    const topIcon = within(top).getByTestId('icon-settings')
    expect(topIcon.getAttribute('class')).toContain('h-[18px]')
    expect(topIcon.getAttribute('class')).toContain('w-[18px]')
    // 那枚 chevron 留给「可展开的组」—— 直达项挂它是假示能
    expect(within(top).queryByTestId('icon-chevron-right')).toBeNull()
    // ③ 叶子项（二级菜单）：图标口径 = 展开态**不挂**领域图标；缩进口径 = 2026-11-07 用户追加裁定
    //    「二级菜单名称缩进太大，把二级菜单名称和一级菜单名称对齐」⇒ 名称左边界与一级菜单名称一致（38px）。
    expandGroups('customer-service')
    const leaf = linkFor('在线接待')
    expect(within(leaf).getByText('在线接待').className).toContain('text-sm')
    expect(leaf.className).toContain('h-8')
    expect(leaf.className).toContain('pl-[2.375rem]')
    expect(leaf.className).toContain('text-neutral-300')
    expect(leaf.className).not.toContain('font-semibold')
    expect(within(leaf).queryByTestId('icon-headphones')).toBeNull()
    // ④ 「通知中心」（尾部独立项）与两个席位**同一套视觉** —— 修前它是叶子规格（14px），
    //    另两个席位却是组头规格（12px）：同一层级两种字号就是「不协调」的来源
    const notifications = linkFor('通知中心')
    expect(notifications.className).toContain('h-9')
    expect(notifications.className).toContain('text-neutral-50')
    expect(within(notifications).getByText('通知中心').className).toContain('text-sm')
    // 但仍**可收藏**（#5877 的「一级项无星标」只约束最前 / 尾席位，不是星标整体被删）
    // 🔴 issue #8085：星标是链接的**兄弟**（`<a>` 内嵌 `<button>` 是无效 HTML）⇒ 用全局查询 + 反向断言
    const notificationsPin = screen.getByTestId('sidebar-pin-notifications')
    expect(notificationsPin).toBeInTheDocument()
    expect(notifications.contains(notificationsPin)).toBe(false)
    expect(notificationsPin.closest('a')).toBeNull()
    // ⑤ 分隔线与席位口径不变：尾席位块前有分隔线；最前席位紧接「常用」⇒ 无分隔线
    expect(screen.getByTestId('sidebar-standalone-top').className).toContain('border-t')
    expect(screen.getByTestId(STANDALONE_HEAD_TESTID).className).not.toContain('border-t')
    // 一级项（最前 / 尾席位）不可收藏 ⇒ 无星标
    expect(within(top).queryByTestId('sidebar-pin-products')).toBeNull()
    expect(screen.queryByTestId('sidebar-pin-settings')).toBeNull()
    // ⑥ 折叠态（`collapsed=true`）：二级菜单没有文字 ⇒ 图标是该行**唯一**可见标识，必须保留（16px）；
    //    一级菜单的图标同样在（组锚点 + 直达项）。**不是**「二级菜单图标整体删掉」。
    rerender(<Sidebar collapsed onToggle={mockOnToggle} />)
    const collapsedLeaf = document.querySelector('[data-menu-key="human-sessions"]') as HTMLElement
    const collapsedLeafIcon = within(collapsedLeaf).getByTestId('icon-headphones')
    expect(collapsedLeafIcon.getAttribute('class')).toContain('h-4')
    expect(collapsedLeafIcon.getAttribute('class')).toContain('w-4')
    expect(
      within(screen.getByTestId('sidebar-group-anchor-customer-service')).getByTestId('icon-message-square'),
    ).toBeInTheDocument()
  })

  it('（类级）侧边栏**所有**标签/条目标题都是 14px：只有计数徽标用 text-xs（防止某一级菜单再次单独变小）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expandAll()
    // ① 组标题（「常用」是 div 不是 button，用 data-testid 前缀取全量）：逐个 text-sm
    // 🔴 2026-11-07：组标题名称前多了一枚**图标 span**（一级菜单统一带图标）⇒ 不能再取 `> span:first-child`
    //    （那会取到图标），改取标签自己的 `span.flex-1`。
    const sectionLabels = Array.from(
      document.querySelectorAll('[data-testid^="sidebar-group-toggle-"] > span.flex-1'),
    )
    expect(sectionLabels.map((el) => el.textContent)).toEqual(GROUPS.map((g) => g.name))
    for (const el of sectionLabels) {
      expect(el.className, el.textContent ?? '').toContain('text-sm')
      expect(el.className, el.textContent ?? '').not.toContain('text-xs')
    }
    // ② 每个条目（组内项 / 三个席位的一级项）的标题 `span.flex-1`：逐个 text-sm
    const titles = ALL_MENU_KEYS.map((key) => {
      const a = document.querySelector(`nav a[data-menu-key="${key}"]`)
      // 真断言（不是「存在性」弱断言）：必须是**链接**本身，而不是任意同名元素（issue #8074 顺带收口）
      expect(a, key).toBeInstanceOf(HTMLAnchorElement)
      return a!.querySelector('span.flex-1') as HTMLElement | null
    })
    for (const el of titles) {
      expect(el).toBeInstanceOf(HTMLElement)
      expect(el!.className, el!.textContent ?? '').toContain('text-sm')
      // 修前的倒置形态 = 标题用 text-xs（12px，只该给计数徽标）
      expect(el!.className, el!.textContent ?? '').not.toContain('text-xs')
    }
  })

  it('（#5877）一级项无星标；组内项与尾部独立项**仍有**星标（对照：不是星标整体被删）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.queryByTestId('sidebar-pin-products')).toBeNull()
    // #6580：第二个一级项（「生产设置」，席位原属「参数总览」）同样是「板块入口」⇒ 也没有星标
    expect(screen.queryByTestId('sidebar-pin-settings')).toBeNull()
    expandGroups('orders-products')
    expect(screen.getByTestId('sidebar-pin-orders')).toBeInTheDocument()
    expect(screen.getByTestId('sidebar-pin-notifications')).toBeInTheDocument()
  })

  it('（#5877）折叠态：一级项按组锚点同款处理（图标居中、title = 菜单名、不渲染文字）', () => {
    render(<Sidebar collapsed={true} onToggle={mockOnToggle} />)
    const link = document.querySelector('[data-menu-key="products"]') as HTMLAnchorElement
    expect(link).toBeTruthy()
    expect(link.className).toContain('justify-center')
    expect(link.getAttribute('title')).toBe('商品管理')
    expect(screen.queryByText('商品管理')).not.toBeInTheDocument()
    expect(within(link).queryByTestId('sidebar-pin-products')).toBeNull()
  })

  it('（2026-11-06 起）「客户服务」组内顺序：在线接待 → 售后工单 → 知识库', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expandGroups('customer-service')
    const groupContainer = screen.getByText('客户服务').closest('[data-group-key]') as HTMLElement
    const links = groupContainer.querySelectorAll('a')
    expect(links.length).toBe(3)
    expect(links[0].textContent).toContain('在线接待')
    expect(links[1].textContent).toContain('售后工单')
    expect(links[2].textContent).toContain('知识库')
  })

  it('🔴「工作台」组**整组撤销**（issue #7087）：无此组锚点，「经营看板」改由**最前席位**承载', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // ① 组不存在：既不是可见组、也不是「空组」（不留组头、不留锚点）
    expect(document.querySelector('[data-group-key="workspace"]')).toBeNull()
    expect(screen.queryByText('工作台')).toBeNull()
    expect(document.querySelectorAll('[data-group-key]')).toHaveLength(8)
    // ② 原组内两项的去向：经营看板 → 最前席位块；每日简报 → 删除
    const head = screen.getByTestId(STANDALONE_HEAD_TESTID)
    expect(within(head).getByText('经营报表')).toBeInTheDocument()
    expect(document.querySelector('[data-menu-key="briefing"]')).toBeNull()
    // ③ 它在**所有分组之前**（不是「换个位置藏在某组里」）
    const follows = (a: Element, b: Element) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    expect(follows(head, document.querySelector('[data-group-key]')!)).toBe(true)
    // ④「在线接待」整体仍存在（#5778 起它就在「客户服务」分组里，与本轮无关）
    expandGroups('customer-service')
    expect(screen.getByText('在线接待')).toBeInTheDocument()
    expect(linkFor('在线接待')).toHaveAttribute('href', '/agent-workspace/human-sessions')
  })

  it('（2026-11-07）二级菜单展开态**不渲染**领域图标；同一渲染面里一级菜单图标仍逐一可见（经营报表 BarChart3 / 客户服务组 MessageSquare）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expandGroups('customer-service')
    const humanLink = linkFor('在线接待')
    // 用户 2026-11-07 逐字：「二级菜单前面的图标统一去掉」
    expect(within(humanLink).queryByTestId('icon-headphones')).toBeNull()
    expect(within(humanLink).queryByTestId('icon-bar-chart3')).toBeNull()
    // 负控：图标**不是整体从侧边栏消失** —— 一级项 / 组标题的图标仍在（否则本用例可被「删光图标」喂绿）
    expect(within(linkFor('经营报表')).getByTestId('icon-bar-chart3')).toBeInTheDocument()
    expect(within(groupButton('customer-service')).getByTestId('icon-message-square')).toBeInTheDocument()
  })

  it('（#5778 + 2026-11-07）「客户服务」组图标 = MessageSquare：展开态组标题与折叠态锚点取**同一个**组图标', () => {
    const { rerender } = render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 展开态：组标题名称**前**就是组图标（2026-11-07 起；此前只在折叠态锚点）
    const header = groupButton('customer-service')
    expect(within(header).getByTestId('icon-message-square')).toBeInTheDocument()
    // ⚠️ 组图标**不得**与组内任一项同图（判据 = 图标两两不同，issue #5582）——
    // 曾用 Headphones（与组内「在线接待」同图）⇒ 实测判红；改用空闲的 MessageSquare。
    expect(within(header).queryByTestId('icon-headphones')).toBeNull()
    // 折叠态：组名文本不渲染，组图标是分组锚点（#5271；断言强度不降）
    rerender(<Sidebar collapsed onToggle={mockOnToggle} />)
    const anchor = screen.getByTestId('sidebar-group-anchor-customer-service')
    expect(within(anchor).getByTestId('icon-message-square')).toBeInTheDocument()
    expect(within(anchor).queryByTestId('icon-headphones')).not.toBeInTheDocument()
  })

  it('（2026-11-07）**8 个分组标题全部**在名称前渲染各自组图标（一级菜单图标覆盖，非只「客户服务」）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    const expected: [string, string][] = [
      ['customer-service', 'message-square'],
      ['orders-products', 'shopping-cart'],
      ['production-center', 'factory'],
      ['quality', 'shield-alert'],
      ['inventory-center', 'boxes'],
      ['finance-center', 'calculator'],
      ['supply-chain', 'route'],
      ['org-center', 'building2'],
    ]
    // 面非空自证：8 组一个不少（少一个组 ⇒ 本条先红，而不是静默少判一组）
    expect(expected).toHaveLength(GROUPS.length)
    for (const [key, icon] of expected) {
      const header = groupButton(key)
      const iconEl = within(header).getByTestId(`icon-${icon}`)
      expect(iconEl, key).toBeInTheDocument()
      // 位置判据（不是存在性）：图标紧邻名称 span 之前（「名称前面」）
      const nameSpan = within(header).getByText(GROUPS.find((g) => g.key === key)!.name)
      expect(iconEl.nextElementSibling).toBe(nameSpan)
    }
  })

  it('（2026-11-07 类级）图标层级按 `menu.ts` **全量**校验：8 个组头 + 3 个直达一级项都有图标；24 个二级菜单展开态都无图标', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expandAll()
    /** lucide 组件名 → 测试桩 testid（`MessageSquare` → `message-square`；`Building2` → `building2`） */
    const kebab = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
    const hasIcon = (el: Element) => el.querySelector('[data-testid^="icon-"]') !== null

    // ① 一级菜单 · 分组标题（名单从 config/menu.ts 现取 ⇒ 新增组/换组图标自动进面）
    expect(menuGroups).toHaveLength(8)
    for (const g of menuGroups) {
      expect(within(groupButton(g.key)).getByTestId(`icon-${kebab(g.icon)}`), g.name).toBeInTheDocument()
    }
    // ② 一级菜单 · 直达项（三个席位共 3 项）：都有图标（具体图标映射由 menu-icons.test.ts 判）
    const direct = [...standaloneHeadItems, ...standaloneTopItems, ...standaloneItems]
    expect(direct).toHaveLength(3)
    for (const item of direct) {
      const link = document.querySelector(`[data-menu-key="${item.key}"]`) as HTMLElement
      expect(link, item.name).toBeInstanceOf(HTMLAnchorElement)
      expect(hasIcon(link), `${item.name}（一级项）必须有图标`).toBe(true)
    }
    // ③ 二级菜单（组内项）：展开态**一个图标都不许有**（用户 2026-11-07「统一去掉」）
    const leaves = menuGroups.flatMap((g) => g.children)
    expect(leaves).toHaveLength(26)
    for (const item of leaves) {
      const link = document.querySelector(`[data-menu-key="${item.key}"]`) as HTMLElement
      expect(link, item.name).toBeInstanceOf(HTMLAnchorElement)
      expect(hasIcon(link), `${item.name}（二级菜单）展开态不得有名称前图标`).toBe(false)
    }
    // 负控（防「全没图标也叫绿」）：同一取法在一级项上为 true —— 上面的 false 不是恒真
    expect(hasIcon(document.querySelector(`[data-menu-key="${direct[0].key}"]`)!)).toBe(true)
    expect(hasIcon(document.querySelector(`[data-menu-key="${leaves[0].key}"]`)!)).toBe(false)
    // 位置：组图标在名称之前
    const header = groupButton(menuGroups[0].key)
    const icon = within(header).getByTestId(`icon-${kebab(menuGroups[0].icon)}`)
    const label = within(header).getByText(menuGroups[0].name)
    expect(icon.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('（2026-11-07 后续）二级菜单名称与一级菜单名称**同一左边界**：一级 = px-2.5 + 18px 图标 + gap-2.5（38px）；二级 = pl-[2.375rem]（38px）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expandAll()
    // 一级菜单名称的左边距构成（判据钉的是**契约**，不是从实现抄一个数字）：
    // `px-2.5` 10px + `w-[18px]` 18px + `gap-2.5` 10px = 38px
    const header = groupButton('customer-service')
    expect(hasToken(header, 'px-2.5')).toBe(true)
    expect(hasToken(header, 'gap-2.5')).toBe(true)
    const groupIcon = within(header).getByTestId('icon-message-square')
    expect(hasToken(groupIcon, 'w-[18px]')).toBe(true)
    // 二级菜单名称：同一左边界（`pl-[2.375rem]` = 38px）
    const leaf = linkFor('在线接待')
    expect(hasToken(leaf, 'pl-[2.375rem]')).toBe(true)
    // 负控：旧口径 `pl-14`（56px）在同一量具下必须为 false（证明本断言不是恒真）
    expect(hasToken(leaf, 'pl-14')).toBe(false)
    // 只改左内距：行高 / 字号口径不变
    expect(hasToken(leaf, 'h-8')).toBe(true)
  })

  it('「生意管家·在线对话」菜单入口已移除（#3094：智能体对话经右下角浮动按钮进入）', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
  })

  // ── 权限过滤 ──

  describe('Permission-based menu filtering', () => {
    it('should show all menu items for admin user with * permission', async () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: ['admin'] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // /dashboard 属最前席位（不入组）⇒ 没有组会自动展开 ⇒ 等最前席位块落地
      await waitFor(() => expect(screen.getByTestId(STANDALONE_HEAD_TESTID)).toBeInTheDocument())
      // 六大组头（「工作台」组已撤销；含 #5271 的「仓储与物料」与 #7369 新增的「供应链」）
      for (const g of GROUPS) {
        expect(screen.getByText(g.name)).toBeInTheDocument()
      }
      expect(screen.queryByText('工作台')).not.toBeInTheDocument()
      expandAll()
      for (const [, name] of GROUPS.flatMap((g) => g.items)) {
        expect(screen.getByText(name)).toBeInTheDocument()
      }
      // #1403: 商品分类管理已移出侧边栏
      expect(screen.queryByText('商品分类管理')).not.toBeInTheDocument()
      expect(screen.getByText('通知中心')).toBeInTheDocument()
      // UI-005/UI-011: admin 可见智能客服大类及其子菜单（#3094 生意管家·在线对话 入口已移除）
      expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
      expect(menuKeys()).toHaveLength(29)
    })

    it('should filter out items user has no permission for', () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '2', username: 'operator', name: '运营', permissions: ['dashboard:view', 'order:list', 'product:list'], roles: ['operator'] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 有权限的：最前席位一项「经营报表」（持 dashboard:view ⇒ 可见）
      expect(screen.getByText('经营报表')).toBeInTheDocument()
      // 「订单/商品」组：持 order:list / product:list 的三项可见（客户列表要 customer:view ⇒ 不在）
      expect(screen.getByText('订单/商品')).toBeInTheDocument()
      expandGroups('orders-products')
      expect(screen.getByText('订单管理')).toBeInTheDocument()
      expect(screen.getByText('商品管理')).toBeInTheDocument()
      expect(screen.getByText('价格本')).toBeInTheDocument()
      expect(screen.queryByText('客户列表')).not.toBeInTheDocument()
      // 无权限的
      expect(screen.queryByText('商品分类管理')).not.toBeInTheDocument()
      expect(screen.queryByText('加工项管理')).not.toBeInTheDocument()
      expect(screen.queryByText('售后工单')).not.toBeInTheDocument()
      expect(screen.queryByText('财务对账')).not.toBeInTheDocument()
      // 旧组名都不在（2026-11-06 合并/正名：交易管理 / 基础资料 / 仓储与物料 / 质量）
      expect(screen.queryByText('交易管理')).not.toBeInTheDocument()
      expect(screen.queryByText('基础资料')).not.toBeInTheDocument()
      expect(screen.queryByText('客户管理')).not.toBeInTheDocument()
      // 组织管理（员工要 employee:list / 岗位权限要 system:view）整组隐藏；
      // 尾席位「生产设置」要 production:view ⇒ 也不在（它默认渲染在供应链之后、组织管理之前）
      expect(screen.queryByText('组织管理')).not.toBeInTheDocument()
      expect(screen.queryByText('员工管理')).not.toBeInTheDocument()
      expect(screen.queryByText('岗位权限')).not.toBeInTheDocument()
      expect(screen.queryByText('生产设置')).not.toBeInTheDocument()
      // 生产管理（production:view / processing:view）、质量管理（production:inspect / after_sales:view）整组隐藏
      expect(screen.queryByText('生产管理')).not.toBeInTheDocument()
      expect(screen.queryByText('质量管理')).not.toBeInTheDocument()
      // 供应链（purchase:view / supplier:view）整组隐藏；入库单要 inbound:view ⇒ 不在
      expect(screen.queryByText('供应链')).not.toBeInTheDocument()
      expect(screen.queryByText('入库单')).not.toBeInTheDocument()
      expect(screen.queryByText('余料台账')).not.toBeInTheDocument()
      // 财务（finance:view / production:view）整组隐藏
      expect(screen.queryByText('财务')).not.toBeInTheDocument()
      // 🔴「仓储/物料」本权限含 product:list ⇒ 剩 3 项（发货单 order:list / 库存明细 product:list /
      // 省料分析 product:list），组仍在、默认收起 ⇒ 展开后可见（盘点单/出库单要 stock:view、
      // 入库单要 inbound:view、余料台账要 processing:manage ⇒ 不在）
      expect(screen.getByText('仓储/物料')).toBeInTheDocument()
      expandGroups('inventory-center')
      expect(screen.getByText('省料分析')).toBeInTheDocument()
      expect(screen.getByText('库存明细')).toBeInTheDocument()
      expect(screen.getByText('发货单')).toBeInTheDocument()
      // 无 knowledge:view（知识库节点码，issue #5246 起为**读**码）→ 入口隐藏；通知中心全员可见
      expect(screen.queryByText('知识库')).not.toBeInTheDocument()
      expect(screen.getByText('通知中心')).toBeInTheDocument()
      // 可见项**精确**清单（渲染顺序 = 最前席位 → 各组（展开后按组内序）→ 尾席位 → 通知中心）
      expect(menuKeys()).toEqual([
        'dashboard',
        'orders', 'products', 'price-books',
        'shipments', 'stock-ledger', 'production-saving-board',
        'notifications',
      ])
      // 无 agent:session / knowledge:view / customer:view / after_sales:view → **客户服务**整组隐藏
      expect(screen.queryByText('客户服务')).not.toBeInTheDocument()
      expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
      expect(screen.queryByText('在线接待')).not.toBeInTheDocument()
    })

    it('零权限 ⇒ 只剩「通知中心」（#5699 P4：经营看板也按 dashboard:view 门控，不再是「无码全员可见」）', () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '3', username: 'newbie', name: '新人', permissions: [], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 🔴 #5699 P4：经营看板节点码 = `dashboard:view` ⇒ 零权限时**工作台整组不渲染**
      //（此前它无码 ⇒ 全员可见，而页面/路由守卫都要码 = 「看得见、点进去 403」）。
      expect(screen.queryByText('工作台')).not.toBeInTheDocument()
      expect(screen.queryByText('经营报表')).not.toBeInTheDocument()
      // 分组标题应该都不在（含工作台在内，七组全空 ⇒ 整组剔除）
      for (const name of ['工作台', '客户服务', '订单/商品', '订单管理', '商品与加工项', '智能客服',
        '生产管理', '质量管理', '仓储/物料', '财务', '供应链', '组织管理', '客户管理',
        '交易管理', '基础资料', '仓储与物料']) {
        expect(screen.queryByText(name)).not.toBeInTheDocument()
      }
      expect(screen.queryByText('员工管理')).not.toBeInTheDocument()
      // 零权限唯一可见项：通知中心（**两侧都无码**，见 RBAC 的 FAIL_OPEN_PAGES 台账）
      expect(screen.getByText('通知中心')).toBeInTheDocument()
      expect(menuKeys()).toEqual(['notifications'])
      // 零权限不可见：知识库（需 knowledge:view —— issue #5246 起节点用读码）；「每日简报」菜单项已删除（issue #7087）
      expect(screen.queryByText('知识库')).not.toBeInTheDocument()
      expect(screen.queryByText('每日简报')).not.toBeInTheDocument()
    })

    it('有 agent:session → 保留「在线接待」（#3094 生意管家·在线对话 菜单已移除不渲染；#3081 无 AI 客服配置菜单）', () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '5', username: 'cs', name: '客服', permissions: ['agent:session'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 🔴 issue #8085：过滤后「客户服务」只剩 1 项 ⇒ **提升为一级项**（不画空壳组标题、无需展开）
      expect(screen.queryByText('客户服务')).not.toBeInTheDocument()
      expect(screen.queryByTestId('sidebar-group-toggle-customer-service')).toBeNull()
      expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
      expect(screen.getByText('在线接待')).toBeInTheDocument()
      expect(screen.queryByText('AI 客服配置')).not.toBeInTheDocument()
      // 组内**只有**在线接待（知识库要 knowledge:view —— issue #5246 起节点用读码）
      expect(menuKeys()).toEqual(['human-sessions', 'notifications'])   // #5699 P4：经营看板要 dashboard:view
    })

    it('仅 knowledge:view → 隐藏「在线接待」，保留「知识库」（#3094 生意管家入口已移除）', () => {
      // issue #5246（已合入 main）：『知识库』节点码从写码 `knowledge:manage` 换成**读码**
      // `knowledge:view`（拆读写：只想看知识卡片的岗位不该被授予增删改发布权）⇒ 入口可见性按读码判。
      mockUseAuthStore.mockReturnValue({
        user: { id: '6', username: 'kb', name: '知识管理员', permissions: ['knowledge:view'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 🔴 issue #8085：只剩「知识库」一项 ⇒ 提升为一级项（组名不再渲染）
      expect(screen.queryByText('客户服务')).not.toBeInTheDocument()
      expect(screen.queryByTestId('sidebar-group-toggle-customer-service')).toBeNull()
      expect(screen.getByText('知识库')).toBeInTheDocument()
      expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
      expect(screen.queryByText('在线接待')).not.toBeInTheDocument()
      expect(menuKeys()).toEqual(['knowledge', 'notifications'])   // #5699 P4：同上
    })

    it('仅 knowledge:manage（**写**码、无读码）→ 知识库入口隐藏（issue #5246 的读写分权口径）', () => {
      // 反面钉法：节点码是读码 ⇒ 只持写码的岗位看不到页面（内置岗位无人如此：admin 走 `*`，
      // 客服/运营持读码）。这与后端「写端点仍要 knowledge:manage」并不矛盾：写权限 ≠ 页面可见性；
      // 自定义岗位若只勾写码，需商家同时勾读码才能看到入口（已在 CHANGELOG/RBAC 登记）。
      mockUseAuthStore.mockReturnValue({
        user: { id: '7', username: 'kbw', name: '知识编辑', permissions: ['knowledge:manage'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      expect(screen.queryByText('知识库')).not.toBeInTheDocument()
      expect(screen.queryByText('客户服务')).not.toBeInTheDocument()
      // 组内四项都不可见 ⇒ 客户服务**整组剔除**（空组不渲染）；#5699 P4 后经营看板也需 dashboard:view
      expect(menuKeys()).toEqual(['notifications'])
    })

    it('售后工单走**读**码 after_sales:view；只持写码 order:refund ⇒ 入口隐藏（issue #5246）', () => {
      // 同族反面钉法在交易管理组上取一次：『售后工单』节点码 = `after_sales:view`（读码），
      // `order:refund` 是不挂在菜单节点上的**写**码 ⇒ 它不进可见性判定（否则「能退款」被当成「该看到入口」）。
      mockUseAuthStore.mockReturnValue({
        user: { id: '8', username: 'as', name: '售后', permissions: ['after_sales:view'], roles: [] },
      })
      const { unmount } = render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // #5778：售后工单已随「服务客户」动线移入**客户服务**组（原交易管理组）
      // 🔴 issue #8085：只剩这一项 ⇒ 提升为一级项
      expect(screen.queryByTestId('sidebar-group-toggle-customer-service')).toBeNull()
      expect(screen.getByText('售后工单')).toBeInTheDocument()
      expect(screen.queryByText('订单管理')).not.toBeInTheDocument()
      // 🔴 issue #8085：客户服务（售后工单）与生产管理（返工单，同码 after_sales:view）都只剩 1 项
      // ⇒ 两者都被提升为一级项（恒可见，不再靠折叠隐藏）
      expect(menuKeys()).toEqual(['after-sales', 'rework-orders', 'notifications'])   // #5699 P4：经营看板要 dashboard:view
      unmount()

      mockUseAuthStore.mockReturnValue({
        user: { id: '9', username: 'asw', name: '售后写', permissions: ['order:refund'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      expect(screen.queryByText('售后工单')).not.toBeInTheDocument()
      // 组内无可见项 ⇒ **客户服务**整组剔除（#5778：售后工单已在该组）；#5699 P4 后经营看板也需 dashboard:view
      expect(screen.queryByText('客户服务')).not.toBeInTheDocument()
      expect(screen.queryByText('交易管理')).not.toBeInTheDocument()
      expect(menuKeys()).toEqual(['notifications'])
    })

    it('两个子菜单均不可见时「智能客服」大类整组隐藏（#3094）', () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '7', username: 'nocs', name: '无客服权限', permissions: ['dashboard:view'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      expect(screen.queryByText('智能客服')).not.toBeInTheDocument()
      expect(screen.queryByText('生意管家 · 在线对话')).not.toBeInTheDocument()
      expect(screen.queryByText('在线接待')).not.toBeInTheDocument()
      expect(screen.queryByText('知识库')).not.toBeInTheDocument()
    })

    // #1403: 商品分类管理移出侧边栏
    it('should NOT show 商品分类管理 even for admin user (#1403)', () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: ['admin'] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      expect(screen.queryByText('商品分类管理')).not.toBeInTheDocument()
    })

    it('should hide entire group when all children are filtered out', () => {
      mockUseAuthStore.mockReturnValue({
        user: { id: '4', username: 'partial', name: '部分权限', permissions: ['dashboard:view', 'order:list'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 「订单/商品」在本权限下剩 **2 项**（订单管理 / 价格本，同码 order:list）⇒ 仍是组（默认收起）
      expect(screen.getByText('订单/商品')).toBeInTheDocument()
      expandGroups('orders-products')
      expect(screen.getByText('订单管理')).toBeInTheDocument()
      expect(screen.getByText('价格本')).toBeInTheDocument()
      // 但售后工单不应该出现
      expect(screen.queryByText('售后工单')).not.toBeInTheDocument()
      // 旧「商品与加工项」组应完全隐藏
      expect(screen.queryByText('商品与加工项')).not.toBeInTheDocument()
      // dashboard:view ⇒ 经营报表可见（#8852 合并后同码同页）
      // 🔴 issue #8085：本权限下「仓储/物料」只剩「发货单」1 项 ⇒ **提升为一级项**
      //（无组头、恒可见、不靠折叠隐藏）—— 这正是本测试的判据面
      expect(screen.getByText('发货单')).toBeInTheDocument()
      expect(screen.queryByTestId('sidebar-group-toggle-inventory-center')).toBeNull()
      // 空组一律剔除：生产/质量/财务/供应链/组织管理/客户服务 都不渲染
      for (const name of ['客户服务', '生产管理', '质量管理', '财务', '供应链', '组织管理']) {
        expect(screen.queryByText(name)).not.toBeInTheDocument()
      }
      expect(menuKeys()).toEqual(
        ['dashboard', 'orders', 'price-books', 'shipments', 'notifications'])
    })

    // ── #5271 新组的权限边界（正负控：菜单可见性与页面门禁同码，不互相顶替）──

    it('入库单（inbound:view）与余料台账（processing:manage）**互不顶替**：正负控双向', async () => {
      // ① 只有 inbound:view ⇒ **只剩入库单**（issue #8087 裁定 C：供应商 / 采购单 / 盘点单 / 出库单
      //    各自要 `supplier:view` / `purchase:view` / `stock:view`）；「供应链」组只剩 1 项 ⇒ 提升为一级项
      mockUseAuthStore.mockReturnValue({
        user: { id: '8', username: 'wh', name: '仓管', permissions: ['inbound:view'], roles: [] },
      })
      const { unmount } = render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 2026-11-06：入库单在「仓储/物料」组；本权限下该组只剩它 1 项 ⇒ 提升为一级项（无组头）
      expect(screen.queryByTestId('sidebar-group-toggle-inventory-center')).toBeNull()
      expect(screen.queryByTestId('sidebar-group-toggle-supply-chain')).toBeNull()
      expect(screen.getByText('入库单')).toBeInTheDocument()
      expect(screen.queryByText('供应商')).not.toBeInTheDocument()
      expect(screen.queryByText('采购单')).not.toBeInTheDocument()
      expect(screen.queryByText('余料台账')).not.toBeInTheDocument()
      expect(screen.queryByText('省料分析')).not.toBeInTheDocument()
      // #5699 P4：经营报表要 dashboard:view ⇒ 不在（拆码后只剩入库单）
      expect(menuKeys()).toEqual(['inbound-orders', 'notifications'])
      unmount()

      // ② 只有 processing:manage ⇒ 入库单**不在**（独立门禁，不因邻组而放行），余料台账/省料看板在
      mockUseAuthStore.mockReturnValue({
        user: { id: '9', username: 'op', name: '生产', permissions: ['processing:manage'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // RBAC v2：processing:manage 隐含 processing:view ⇒ 批量派单可见（单成员组提升为一级项）
      expect(screen.queryByTestId('sidebar-group-toggle-production')).toBeNull()
      // 🔴 issue #8085：「仓储/物料」只剩「余料台账」1 项 ⇒ 提升为一级项（无组标题可展开）
      expect(screen.queryByTestId('sidebar-group-toggle-inventory-center')).toBeNull()
      expect(screen.getByText('余料台账')).toBeInTheDocument()
      expect(screen.queryByText('入库单')).not.toBeInTheDocument()
      // issue #5291：作业看板/计件工资 改挂读码 production:view ⇒ 只持 processing:manage 时不在
      //（#6580：「加工项管理」「工艺配置」两个菜单项已移除）；
      // 🔴 issue #5699（P4）：省料看板节点码 = 该页读码 `product:list`，**批量派单节点码 = processing:view**
      // ⇒ 只持 processing:manage 时两者都**不在**（仓储组只剩余料台账、生产组整组剔除）。
      expect(screen.queryByText('省料分析')).not.toBeInTheDocument()
      expect(screen.getByText('批量派单')).toBeInTheDocument()
      expect(screen.queryByText('生产管理')).not.toBeInTheDocument()
      expect(menuKeys()).toEqual(['production-pool', 'production-remnants', 'notifications'])
    })
  })

  // ── issue #8085：a11y 与「单成员组提升」契约 ──────────────────────────────

  it('（#8085）星标是链接的**兄弟**（不再是 `<a>` 的后代）+ 当前项 `aria-current="page"`', () => {
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // 当前路由 /dashboard ⇒ 最前席位「经营看板」带 aria-current
    const dash = document.querySelector('nav a[data-menu-key="dashboard"]') as HTMLAnchorElement
    expect(dash.getAttribute('aria-current')).toBe('page')
    // 非当前项没有 aria-current（旧 `/reports` 已并入本页 ⇒ 用尾席位项当非当前项）
    const settings = document.querySelector('nav a[data-menu-key="settings"]') as HTMLAnchorElement
    expect(settings.getAttribute('aria-current')).toBeNull()
    // 星标与链接是**兄弟**：`<a>` 内嵌 `<button>` 是无效 HTML，键盘会在链接里再落一次焦点
    expandGroups('orders-products')
    const orders = document.querySelector('nav a[data-menu-key="orders"]') as HTMLAnchorElement
    const pin = screen.getByTestId('sidebar-pin-orders')
    expect(orders.contains(pin)).toBe(false)
    expect(pin.closest('a')).toBeNull()
    expect(pin.parentElement?.contains(orders)).toBe(true)
  })

  it('（#8085）单成员组提升：⌘K 顺序/菜单数据**不变**，只是不画空壳组标题', () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '9', username: 'kb', name: '知识管理员', permissions: ['knowledge:view'], roles: [] },
    })
    render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
    // ⌘K / 数据面的顺序仍按**组**拍平（提升只发生在渲染层）
    expect(menuKeys()).toEqual(['knowledge', 'notifications'])
    // 提升项仍可收藏（它是组内项，不属于「一级项不进常用」的 #5877 约束）
    expect(screen.getByTestId('sidebar-pin-knowledge')).toBeInTheDocument()
  })

  // ── 菜单图标两两不同（issue #5582）─────────────────────────────────────────────

  it('🔴 菜单图标两两不同（渲染面）：27 项的图标互不重复（issue #5582；2026-11-07 起取折叠态图标栏）', async () => {
    // 用户实测「左侧菜单栏有部分子菜单的图标完全一样」——数据层去重（menu-icons.test.ts 判据④）
    // 只证明**配置**不重复；这里证明**渲染出来**的图标也不重复（§15.1 结果可见）。
    // 🔴 2026-11-07（用户裁定「二级菜单前面的图标统一去掉」）：展开态的叶子项不再挂图标 ⇒
    //    渲染面的唯一性改为在**折叠态图标栏**判定 —— 折叠态没有文字，图标是每一项**唯一**的可见标识，
    //    同图冲突在这里恰恰最致命（27 项全渲染，一项不少）。实现取值用 `data-menu-key` 语义锚，
    //    不按位置/文字取（折叠态没有文字）。
    render(<Sidebar collapsed onToggle={mockOnToggle} />)
    await waitFor(() => expect(document.querySelectorAll('[data-menu-key]')).toHaveLength(29))

    // 🔴 三个席位都要计入（**最前席位**在 #7087 新增；漏了它这条判据就少判一项）
    const items: [string, string][] = [
      ['dashboard', '经营报表'],       // 最前席位（issue #8852 合并两页后）
      ['settings', '生产设置'],     // 尾席位（#6580；#8086 起商品管理已进「基础资料」组）
      ...GROUPS.flatMap((g) => g.items),
      ['notifications', '通知中心'],
    ]
    const byIcon = new Map<string, string[]>()
    for (const [key, name] of items) {
      const link = document.querySelector(`[data-menu-key="${key}"]`)!
      // 折叠态没有文字 ⇒ 图标必须在位（缺图标会落进 `(无图标)` 与其它缺项撞车，而不是静默通过）
      expect(link.textContent, `${name} 在折叠态不得渲染文字（图标是唯一标识）`).toBe('')
      // tests/setup.ts 的 lucide 夹具把每个图标渲染成 `data-testid="icon-<kebab>"` ⇒ 从**渲染结果**反读图标名
      const icon =
        link.querySelector('[data-testid^="icon-"]')?.getAttribute('data-testid')?.replace(/^icon-/, '') ?? '(无图标)'
      byIcon.set(icon, [...(byIcon.get(icon) ?? []), name])
    }

    const collisions = [...byIcon.entries()]
      .filter(([, names]) => names.length > 1)
      .map(([icon, names]) => `${icon} → ${names.join('、')}`)

    expect(items, '面非空自证：29 项（最前席位 1 + 尾席位 1 + 26 组内项 + 通知中心）').toHaveLength(29)
    expect(
      collisions,
      `以下菜单项在侧边栏里渲染出**同一个图标**（紧挨着出现 = 没有区分度，issue #5582）：\n${collisions.join('\n')}\n`
        + '出口：给后出现的那一项换一个语义相近的 lucide 图标（menu.ts + menu-icons.ts + tests/setup.ts 白名单三处同批）。',
    ).toEqual([])
    expect(byIcon.size).toBe(items.length)
  })

  // ── 「常用（收藏）」渲染面（#5778：用户自己钉 4~6 项，pin 在侧边栏顶部）──

  describe('常用（收藏）', () => {
    beforeEach(() => {
      window.localStorage.clear()
      mockUsePathname.mockReturnValue('/dashboard')
      mockUseAuthStore.mockReturnValue({
        user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: ['admin'] },
      })
    })

    it('未钉任何项 ⇒ **整个「常用」区不渲染**（不留空标题），且每项有一枚可点的星标', async () => {
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // /dashboard 属最前席位（不入组）⇒ 没有组会展开；只需等菜单本体渲染出来
      await waitFor(() => expect(screen.getByText('经营报表')).toBeInTheDocument())
      expect(document.querySelector('[data-group-key="pinned"]')).toBeNull()
      expect(screen.queryByText('常用')).not.toBeInTheDocument()
      // 星标在（当前项恒显、其余 hover 才显 —— 但按钮元素一直在 DOM 里）
      // ⚠️ 交易管理组默认收起 ⇒ 先展开再断言（不是「找不到就等于没有」）
      expandGroups('orders-products')
      expect(screen.getByTestId('sidebar-pin-orders')).toBeInTheDocument()
      expect(screen.getByTestId('sidebar-pin-orders').getAttribute('data-pinned')).toBe('false')
    })

    it('点星标 ⇒ 该项进入顶部「常用」区（`data-group-key="pinned"`）+ 计数 `1/6` + 落盘 localStorage', async () => {
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      await waitFor(() => expect(screen.getByText('经营报表')).toBeInTheDocument())
      expandGroups('orders-products')

      fireEvent.click(screen.getByTestId('sidebar-pin-orders'))

      const pinnedSec = document.querySelector('[data-group-key="pinned"]') as HTMLElement
      expect(pinnedSec).toBeTruthy()
      expect(within(pinnedSec).getByText('常用')).toBeInTheDocument()
      // 2026-11-07：一级/分组标题统一带图标 ⇒ 「常用」标签行也挂自己的 Pin 图标（对齐 38px 名称缩进）
      const pinnedLabel = screen.getByTestId('sidebar-group-label-pinned')
      expect(within(pinnedLabel).getByTestId('icon-pin')).toBeInTheDocument()
      expect(screen.getByTestId('sidebar-pinned-count').textContent).toBe('1/6')
      // 钉住的项在「常用」区里可点，且 href 正确
      expect(within(pinnedSec).getByText('订单管理')).toBeInTheDocument()
      expect(within(pinnedSec).getByText('订单管理').closest('a')).toHaveAttribute('href', '/orders')
      // 渲染序（#5877 / #7087）：**常用**区在最顶部 → **最前席位**「经营报表」→ 各分组 → 尾席位 → 尾部独立项
      // 尾席位一级项排在**供应链之后、组织管理之前**（2026-11-06 用户裁定）
      // ⇒ 先展开这两组，再用「供应链组最后一个可见项」与「组织管理组首项」做两端锚点。
      expandGroups('supply-chain', 'org-center')
      const allKeys = menuKeys()
      expect(allKeys[0]).toBe('orders')
      expect(allKeys[1]).toBe('dashboard')
      expect(allKeys.indexOf('settings')).toBeGreaterThan(allKeys.indexOf('suppliers'))
      expect(allKeys.indexOf('settings')).toBeLessThan(allKeys.indexOf('roles'))
      // 反恒真：orders 在交易管理组里**也**渲染（常用区是快捷方式，不是搬家）
      expect(allKeys.filter((k) => k === 'orders')).toHaveLength(2)
      // 落盘（键名与纯函数同源常量）
      const raw = window.localStorage.getItem('migao.sidebar.pinned.v1')
      expect(JSON.parse(raw!)).toEqual(['orders'])
      // 星标状态翻成已钉（钉住后该项在「常用」区与域内各一枚 ⇒ 两枚都是已钉态）
      const pins = screen.getAllByTestId('sidebar-pin-orders')
      expect(pins.length).toBeGreaterThanOrEqual(2)
      for (const el of pins) expect(el.getAttribute('data-pinned')).toBe('true')
    })

    it('🔴 取消钉住 ⇒ 「常用」区消失（清单为空）+ 落盘为空表', async () => {
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      await waitFor(() => expect(screen.getByText('经营报表')).toBeInTheDocument())
      expandGroups('orders-products')

      fireEvent.click(screen.getByTestId('sidebar-pin-orders'))
      expect(document.querySelector('[data-group-key="pinned"]')).toBeTruthy()

      // 「常用」区里那一枚永远可见 ⇒ 再点它即取消（取「常用」区内的那一枚，避开拓扑歧义）
      const pinnedSec = document.querySelector('[data-group-key="pinned"]') as HTMLElement
      fireEvent.click(within(pinnedSec).getByTestId('sidebar-pin-orders'))
      expect(document.querySelector('[data-group-key="pinned"]')).toBeNull()
      expect(JSON.parse(window.localStorage.getItem('migao.sidebar.pinned.v1')!)).toEqual([])
    })

    it('启动时从 localStorage 恢复（惰性：首帧为空、effect 后出现）—— 恢复的项不可见（无权）则整区不渲染', async () => {
      window.localStorage.setItem('migao.sidebar.pinned.v1', JSON.stringify(['orders']))
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      await waitFor(() => {
        expect(document.querySelector('[data-group-key="pinned"]')).toBeTruthy()
      })
      // 换成只持 product:list 的账号 ⇒ orders 无权 ⇒ 常用区整区消失（权限优先于偏好）
      cleanup()
      window.localStorage.setItem('migao.sidebar.pinned.v1', JSON.stringify(['orders']))
      mockUseAuthStore.mockReturnValue({
        user: { id: '2', username: 'pm', name: '商品', permissions: ['product:list'], roles: [] },
      })
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      // 🔴 issue #8086：商品管理已在「基础资料」组；本权限下该组只剩它 1 项
      // 🔴 issue #8085：1 项 ⇒ 提升为一级项（无组头、无需展开）⇒ 直接等菜单项出现作正信号
      await waitFor(() => expect(screen.getByText('商品管理')).toBeInTheDocument())
      expect(document.querySelector('[data-group-key="pinned"]')).toBeNull()
    })

    it('🔴 localStorage 里残留**不可收藏**项 `dashboard`（最前席位）⇒ 「常用」区不出现它（只剩 orders，计数 1/6）', async () => {
      // 🔴 issue #7087：最前席位 `dashboard` 没有星标、不进可收藏面 ⇒ 旧偏好残留必须**静默丢弃**，
      // 不能出现两条一模一样的入口。（#8086 起 `products` 已是组内项、**可以**收藏 ⇒ 不再作残留样本。）
      window.localStorage.setItem('migao.sidebar.pinned.v1', JSON.stringify(['dashboard', 'orders']))
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      expandGroups('orders-products')
      // 正信号：先等「常用」区真的出现（否则下面几条可能是「还没恢复完」的假绿）
      await waitFor(() => expect(document.querySelector('[data-group-key="pinned"]')).toBeTruthy())
      const pinnedSec = document.querySelector('[data-group-key="pinned"]') as HTMLElement
      expect(within(pinnedSec).queryByText('经营报表')).toBeNull()
      expect(within(pinnedSec).getByText('订单管理')).toBeInTheDocument()
      expect(screen.getByTestId('sidebar-pinned-count').textContent).toBe('1/6')
      // 最前席位项本身**照旧渲染一次**（不进「常用」≠ 从侧边栏消失）
      expect(screen.getAllByText('经营报表')).toHaveLength(1)
      expect(menuKeys().filter((k) => k === 'dashboard')).toHaveLength(1)
    })

    it('钉满 6 项后再钉第 7 项 ⇒ **被拒**（计数停在 6/6、localStorage 不含第 7 项）', async () => {
      // 🔴 #6580：原第 6 项用 `settings` —— 它已升为**一级项**（板块入口无星标、不可钉）⇒
      // 换成同为组内项的「发货单」（组内项才有星标），本用例的口径（钉满 6 项后被拒）一字不变。
      const six = ['orders', 'finance', 'customers', 'employees', 'roles', 'shipments']
      window.localStorage.setItem('migao.sidebar.pinned.v1', JSON.stringify(six))
      render(<Sidebar collapsed={false} onToggle={mockOnToggle} />)
      await waitFor(() => expect(document.querySelector('[data-group-key="pinned"]')).toBeTruthy())
      expect(screen.getByTestId('sidebar-pinned-count').textContent).toBe('6/6')

      expandGroups('inventory-center')
      fireEvent.click(screen.getByTestId('sidebar-pin-inbound-orders'))

      expect(screen.getByTestId('sidebar-pinned-count').textContent).toBe('6/6')
      expect(JSON.parse(window.localStorage.getItem('migao.sidebar.pinned.v1')!)).toEqual(six)
      expect(screen.getByTestId('sidebar-pin-inbound-orders').getAttribute('data-pinned')).toBe('false')
    })
  })
})

/**
 * 「待接待」红色数字（issue #9793）—— 左侧菜单「客户服务」「在线接待」右侧的未读角标。
 *
 * 判据（会红）：
 *   ① 有 waiting 会话 ⇒ 两处各一枚红色数字，数字 = **未查看**条数（不是组内项数，也不是裸条数）；
 *   ② 看过（markWaitingSeen）⇒ 两处同时消失；
 *   ③ 之后又来新的 waiting 会话 ⇒ 只对新会话重新点亮（老会话不重复计数）；
 *   ④ 在工作台页面内**不重复轮询**（由页面 5s 轮询发布）；
 *   ⑤ 没有「在线接待」菜单权限 ⇒ 不轮询、不画角标。
 */
describe('「待接待」红色数字角标（issue #9793）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    publishWaiting([]) // 清模块内存态（不上一条用例的等待集）
    mockUsePathname.mockReturnValue('/dashboard')
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: ['admin'] },
    })
    mockGetWaitingSessions.mockResolvedValue({
      data: { success: true, data: { items: [{ id: 'w-1' }, { id: 'w-2' }], total: 2 } },
    })
  })

  it('不在工作台页面也轮询 waiting：组标题与叶子项各一枚「2」，同一份未读数', async () => {
    render(<Sidebar collapsed={false} onToggle={vi.fn()} />)
    expandGroups('customer-service')

    expect(await screen.findByTestId('sidebar-waiting-badge-group')).toHaveTextContent('2')
    expect(screen.getByTestId('sidebar-waiting-badge-item')).toHaveTextContent('2')
    // 判据是「未查看条数」：组内项数（3）仍在右侧，两枚徽标不是同一件事
    expect(screen.getByTestId('sidebar-waiting-badge-group').className).toContain('bg-red-600')
    expect(screen.getByTestId('sidebar-waiting-badge-group').getAttribute('aria-label')).toBe(
      '待接待 2 条未读',
    )
    expect(mockGetWaitingSessions).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'waiting' }),
    )
  })

  it('F9 收尾：角标 = 白字 + bg-red-600（4.83:1 ≥ AA），不得回退 bg-red-500（3.76:1）', async () => {
    render(<Sidebar collapsed={false} onToggle={vi.fn()} />)
    expandGroups('customer-service')
    const badge = await screen.findByTestId('sidebar-waiting-badge-group')
    const tokens = classTokens(badge)
    expect(tokens).toContain('bg-red-600')
    expect(tokens).toContain('text-white')
    expect(tokens).not.toContain('bg-red-500')

    // WCAG 对比度读数（Tailwind 默认红阶）：白 on red-600 #dc2626 = 4.83:1；白 on red-500 #ef4444 = 3.76:1
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    expect(contrast('#ffffff', '#dc2626')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#ffffff', '#ef4444')).toBeLessThan(4.5)
  })

  it('查看后两处同时消失；再来一条新会话只对新会话重新点亮（1，而不是 3）', async () => {
    render(<Sidebar collapsed={false} onToggle={vi.fn()} />)
    expandGroups('customer-service')
    await screen.findByTestId('sidebar-waiting-badge-group')

    act(() => markWaitingSeen(['w-1', 'w-2']))
    expect(screen.queryByTestId('sidebar-waiting-badge-group')).toBeNull()
    expect(screen.queryByTestId('sidebar-waiting-badge-item')).toBeNull()

    // 下一次轮询：老两条仍在待接待 + 来了一条新的 ⇒ 提醒只针对新的那条
    act(() => publishWaiting(['w-1', 'w-2', 'w-3']))
    expect(screen.getByTestId('sidebar-waiting-badge-group')).toHaveTextContent('1')
    expect(screen.getByTestId('sidebar-waiting-badge-item')).toHaveTextContent('1')
  })

  it('在工作台页面内不重复轮询：由页面发布，角标照样跟着内存态走', async () => {
    mockUsePathname.mockReturnValue('/agent-workspace/human-sessions')
    render(<Sidebar collapsed={false} onToggle={vi.fn()} />)
    expandGroups('customer-service')

    expect(mockGetWaitingSessions).not.toHaveBeenCalled()
    act(() => publishWaiting(['w-9']))
    expect(screen.getByTestId('sidebar-waiting-badge-group')).toHaveTextContent('1')
    expect(screen.getByTestId('sidebar-waiting-badge-item')).toHaveTextContent('1')
  })

  it('没有「在线接待」权限：不轮询、不画角标（不向无关岗位暴露接待量）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '2', username: 'operator', name: '运营', permissions: ['dashboard:view'], roles: [] },
    })
    render(<Sidebar collapsed={false} onToggle={vi.fn()} />)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mockGetWaitingSessions).not.toHaveBeenCalled()
    expect(screen.queryByTestId('sidebar-waiting-badge-group')).toBeNull()
    expect(screen.queryByTestId('sidebar-waiting-badge-item')).toBeNull()
  })

  it('折叠态也可见：角标叠在「在线接待」图标右上角（组锚点同样带一枚）', async () => {
    render(<Sidebar collapsed onToggle={vi.fn()} />)
    expect(await screen.findByTestId('sidebar-waiting-badge-item')).toHaveTextContent('2')
    // 折叠态组锚点与叶子项都在（组信息不丢）
    expect(
      within(screen.getByTestId('sidebar-group-anchor-customer-service')).getByTestId(
        'sidebar-waiting-badge-group',
      ),
    ).toHaveTextContent('2')
    const leaf = document.querySelector('[data-menu-key="human-sessions"]') as HTMLElement
    const badge = within(leaf).getByTestId('sidebar-waiting-badge-item')
    expect(badge.className).toContain('absolute')
  })
})

// ── F24（issue #10564）：组标题 vs 目的地链接的既有区分（核实 = no-op，不改菜单数据）──
describe('F24：组标题是分类标签、直达一级项是可导航目的地（既有区分固化）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUsePathname.mockReturnValue('/dashboard')
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: 'admin', name: '管理员', permissions: ['*'], roles: ['admin'] },
    })
    mockGetWaitingSessions.mockResolvedValue({ data: { success: true, data: { items: [], total: 0 } } })
  })

  it('组标题 32px(h-8) + 组图标 + chevron + 计数 + aria-expanded；一级项 36px(h-9) + 无 chevron + aria-current', () => {
    render(<Sidebar collapsed={false} onToggle={vi.fn()} />)
    const groupToggle = screen.getByTestId('sidebar-group-toggle-customer-service')
    expect(classTokens(groupToggle)).toContain('h-8')
    expect(groupToggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(groupToggle).getByTestId('icon-message-square')).toBeInTheDocument()
    expect(within(groupToggle).getByTestId('icon-chevron-right')).toBeInTheDocument()
    expect(within(groupToggle).getByText('3')).toBeInTheDocument()

    const destination = document.querySelector('nav a[data-menu-key="dashboard"]') as HTMLElement
    expect(classTokens(destination)).toContain('h-9')
    expect(within(destination).queryByTestId('icon-chevron-right')).toBeNull()
    expect(destination).toHaveAttribute('aria-current', 'page')
    // 菜单数据未被本包改动（8 组 + 28 项仍同源）
    expect(menuGroups).toHaveLength(8)
    expect(ALL_MENU_KEYS).toHaveLength(29)
  })
})
