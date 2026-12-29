// case_ids: UI-069
import '@testing-library/jest-dom'

// ⚠️ jsdom 30 起（issue #5906 迁移）：**按可访问名定位内联元素时不要再写死空格**。
// 机制：`dom-accessibility-api` 拿子节点的 computed `display` 当名字分隔符
// （`display !== "inline" ? " " : ""`），而 jsdom 26 对没有 UA 规则的 `<span>` 返回**空串**
// （于是每个内联子元素前后都被塞一个空格）、jsdom 30 返回规范初值 `"inline"`（不再塞）。
// ⇒ 同一个 `<span>{step}</span><span>{title}</span>` 按钮，可访问名由 `1 用料与规格` 变成 `1用料与规格`。
// （浏览器里 `<span>` 的 computed display 本就是 `inline` ⇒ jsdom 30 与真机同口径，jsdom 26 的空串是它自己的缺口。）
// 约定：步骤按钮定位串一律写 `/^<标题>/`（issue #10832 起步骤标题前的序号已去掉；仍别写死 `^1 ` 这类序号前缀）。

// issue #5792（第二阶段）：recharts 的 `ResponsiveContainer` 需要 `ResizeObserver`，而 jsdom 不提供。
// ⚠️ 这个坑此前一直没暴露，因为 `OrderStatusChart` 是**从没被任何页面引用的死代码**
//    （端点与组件都写好了、就是没接线）⇒ 把死代码接进页面时，测试立刻报 `ResizeObserver is not defined`。
// 最小 stub：只提供接口形状，不做任何测量（图表在断言里只用标题/合计等文本，不依赖布局尺寸）。
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
}
// issue #4414：部署关键路径上的单测 flake —— CI 负载下 `waitFor`/`findBy*` 的**默认 1s 超时**不够，
// 表现为「数据还没渲染出来」的间歇性红（`deploy-frontend` 的 Unit tests 步会因此挡住整条部署腿）。
// 提到 5s：正常情况仍在毫秒级返回（waitFor 是轮询，不是固定等待），只在真的慢时才多等。
import { configure } from '@testing-library/dom'

configure({ asyncUtilTimeout: 5000 })
import { vi, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

// Node 26 的 experimental localStorage 需 --localstorage-file flag，jsdom 下不可用。
// 提供最小 localStorage stub，保证直接调用 localStorage 的测试（含 store persist）可用。
if (typeof globalThis.localStorage === 'undefined') {
  const storageMap = new Map<string, string>()
  const storage: Storage = {
    get length() { return storageMap.size },
    clear: () => storageMap.clear(),
    getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
    key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
    removeItem: (key: string) => { storageMap.delete(key) },
    setItem: (key: string, value: string) => { storageMap.set(key, value) },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, writable: true, configurable: true })
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', { value: storage, writable: true, configurable: true })
  }
}

// 每个测试后自动清理 DOM
afterEach(() => {
  cleanup()
})

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
}))

// Mock next/router (pages router)
vi.mock('next/router', () => ({
  useRouter: () => ({
    route: '/',
    pathname: '/',
    query: {},
    asPath: '/',
    push: vi.fn(),
    replace: vi.fn(),
    reload: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn().mockResolvedValue(undefined),
    beforePopState: vi.fn(),
    events: {
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
    },
    isFallback: false,
    isLocaleDomain: false,
    isReady: true,
    isPreview: false,
  }),
}))

// Mock sonner toast
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}))

// Mock window.matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})

// Mock Element.prototype.scrollIntoView (jsdom 不支持)
Element.prototype.scrollIntoView = vi.fn()

// Mock lucide-react 图标
const iconStub = (name: string) => {
  const Component = (props: any) => {
    const React = require('react')
    // 忠实模拟真实 lucide-react：svg 自带 `lucide lucide-<name>` class（供 icon 断言用）
    const { className, ...rest } = props || {}
    return React.createElement('span', {
      'data-testid': `icon-${name}`,
      className: className ? `lucide-${name} ${className}` : `lucide-${name}`,
      ...rest,
    })
  }
  Component.displayName = name
  return Component
}

