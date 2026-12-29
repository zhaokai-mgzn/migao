// case_ids: UI-028, UI-066
/**
 * 菜单命令面板 ⌘K（`CommandPalette`，issue #5271）——四项新交互中的「菜单搜索」。
 *
 * ## 口径（写判据的事实依据，逐条对应 `CommandPalette.tsx`）
 *
 *   · **空查询 = 全量索引**（不是空白页）：只列**当前用户有权访问**的项；
 *   · 命中面 = 菜单名 ∪ 组名 ∪ `menu.ts` 的 `keywords`（拼音首字母 / 常见叫法）；
 *   · **只列有权项** —— 搜索不是绕过权限的口子（负控：无权限项搜不出来、也不在空查询列表里）；
 *   · 键盘：↑/↓ 移动高亮、Enter 跳转（`router.push`）、Esc 关闭；点遮罩关闭、点结果项跳转 + 关闭；
 *   · 无结果给可读文案，Enter 不得跳转（不崩）。
 *
 * 反 placeholder：断言落在**具体 testid 序列 / 具体 path / 具体高亮类**上，
 * 不用「面板存在」这类空断言（`menu-nav.test.ts` 判纯函数，本文件判组件接线）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

let mockUser: { permissions: string[]; roles?: string[] } = { permissions: ['*'], roles: ['admin'] }
vi.mock('@/store/auth', () => ({
  useAuthStore: () => ({ user: mockUser }),
}))

// F23（issue #10564）：「使用帮助」打开既有生意管家助手（不新建帮助页/路由）
const mockOpenAssistant = vi.fn()
vi.mock('@/store/chat', () => ({
  useChatStore: { getState: () => ({ openAssistant: mockOpenAssistant }) },
}))

const mockPush = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/dashboard',
}))

// 🔴 2026-10-17（issue #7087）：⌘K **不再**拉企业简报配置（`briefingToggle` 随「每日简报」菜单项
// 一起撤掉）。这里保留 `@/lib/api` 的替身并**计数** —— 「一次都没调用」本身就是新形态的判据
//（旧接线回潮 ⇒ 当场红），比直接删掉替身更有判别力。
const mockBriefingGetConfig = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { data: { enabled: true } } })))
vi.mock('@/lib/api', () => ({
  briefingApi: { getConfig: mockBriefingGetConfig },
}))

import CommandPalette from '@/components/layout/CommandPalette'

/**
 * 新 IA 全量 **28 项** + 帮助入口 = **29 项**（**2026-10-17 issue #7087**：**最前席位** → 全部分组 → 尾席位 → 独立项，
 * == `flattenMenu` 顺序；#5939 +「发货单」；#6404 +「库存明细」；#6573 +第二个一级项；
 * **#6580 生产管理组收拢为 3 项、一级项由「参数总览」改为「生产设置」**；
 * **#7087 撤销「工作台」组、经营看板升最前席位、删「每日简报」菜单项**）。
 *
 * 顺序是本表**独立写死**的期望值 ⇒ 组内重排 / 席位落位被无声改回 ⇒ 本用例当场红。
 */
const ALL_KEYS = [
  // 最前席位（issue #7087 + #7376）：⌘K 索引的**前两项**（都在所有分组之前）
  'dashboard',
  // 客户服务（2026-11-06：在线接待 → 售后工单 → 知识库）
  'human-sessions',
  'after-sales',
  'knowledge',
  // 订单/商品（2026-11-06 新组）：订单管理 / 商品管理 / 价格本 / 客户列表
  'orders',
  'products',
  'price-books',
  'customers',
  // 生产管理（2026-11-06：计件工资移出）
  'production-board',
  'production-pool',
  // 质量管理（2026-11-06 正名）
  'quality-inspections',
  'rework-orders',
  // 仓储/物料（2026-11-06：入库单移入并排第一；单据进 → 盘 → 出 → 发，再账 → 台账 → 分析）
  'inbound-orders',
  'stocktakes',
  'outbound-orders',
  'shipments',
  'stock-ledger',
  'production-remnants',
  'production-saving-board',
  // 财务（2026-11-06 新组）
  'finance',
  'production-piecework',
  // 供应链（2026-11-06：采购单 → 供应商）
  'purchase-orders',
  'suppliers',
  // 尾席位「生产设置」（2026-11-06：插在供应链之后、组织管理之前）
  'settings',
  // 组织管理
  'employees',
  'roles',
  'audit-logs',
  // issue #10828：企业资料（组织管理二级菜单）
  'enterprise-profile',
  'notifications',
  // F23（issue #10564）：末尾固定挂一条「使用帮助」（打开既有生意管家助手，不是菜单数据）
  'help',
]

