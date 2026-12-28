// case_ids: UI-011, UI-023, UI-132, UI-156
/**
 * FloatingAssistant 组件测试 — 重构后版本
 *
 * 覆盖：FAB 打开/关闭、最小化/还原、标题栏按钮、最小化浮窗拖拽移动/缩放/越界钳制、
 * FAB 缩到右侧隐藏 / 重新唤出（UI-156）
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'

// Mock dependencies
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))

vi.mock('@/components/icons/MibaoLogo', () => ({
  MibaoLogo: ({ size }: { size: number }) => <span data-testid="mibao-logo" data-size={size} />,
}))

vi.mock('@/lib/utils', () => ({ cn: (...args: any[]) => args.filter(Boolean).join(' ') }))

// Mock chat store —— **响应式**（issue #8236：浮窗开关已从组件本地 state 提升到 store）。
// 静态 mock 不行：`openAssistant()` 改了 mock 里的值、组件不重渲染 ⇒ 面板永远打不开。
const { mockFetchSessions } = vi.hoisted(() => ({ mockFetchSessions: vi.fn() }))
vi.mock('@/store/chat', async () => {
  const { useSyncExternalStore } = await import('react')
  const listeners = new Set<() => void>()
  let state: any = {
    assistantOpen: false,
    assistantDraft: null,
    fetchSessions: mockFetchSessions,
    createSession: vi.fn(),
    sendMessage: vi.fn(),
    sessions: [],
    currentSessionId: null,
    messages: [],
    isStreaming: false,
    isLoadingSessions: false,
    isLoadingMessages: false,
  }
  const set = (patch: any) => {
    state = { ...state, ...patch }
    listeners.forEach((cb) => cb())
  }
  state.openAssistant = (draft?: string) => set({ assistantOpen: true, assistantDraft: draft ?? null })
  state.closeAssistant = () => set({ assistantOpen: false })
  state.consumeAssistantDraft = () => {
    const draft = state.assistantDraft
    if (draft) set({ assistantDraft: null })
    return draft
  }
  const subscribe = (cb: () => void) => {
    listeners.add(cb)
    return () => { listeners.delete(cb) }
  }
  const useChatStore: any = (selector?: (s: any) => any) =>
    useSyncExternalStore(
      subscribe,
      () => (selector ? selector(state) : state),
      () => (selector ? selector(state) : state),
    )
  useChatStore.getState = () => state
  useChatStore.setState = (patch: any) => set(patch)
  return { useChatStore }
})

// Mock chat components
vi.mock('@/components/chat/SessionList', () => ({ default: () => <div data-testid="session-list">SessionList</div> }))
vi.mock('@/components/chat/ChatArea', () => ({ default: () => <div data-testid="chat-area">ChatArea</div> }))

import FloatingAssistant from '@/components/ai-assistant/FloatingAssistant'
import { useChatStore } from '@/store/chat'

describe('FloatingAssistant', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    Element.prototype.scrollIntoView = vi.fn()
    // 每个用例从「关闭」开始（store 是跨用例共享的模块级状态）
    ;(useChatStore as any).setState({ assistantOpen: false, assistantDraft: null })
  })

  it('默认状态下只显示 FAB 按钮', () => {
    render(<FloatingAssistant />)

    expect(screen.getByTitle('打开生意管家')).toBeInTheDocument()
    expect(screen.queryByText('生意管家 · 企业智能生产管家')).not.toBeInTheDocument()
  })

  it('点击 FAB 打开面板，居中大窗两栏布局', () => {
    render(<FloatingAssistant />)

    fireEvent.click(screen.getByTitle('打开生意管家'))

    // 面板标题可见
    expect(screen.getByText('生意管家 · 企业智能生产管家')).toBeInTheDocument()
    // 居中大窗：会话列表 + 聊天区两栏
    expect(screen.getByTestId('session-list')).toBeInTheDocument()
    expect(screen.getByTestId('chat-area')).toBeInTheDocument()
    // FAB 在面板打开时隐藏
    expect(screen.queryByTitle('打开生意管家')).not.toBeInTheDocument()
  })

  it('点击居中遮罩关闭面板', () => {
    render(<FloatingAssistant />)

    fireEvent.click(screen.getByTitle('打开生意管家'))
    expect(screen.getByText('生意管家 · 企业智能生产管家')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('float-assistant-overlay'))
    expect(screen.queryByText('生意管家 · 企业智能生产管家')).not.toBeInTheDocument()
  })

  it('点击关闭按钮收起面板', () => {
    render(<FloatingAssistant />)

    fireEvent.click(screen.getByTitle('打开生意管家'))
    expect(screen.getByText('生意管家 · 企业智能生产管家')).toBeInTheDocument()

    fireEvent.click(screen.getByTitle('关闭'))
    expect(screen.queryByText('生意管家 · 企业智能生产管家')).not.toBeInTheDocument()
  })

  it('打开面板时自动加载会话列表', () => {
    render(<FloatingAssistant />)

    fireEvent.click(screen.getByTitle('打开生意管家'))

    expect(mockFetchSessions).toHaveBeenCalled()
  })

  // ── UI-021：最小化浮窗尺寸自适应 / 缩放把手 / 越界钳制 ──

  function setViewport(width: number, height: number) {
    Object.defineProperty(window, 'innerWidth', { value: width, writable: true, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: height, writable: true, configurable: true })
  }

  function openMinimized() {
    render(<FloatingAssistant />)
    fireEvent.click(screen.getByTitle('打开生意管家'))
    fireEvent.click(screen.getByTitle('收起'))
    return screen.getByTestId('float-minimized-window')
  }

  it('最小化浮窗默认高度按视口自适应（宽 400、高不低于 600、上限 760）', () => {
    setViewport(1024, 1080)
    const win = openMinimized()
    expect(win.style.width).toBe('400px')
    expect(win.style.height).toBe('760px')
  })

  it('小视口下浮窗默认高度不超过视口（贴边不留白）', () => {
    setViewport(1024, 768)
    const win = openMinimized()
    expect(win.style.height).toBe('614px')
  })

  it('最小化浮窗默认位置贴底 —— 无底部预留空间（#3106）', () => {
    setViewport(1024, 768)
    const win = openMinimized()
    // 默认高度 614 → 默认 top = 768 - 614 = 154px（贴底，去掉原 -80px 底部预留）
    expect(win.style.top).toBe('154px')
    // 右侧保留 16px 边距（1024 - 400 - 16 = 608）
    expect(win.style.left).toBe('608px')
  })

  it('底部把手拖拽可调整最小化浮窗高度，松开后持久化尺寸', () => {
    setViewport(1024, 768)
    const win = openMinimized()
    const bottom = screen.getByTestId('float-minimized-resize-bottom')
    fireEvent.mouseDown(bottom, { clientY: 700 })
    fireEvent.mouseMove(document, { clientY: 760 })
    expect(win.style.height).toBe('674px')
    expect(win.style.width).toBe('400px')
    fireEvent.mouseUp(document)
    const saved = JSON.parse(localStorage.getItem('mibao_minimized_size')!)
    expect(saved.h).toBe(674)
    expect(saved.w).toBe(400)
  })

  it('右下角把手斜向拖拽时宽度与高度同步调整', () => {
    setViewport(1024, 768)
    const win = openMinimized()
    const corner = screen.getByTestId('float-minimized-resize-corner')
    expect(corner.style.cursor).toBe('nwse-resize')
    fireEvent.mouseDown(corner, { clientX: 900, clientY: 700 })
    fireEvent.mouseMove(document, { clientX: 960, clientY: 740 })
    expect(win.style.width).toBe('460px')
    expect(win.style.height).toBe('654px')
    fireEvent.mouseUp(document)
    expect(JSON.parse(localStorage.getItem('mibao_minimized_size')!).w).toBe(460)
    expect(JSON.parse(localStorage.getItem('mibao_minimized_size')!).h).toBe(654)
  })

  it('拖拽移动按当前浮窗尺寸钳制 —— 可贴满左右/上下极限不留白', () => {
    setViewport(1024, 768)
    const win = openMinimized()
    fireEvent.mouseDown(screen.getByText('生意管家'), { clientX: 500, clientY: 500 })
    fireEvent.mouseMove(document, { clientX: 5000, clientY: 5000 })
    expect(win.style.left).toBe('624px')   // 1024 - 400
    expect(win.style.top).toBe('154px')    // 768 - 614
    fireEvent.mouseMove(document, { clientX: -500, clientY: -500 })
    expect(win.style.left).toBe('0px')
    expect(win.style.top).toBe('0px')
    fireEvent.mouseUp(document)
  })

  it('存储的越界位置在打开时自动钳回可见区域', () => {
    setViewport(1024, 768)
    localStorage.setItem('mibao_minimized_pos', JSON.stringify({ x: 9999, y: -9999 }))
    const win = openMinimized()
    expect(win.style.left).toBe('624px')
    expect(win.style.top).toBe('0px')
  })

  // ── 全屏（最大化）模式：尺寸归视口所有 — 历史 px 残留不得覆盖（issue #7508） ──
  //
  // 缺陷类：模式自有布局契约（全屏 = 铺满视口）被持久化的用户控件状态（拖拽过的 px 宽高）覆盖 ⇒
  // 「点了最大化却还是一个小窗，右上角还露着底下的页面」。之所以「换一台电脑就正常」：
  // mibao_chat_panel_width/height 存在**本机** localStorage，别的机器没有残留。
  function openFullscreen() {
    render(<FloatingAssistant />)
    fireEvent.click(screen.getByTitle('打开生意管家'))
    fireEvent.click(screen.getByTitle('全屏'))
    return screen.getByTestId('chat-panel-resize-container')
  }

  it('全屏铺满视口 —— 历史 px 宽高（mibao_chat_panel_*）不得覆盖', () => {
    setViewport(1440, 900)
    localStorage.setItem('mibao_chat_panel_width', '620')
    localStorage.setItem('mibao_chat_panel_height', '480')
    const panel = openFullscreen()
    expect(panel.style.width).toBe('100%')
    expect(panel.style.height).toBe('100%')
  })

  it('全屏不渲染任何缩放手柄（最大化态不该还能被拖成小窗）', () => {
    setViewport(1440, 900)
    localStorage.setItem('mibao_chat_panel_width', '620')
    localStorage.setItem('mibao_chat_panel_height', '480')
    openFullscreen()
    expect(screen.queryByTestId('chat-panel-resize-handle-top')).toBeNull()
    expect(screen.queryByTestId('chat-panel-resize-handle')).toBeNull()
    expect(screen.queryByTestId('chat-panel-resize-handle-horizontal')).toBeNull()
    expect(screen.queryByTestId('chat-panel-resize-handle-corner')).toBeNull()
  })

  it('全屏无遮罩（最大化不留模态底）、退出全屏恢复遮罩与历史尺寸', () => {
    setViewport(1440, 900)
    localStorage.setItem('mibao_chat_panel_width', '620')
    localStorage.setItem('mibao_chat_panel_height', '480')
    const panel = openFullscreen()
    expect(screen.queryByTestId('float-assistant-overlay')).toBeNull()

    fireEvent.click(screen.getByTitle('退出全屏'))
    expect(screen.getByTestId('float-assistant-overlay')).toBeInTheDocument()
    expect(panel.style.width).toBe('620px')
    expect(panel.style.height).toBe('480px')
    // 退出全屏后缩放手柄回来（恢复可调整）
    expect(screen.getByTestId('chat-panel-resize-handle')).toBeInTheDocument()
  })

  it('无历史尺寸时全屏同样铺满（对照：不是靠清缓存才正常）', () => {
    setViewport(1440, 900)
    const panel = openFullscreen()
    expect(panel.style.width).toBe('100%')
    expect(panel.style.height).toBe('100%')
  })

  // ── 类级元守卫：面板**四个模式**的「外观契约」逐格成立（不是只钉全屏那一格） ──
  //
  // 面板是四模式状态机（closed / centered / fullscreen / minimized）。模式一旦**串味**，用户看到的就是
  // 「功能坏了」——本单正是这个形态：fullscreen 的状态确实生效了（无遮罩 + 图标变「退出全屏」），
  // 但几何被历史 px 顶翻 ⇒ 看起来像「点了最大化没反应」。
  // 本文即**登记面**：新增/改动任一模式必须在这张表里加行，否则该模式的外观没有任何断言。
  type ModeChrome = {
    panel: boolean     // 居中大窗 / 全屏 的面板根节点
    overlay: boolean   // 模态遮罩（只有居中态有）
    fab: boolean       // 悬浮球（只有关闭态有）
    minimized: boolean // 最小化浮窗
    handles: boolean   // 缩放手柄（最大化态不许有：否则还能被拖成小窗）
    hiddenTab: boolean // 关闭态的「已缩到右侧」变体：悬浮球收起、贴边唤出条在场（UI-156）
  }

  const MODE_MATRIX: Array<{ mode: string; enter: () => void; chrome: ModeChrome }> = [
    {
      mode: 'closed',
      enter: () => {},
      chrome: { panel: false, overlay: false, fab: true, minimized: false, handles: false, hiddenTab: false },
    },
    {
      // 关闭态的两个分支必须都登记：只钉「FAB 在场」会漏掉「FAB 被收起但唤不出」这种把入口关掉的形态
      mode: 'closed+hidden',
      enter: () => fireEvent.click(screen.getByLabelText('隐藏到右侧')),
      chrome: { panel: false, overlay: false, fab: false, minimized: false, handles: false, hiddenTab: true },
    },
    {
      mode: 'centered',
      enter: () => fireEvent.click(screen.getByTitle('打开生意管家')),
      chrome: { panel: true, overlay: true, fab: false, minimized: false, handles: true, hiddenTab: false },
    },
    {
      mode: 'fullscreen',
      enter: () => {
        fireEvent.click(screen.getByTitle('打开生意管家'))
        fireEvent.click(screen.getByTitle('全屏'))
      },
      chrome: { panel: true, overlay: false, fab: false, minimized: false, handles: false, hiddenTab: false },
    },
    {
      mode: 'minimized',
      enter: () => {
        fireEvent.click(screen.getByTitle('打开生意管家'))
        fireEvent.click(screen.getByTitle('收起'))
      },
      chrome: { panel: false, overlay: false, fab: false, minimized: true, handles: false, hiddenTab: false },
    },
  ]

  it.each(MODE_MATRIX)('模式外观契约 —— $mode', ({ enter, chrome }) => {
    render(<FloatingAssistant />)
    enter()
    expect(screen.queryByTestId('chat-panel-resize-container') !== null).toBe(chrome.panel)
    expect(screen.queryByTestId('float-assistant-overlay') !== null).toBe(chrome.overlay)
    expect(screen.queryByTitle('打开生意管家') !== null).toBe(chrome.fab)
    expect(screen.queryByTestId('float-minimized-window') !== null).toBe(chrome.minimized)
    expect(screen.queryByTestId('chat-panel-resize-handle') !== null).toBe(chrome.handles)
    expect(screen.queryByTestId('float-fab-hidden-tab') !== null).toBe(chrome.hiddenTab)
  })

  // ── FAB 缩到右侧隐藏 / 重新唤出（UI-156，issue #9496）──
  //
  // 契约两条：① 隐藏**必须可逆** —— FAB 是生意管家的常驻唯一入口（UI-011），隐藏态不留下唤出入口
  // 等于把入口关掉；② 偏好**要持久** —— 与 `mibao_minimized_pos/size` 同族，刷新后不该闪回。
  const FAB_HIDDEN_KEY = 'mibao_assistant_fab_hidden'

  it('默认提供「隐藏到右侧」入口；点击后 FAB 收起、右边缘留出可点击的唤出条', () => {
    render(<FloatingAssistant />)
    const anchor = screen.getByTestId('float-fab-anchor')
    const hideControl = screen.getByLabelText('隐藏到右侧')
    // 角标必须**长在浮球上**（同容器 ⇒ 几何上必然重叠），不是页面里另一个孤立控件（issue #9498）
    expect(hideControl.parentElement).toBe(anchor)
    expect(screen.getByTitle('打开生意管家').parentElement).toBe(anchor)

    fireEvent.click(hideControl)

    expect(screen.queryByTitle('打开生意管家')).not.toBeInTheDocument()
    const tab = screen.getByTestId('float-fab-hidden-tab')
    expect(tab).toHaveAccessibleName('展开生意管家')
    expect(localStorage.getItem(FAB_HIDDEN_KEY)).toBe('1')
  })

  it('点击右边缘唤出条 ⇒ FAB 回来、唤出条消失、偏好清除', () => {
    render(<FloatingAssistant />)
    fireEvent.click(screen.getByLabelText('隐藏到右侧'))
    fireEvent.click(screen.getByTestId('float-fab-hidden-tab'))

    expect(screen.getByTitle('打开生意管家')).toBeInTheDocument()
    expect(screen.queryByTestId('float-fab-hidden-tab')).not.toBeInTheDocument()
    expect(localStorage.getItem(FAB_HIDDEN_KEY)).toBeNull()
  })

  it('刷新（重新挂载）后保持隐藏态 —— 不闪回 FAB', () => {
    localStorage.setItem(FAB_HIDDEN_KEY, '1')
    render(<FloatingAssistant />)

    expect(screen.getByTestId('float-fab-hidden-tab')).toBeInTheDocument()
    expect(screen.queryByTitle('打开生意管家')).not.toBeInTheDocument()
  })

  it('隐藏态不影响外部入口：日报卡 openAssistant() 仍能打开面板，关闭后回到隐藏态', () => {
    render(<FloatingAssistant />)
    fireEvent.click(screen.getByLabelText('隐藏到右侧'))

    act(() => { (useChatStore as any).getState().openAssistant() })
    expect(screen.getByText('生意管家 · 企业智能生产管家')).toBeInTheDocument()

    fireEvent.click(screen.getByTitle('关闭'))
    expect(screen.getByTestId('float-fab-hidden-tab')).toBeInTheDocument()
    expect(screen.queryByTitle('打开生意管家')).not.toBeInTheDocument()
  })

  // ── 隐藏控件的设计契约（issue #10722）：与 MibaoLogo 同源品牌深蓝拉手，不再是贴在球上的白底圆角标 ──
  it('隐藏控件是品牌深蓝渐变拉手（白 chevron、从球右缘伸出），不再是独立白底圆角标', () => {
    render(<FloatingAssistant />)
    const hideControl = screen.getByLabelText('隐藏到右侧')
    // 色板与 MibaoLogo 的底色渐变逐值同源（MibaoLogo.tsx 的 mb-bg）
    expect(hideControl.className).toContain('from-[#6a84ac]')
    expect(hideControl.className).toContain('via-[#48618f]')
    expect(hideControl.className).toContain('to-[#2e3d5c]')
    // 右缘拉手形态：右侧圆角、水平伸到球外，垂直居中；左缘搭在球面上
    expect(hideControl.className).toContain('rounded-r-full')
    expect(hideControl.className).toContain('-right-4')
    expect(hideControl.className).toContain('-translate-y-1/2')
    // 拉手在球之上（z-20 > 球 z-10）：球 hover 放大 + 呼吸光环外扩不会拦走拉手点击（首版 z-0 实测 intercept）
    expect(hideControl.className).toContain('z-20')
    expect(hideControl.className).not.toContain('bg-white')
    expect(hideControl.className).not.toContain('border-neutral-200')
    // 图标白色反色 + 右向 chevron（方向语义 = 往右收起）
    expect(hideControl.className).toContain('text-white')
    const chevron = within(hideControl).getByTestId('icon-chevron-right')
    expect(chevron.getAttribute('class')).toContain('w-3.5')
    // 浮球自身 z-10，拉手层级必须高于它
    expect(screen.getByTitle('打开生意管家').className).toContain('z-10')
    // 浮现/隐藏行为不变：平时不可见不接事件，hover/聚焦/触摸才露出
    expect(hideControl.className).toContain('opacity-0')
    expect(hideControl.className).toContain('pointer-events-none')
    expect(hideControl.className).toContain('group-hover/fab:opacity-100')
    expect(hideControl.className).toContain('[@media(pointer:coarse)]:opacity-100')
  })

  // ── 隐藏态唤出条的设计契约（issue #10737）：与隐藏拉手同源品牌深蓝渐变，不再是白底灰边把手 ──
  it('隐藏态唤出条与隐藏拉手同源：品牌深蓝渐变 + 白色 chevron-left，不再是白底灰边把手', () => {
    render(<FloatingAssistant />)
    fireEvent.click(screen.getByLabelText('隐藏到右侧'))
    const tab = screen.getByTestId('float-fab-hidden-tab')
    // 色板与 MibaoLogo / 隐藏拉手逐值同源
    expect(tab.className).toContain('from-[#6a84ac]')
    expect(tab.className).toContain('via-[#48618f]')
    expect(tab.className).toContain('to-[#2e3d5c]')
    // 左缘品牌把手形态：左侧圆角（与右缘拉手镜像），贴右边
    expect(tab.className).toContain('rounded-l-full')
    expect(tab.className).toContain('fixed right-0')
    expect(tab.className).toContain('text-white')
    expect(tab.className).not.toContain('bg-white')
    expect(tab.className).not.toContain('border-neutral-200')
    // 图标白色 + 左向 chevron（方向语义 = 往左展开）
    expect(within(tab).getByTestId('icon-chevron-left').getAttribute('class') ?? '').toContain('w-3.5')
    // hover / focus 仍加宽，几何与展开行为不变
    expect(tab.className).toContain('hover:w-7')
    expect(tab.className).toContain('focus-visible:w-7')
    expect(tab.className).toContain('animate-fab-edge-in')
  })

  it('生意管家机器人图标统一用 MibaoLogo（浮球 / 浮窗头部 / 最小化头部），不再出现 🤖 emoji', () => {
    const { container } = render(<FloatingAssistant />)
    const fabLogo = within(screen.getByTitle('打开生意管家')).getByTestId('mibao-logo')
    expect(fabLogo).toHaveAttribute('data-size', '40')
    expect(container.textContent).not.toContain('🤖')

    fireEvent.click(screen.getByTitle('打开生意管家'))
    expect(screen.getByTestId('mibao-logo')).toHaveAttribute('data-size', '24')
    expect(container.textContent).not.toContain('🤖')

    fireEvent.click(screen.getByTitle('收起'))
    const minLogo = within(screen.getByTestId('float-minimized-window')).getByTestId('mibao-logo')
    expect(minLogo).toHaveAttribute('data-size', '20')
    expect(container.textContent).not.toContain('🤖')
  })
})
