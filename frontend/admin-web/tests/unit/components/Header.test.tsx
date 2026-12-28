// case_ids: UI-005, UI-033, UI-037, PG-038, UI-066, UI-064, UI-205
/**
 * Header 组件测试
 *
 * 覆盖：
 * - 面包屑导航（基于路由自动推断）
 * - 显式 title / breadcrumbs 属性
 * - 用户信息展示（姓名、邮箱）
 * - 用户名为空时显示默认名
 * - 退出登录流程
 * - 通知铃铛子组件集成
 * - 各级路由的面包屑覆盖
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// ─── Mock useAuthStore ───
const mockLogout = vi.fn()
const mockUseAuthStore = vi.fn()
// F23（issue #10564）：用户菜单「使用帮助」打开既有生意管家助手（不新建帮助页）
const mockOpenAssistant = vi.fn()

vi.mock('@/store/auth', () => ({
  useAuthStore: (...args: any[]) => mockUseAuthStore(...args),
}))

vi.mock('@/store/chat', () => ({
  useChatStore: { getState: () => ({ openAssistant: mockOpenAssistant }) },
}))

// ─── Mock NotificationBell ───
vi.mock('@/components/layout/NotificationBell', () => ({
  default: () => <div data-testid="notification-bell">NotificationBell</div>,
}))

// ─── Mock ApprovalBell（issue #7593：顶栏待审批入口，自身判据在 ApprovalBell.test.tsx）───
vi.mock('@/components/layout/ApprovalBell', () => ({
  default: () => <div data-testid="approval-bell">ApprovalBell</div>,
}))

// ─── Mock next/navigation ───
const mockRouterPush = vi.fn()
let mockPathname = '/'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (...args: any[]) => mockRouterPush(...args),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
}))

import Header from '@/components/layout/Header'

describe('Header', () => {
  const user = userEvent.setup()

  const defaultUser = {
    id: '1',
    username: 'admin',
    name: '管理员',
    email: 'admin@example.com',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockPathname = '/'
    mockLogout.mockResolvedValue(undefined)
    mockUseAuthStore.mockReturnValue({
      user: defaultUser,
      logout: mockLogout,
    })
  })

  // ─── 面包屑：默认路由 ───

  it('根路径 / 应显示**单级**「经营报表」面包屑（issue #7087：一级项无父组）', async () => {
    mockPathname = '/'
    await act(async () => {
      render(<Header />)
    })
    // 🔴 issue #7087：「经营报表」由「工作台」组的组内项升为**一级项** ⇒ 面包屑**单级**
    //（与 `/products`、`/notifications` 同口径；旧形态是「工作台 > 经营看板」两级）。
    expect(screen.getByText('经营报表')).toBeInTheDocument()
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
    // 单级 = 整个面包屑容器里没有分隔符（不是「碰巧只剩一项」）
    const nav = document.querySelector('nav')!
    expect(nav.textContent).toBe('经营报表')
    expect(screen.queryAllByText('/')).toHaveLength(0)
  })

  it('/dashboard 路径应显示**单级**「经营报表」面包屑（issue #7087）', async () => {
    mockPathname = '/dashboard'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('经营报表')).toBeInTheDocument()
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
    expect(document.querySelector('nav')!.textContent).toBe('经营报表')
  })

  // 🔴 2026-11-06（用户裁定）：商品管理属**「订单/商品」**组 ⇒ 面包屑两级（组名 + 菜单名），
  // 与侧边栏分组逐字一致。
  it('/products 路径应显示「订单/商品 > 商品管理」面包屑', async () => {
    mockPathname = '/products'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('订单/商品')).toBeInTheDocument()
    expect(screen.getByText('商品管理')).toBeInTheDocument()
    expect(screen.queryByText('商品与加工项')).not.toBeInTheDocument()
    expect(document.querySelector('nav')!.textContent).toBe('订单/商品/商品管理')
  })

  // 🔴 2026-11-06：订单管理属「订单/商品」组（旧「交易管理」组已并入）
  it('/orders 路径应显示"订单/商品 > 订单管理"面包屑', async () => {
    mockPathname = '/orders'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('订单/商品')).toBeInTheDocument()
    expect(screen.getByText('订单管理')).toBeInTheDocument()
  })

  // 🔴 2026-11-06：客户列表属「订单/商品」组
  it('/customers 路径应显示「订单/商品 > 客户列表」面包屑', async () => {
    mockPathname = '/customers'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('订单/商品')).toBeInTheDocument()
    expect(screen.getByText('客户列表')).toBeInTheDocument()
    expect(screen.queryByText('客户服务')).not.toBeInTheDocument()
    expect(screen.queryByText('交易管理')).not.toBeInTheDocument()
  })

  it('/notifications 路径应显示"通知中心"面包屑（#2969 独立菜单）', async () => {
    mockPathname = '/notifications'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('通知中心')).toBeInTheDocument()
  })

  it('未知路径应兜底显示**单级**「经营报表」（issue #7087：兜底项 = 真实存在的一级项，不再是已撤销的组名）', async () => {
    mockPathname = '/unknown-page'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('经营报表')).toBeInTheDocument()
    // 旧兜底是「工作台」这个**已撤销的组名**（商家可见面不该再出现它）
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
    expect(document.querySelector('nav')!.textContent).toBe('经营报表')
    // ⚠️ 如实登记：兜底 crumb 虽带 `href: '/dashboard'`，但渲染器按既有口径
    // 「`href && !isLast` 才是链接」⇒ 单级面包屑的**末项**永远渲染成 `span`
    // ⇒ 这里**不**断言「可回首页」（那是一处已登记的缺口，见交付报告「需裁定」）。
    expect(document.querySelector('nav a')).toBeNull()
  })

  it('🔴 已撤销的组名「工作台」不再出现在面包屑匹配表（issue #7087，类级：整表扫一遍）', () => {
    // 逐条渲染只能覆盖「已写进用例的那几条路径」；这条把**整张匹配表**扫一遍，
    // 任何一条新条目再把「工作台」写回来都会红。只扫匹配表区段（跳过沿革注释）。
    const src = readFileSync(join(__dirname, '../../../src/components/layout/Header.tsx'), 'utf8')
    const from = src.indexOf('const ROUTE_BREADCRUMB_MAP')
    const to = src.indexOf('function resolveBreadcrumbs')
    expect(from, '切片锚点失配（匹配表被改名？）').toBeGreaterThan(-1)
    expect(to, '切片锚点失配（resolveBreadcrumbs 被改名？）').toBeGreaterThan(from)
    const table = src.slice(from, to)
    expect(table).not.toContain("label: '工作台'")
    // 已删除的菜单项同理（`/briefing` 不再是面包屑条目）
    expect(table).not.toContain("label: '每日简报'")
    // 反恒真：同一段里确实有真实 label（否则上面两条可能是「切片为空」造成的恒真）
    expect(table).toContain("label: '经营报表'")
    expect(table).toContain("label: '客户服务'")
  })

  it('pathname 为 null 时应显示"经营报表"', async () => {
    mockPathname = null as unknown as string
    await act(async () => {
      render(<Header />)
    })
    // 面包屑（nav）里就是兜底项；getByText 会同时命中顶栏其它位置，故按 nav 文本断言
    expect(document.querySelector('nav')!.textContent).toBe('经营报表')
  })

  // ─── 子路径匹配 ───

  it('/products/123 子路径应匹配「订单/商品 > 商品管理」（前缀命中）', async () => {
    mockPathname = '/products/123'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('订单/商品')).toBeInTheDocument()
    expect(screen.getByText('商品管理')).toBeInTheDocument()
    expect(document.querySelector('nav')!.textContent).toBe('订单/商品/商品管理')
  })

  it('/agent-workspace 子路径优先匹配（/agent-workspace/sessions）', async () => {
    mockPathname = '/agent-workspace/sessions'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('会话监控')).toBeInTheDocument()
  })

  it('/agent-workspace 精确路径应显示"客户服务 > 客服工作台"（#5778 组名改判）', async () => {
    mockPathname = '/agent-workspace'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('客服工作台')).toBeInTheDocument()
  })

  // ─── 显式 title 属性 ───

  it('传入 title 时应显示 h1 标题而非面包屑', async () => {
    await act(async () => {
      render(<Header title="自定义标题" />)
    })
    expect(screen.getByText('自定义标题')).toBeInTheDocument()
    // title 优先，不应显示面包屑
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
  })

  // ─── 显式 breadcrumbs 属性 ───

  it('传入 breadcrumbs 时应使用显式面包屑', async () => {
    await act(async () => {
      render(
        <Header
          breadcrumbs={[
            { label: '组织管理', href: '/settings' },
            { label: '岗位权限' },
          ]}
        />
      )
    })
    expect(screen.getByText('组织管理')).toBeInTheDocument()
    expect(screen.getByText('岗位权限')).toBeInTheDocument()
    // 不应显示路由推断的面包屑
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
  })

  it('390 顶栏：多级面包屑在窄屏只保留当前页末项，避免一字一行（UI-03）', async () => {
    await act(async () => {
      render(
        <Header
          breadcrumbs={[
            { label: '首页', href: '/dashboard' },
            { label: '订单/商品', href: '/orders' },
            { label: '订单管理', href: '/orders' },
            { label: '订单详情' },
          ]}
        />
      )
    })
    const firstCrumb = screen.getByText('首页').closest('div')!
    expect(firstCrumb.className).toContain('hidden')
    expect(firstCrumb.className).toContain('sm:flex')
    const lastCrumb = screen.getByText('订单详情').closest('span')!
    expect(lastCrumb.className).toContain('truncate')
    const nav = document.querySelector('nav')!
    expect(nav.className).toContain('min-w-0')
    // 分隔符在窄屏一并隐藏（否则只剩末项时会出现孤立的 `/`）
    screen.queryAllByText('/').forEach((separator) => {
      expect(separator.className).toContain('hidden')
      expect(separator.className).toContain('sm:inline')
    })
  })

  it('breadcrumbs 中包含 href 的项应为可点击链接', async () => {
    await act(async () => {
      render(
        <Header
          breadcrumbs={[
            { label: '父级', href: '/parent' },
            { label: '子级' },
          ]}
        />
      )
    })
    const link = screen.getByText('父级').closest('a')
    expect(link).toBeInTheDocument()
    expect(link).toHaveAttribute('href', '/parent')
    // 最后一级不应是链接
    const lastItem = screen.getByText('子级')
    expect(lastItem.closest('a')).toBeNull()
  })

  // ─── 用户信息 ───

  it('应显示用户名', async () => {
    await act(async () => {
      render(<Header />)
    })
    // 用户名在按钮和下拉菜单中各出现一次
    const names = screen.getAllByText('管理员')
    expect(names.length).toBeGreaterThanOrEqual(1)
  })

  it('应显示用户邮箱', async () => {
    await act(async () => {
      render(<Header />)
    })
    // #3099: 下拉卡片改为点击展开，先点击用户按钮
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    expect(screen.getByText('admin@example.com')).toBeInTheDocument()
  })

  it('用户名为空时应显示默认名"管理员"', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: '', name: '', nickname: '' },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    // 默认回退到 "管理员"（name、nickname、username 全为空时）
    const admins = screen.getAllByText('管理员')
    expect(admins.length).toBeGreaterThanOrEqual(1)
  })

  it('用户有 nickname 时应优先显示 nickname', async () => {
    mockUseAuthStore.mockReturnValue({
      user: {
        id: '1',
        username: 'user1',
        name: '',
        nickname: '小李',
      },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    const nicknames = screen.getAllByText('小李')
    expect(nicknames.length).toBeGreaterThanOrEqual(1)
  })

  it('用户信息为空时 email 应回退到 username', async () => {
    mockUseAuthStore.mockReturnValue({
      user: {
        id: '1',
        username: 'user123',
        name: '测试用户',
        email: undefined,
      },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    // #3099: 下拉卡片点击展开后展示账号（email 缺失回退 username；卡片头部子行与手机号行各出现一次）
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    expect(screen.getAllByText('user123').length).toBeGreaterThanOrEqual(1)
  })

  // ─── #3099 用户信息卡片（点击展开）───

  it('点击用户按钮展开下拉卡片，展示 姓名/账号名/岗位/所属企业（#3099；#7272 账号名不再标成手机号）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: {
        id: '1',
        username: '13800138000',
        nickname: '张老板',
        position: '运营',
        tenantName: '生意管家布艺',
      },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    // 初始收起：卡片内容不可见
    expect(screen.queryByText('13800138000')).not.toBeInTheDocument()
    // 点击展开
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    // 姓名（卡片头部 + 按钮各出现一次）
    expect(screen.getAllByText('张老板').length).toBeGreaterThanOrEqual(1)
    // 账号名（issue #7272：取值是 user.username；标签必须是「账号名」而不是「手机号」）
    expect(screen.getByText('账号名')).toBeInTheDocument()
    expect(screen.queryByText('手机号')).toBeNull()
    // 账号只在「账号名」行出现一次（卡片头部副标题不再重复账号 —— 信息不重复）
    expect(screen.getByText('13800138000')).toBeInTheDocument()
    // 岗位
    expect(screen.getByText('运营')).toBeInTheDocument()
    // 所属企业
    expect(screen.getByText('生意管家布艺')).toBeInTheDocument()
  })

  it('用户菜单里有「关于生意管家」：新标签页打开官网关于页（issue #7491）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: '13800138000', nickname: '张老板', tenantName: '生意管家布艺' },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    const about = screen.getByRole('link', { name: /关于生意管家/ })
    expect(about).toHaveAttribute('href', '/about')
    expect(about).toHaveAttribute('target', '_blank')
    expect(about.getAttribute('rel')).toContain('noopener')
  })

  it('非手机号账号（reg_sales）：显示「账号名」+ 账号，副标题放邮箱（#7272 用户截图同形态）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: {
        id: '1',
        username: 'reg_sales',
        nickname: '回归销售',
        email: 'reg_sales@example.com',
        position: '销售',
        tenantName: '词元通达',
      },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    await user.click(screen.getByRole('button', { name: '用户菜单' }))

    expect(screen.getByText('账号名')).toBeInTheDocument()
    expect(screen.queryByText('手机号')).toBeNull()
    expect(screen.getByText('reg_sales')).toBeInTheDocument()
    // 副标题 = 邮箱（账号名已在独立一行，不重复）
    expect(screen.getByText('reg_sales@example.com')).toBeInTheDocument()
  })

  it('再次点击用户按钮收起下拉卡片（#3099）', async () => {
    await act(async () => {
      render(<Header />)
    })
    const trigger = screen.getByRole('button', { name: '用户菜单' })
    await user.click(trigger)
    expect(screen.getByText('退出登录')).toBeInTheDocument()
    await user.click(trigger)
    expect(screen.queryByText('退出登录')).not.toBeInTheDocument()
  })

  // ─── #6339 点击外部收起（回归：原实现是 header 内的 `fixed inset-0` 透明遮罩）───

  it('点击卡片外的任意区域收起下拉卡片（#6339：文档级 mousedown，不依赖 fixed 遮罩）', async () => {
    await act(async () => {
      render(<Header />)
    })
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    expect(screen.getByText('退出登录')).toBeInTheDocument()

    // 为什么断言在 `document.body` 上按下：真实页面里内容区在 header **之外**，而 header 带
    // `backdrop-blur-sm` ⇒ 其内部那个 `fixed inset-0` 遮罩的包含块是 **header 盒子（56px 顶栏）**、
    // 不是视口，内容区点击落不到遮罩上（用户实测：卡片收不回去）。jsdom 不做布局 ⇒ 无法复现命中测试，
    // 但「按下点不在卡片容器内」这一读数与真实浏览器等价 ⇒ 必须由**文档级**监听收起。
    fireEvent.mouseDown(document.body)
    expect(screen.queryByText('退出登录')).not.toBeInTheDocument()
  })

  it('点击卡片内部不收起下拉卡片（#6339：不得误关）', async () => {
    await act(async () => {
      render(<Header />)
    })
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    expect(screen.getByText('退出登录')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByText('所属企业'))
    expect(screen.getByText('退出登录')).toBeInTheDocument()
  })

  it('用户有 avatar 时展示头像图片，无 avatar 时展示姓名首字（#3099）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: '13800138000', nickname: '张老板', avatar: 'https://oss.example.com/a.png' },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    const avatarImg = screen.getByAltText('用户头像')
    expect(avatarImg).toBeInTheDocument()
    expect(avatarImg).toHaveAttribute('src', 'https://oss.example.com/a.png')

    // 无 avatar → 姓名首字
    mockUseAuthStore.mockReturnValue({
      user: { id: '1', username: '13800138000', nickname: '张老板' },
      logout: mockLogout,
    })
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('张')).toBeInTheDocument()
  })

  // ─── 退出登录 ───

  it('点击"退出登录"应调用 logout 并跳转到 /login', async () => {
    mockLogout.mockResolvedValue(undefined)
    await act(async () => {
      render(<Header />)
    })
    // #3099: 下拉卡片点击展开后再点退出登录
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    const logoutBtn = screen.getByText('退出登录')
    await user.click(logoutBtn)
    expect(mockLogout).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(mockRouterPush).toHaveBeenCalledWith('/login')
    })
  })

  // ─── 通知铃铛 ───

  it('应渲染 NotificationBell 子组件', async () => {
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByTestId('notification-bell')).toBeInTheDocument()
  })

  // 顶栏待审批入口（issue #7593）：与通知铃铛**并列**的两条入口（通知 = FYI；审批 = 要动手）
  it('应渲染 ApprovalBell 子组件（顶栏待审批入口）', async () => {
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByTestId('approval-bell')).toBeInTheDocument()
  })

  // ─── Header 结构 ───

  it('应渲染 sticky header 元素', async () => {
    await act(async () => {
      render(<Header />)
    })
    const header = document.querySelector('header')
    expect(header).toBeInTheDocument()
    expect(header?.className).toContain('sticky')
  })

  // ─── 面包屑分隔符 ───

  it('多级面包屑应显示 / 分隔符', async () => {
    // ⚠️ #5877：本用例原来用 `/products`（当时是两级同名面包屑）；现改用真正的多级路径
    //「订单/商品 / 订单管理」，用例强度不变。
    mockPathname = '/orders'
    await act(async () => {
      render(<Header />)
    })
    // 面包屑之间有 / 分隔符
    const separators = screen.getAllByText('/')
    expect(separators.length).toBeGreaterThanOrEqual(1)
  })

  // ─── 更多路由覆盖 ───

  it('/categories 路径面包屑', async () => {
    mockPathname = '/categories'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('商品管理')).toBeInTheDocument()
    expect(screen.getByText('商品分类管理')).toBeInTheDocument()
  })

  // 🔴 2026-10-09（issue #6580）：「加工项管理」「工艺配置」两个菜单项已移除（功能体并入
  // `/settings` 企业基础设置页内的配置域）⇒ 下面四条**旧深链**的兜底面包屑统一改判为
  // **单级「企业基础设置」**（它是**一级项**、没有父组 ⇒ 单级，与 `/products` 同口径）。
  // 判据形态（§15.2「面包屑末项 == 侧边栏菜单名」）一字未动，只换了那个真实存在的菜单名。
  it.each([
    ['/processing'],
    ['/production/processing'],
    ['/production/processing-fees'],
    ['/production/routings'],
  ])('旧深链 %s ⇒ 单级「企业基础设置」面包屑（#6580 菜单项已移除，页面保留为重定向）', async (path) => {
    mockPathname = path
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('企业基础设置')).toBeInTheDocument()
    // 已移除的菜单名 / 已撤销的中转名都不得再渲染
    expect(screen.queryByText('加工项管理')).not.toBeInTheDocument()
    expect(screen.queryByText('工艺配置')).not.toBeInTheDocument()
    expect(screen.queryByText('加工费管理')).not.toBeInTheDocument()
    // 不得回落到 /production 的「作业单」（更具体子路径必须先命中）
    expect(screen.queryByText('作业单')).not.toBeInTheDocument()
    const nav = document.querySelector('nav')!
    expect(nav.textContent).toBe('企业基础设置')
  })

  // 生产管理组面包屑（issue #4357）：加工单并入生产管理组。此前 /production **没有任何面包屑条目**
  // ⇒ 落进兜底分支（当时是「工作台 > 经营看板」），§15.2「面包屑与侧边栏菜单名一致」不成立（本单补）。
  it('/production 路径面包屑（生产管理 > 作业看板，issue #4357 补）', async () => {
    mockPathname = '/production'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('生产管理')).toBeInTheDocument()
    expect(screen.getByText('作业单')).toBeInTheDocument()
    // 不得回落成兜底面包屑（#7087 起兜底 = 单级「经营报表」）
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
  })

  it('/production/piecework 路径面包屑（财务 > 计件工资）', async () => {
    mockPathname = '/production/piecework'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('财务')).toBeInTheDocument()
    expect(screen.getByText('计件工资')).toBeInTheDocument()
  })

  // 入库单（issue #5071）：V111（#5034）新增该菜单项时**漏了 Header 的匹配表** ⇒ 该页面包屑
  // 落兜底分支（当时只剩「工作台」一项，实测），§15.2「面包屑与侧边栏菜单名一致」不成立。
  // 🔴 2026-11-06（用户裁定）：入库单**由「供应链」移入「仓储/物料」组**（它是收货后的登记面，属仓）。
  // 面包屑组名必须与菜单组名逐字一致（`Header.tsx` 文件头的硬约束）。
  it('/inbound-orders 路径面包屑（仓储/物料 > 入库单）', async () => {
    mockPathname = '/inbound-orders'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('仓储/物料')).toBeInTheDocument()
    expect(screen.getByText('入库单')).toBeInTheDocument()
    // 不得回落成兜底（#7087 起兜底 = 单级「经营报表」）
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
  })

  // ── issue #5271 新 IA 的面包屑改判（组名跟着菜单走，§15.2）──

  it('/production/remnants 路径面包屑（仓储/物料 > 余料台账）', async () => {
    mockPathname = '/production/remnants'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('仓储/物料')).toBeInTheDocument()
    expect(screen.getByText('余料台账')).toBeInTheDocument()
    // 不得退化成父路径的「作业单」（本表 `find` 取首个命中 ⇒ 顺序敏感）
    expect(screen.queryByText('作业单')).not.toBeInTheDocument()
    expect(screen.queryByText('生产管理')).not.toBeInTheDocument()
  })

  it('/production/saving-board 路径面包屑（仓储/物料 > 省料分析）', async () => {
    mockPathname = '/production/saving-board'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('仓储/物料')).toBeInTheDocument()
    expect(screen.getByText('省料分析')).toBeInTheDocument()
    expect(screen.queryByText('作业单')).not.toBeInTheDocument()
  })

  it('/production/pool 路径面包屑仍是「生产管理 > 批量派单」（不随面料动线搬家）', async () => {
    mockPathname = '/production/pool'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('生产管理')).toBeInTheDocument()
    expect(screen.getByText('批量派单')).toBeInTheDocument()
    expect(screen.queryByText('作业单')).not.toBeInTheDocument()
  })

  // ── issue #5271 移动端抽屉入口（Header 侧）──

  it('传 onOpenMobileNav 时渲染 `mobile-nav-trigger`，点击调该回调', async () => {
    const onOpenMobileNav = vi.fn()
    let container!: HTMLElement
    await act(async () => {
      container = render(<Header onOpenMobileNav={onOpenMobileNav} />).container
    })
    const trigger = screen.getByTestId('mobile-nav-trigger')
    // ⚠️ 必须是 <button>：本页首个 <nav> 仍须是面包屑容器
    //（menu-breadcrumb-coverage.test.tsx 靠 container.querySelector('nav') 取面包屑）
    expect(trigger.tagName).toBe('BUTTON')
    expect(trigger.getAttribute('aria-label')).toBe('打开菜单')
    expect(container.querySelectorAll('nav')).toHaveLength(1)
    // 本用例 pathname = '/'（beforeEach 的缺省）⇒ 面包屑 = 单级「经营报表」（issue #7087 后的口径）
    expect(container.querySelector('nav')!.textContent).toBe('经营报表')

    await user.click(trigger)
    expect(onOpenMobileNav).toHaveBeenCalledTimes(1)
  })

  it('未传 onOpenMobileNav 时不渲染该按钮（可选 prop，桌面端无汉堡）', async () => {
    let container!: HTMLElement
    await act(async () => {
      container = render(<Header />).container
    })
    expect(screen.queryByTestId('mobile-nav-trigger')).toBeNull()
    expect(container.querySelectorAll('nav')).toHaveLength(1)
  })

  // 每日简报（issue #5071 同批实测发现的**同类第二例**）：与入库单同一形态 —— 菜单有、匹配表无。
  // 🔴 2026-10-17（issue #7087）：菜单项**已删除**（`/briefing` 保留为重定向薄壳 → `/dashboard`）
  // ⇒ 匹配表不再为它保留条目，该路径落**未知路径兜底**：单级「经营报表」。
  // 判据形态（§15.2「面包屑末项 == 真实存在的侧边栏菜单名」）一字未动，只换了那个真实存在的菜单名。
  it('/briefing（旧深链，现为重定向薄壳）⇒ 兜底单级「经营报表」（#7087 撤掉该菜单项）', async () => {
    mockPathname = '/briefing'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('经营报表')).toBeInTheDocument()
    // 已删除的菜单名 / 已撤销的组名都不得再渲染
    expect(screen.queryByText('每日简报')).not.toBeInTheDocument()
    expect(screen.queryByText('工作台')).not.toBeInTheDocument()
    expect(document.querySelector('nav')!.textContent).toBe('经营报表')
  })

  it('/processing-orders/{id}/production 面包屑改判到生产管理组（issue #4357；原「订单管理 > 加工单」）', async () => {
    mockPathname = '/processing-orders/JG-20260917-0001/production'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('生产管理')).toBeInTheDocument()
    expect(screen.getByText('生产明细')).toBeInTheDocument()
    // 加工单已不在订单管理组（旧面包屑不得残留）
    expect(screen.queryByText('加工单')).not.toBeInTheDocument()
  })

  it('/knowledge 路径面包屑（#5778 归入客户服务组）', async () => {
    mockPathname = '/knowledge'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('知识库')).toBeInTheDocument()
    expect(screen.queryByText('知识库管理')).not.toBeInTheDocument()
  })

  // 🔴 #5778：售后工单由「交易管理」移入**客户服务**组（与客户列表同类：「服务客户」）
  it('/after-sales 路径面包屑（#5778 归入客户服务组）', async () => {
    mockPathname = '/after-sales'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('售后工单')).toBeInTheDocument()
  })

  it('/chat 路径面包屑（#5778 归入客户服务组）', async () => {
    mockPathname = '/chat'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('生意管家 · 在线对话')).toBeInTheDocument()
    // #3081: /chat/config 页面已删除（合并进企业基础信息），不再有 AI 客服配置面包屑
    expect(screen.queryByText('AI 客服配置')).not.toBeInTheDocument()
  })

  it('/roles 路径面包屑（#2969 岗位权限归入组织管理组）', async () => {
    mockPathname = '/roles'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('组织管理')).toBeInTheDocument()
    expect(screen.getByText('岗位权限')).toBeInTheDocument()
  })

  it('/finance 路径面包屑（2026-11-06：财务对账归入「财务」组）', async () => {
    mockPathname = '/finance'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('财务')).toBeInTheDocument()
    expect(screen.getByText('财务对账')).toBeInTheDocument()
  })

  it('/employees 路径面包屑（#2969 员工管理归入组织管理组）', async () => {
    mockPathname = '/employees'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('组织管理')).toBeInTheDocument()
    expect(screen.getByText('员工管理')).toBeInTheDocument()
  })

  it('/settings 路径面包屑（#6580 企业基础设置升为**一级项** ⇒ 单级）', async () => {
    mockPathname = '/settings'
    await act(async () => {
      render(<Header />)
    })
    // 一级项没有父组 ⇒ 面包屑单级（与 `/products`、`/notifications` 同口径）；
    // 它**不再**归组织管理组（#6580 由组内项升为一级项）。
    expect(screen.getByText('企业基础设置')).toBeInTheDocument()
    expect(screen.queryByText('组织管理')).not.toBeInTheDocument()
    const nav = document.querySelector('nav')!
    expect(nav.textContent).toBe('企业基础设置')
  })

  // 🔴 issue #6580：「参数总览」一级项已撤掉（`/settings/params` 只作旧链兼容、重定向回 `/settings`）
  // ⇒ 该路径的兜底面包屑随之删除，落回 `/settings` 那条 ⇒ **单级**「企业基础设置」。
  it('/settings/params（旧深链）回退「企业基础设置」单级面包屑（#6580 撤掉该一级项）', async () => {
    mockPathname = '/settings/params'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getAllByText('企业基础设置')).toHaveLength(1)
    expect(screen.queryByText('参数总览')).not.toBeInTheDocument()
    expect(screen.queryByText('组织管理')).not.toBeInTheDocument()
    // 单级 = 整个面包屑容器里没有分隔符（不是「碰巧只剩一项」）
    const nav = document.querySelector('nav')!
    expect(nav.textContent).toBe('企业基础设置')
  })

  it('/agent-workspace 未知子路径回退「客服工作台」面包屑（#3081 快捷回复占位页已删除）', async () => {
    mockPathname = '/agent-workspace/unknown'
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByText('客户服务')).toBeInTheDocument()
    expect(screen.getByText('客服工作台')).toBeInTheDocument()
    expect(screen.queryByText('快捷回复')).not.toBeInTheDocument()
  })

  // 🔴 issue #7198：扫码是**跨设备交接的工具**，不是一条配置 ⇒ 主入口移到顶栏（任何页面一键弹码）；
  // issue #7212：设置页的入口块也整块移除（扫码只在顶栏）。判据只钉「顶栏真的挂了它」，
  // 弹层行为由 components/MobileEntry.test.tsx 承担。
  it('顶栏带「手机端入口」按钮（#7198 主入口），且默认不画码', async () => {
    await act(async () => {
      render(<Header />)
    })
    expect(screen.getByRole('button', { name: '手机端入口' })).toBeInTheDocument()
    expect(screen.queryByTestId('bmini-h5-qr')).toBeNull()
  })

  // ── F6（issue #10564）：订单子路由的专用末级面包屑（必须排在 /orders 规则前）──

  it.each([
    ['/orders/new', '新增订单'],
    ['/orders/ORD-20261226-0001', '订单详情'],
    ['/orders/ORD-20261226-0001/edit', '修改订单'],
  ])('F6：%s 的面包屑末项 =「%s」（不再一律是「订单管理」）', async (path, leaf) => {
    mockPathname = path
    await act(async () => {
      render(<Header />)
    })
    const nav = document.querySelector('nav')!
    expect(nav.textContent).toBe(`订单/商品/订单管理/${leaf}`)
    // 末项是当前页节点（span），不是链接
    expect(screen.getByText(leaf).closest('a')).toBeNull()
    // 不恢复可见页面标题（PageHeader 仍 sr-only；由订单包守，这里只钉 Header 没加 h1）
    expect(document.querySelector('header h1')).toBeNull()
  })

  it('F6 负控：/orders/import 不被误判成「订单详情」，仍回退到「订单管理」', async () => {
    mockPathname = '/orders/import'
    await act(async () => {
      render(<Header />)
    })
    expect(document.querySelector('nav')!.textContent).toBe('订单/商品/订单管理')
    expect(screen.queryByText('订单详情')).toBeNull()
  })

  it('F6 类级：三条订单子路由规则都必须排在 `/orders` 兜底规则之前（顺序回归 ⇒ 当场红）', () => {
    const src = readFileSync(join(__dirname, '../../../src/components/layout/Header.tsx'), 'utf8')
    const table = src.slice(src.indexOf('const ROUTE_BREADCRUMB_MAP'), src.indexOf('function resolveBreadcrumbs'))
    const generic = table.indexOf("p.startsWith('/orders')")
    expect(generic).toBeGreaterThan(-1)
    for (const leaf of ["label: '新增订单'", "label: '订单详情'", "label: '修改订单'"]) {
      const idx = table.indexOf(leaf)
      expect(idx, `ROUTE_BREADCRUMB_MAP 缺 ${leaf}`).toBeGreaterThan(-1)
      expect(idx, `${leaf} 必须排在 /orders 兜底规则之前`).toBeLessThan(generic)
    }
  })

  // ── F23（issue #10564）：用户菜单最小帮助入口 ──

  it('F23：用户菜单提供「使用帮助」，点击后打开既有生意管家助手（不新建帮助页/路由）', async () => {
    await act(async () => {
      render(<Header />)
    })
    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    const help = screen.getByRole('button', { name: '使用帮助' })
    await user.click(help)
    expect(mockOpenAssistant).toHaveBeenCalledTimes(1)
    // 菜单收起（与退出登录/关于链接同一套收起行为）
    expect(screen.queryByText('退出登录')).not.toBeInTheDocument()
    // 没有新增帮助路由链接
    expect(screen.queryByRole('link', { name: '使用帮助' })).toBeNull()
  })
})