/** 结果区里**实际渲染**的项 key（按 DOM 顺序） */
const renderedKeys = () =>
  Array.from(document.querySelectorAll('[data-testid^="command-palette-item-"]')).map(
    (el) => el.getAttribute('data-testid')!.replace('command-palette-item-', ''),
  )

const input = () => screen.getByTestId('command-palette-input') as HTMLInputElement
const typeQuery = (q: string) => fireEvent.change(input(), { target: { value: q } })
const press = (key: string) => fireEvent.keyDown(input(), { key })
/** 高亮项 = 结果区里带 `bg-primary-50` 的那一项（具体类名，不是「存在性」） */
const highlightedKeys = () =>
  Array.from(document.querySelectorAll('[data-testid^="command-palette-item-"]'))
    .filter((el) => el.className.includes('bg-primary-50'))
    .map((el) => el.getAttribute('data-testid')!.replace('command-palette-item-', ''))

describe('CommandPalette（⌘K 菜单搜索，issue #5271）', () => {
  const mockOnClose = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockUser = { permissions: ['*'], roles: ['admin'] }
  })

  it('open=false ⇒ 面板/输入框/遮罩都不渲染（不占位、不截获键盘）', () => {
    render(<CommandPalette open={false} onClose={mockOnClose} />)
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(screen.queryByTestId('command-palette-input')).toBeNull()
    expect(screen.queryByTestId('command-palette-mask')).toBeNull()
    expect(document.querySelectorAll('[data-testid^="command-palette-item-"]')).toHaveLength(0)
  })

  it('空查询 = 全量索引：列出全部 30 项（含独立项「通知中心」与帮助入口），顺序 = 菜单自身顺序', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    await waitFor(() => expect(renderedKeys()).toHaveLength(30))
    expect(renderedKeys()).toEqual(ALL_KEYS)
    expect(input().value).toBe('')
  })

  it('🔴 索引**第 1 项** = 最前席位「经营看板」（issue #7087，判据 = `flattenMenu` 的 head 参数）', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    await waitFor(() => expect(renderedKeys()).toHaveLength(30))
    // ① 第 1 项就是它（旧形态是「工作台」组的第一项 —— 也是它，但那时它属一个**组**）
    // ① 第 1 项仍是经营看板（登录落点不变）
    expect(renderedKeys()[0]).toBe('dashboard')
    // ② issue #8852：原报表中心并入经营报表 ⇒ 第 2 项是首个分组项（客户服务组的在线接待）
    expect(renderedKeys()[1]).toBe('human-sessions')
    // ③ 默认高亮也在第 1 项身上（键盘路径的第一跳 = 登录落点那一页）
    expect(highlightedKeys()[0]).toBe('dashboard')
    // ③ 它是**一级项**：面板上不显示组名标签（`groupName` 空串）
    const item = screen.getByTestId('command-palette-item-dashboard')
    expect(item.textContent).toContain('经营报表')
    // 对照：组内项照旧显示所属组名（证明「不显示组名」不是渲染坏了）
    expect(screen.getByTestId('command-palette-item-orders').textContent).toContain('订单/商品')
  })

  it('🔴 ⌘K 里取不到「工作台」与「每日简报」（issue #7087）', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    await waitFor(() => expect(renderedKeys()).toHaveLength(30))
    // 已撤销的组名 / 已删除的菜单项都不在（`queryByText` 是**精确**文本匹配 ⇒ 不会误命中
    // 含「工作台」三字的其它文案，如别处的「客服工作台」）
    expect(screen.queryByText('工作台')).toBeNull()
    expect(screen.queryByText('每日简报')).toBeNull()
    // 双路径：`data-testid` 上也不得有这两项
    expect(screen.queryByTestId('command-palette-item-briefing')).toBeNull()
    // 反恒真：同一把尺子对**存在**的项会命中
    expect(screen.getByTestId('command-palette-item-dashboard')).toBeInTheDocument()
    expect(screen.getByTestId('command-palette-item-notifications')).toBeInTheDocument()
  })

  it('空查询 + 受限权限：只列有权项（负控：搜索不是绕过权限的口子）', async () => {
    mockUser = { permissions: ['order:list'], roles: [] }
    render(<CommandPalette open onClose={mockOnClose} />)
    await waitFor(() => expect(renderedKeys()).toHaveLength(5))
    // 面非空（不是「全被过滤光」造成的恒真空集）：订单管理 + **发货单**（#5939：与订单管理同码）
    // + 独立项
    // 🔴 issue #5699（P4）：经营看板要 `dashboard:view` ⇒ 本权限集**无**该码 ⇒ 它（最前席位）不在。
    // F23：帮助入口不依赖菜单权限（打开的是既有助手，不是某条业务路由）⇒ 恒在末尾。
    expect(renderedKeys()).toEqual(['orders', 'price-books', 'shipments', 'notifications', 'help'])
    expect(screen.queryByTestId('command-palette-item-products')).toBeNull()
    expect(screen.queryByTestId('command-palette-item-finance')).toBeNull()
    expect(screen.queryByTestId('command-palette-item-dashboard')).toBeNull()
  })

  it('关键字命中（拼音首字母 `ddlb` ⇒ 订单管理，且显示所属组名）', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('ddlb')
    expect(renderedKeys()).toEqual(['orders'])
    const item = screen.getByTestId('command-palette-item-orders')
    expect(item.textContent).toContain('订单管理')
    expect(item.textContent).toContain('订单/商品')
    // 未命中的项**不出现**（不是只把命中项排前面）
    expect(screen.queryByTestId('command-palette-item-products')).toBeNull()
  })

  it('组名命中：`仓储` ⇒ 「仓储/物料」组的 7 项（顺序 = 组内顺序：入库单 → 盘点单 → 出库单 → 发货单 → 库存明细 → 余料台账 → 省料分析）', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('仓储')
    expect(renderedKeys()).toEqual([
      'inbound-orders',
      'stocktakes',
      'outbound-orders',
      'shipments',
      'stock-ledger',
      'production-remnants',
      'production-saving-board',
    ])
  })

  it('无结果：给可读文案，且列表清空（不是留着上一轮结果）', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('ddlb')
    expect(renderedKeys()).toEqual(['orders'])

    typeQuery('zzz-不存在')
    expect(renderedKeys()).toEqual([])
    expect(screen.getByText('没有匹配的菜单')).toBeInTheDocument()
  })

  it('无权限项**搜不出来**（负控）：`splb`（商品列表）在受限账号下 0 命中', async () => {
    mockUser = { permissions: ['order:list'], roles: [] }
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('splb')
    expect(renderedKeys()).toEqual([])
    expect(screen.getByText('没有匹配的菜单')).toBeInTheDocument()
    // 反恒真：同一输入面在**全量权限**下是搜得到的（证明是权限拦的，不是关键词失效）
    // —— 该对照已在 menu-nav.test.ts 逐值断言（searchMenu(items,'splb') === ['products']）
    typeQuery('ddlb')
    expect(renderedKeys()).toEqual(['orders'])
  })

  it('↑/↓ 移动高亮 + Enter 跳转：router.push 收到**被高亮那一项**的 path', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('lb') // keywords 命中：订单管理(ddlb) / 商品管理(splb) / 客户列表(khlb)
    // 顺序 = **菜单自身顺序**（同档稳定）⇒ 2026-11-06：三项同在「订单/商品」组，
    // 组内顺序 = 订单管理 → 商品管理 → 客户列表。
    expect(renderedKeys()).toEqual(['orders', 'products', 'customers'])
    expect(highlightedKeys()).toEqual(['orders'])

    press('ArrowDown')
    expect(highlightedKeys()).toEqual(['products'])
    press('ArrowDown')
    expect(highlightedKeys()).toEqual(['customers'])

    press('Enter')
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith('/customers')
    expect(mockOnClose).toHaveBeenCalledTimes(1)
  })

  it('↑ 从首项回绕到末项（不是停在原地），Enter 跳到末项', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('lb')   // 多结果集：订单管理 → 商品管理 → 客户列表（顺序 = 菜单自身顺序）
    press('ArrowUp')
    expect(highlightedKeys()).toEqual(['customers'])
    press('Enter')
    expect(mockPush).toHaveBeenCalledWith('/customers')
  })

  it('查询变化 ⇒ 高亮归零（否则会停在越界/错位的下标上）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('lb')
    press('ArrowDown')
    press('ArrowDown')
    // 2026-11-06：lb 命中序 = 订单管理 → 商品管理 → 客户列表，下移两次 = 客户列表
    expect(highlightedKeys()).toEqual(['customers'])

    typeQuery('caiwu') // 单结果集：若不归零，高亮下标会停在 2（越界 ⇒ 无高亮）
    expect(renderedKeys()).toEqual(['finance'])
    expect(highlightedKeys()).toEqual(['finance'])
    press('Enter')
    expect(mockPush).toHaveBeenCalledWith('/finance')
  })

  it('点结果项：跳转 + 关闭（鼠标路径与键盘路径同口径）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    const item = screen.getByTestId('command-palette-item-production-pool')
    expect(within(item).getByText('批量派单')).toBeInTheDocument()

    fireEvent.click(item)
    expect(mockOnClose).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith('/production/pool')
  })

  it('Esc 关闭', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    press('Escape')
    expect(mockOnClose).toHaveBeenCalledTimes(1)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('点遮罩关闭（不跳转）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    fireEvent.click(screen.getByTestId('command-palette-mask'))
    expect(mockOnClose).toHaveBeenCalledTimes(1)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('无结果时 Enter 不跳转、不关闭（不崩、不误跳）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('zzz-不存在')
    expect(renderedKeys()).toEqual([])
    press('Enter')
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockOnClose).not.toHaveBeenCalled()
  })

  it('🔴 ⌘K **不再**拉企业简报配置（issue #7087：旧接线回潮 ⇒ 当场红）', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    await waitFor(() => expect(renderedKeys()).toHaveLength(30))
    // 旧形态：面板打开时调一次 `briefingApi.getConfig()`，用返回值决定「每日简报」是否进索引。
    // 菜单项与菜单级开关机制一起撤掉后，这次请求必须**消失**（过滤器只剩权限一维）。
    expect(mockBriefingGetConfig).not.toHaveBeenCalled()
  })

  it('重新打开清空上次查询（不是把上一轮的搜索词与结果留着）', async () => {
    const { rerender } = render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('ddlb')
    expect(renderedKeys()).toEqual(['orders'])

    rerender(<CommandPalette open={false} onClose={mockOnClose} />)
    rerender(<CommandPalette open onClose={mockOnClose} />)

    await waitFor(() => expect(renderedKeys()).toHaveLength(30))
    expect(input().value).toBe('')
  })

  // ── F23（issue #10564）：命令面板最小帮助入口 ──

  it('F23：「使用帮助」可搜索、可点击，打开既有生意管家助手（不导航到新页面）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('帮助')
    expect(renderedKeys()).toEqual(['help'])
    const help = screen.getByTestId('command-palette-item-help')
    expect(help.textContent).toContain('使用帮助')
    fireEvent.click(help)
    expect(mockOpenAssistant).toHaveBeenCalledTimes(1)
    expect(mockOnClose).toHaveBeenCalledTimes(1)
    expect(mockPush).not.toHaveBeenCalled()
  })

  // ── F26（issue #10564）：焦点管理 / 键盘可达 / 遮罩 / 焦点可见 / 列表语义 ──

  it('F26：打开后初始焦点在输入框；combobox + listbox + aria-activedescendant 暴露当前高亮项', async () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    await waitFor(() => expect(document.activeElement).toBe(input()))
    expect(input()).toHaveAttribute('role', 'combobox')
    const listboxId = input().getAttribute('aria-controls')
    expect(listboxId && listboxId.length > 0).toBe(true)
    expect(document.querySelector('[role="listbox"]')?.getAttribute('id')).toBe(listboxId)
    const activeId = input().getAttribute('aria-activedescendant')
    expect(activeId && activeId.length > 0).toBe(true)
    const active = screen.getByTestId('command-palette-item-dashboard')
    expect(active).toHaveAttribute('id', activeId)
    expect(active).toHaveAttribute('role', 'option')
    expect(active).toHaveAttribute('aria-selected', 'true')
    expect(active.className).toContain('bg-primary-50')
  })

  it('F26：焦点在结果项上时 ↑/↓/Esc 仍生效（keydown 绑在对话框层，不只在 input）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('lb')
    expect(renderedKeys()).toEqual(['orders', 'products', 'customers'])
    const first = screen.getByTestId('command-palette-item-orders')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(highlightedKeys()).toEqual(['products'])
    fireEvent.keyDown(first, { key: 'Escape' })
    expect(mockOnClose).toHaveBeenCalledTimes(1)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('F26：Tab 焦点陷阱在面板内循环（末项 Tab 回到输入框；输入框 Shift+Tab 到末项）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('lb')
    const last = screen.getByTestId('command-palette-item-customers')
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(input())
    input().focus()
    fireEvent.keyDown(input(), { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('F26：关闭后焦点回到打开前的元素', async () => {
    const { rerender } = render(
      <>
        <button data-testid="palette-trigger">打开搜索</button>
        <CommandPalette open={false} onClose={mockOnClose} />
      </>
    )
    const trigger = screen.getByTestId('palette-trigger')
    trigger.focus()
    expect(document.activeElement).toBe(trigger)
    rerender(
      <>
        <button data-testid="palette-trigger">打开搜索</button>
        <CommandPalette open onClose={mockOnClose} />
      </>
    )
    await waitFor(() => expect(document.activeElement).toBe(input()))
    rerender(
      <>
        <button data-testid="palette-trigger">打开搜索</button>
        <CommandPalette open={false} onClose={mockOnClose} />
      </>
    )
    expect(document.activeElement).toBe(trigger)
  })

  it('F26：遮罩是带可读名称的 button（不是裸 div onClick）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    const mask = screen.getByTestId('command-palette-mask')
    expect(mask.tagName).toBe('BUTTON')
    expect(mask).toHaveAttribute('aria-label', '关闭搜索菜单')
    fireEvent.click(mask)
    expect(mockOnClose).toHaveBeenCalledTimes(1)
  })

  it('F26：无结果用 role=status 公告；输入框有 focus-visible 焦点环替代裸 outline-none', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    typeQuery('zzz-不存在')
    expect(screen.getByRole('status')).toHaveTextContent('没有匹配的菜单')
    expect(input().className).toContain('focus-visible:ring')
    expect(input().className).not.toContain('placeholder:text-neutral-400')
  })


  it('F26 复核：命令面板整层 z-[70] 高于助手面板 z-[60]（助手打开时按 ⌘K 也能看到/点到面板）', () => {
    render(<CommandPalette open onClose={mockOnClose} />)
    const dialog = screen.getByTestId('command-palette-dialog')
    expect(dialog.className).toContain('fixed inset-0 z-[70]')
    expect(dialog.className).not.toContain('z-[60]')
  })
})