vi.mock('lucide-react', async (importOriginal) => {
  // ⚠️ **必须 spread `...actual`**：本桩是一张**固定名单**，而 `src/` 实际用到的图标会随开发增长。
  // 名单漏一个 ⇒ 所有走到那个组件的套件一起加载失败（实测 `File` / `KeyRound` / `MailOpen`
  // 三个就不在这张 163 个的名单里）。摊开真值后，名单只用来**覆盖**需要自带 testid 的那几个。
  // 类级元守卫：`tests/unit/lucide-mock-closure-guard.test.ts`（issue #7007）。
  const actual = await importOriginal<Record<string, unknown>>()
  return {
  ...actual,
  // 所有项目中使用的图标
  Plus: iconStub('plus'),
  X: iconStub('x'),
  ChevronUp: iconStub('chevron-up'),
  ChevronDown: iconStub('chevron-down'),
  ChevronLeft: iconStub('chevron-left'),
  ChevronRight: iconStub('chevron-right'),
  Search: iconStub('search'),
  Edit: iconStub('edit'),
  Trash2: iconStub('trash2'),
  Eye: iconStub('eye'),
  EyeOff: iconStub('eye-off'),
  Calendar: iconStub('calendar'),
  CalendarDays: iconStub('calendar-days'),
  RefreshCw: iconStub('refresh-cw'),
  MoreHorizontal: iconStub('more-horizontal'),
  Package: iconStub('package'),
  // 入库单（V111，issue #5034）：页面用 PackageOpen（页头/菜单）、Ban（作废按钮）
  PackageOpen: iconStub('package-open'),
  Ban: iconStub('ban'),
  Ruler: iconStub('ruler'),
  Image: iconStub('image'),
  ArrowUpDown: iconStub('arrow-up-down'),
  ClipboardList: iconStub('clipboard-list'),
  ScrollText: iconStub('scroll-text'),
  ClipboardCheck: iconStub('clipboard-check'),
  Users: iconStub('users'),
  MessageSquare: iconStub('message-square'),
  Archive: iconStub('archive'),
  ListChecks: iconStub('list-checks'),
  DollarSign: iconStub('dollar-sign'),
  FileUp: iconStub('file-up'),
  RotateCcw: iconStub('rotate-ccw'),
  Star: iconStub('star'),
  Tags: iconStub('tags'),
  Phone: iconStub('phone'),
  Mail: iconStub('mail'),
  MapPin: iconStub('map-pin'),
  Truck: iconStub('truck'),
  Handshake: iconStub('handshake'),
  // 质量（issue #8086）/ 财务组（2026-11-06 用户裁定）
  ShieldAlert: iconStub('shield-alert'),
  Banknote: iconStub('banknote'),
  // #3102: 下单选客户（选择客户入口）
  UserPlus: iconStub('user-plus'),
  Building2: iconStub('building2'),
  // #3099: 右上角用户卡片（岗位）
  Briefcase: iconStub('briefcase'),
  Shield: iconStub('shield'),
  ShieldCheck: iconStub('shield-check'),
  LogOut: iconStub('log-out'),
  User: iconStub('user'),
  Settings: iconStub('settings'),
  Bell: iconStub('bell'),
  Menu: iconStub('menu'),
  Home: iconStub('home'),
  ShoppingCart: iconStub('shopping-cart'),
  FileText: iconStub('file-text'),
  BarChart3: iconStub('bar-chart3'),
  FileSpreadsheet: iconStub('table2'),
  BookOpen: iconStub('book-open'),
  // AI 记忆入口（issue #9784）
  Brain: iconStub('brain'),
  Scissors: iconStub('scissors'),
  Bot: iconStub('bot'),
  Headphones: iconStub('headphones'),
  LayoutDashboard: iconStub('layout-dashboard'),
  Store: iconStub('store'),
  Boxes: iconStub('boxes'),
  Layers: iconStub('layers'),
  // issue #5582：菜单图标两两不同 —— 售后工单/省料看板/计件工资 三项换图标（漏白名单 ⇒ 渲染 Sidebar 的用例当场抛）
  LifeBuoy: iconStub('life-buoy'),
  TrendingDown: iconStub('trending-down'),
  // 参数总览（issue #6573）：由 `/settings` 的 tab 升为一级菜单项（菜单图标 + 页面 tab 图标同款）
  SlidersHorizontal: iconStub('sliders-horizontal'),
  Coins: iconStub('coins'),
  UserCog: iconStub('usercog'),
  ThumbsUp: iconStub('thumbsup'),
  ThumbsDown: iconStub('thumbsdown'),
  Paperclip: iconStub('paperclip'),
  Info: iconStub('info'),
  LucideIcon: iconStub('lucide-icon'),
  UserCircle: iconStub('user-circle'),
  Monitor: iconStub('monitor'),
  FolderTree: iconStub('folder-tree'),
  Zap: iconStub('zap'),
  Printer: iconStub('printer'),
  // 免驱动直连通道（issue #6439 / #7288）：打印预览页脚的「蓝牙无线打印」按钮用 Bluetooth 图标
  Bluetooth: iconStub('bluetooth'),
  Calculator: iconStub('calculator'),
  AlertTriangle: iconStub('alert-triangle'),
  ArrowRight: iconStub('arrow-right'),
  ArrowUp: iconStub('arrow-up'),
  ArrowDown: iconStub('arrow-down'),
  TrendingUp: iconStub('trending-up'),
  Maximize2: iconStub('maximize2'),
  Minimize2: iconStub('minimize2'),
  Minus: iconStub('minus'),
  Send: iconStub('send'),
  Loader2: iconStub('loader2'),
  FileX: iconStub('file-x'),
  Inbox: iconStub('inbox'),
  Check: iconStub('check'),
  CheckCheck: iconStub('check-check'),
  // #563: components/products 覆盖率补全需要的图标
  GripVertical: iconStub('grip-vertical'),
  GripHorizontal: iconStub('grip-horizontal'),
  Upload: iconStub('upload'),
  // 入库单的期初建账导入（V118 / issue #5153）：页头「期初建账导入」与弹窗「下载模板」
  Download: iconStub('download'),
  ImageIcon: iconStub('image-icon'),
  Bold: iconStub('bold'),
  Italic: iconStub('italic'),
  Underline: iconStub('underline'),
  Heading2: iconStub('heading2'),
  Heading3: iconStub('heading3'),
  List: iconStub('list'),
  ListOrdered: iconStub('list-ordered'),
  Link: iconStub('link'),
  Undo2: iconStub('undo2'),
  Redo2: iconStub('redo2'),
  Type: iconStub('type'),
  Folder: iconStub('folder'),
  FolderOpen: iconStub('folder-open'),
  Pencil: iconStub('pencil'),
  // #567: components/chat 覆盖率补全需要的图标
  Copy: iconStub('copy'),
  StopCircle: iconStub('stop-circle'),
  ImagePlus: iconStub('image-plus'),
  Mic: iconStub('mic'),
  // 输入条统一重设计（issue #2952）：Square 停止 / AudioLines 语音（ArrowUp 已在上方列表）
  Square: iconStub('square'),
  AudioLines: iconStub('audio-lines'),
  PanelRightClose: iconStub('panel-right-close'),
  PanelRightOpen: iconStub('panel-right-open'),
  ShoppingBag: iconStub('shopping-bag'),
  MessageCircle: iconStub('message-circle'),
  Clock: iconStub('clock'),
  CheckCircle: iconStub('check-circle'),
  // #572: chat/config 覆盖率补全需要的图标
  Save: iconStub('save'),
  Edit3: iconStub('edit3'),
  // #564: app-routes-part1 覆盖率补全需要的图标
  ArrowLeft: iconStub('arrow-left'),
  Sparkles: iconStub('sparkles'),
  History: iconStub('history'),
  Receipt: iconStub('receipt'),
  Settings2: iconStub('settings2'),
  CheckCircle2: iconStub('check-circle2'),
  XCircle: iconStub('x-circle'),
  ExternalLink: iconStub('external-link'),
  ArrowUpCircle: iconStub('arrow-up-circle'),
  ArrowDownCircle: iconStub('arrow-down-circle'),
  AlertCircle: iconStub('alert-circle'),
  Pin: iconStub('pin'),
  Hash: iconStub('hash'),
  // UI-021/UI-022/UI-023: 浮窗缩放把手新增图标
  Expand: iconStub('expand'),
  MoveDiagonal: iconStub('move-diagonal'),
  // issue #3468: 智能每日经营简报新增图标
  Newspaper: iconStub('newspaper'),
  Lightbulb: iconStub('lightbulb'),
  ListTodo: iconStub('list-todo'),
  // issue #4203/#4202: 生产管理菜单组 + 补生成工序按钮新增图标（ClipboardCheck 已在上面登记）
  Factory: iconStub('factory'),
  Wrench: iconStub('wrench'),
  // issue #4240: 生产明细页「撤销二维码」入口新增图标
  ShieldOff: iconStub('shield-off'),
  // issue #4726: 生产明细页「生成二维码（测试用）」入口新增图标
  QrCode: iconStub('qr-code'),
  // issue #4307: 「工艺路线」菜单项新增图标（序列编辑的 ArrowUp/ArrowDown/Plus/Trash2 已在上方登记）
  Route: iconStub('route'),
  // issue #4386: 「加工费管理」菜单项新增图标
  BadgeDollarSign: iconStub('badge-dollar-sign'),
  // issue #5191: 「余料台账」菜单项新增图标（漏登记 ⇒ 任何渲染 Sidebar 的用例当场抛
  // `No "Recycle" export is defined on the "lucide-react" mock`，不是静默）
  Recycle: iconStub('recycle'),
  // issue #6291: 官网企业站重设计（首页 / 产品服务 / 关于 / 联系 + 页脚）新增图标。
  // 与 #5191 同因：漏登记 ⇒ 任何渲染这些页面的用例当场抛
  // `No "<Icon>" export is defined on the "lucide-react" mock`（响亮失败，不是静默）。
  BadgeCheck: iconStub('badge-check'),
  Globe: iconStub('globe'),
  Heart: iconStub('heart'),
  Landmark: iconStub('landmark'),
  Lock: iconStub('lock'),
  MessagesSquare: iconStub('messages-square'),
  Rocket: iconStub('rocket'),
  ScanLine: iconStub('scan-line'),
  Shirt: iconStub('shirt'),
  Smartphone: iconStub('smartphone'),
  Sofa: iconStub('sofa'),
  Sprout: iconStub('sprout'),
  Target: iconStub('target'),
  Wallet: iconStub('wallet'),
  // issue #6382: 关于页「技术底座」四张卡新增图标（原「发展历程」段落改版）。
  // Bot / Layers / Wrench 上方已登记，本单只补 MonitorSmartphone。
  // 与 #5191 / #6291 同因：漏登记 ⇒ 渲染关于页的用例当场抛
  // `No "<Icon>" export is defined on the "lucide-react" mock`（响亮失败，不是静默）。
  MonitorSmartphone: iconStub('monitor-smartphone'),
  }
})

// issue #10393：特殊选项目录的接口面在**所有**渲染下单页/打印页/设置页的用例里都会被读到。
// 默认返回升级前的内置目录（17 个语义项 + 余料带回/绑带专属唛），避免每个页面单测都去打真实请求；
// 专测自己用 vi.mocked(optionCatalogApi.list).mockResolvedValueOnce(...) 覆盖。
vi.mock('@/lib/api-option-catalog', async () => {
  const { SPECIAL_OPTIONS, specialOptionDisplayName } = await import('@/lib/order-craft-fields')
  const order: string[] = []
  const namesByKey = new Map<string, string[]>()
  for (const name of SPECIAL_OPTIONS) {
    const key = specialOptionDisplayName(name)
    if (!namesByKey.has(key)) {
      order.push(key)
      namesByKey.set(key, [])
    }
    namesByKey.get(key)!.push(name)
  }
  const groups = order.map((key) => ({
    key,
    names: namesByKey.get(key)!,
    customer_unit_price: null as number | null,
    price_mixed: false,
    order_enabled: true,
    wash_label_print: key === '余料带回' || key === '绑带',
  }))
  const optionCatalogApi = {
    list: vi.fn(async () => ({
      data: { success: true, data: groups.map((g) => ({ ...g, names: [...g.names] })) },
    })),
    update: vi.fn(async (key: string, patch: Record<string, unknown>) => {
      const base =
        groups.find((g) => g.key === key) ??
        {
          key,
          names: [key],
          customer_unit_price: null,
          price_mixed: false,
          order_enabled: true,
          wash_label_print: false,
        }
      const updated = { ...base, ...patch, price_mixed: 'customer_unit_price' in patch ? false : base.price_mixed }
      return { data: { success: true, data: updated } }
    }),
    create: vi.fn(async (params: {
      name: string
      customer_unit_price?: number | null
      order_enabled?: boolean
      wash_label_print?: boolean
    }) => ({
      data: {
        success: true,
        data: {
          key: params.name,
          names: [params.name],
          customer_unit_price: params.customer_unit_price ?? null,
          price_mixed: false,
          order_enabled: params.order_enabled ?? true,
          wash_label_print: params.wash_label_print ?? false,
        },
      },
    })),
    remove: vi.fn(async (key: string) => ({
      data: { success: true, data: { key, deleted: true } },
    })),
  }
  return { optionCatalogApi }
})
