// case_ids: AU-009, ST-001, ST-003, ST-009, ST-010, UI-034, UI-037, UI-054, UI-064, PG-045, UI-217, UI-243, UI-246
/**
 * 生产设置 `/settings` = **配置指挥台**（issue #6580）—— 页面形态与出口行为守卫。
 *
 * ## 2026-10-09 改判说明（形态变了，判据面**只收紧不放宽**）
 *
 * 本页从「4 个 tab 的平铺」改成「顶部配置主线 + 左栏四区八域 + 右栏当前域面板」。原来的断言对象
 * （`企业基础信息` 标题、`基本设置 / AI 客服设置 / 工人端页面 / 通知设置` 四个 tab 按钮、
 * `?tab=params` → `router.replace('/settings/params')`）**已随形态退场** —— 本章按新形态逐条改判，
 * **并新增**下面这些更严的判据：
 *
 * - **首页分组与域入口逐字取域目录**（`CONFIG_GROUPS` / `CONFIG_DOMAINS` 是单一真值源，页面不写死字面量）；
 * - **非当前域不挂载**（§4 首屏纪律：10 个域的表单不能同时上屏）；
 * - **同一屏只有一个就绪度**（`config-readiness` 恰一个 —— 设计 §2 判死线第 2 条）；
 * - **旧 `?tab=` 深链逐条映射到域且**不**再跳走**（仓内口径：旧深链不 404）；
 * - **不持码的域既不渲染也不发请求**（`/[A-Z]-[0-9]+/` 之外的硬要求：域级「看得见 ⇒ 打得开」）；
 * - **徽标与主线同源**（G4）：`config-domain-state-calc` 的文字 ≡ 主线里 `calc` 步的文字。
 *
 * ## 两个 board 为什么在这里是替身
 *
 * `ProcessingBoard` / `ProcessConfigBoard` 由**另一个包**产出（`frontend/admin-web/src/components/production-config/`），
 * 它们的**内部**行为由各自的测试与页面级 e2e 覆盖；本文件判的是**本页的编排**：
 * 哪个域挂哪个组件（`vi.mock` 替身带 testid，域→组件的映射因此可断言）。
 * 用真 board 会把「另一个包的文件还没写完」变成**本包**的红（畸形耦合）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// issue #6580：域按 `requiredCode` 显隐（复用 usePermission）。用可控替身：默认「十个域都看得见」，
// 单条用例翻面（`mockCanSee` 按码返回）。
const mockCanSee = vi.fn<(code?: string) => boolean>(() => true)
vi.mock('@/lib/permission', () => ({
  usePermission: () => ({
    has: (code?: string) => mockCanSee(code),
    permissions: [],
    isAdmin: false,
  }),
}))

// Mock lucide-react — 覆盖本页 + 子面板使用的图标
vi.mock('lucide-react', async (importOriginal) => {
  // ⚠️ 必须 spread `...actual`：本条**显式桩**只列了用到的图标，而模块一旦经 `@/components/ui`
  // 桶（如 `EmptyState`）加载，就会连带 import 它自己的图标（实测炸在缺 `Package`）——
  // 与「整模块 mock `@/components/ui`」同一种病（见 issue #7007）。桩在前 ⇒ 显式 testid 仍然赢。
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return {
    ...actual,
    Building2: stub('building2'),
    Bot: stub('bot'),
    Bell: stub('bell'),
    Save: stub('save'),
    KeyRound: stub('key-round'),
    History: stub('history'),
    ChevronLeft: stub('chevron-left'),
    ChevronRight: stub('chevron-right'),
    ChevronDown: stub('chevron-down'),
    Zap: stub('zap'),
    Package: stub('package'),
    Search: stub('search'),
    FileX: stub('file-x'),
    Inbox: stub('inbox'),
    Loader2: stub('loader2'),
    Plus: stub('plus'),
    Trash2: stub('trash2'),
    Check: stub('check'),
    // issue #3468: 智能每日经营简报图标
    Newspaper: stub('newspaper'),
    // issue #5131 / #6580: 参数面板与域面板用到的图标
    SlidersHorizontal: stub('sliders-horizontal'),
    AlertCircle: stub('alert-circle'),
    ExternalLink: stub('external-link'),
    Pencil: stub('pencil'),
    RefreshCw: stub('refresh-cw'),
    ArrowDown: stub('arrow-down'),
    ArrowUp: stub('arrow-up'),
    Star: stub('star'),
    X: stub('x'),
    FolderTree: stub('folder-tree'),
    // issue #5668: 「手机端入口」卡片图标
    Smartphone: stub('smartphone'),
  }
})

// Mock request（子组件的写面替身）
const mockRequestGet = vi.fn()
const mockRequestPut = vi.fn()
vi.mock('@/lib/request', () => ({
  default: {
    get: (...args: any[]) => mockRequestGet(...args),
    put: (...args: any[]) => mockRequestPut(...args),
  },
}))

// Mock APIs（本页 + 各域子面板）
const mockGetSettings = vi.fn()
const mockUpdateSettings = vi.fn()
const mockGetAiConfig = vi.fn()
const mockUpdateAiConfig = vi.fn()
const mockUploadImage = vi.fn()
const mockGetPaymentQrcodes = vi.fn()
const mockUpdatePaymentQrcode = vi.fn()
// issue #6579：主线读数改成**一个**聚合端点；下面四个旧读面**保留桩**只为负控
// （「页面不再直调它们」这条判据要能读出 0 次调用 —— 删掉桩就只能靠读源码，run-time 面就没了）
const mockGetOperationPositions = vi.fn()
const mockGetRoutings = vi.fn()
const mockGetFeeCombinations = vi.fn()
const mockGetFeeGaps = vi.fn()
const mockGetCraftCalcConfig = vi.fn()
const mockConfigReadiness = vi.fn()
const mockUpdateCraftCalcConfig = vi.fn()
const mockGetSmallItemSpecs = vi.fn()
const mockBriefingGetConfig = vi.fn()
const mockBriefingUpdateConfig = vi.fn()

// issue #7536：白边在**上传时**裁（本单裁定「直接改成上传时裁」）—— 桩成「返回裁好的文件」，
// 这样判据能钉住「上传的是裁后的那份、不是原图」。
const mockTrimWhiteMarginFile = vi.fn()
vi.mock('@/lib/qr-image', () => ({
  trimWhiteMarginFile: (...args: unknown[]) => mockTrimWhiteMarginFile(...args),
}))

vi.mock('@/lib/api', () => ({
  settingsApi: {
    getSettings: (...args: any[]) => mockGetSettings(...args),
    updateSettings: (...args: any[]) => mockUpdateSettings(...args),
    getPaymentQrcodes: (...args: any[]) => mockGetPaymentQrcodes(...args),
    updatePaymentQrcode: (...args: any[]) => mockUpdatePaymentQrcode(...args),
    getAiConfig: (...args: any[]) => mockGetAiConfig(...args),
    updateAiConfig: (...args: any[]) => mockUpdateAiConfig(...args),
  },
  uploadApi: {
    uploadImage: (...args: any[]) => mockUploadImage(...args),
  },
  // 配置主线的五个生产域读面（issue #6573 / #6580）
  productionApi: {
    getOperationPositions: (...args: any[]) => mockGetOperationPositions(...args),
    getRoutings: (...args: any[]) => mockGetRoutings(...args),
    getFeeCombinations: (...args: any[]) => mockGetFeeCombinations(...args),
    getFeeGaps: (...args: any[]) => mockGetFeeGaps(...args),
    getCraftCalcConfig: (...args: any[]) => mockGetCraftCalcConfig(...args),
    updateCraftCalcConfig: (...args: any[]) => mockUpdateCraftCalcConfig(...args),
    // 两个 board 的读面（替身不由这里取，但模块形状必须完整 —— 页面 import 了它们）
    getOperationsCatalog: vi.fn().mockResolvedValue({ data: { data: null } }),
    getRouteRules: vi.fn().mockResolvedValue({ data: { data: [] } }),
    getRouteRuleOptions: vi.fn().mockResolvedValue({ data: { data: {} } }),
  },
  processingItemApi: {
    getProcessingItems: vi.fn().mockResolvedValue({ data: { data: { items: [] } } }),
  },
  processingCategoryApi: {
    getProcessingCategories: vi.fn().mockResolvedValue({ data: { data: [] } }),
  },
  cuttingHeightApi: { get: vi.fn().mockResolvedValue({ data: { data: null } }) },
  // §22 P4 阈值试算（算料域会挂载试算块；配置里没有阈值时不会发请求，mock 仍须在）
  autoFeaturesApi: {
    preview: () => Promise.resolve({ data: { success: true, data: { auto_features: [] } } }),
  },
  // 余料域的内联参数（小件用料尺寸表）
  remnantApi: {
    smallItemSpecs: (...args: any[]) => mockGetSmallItemSpecs(...args),
    putSmallItemSpecs: () => Promise.resolve({ data: { success: true, data: null } }),
  },
  briefingApi: {
    getConfig: (...args: any[]) => mockBriefingGetConfig(...args),
    updateConfig: (...args: any[]) => mockBriefingUpdateConfig(...args),
  },
}))

// issue #6579：配置就绪度端点（单开的接口模块 —— `lib/api.ts` 有行数棘轮）
vi.mock('@/lib/api-config-readiness', () => ({
  configReadinessApi: {
    get: (...args: any[]) => mockConfigReadiness(...args),
  },
}))

// Mock next/link
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

// Mock 图片尺寸读取（jsdom 无法真实解码图片）
const mockReadImageDimensions = vi.fn()
vi.mock('@/lib/image-dimensions', () => ({
  readImageDimensions: (...args: any[]) => mockReadImageDimensions(...args),
}))

// Mock next/navigation（searchParams 可逐用例控制，供 ?domain= / 旧 ?tab= 用例）
const mockRouterPush = vi.fn()
const mockRouterReplace = vi.fn()
const mockSearchParams = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush, replace: mockRouterReplace }),
  useSearchParams: () => mockSearchParams(),
  usePathname: () => '/settings',
}))

// Mock auth store（#3099：保存企业信息后刷新用户信息，侧边栏/右上角即时同步）
const mockFetchUserInfo = vi.fn()
vi.mock('@/store/auth', () => ({
  useAuthStore: Object.assign(() => ({ user: null }), {
    getState: () => ({ fetchUserInfo: mockFetchUserInfo }),
  }),
}))

// Mock dayjs
vi.mock('dayjs', () => ({
  default: (date?: any) => ({
    format: (fmt: string) => date ? '2026-06-19 12:00' : '',
  }),
}))

// Mock sonner
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
import { toast } from 'sonner'

// 各域挂的功能体由**别的包**产出（见文件头）。本文件判「域 → 组件」的编排 ⇒ 用替身，
// 替身的 testid 就是那些域面板的机器读数。
// ⚠️ issue #6585：`processing-fee` 一个域拆成两个（加工项与分类 / 加工费组合）⇒ 替身也随之拆成两个。
vi.mock('@/components/production-config/ProcessingItemsPanel', () => ({
  default: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="stub-processing-items" data-embedded={String(!!embedded)} />
  ),
}))
vi.mock('@/components/production-config/FeeCombinationsPanel', () => ({
  default: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="stub-fee-combinations" data-embedded={String(!!embedded)} />
  ),
}))
// 单据抬头管理（issue #10373）：面板自身行为由 DocHeadersPanel.test.tsx 覆盖；
// 本文件只判「企业信息域里挂上了它、并把当前公司名称作为新增时的默认值传下去」。
vi.mock('@/components/settings/DocHeadersPanel', () => ({
  default: ({ defaultCompanyName }: { defaultCompanyName?: string }) => (
    <div data-testid="stub-doc-headers" data-company={defaultCompanyName ?? ''} />
  ),
}))
// v2（#6585）：生产执行三个域各自挂**独立面板**（不再整块挂自带页签的 board）
vi.mock('@/components/production-config/OperationPricePanel', () => ({
  OperationPricePanel: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="stub-operation-price-panel" data-embedded={String(!!embedded)} />
  ),
}))
vi.mock('@/components/production-config/RoutingsPanel', () => ({
  RoutingsPanel: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="stub-routings-panel" data-embedded={String(!!embedded)} />
  ),
}))
vi.mock('@/components/production-config/CuttingHeightPanel', () => ({
  CuttingHeightPanel: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="stub-cutting-height-panel" data-embedded={String(!!embedded)} />
  ),
}))
import SettingsPage from '@/app/(dashboard)/settings/page'
import EnterpriseProfilePage from '@/app/(dashboard)/settings/enterprise/page'
import { calcReadErrorCopy } from '@/app/(dashboard)/settings/page'
import {
  CONFIG_DOMAINS,
  CONFIG_GROUPS,
  domainsOfGroup,
  optionalDomains,
  findDomain,
  mainlineStepsOfDomain,
  LEGACY_DOMAIN_ALIASES,
  resolveDomainKey,
  WAYBILL_DOMAIN_ENABLED,
} from '@/lib/config-center-domains'
import { MAINLINE_STEPS } from '@/lib/config-readiness'

/** `request.get` 的返回壳（子面板形状） */
const ok = (data: unknown) => ({ data: { success: true, data } })

/**
 * 服务端聚合端点的一次**事实**载荷（issue #6579）—— 七步的 `facts` + `href`。
 *
 * 三条与真实端点同形的纪律（替身照此实现，否则判据会在假形状上绿）：
 * 1. **只有事实**（计数 / 取值），没有任何三态字符串；
 * 2. 基础路线名的取值域取自 `BASE_ROUTE_NAMES`（不写第二份）；
 * 3. `remnant-sizes` 是**跨码步骤**：调用方不持 `processing:manage` 时服务端**整个不发**这一步。
 */
type ReadinessStepStub = { facts?: Record<string, unknown>; href?: string }

function readinessSteps(): Record<string, ReadinessStepStub> {
  const steps: Record<string, ReadinessStepStub> = {
    operations: { facts: { total: 2, unpriced: 0, orphans: 0 }, href: '/production/routings' },
    routings: { facts: { missing_base_routes: [] }, href: '/production/routings' },
    'default-route': { facts: { count: 1 }, href: '/production/routings' },
    'processing-items': { facts: { total: 4, active: 3 }, href: '/settings?domain=processing-items' },
    'fee-combinations': { facts: { combinations: 3, gaps: 0 }, href: '/production/processing-fees' },
    calc: { facts: { source: 'stored' }, href: '/settings/params' },
  }
  if (mockCanSee('processing:manage')) {
    steps['remnant-sizes'] = { facts: { configured: true, items: 2 }, href: '/settings?domain=remnant-sizes' }
  }
  return steps
}

/** 装一次聚合端点的读数（`mutate` 用来模拟「某一步读不到 / 某步缺席」）。 */
function mockReadiness(mutate?: (steps: Record<string, ReadinessStepStub>) => void) {
  const steps = readinessSteps()
  mutate?.(steps)
  mockConfigReadiness.mockResolvedValue(ok({ steps }))
}

/** 读面全绿（主线应判 7/7；不持 `processing:manage` 时 6/6） */
function mockApiSuccess() {
  mockGetSettings.mockResolvedValue(
    ok({ companyName: '测试企业', logo: '', notificationEnabled: true, code: 'migao', batchDispatchEnabled: false }),
  )
  mockGetAiConfig.mockResolvedValue(ok({ botName: '智能客服', greetingTemplate: '您好' }))
  mockBriefingGetConfig.mockResolvedValue(ok({ enabled: false, generateTime: '06:00' }))
  // 🔴 用 `mockImplementation`（每次调用现算）而不是 `mockResolvedValue`（一次性冻结）：
  // 服务端的步骤集**取决于调用方权限**（跨码步骤），一次性冻结的载荷会让「不持码」的用例
  // 拿到持码的载荷 ⇒ 判据在假形状上红/绿（本文件实测踩过：那条用例 5s 超时）。
  mockConfigReadiness.mockImplementation(() => Promise.resolve(ok({ steps: readinessSteps() })))
  // ⚠️ 读面**整份 13 键**（issue #6825；#7560 起含拼色单开/多开两键）：改前只回 { hem_margin } 一个键 —— 那是「后端只回一个键」
  // 的假形状，会让本页保存那一跳的「全量键」判据**恒真**（缺键是因为夹具本来就缺，不是因为代码对）。
  mockGetCraftCalcConfig.mockResolvedValue(
    ok({
      source: 'stored',
      config: {
        per_fold_single: 0.25,
        per_fold_mixed_times: { '1': 0.65, '2': 0.7 },
        margin_single: 0.2,
        margin_multi: 0.3,
        margin_mixed_single: 0.15,
        margin_mixed_multi: 0.2,
        min_fullness: 1.5,
        tiers: { standard: { fullness: 2, label: '标准工艺' }, economy: { fullness: 1.8, label: '经济工艺' } },
        default_formula: 'pleat',
        hem_margin: 0.4,
        join_band_max_gap: 0.06,
        meters_rounding_step: 0.1,
        oversize_width_threshold: 6,
        oversize_height_threshold: 4,
      },
    }),
  )
  mockGetSmallItemSpecs.mockResolvedValue(
    ok({ configured: false, items: [], notice: '未配置小件用料尺寸 ⇒ 不产生匹配建议' }),
  )
}

/** 左栏实际可见的域（issue #9573：物流取号域暂不开放 ⇒ 页面隐藏；开放时把常量置 true）。 */
const VISIBLE_DOMAINS = CONFIG_DOMAINS.filter(
  (d) => d.key !== 'logistics' || WAYBILL_DOMAIN_ENABLED,
)

/** 首页（目录 + 体检；不传 `?domain=`） */
function renderHub() {
  mockSearchParams.mockReturnValue(new URLSearchParams())
  return render(<SettingsPage />)
}

/** 域子页（`?domain=<key>` 直达） */
function renderDomain(key: string) {
  mockSearchParams.mockReturnValue(new URLSearchParams(`domain=${key}`))
  return render(<SettingsPage />)
}

/** 企业资料页（issue #10828：组织管理二级菜单 /settings/enterprise，收款码并入本页） */
function renderEnterprise() {
  return render(<EnterpriseProfilePage />)
}

/** 首页里某个域的入口（必配 = 组内行 `config-domain-entry-*`，选配 = 卡片 `config-domain-card-*`） */
function domainEntry(key: string) {
  return (
    screen.queryByTestId(`config-domain-entry-${key}`) ??
    screen.queryByTestId(`config-domain-card-${key}`)
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockCanSee.mockImplementation(() => true)
  mockApiSuccess()
  mockSearchParams.mockReturnValue(new URLSearchParams())
  mockReadImageDimensions.mockResolvedValue({ width: 128, height: 128 })
  // jsdom 有 history，但清掉每条用例的调用记录（切域判据要读它）
  window.history.replaceState(null, '', '/settings')
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 1：顶部配置主线（G1）—— 唯一一个就绪面，常驻一行
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 1：配置主线（G1 / §4 P1）—— 一屏只有一个就绪度', () => {
  it('进页第一眼：标题 + 主线一行摘要（折叠态逐项不渲染）', async () => {
    render(<SettingsPage />)
    // 新形态的页头（原「企业基础信息」改名 —— 菜单三源同构由别的包负责，这里判本页文案）
    expect(screen.getByRole('heading', { name: '生产设置' })).toBeInTheDocument()
    // issue #10805：页头副标题文案已按审计移除
    expect(
      screen.queryByText('把这家店的报价、生产与门店规则告诉系统：先看还缺什么，再按类进入配置。'),
    ).toBeNull()

    const headline = screen.getByTestId('config-readiness-headline')
    // 加载期**不谎报**
    expect(headline).toHaveTextContent('配置主线读取中…')
    await waitFor(() => expect(headline).toHaveTextContent('配置已完成 7/7'))
    // 折叠态：逐项 DOM **不渲染**（§31 P1；CSS 隐藏不算）
    expect(screen.queryByTestId('config-readiness-list')).toBeNull()
    for (const s of MAINLINE_STEPS) {
      expect(screen.queryByTestId(`readiness-item-${s.key}`)).toBeNull()
    }
  })

  it('🔴 同一屏**恰好一个**就绪度（`config-readiness` 恰一个）—— 设计 §2 判死线第 2 条', async () => {
    render(<SettingsPage />)
    await waitFor(() =>
      expect(screen.getByTestId('config-readiness-headline')).toHaveTextContent('配置已完成 7/7'),
    )
    expect(screen.getAllByTestId('config-readiness')).toHaveLength(1)
  })

  it('某一步的 facts **缺键** ⇒ 那一步是「读不到」而**不是**「待配置」（三态不互画）', async () => {
    // 服务端取数失败时给的就是**空 facts**（不是 0 —— 0 是「真的没有」）⇒ 前端必须读成 unknown
    mockReadiness((steps) => {
      steps['fee-combinations'] = { href: '/production/processing-fees', facts: {} }
    })
    render(<SettingsPage />)
    const headline = screen.getByTestId('config-readiness-headline')
    await waitFor(() => expect(headline).toHaveTextContent('配置完成 6/7'))
    expect(headline).toHaveTextContent('1 项读不到')
    fireEvent.click(screen.getByTestId('config-readiness-toggle'))
    expect(screen.getByTestId('readiness-state-fee-combinations')).toHaveTextContent('读不到')
    expect(screen.queryAllByText('待配置')).toHaveLength(0)
    // 请求本身成功 ⇒ **不该**出现失败锚（缺键只是那一步没读到，不是整份请求失败）
    expect(screen.queryByTestId('config-readiness-load-error')).toBeNull()
  })

  it('整个读请求失败 ⇒ 七步全部「读不到」+ 常驻失败锚，重发后恢复（issue #8049）', async () => {
    mockConfigReadiness.mockRejectedValueOnce(new Error('500'))
    render(<SettingsPage />)
    const headline = screen.getByTestId('config-readiness-headline')
    await waitFor(() => expect(headline).toHaveTextContent('配置完成 0/7'))
    expect(headline).toHaveTextContent('7 项读不到')
    expect(screen.queryAllByText('待配置')).toHaveLength(0)

    // 读失败还要有**常驻失败锚 + 真重发出口** —— 只把步骤画成「读不到」时，
    // headline 说「刷新可重试」而页面上**没有任何刷新入口**（这句承诺没有可点的对象）。
    expect(screen.getByTestId('config-readiness-load-error')).toBeInTheDocument()
    mockReadiness()
    fireEvent.click(screen.getByTestId('config-readiness-load-error-retry'))
    await waitFor(() =>
      expect(screen.getByTestId('config-readiness-headline')).toHaveTextContent('配置已完成 7/7'),
    )
    // 读面恢复 ⇒ 失败锚退场（常驻面不残留）
    expect(screen.queryByTestId('config-readiness-load-error')).toBeNull()
  })

  it('🔴 主线**只发这一个请求**：页面不再直调那四个旧读面（否则等于没聚合）', async () => {
    render(<SettingsPage />)
    await waitFor(() =>
      expect(screen.getByTestId('config-readiness-headline')).toHaveTextContent('配置已完成 7/7'),
    )
    expect(mockConfigReadiness).toHaveBeenCalledTimes(1)
    // 负控：这四条读面改前各发一次；现在它们的数是聚合端点给的 ⇒ 页面**一次都不该发**
    expect(mockGetOperationPositions).not.toHaveBeenCalled()
    expect(mockGetRoutings).not.toHaveBeenCalled()
    expect(mockGetFeeCombinations).not.toHaveBeenCalled()
    expect(mockGetFeeGaps).not.toHaveBeenCalled()
  })

  it('跨码步骤（余料尺寸）：不持 `processing:manage` ⇒ 主线**只有六步**，那一步整行不画', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'processing:manage')
    render(<SettingsPage />)
    const headline = screen.getByTestId('config-readiness-headline')
    await waitFor(() => expect(headline).toHaveTextContent('配置已完成 6/6'))
    fireEvent.click(screen.getByTestId('config-readiness-toggle'))
    // 服务端整个不发这一步 ⇒ 页面按 `stepKeys` 过滤 ⇒ 既不是「读不到」也不是「待配置」
    expect(screen.queryByTestId('readiness-item-remnant-sizes')).toBeNull()
    expect(screen.queryByTestId('readiness-state-remnant-sizes')).toBeNull()
    // 其余六步逐项在（省略只针对跨码那一步）
    for (const key of ['operations', 'routings', 'default-route', 'processing-items', 'fee-combinations', 'calc']) {
      expect(screen.getByTestId(`readiness-item-${key}`)).toBeInTheDocument()
    }
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 2：左栏四区 + 八个域（G4 / 设计 §2）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 2：首页目录 —— 必配三组 + 选配卡片（逐字取自 config-center-domains）', () => {
  it('三个必配组都在（`config-group-<key>`），组内域入口逐条在（`config-domain-entry-<key>`）', async () => {
    renderHub()
    await screen.findByTestId('config-group-quote')
    for (const g of CONFIG_GROUPS) {
      expect(screen.getByTestId(`config-group-${g.key}`)).toBeInTheDocument()
      for (const d of domainsOfGroup(g.key).filter((x) => VISIBLE_DOMAINS.includes(x))) {
        expect(
          within(screen.getByTestId(`config-group-${g.key}`)).getByTestId(`config-domain-entry-${d.key}`),
        ).toBeInTheDocument()
      }
    }
  })

  it('选配域各自一张卡片（`config-domain-card-<key>`），不在必配组里', async () => {
    renderHub()
    await screen.findByTestId('config-domain-card-business')
    for (const d of optionalDomains().filter((x) => VISIBLE_DOMAINS.includes(x))) {
      expect(screen.getByTestId(`config-domain-card-${d.key}`)).toBeInTheDocument()
      expect(screen.queryByTestId(`config-domain-entry-${d.key}`)).toBeNull()
    }
  })

  it('首页覆盖全部可见域：不重复挂、不漏挂；不可见域（物流取号隐藏）不出现', async () => {
    renderHub()
    await screen.findByTestId('config-group-quote')
    for (const d of VISIBLE_DOMAINS) {
      expect(domainEntry(d.key), `首页缺少域入口：${d.key}`).toBeTruthy()
    }
    for (const d of CONFIG_DOMAINS.filter((x) => !VISIBLE_DOMAINS.includes(x))) {
      expect(domainEntry(d.key), `隐藏域不该出现在首页：${d.key}`).toBeNull()
    }
    // 首屏没有任何域表单（域是独立子页）
    expect(screen.queryAllByTestId(/^config-domain-panel-/)).toHaveLength(0)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 3：右栏 = 当前域（§4 首屏纪律：非当前域**不挂载**）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 3：首页不挂域表单；域子页只挂它自己一个面板', () => {
  it('首页（无 `?domain=`）不渲染任何域面板（域表单都在独立子页）', async () => {
    renderHub()
    await screen.findByTestId('config-group-quote')
    for (const d of VISIBLE_DOMAINS) {
      expect(screen.queryByTestId(`config-domain-panel-${d.key}`), d.key).toBeNull()
    }
    // 非当前域的表单**不挂载**（不是 CSS 藏起来）
    expect(screen.queryByTestId('calc-caliber-panel')).toBeNull()
    expect(screen.queryByTestId('stub-routings-panel')).toBeNull()
    expect(screen.queryByTestId('param-remnant-specs')).toBeNull()
  })

  it('域子页只挂当前域：`?domain=calc` 只有算料面板，其他域面板/组件不挂载', async () => {
    renderDomain('calc')
    expect(await screen.findByTestId('config-domain-panel-calc')).toBeInTheDocument()
    expect(await screen.findByTestId('calc-caliber-panel')).toBeInTheDocument()
    for (const d of VISIBLE_DOMAINS.filter((x) => x.key !== 'calc')) {
      expect(screen.queryByTestId(`config-domain-panel-${d.key}`), d.key).toBeNull()
    }
    expect(screen.queryByTestId('stub-processing-items')).toBeNull()
    expect(screen.queryByTestId('stub-routings-panel')).toBeNull()
  })

  it('域 → 组件映射：每个域子页挂各自的面板', async () => {
    const cases: Array<[string, string]> = [
      ['processing-items', 'stub-processing-items'],
      ['fee-combinations', 'stub-fee-combinations'],
      ['operation-prices', 'stub-operation-price-panel'],
      ['craft-route', 'stub-routings-panel'],
      ['cutting-height', 'stub-cutting-height-panel'],
      ['remnant-sizes', 'param-remnant-specs'],
      ['business', 'settings-batch-dispatch'],
      ['notifications', 'config-domain-panel-notifications'],
      ['ai', 'settings-ai-bot-name'],
    ]
    for (const [key, testId] of cases) {
      const { unmount } = renderDomain(key)
      expect(await screen.findByTestId(`config-domain-panel-${key}`), key).toBeInTheDocument()
      expect(await screen.findByTestId(testId), `${key} 应挂 ${testId}`).toBeInTheDocument()
      unmount()
    }
  })

  it('issue #10828：企业资料页（/settings/enterprise）挂 公司资料 + 单据抬头 + 收款码（不再在生产设置目录）', async () => {
    renderEnterprise()
    expect(await screen.findByTestId('config-domain-panel-enterprise')).toBeInTheDocument()
    expect(await screen.findByLabelText('公司名称')).toBeInTheDocument()
    expect(await screen.findByTestId('stub-doc-headers')).toBeInTheDocument()
    expect(await screen.findByTestId('settings-payment-qrcodes')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '企业资料' })).toBeInTheDocument()
  })

  it('域子页不重复拉第一屏读面：两个读面各只发一次', async () => {
    renderDomain('notifications')
    await screen.findByTestId('config-domain-panel-notifications')
    expect(mockConfigReadiness).toHaveBeenCalledTimes(1)
    expect(mockGetCraftCalcConfig).toHaveBeenCalledTimes(1)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 4：URL 兼容（旧深链不 404；新形态用 ?domain=）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 4：URL —— `?domain=` 直达 + 旧 `?tab=` 逐条映射且**不跳走**', () => {
  it('`?domain=craft-route` 直达该域（右栏就是它）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=craft-route'))
    render(<SettingsPage />)
    expect(await screen.findByTestId('config-domain-panel-craft-route')).toBeInTheDocument()
    expect(screen.getByTestId('stub-routings-panel')).toBeInTheDocument()
  })

  it('旧深链 `?tab=params` ⇒ 算料口径域（**不**再 replace 跳走；旧的 `/settings/params` 面已并入本页）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('tab=params'))
    render(<SettingsPage />)
    expect(await screen.findByTestId('config-domain-panel-calc')).toBeInTheDocument()
    expect(screen.getByTestId('calc-caliber-panel')).toBeInTheDocument()
    // 🔴 判别力：不许再把人送出本页
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  it('旧深链 `?tab=ai` ⇒ AI 客服域（不跳走）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('tab=ai'))
    render(<SettingsPage />)
    expect(await screen.findByTestId('config-domain-panel-ai')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('智能客服')).toBeInTheDocument()
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('旧深链 `?tab=notification` ⇒ 映射到通知设置域（不跳走）；`?tab=basic` ⇒ 送到企业资料页（issue #10828）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('tab=notification'))
    const r = render(<SettingsPage />)
    expect(await screen.findByTestId('config-domain-panel-notifications')).toBeInTheDocument()
    expect(mockRouterReplace, '?tab=notification 是旧链兼容 ⇒ 不许跳走').not.toHaveBeenCalled()
    r.unmount()

    // 企业资料已从生产设置目录摘出为「组织管理 → 企业资料」二级菜单页 ⇒ 旧深链重定向到新页
    mockSearchParams.mockReturnValue(new URLSearchParams('tab=basic'))
    render(<SettingsPage />)
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith('/settings/enterprise'))
  })

  it('🔴 旧深链 `?tab=workerPages`：该域已整层移除 ⇒ 送到「员工管理」（有确定落点，不落空白、不复活该域）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('tab=workerPages'))
    render(<SettingsPage />)
    // 落点 = 员工管理（工人菜单在那里逐人配）；页面**不**渲染已移除的域
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith('/employees'))
    expect(screen.queryByTestId('config-domain-panel-worker-pages')).toBeNull()
    // 不落空白：展示首页目录（域子页不再默认挂某个域的表单）
    expect(screen.getByTestId('settings-hub')).toBeInTheDocument()
  })

  it('🔴 旧深链 `?domain=worker-pages`（本页自己产出过的形态）：同样送到「员工管理」，不退到第一个可见域', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=worker-pages'))
    render(<SettingsPage />)
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith('/employees'))
    expect(screen.queryByTestId('config-domain-panel-worker-pages')).toBeNull()
  })

  it('首页域入口是链接（`/settings?domain=<key>`）；域子页有「返回生产设置」', async () => {
    const { unmount } = renderHub()
    const entry = await waitFor(() => {
      const el = domainEntry('ai')
      expect(el).toBeTruthy()
      return el!
    })
    expect(entry).toHaveAttribute('href', '/settings?domain=ai')
    unmount()

    renderDomain('ai')
    expect(await screen.findByTestId('config-domain-panel-ai')).toBeInTheDocument()
    expect(screen.getByTestId('settings-back')).toHaveAttribute('href', '/settings')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 5：域级权限（不持码 ⇒ 不渲染、不进入、也不发它的请求）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 5：域按 requiredCode 显隐（复用 usePermission）', () => {
  it('不持 `production:view` ⇒ 报价/生产组整组不出现，也不挂它们的组件', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'production:view')
    renderHub()
    await screen.findByTestId('config-domain-card-business')
    // 「看得见 ⇒ 打得开」：不持码的域连入口都不该有（不是渲染出来再让人撞 403）
    for (const key of ['calc', 'processing-items', 'fee-combinations', 'craft-route']) {
      expect(domainEntry(key), key).toBeNull()
    }
    expect(screen.queryByTestId('config-group-quote')).toBeNull()
    expect(screen.queryByTestId('config-group-production')).toBeNull()
    // 选配域仍在（同一个码 `system:manage`）
    for (const key of ['business', 'ai', 'notifications']) {
      expect(screen.getByTestId(`config-domain-card-${key}`)).toBeInTheDocument()
    }
  })

  it('不持 `processing:manage` ⇒ 余料尺寸入口不在，且**不发**它的读面（不渲染 = 不请求）', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'processing:manage')
    renderHub()
    await screen.findByTestId('config-group-quote')
    expect(domainEntry('remnant-sizes')).toBeNull()
    expect(mockGetSmallItemSpecs).not.toHaveBeenCalled()
  })

  it('不持 `system:manage` ⇒ 选配卡片与相关入口全不在；首页仍是目录（不退回某个域表单）', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'system:manage')
    renderHub()
    expect(await screen.findByTestId('config-group-quote')).toBeInTheDocument()
    for (const key of ['business', 'ai', 'notifications']) {
      expect(domainEntry(key), key).toBeNull()
    }
    expect(screen.queryByTestId('settings-related')).toBeNull()
    expect(screen.queryByTestId('config-domain-panel-enterprise')).toBeNull()
  })

  it('`?domain=` 指向不可见的域 ⇒ 回到首页（不渲染该域、不编默认域）', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'system:manage')
    renderDomain('business')
    expect(await screen.findByTestId('settings-hub')).toBeInTheDocument()
    expect(screen.queryByTestId('config-domain-panel-business')).toBeNull()
  })

  it('旧深链 `?domain=enterprise` ⇒ 重定向到企业资料页（新菜单入口）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=enterprise'))
    render(<SettingsPage />)
    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith('/settings/enterprise'))
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 6：徽标与主线同源（G4）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 6：域/组状态徽标**与主线同源**（G4），无判据的域不编三态', () => {
  it('首页报价组徽标文字 ≡ 算料口径域徽标文字（同一次读数）', async () => {
    const { unmount } = renderHub()
    await waitFor(() =>
      expect(screen.getByTestId('config-group-state-quote')).toHaveTextContent('已配置'),
    )
    const hubText = screen.getByTestId('config-group-state-quote').textContent
    unmount()

    renderDomain('calc')
    await waitFor(() =>
      expect(screen.getByTestId('config-domain-state-calc')).toHaveTextContent(hubText ?? ''),
    )
  })

  it('工艺路线读面失败 ⇒ 生产组显示「读不到」，算料域仍「已配置」（不被别步牵连）', async () => {
    mockReadiness((steps) => {
      steps.routings = { href: '/production/routings', facts: {} }
      steps['default-route'] = { href: '/production/routings', facts: {} }
    })
    const { unmount } = renderHub()
    await waitFor(() =>
      expect(screen.getByTestId('config-group-state-quote')).toHaveTextContent('已配置'),
    )
    expect(screen.getByTestId('config-group-state-production')).toHaveTextContent('读不到')
    unmount()
    renderDomain('calc')
    await waitFor(() =>
      expect(screen.getByTestId('config-domain-state-calc')).toHaveTextContent('已配置'),
    )
  })

  it('无主线判据的域不编三态：选配域显示「选配」，必配组里的未判域（裁高配置）不显示徽标', async () => {
    const r1 = renderDomain('notifications')
    await screen.findByTestId('config-domain-panel-notifications')
    expect(await screen.findByTestId('config-domain-state-notifications')).toHaveTextContent('选配')
    r1.unmount()

    const r2 = renderDomain('cutting-height')
    await screen.findByTestId('config-domain-panel-cutting-height')
    expect(screen.queryByTestId('config-domain-state-cutting-height')).toBeNull()
    r2.unmount()
  })

  it('旧特殊选项深链落到合并后的加工项域，不再有独立入口', async () => {
    renderHub()
    await screen.findByTestId('config-group-quote')
    expect(screen.queryByTestId('config-domain-entry-special-options')).toBeNull()
    expect(screen.getByTestId('config-domain-entry-processing-items')).toBeInTheDocument()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 7：搬迁的能力零回归（企业信息 / AI 客服 / 通知设置）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 7：原四个 tab 的能力迁入域后零回归', () => {
  it('收款码（issue #7219 / #10730）：经营设置域只展示**一个**收款码 + 上传入口（不区分微信/支付宝）', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({
      data: { data: { wechat: { imageUrl: 'https://oss.example.com/wx.png' } } },
    })
    renderEnterprise()
    expect(await screen.findByTestId('settings-payment-qrcodes')).toBeInTheDocument()
    expect(await screen.findByAltText('收款码')).toHaveAttribute('src', 'https://oss.example.com/wx.png')
    expect(screen.getAllByRole('button', { name: /更换收款码/ })).toHaveLength(1)
    // 单码：不再出现第二个上传入口 / 支付方式分栏
    expect(screen.queryByRole('button', { name: /上传收款码/ })).not.toBeInTheDocument()
    expect(screen.queryByText('微信收款码')).not.toBeInTheDocument()
    expect(screen.queryByText('支付宝收款码')).not.toBeInTheDocument()
  })

  it('🔴 存量只有支付宝码 ⇒ 仍只展示这一张，重新上传覆盖原槽位（issue #10730）', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({
      data: { data: { alipay: { imageUrl: 'https://oss.example.com/ali.png' } } },
    })
    mockTrimWhiteMarginFile.mockImplementationOnce(async (file: File) => file)
    mockUploadImage.mockResolvedValue({ data: { data: { url: 'https://oss.example.com/new.png' } } })
    mockUpdatePaymentQrcode.mockResolvedValue({ data: { data: {} } })

    renderEnterprise()
    expect(await screen.findByAltText('收款码')).toHaveAttribute('src', 'https://oss.example.com/ali.png')
    const panel = await screen.findByTestId('settings-payment-qrcodes')
    const input = panel.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'qr.png', { type: 'image/png' })] } })
    await waitFor(() =>
      expect(mockUpdatePaymentQrcode).toHaveBeenCalledWith('alipay', {
        imageUrl: 'https://oss.example.com/new.png',
      })
    )
  })

  it('存量同时有微信/支付宝两行 ⇒ 只展示一张（微信优先），不再并排两张（issue #10730）', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({
      data: {
        data: {
          alipay: { imageUrl: 'https://oss.example.com/ali.png' },
          wechat: { imageUrl: 'https://oss.example.com/wx.png' },
        },
      },
    })
    renderEnterprise()
    expect(await screen.findByAltText('收款码')).toHaveAttribute('src', 'https://oss.example.com/wx.png')
    expect(screen.getAllByAltText('收款码')).toHaveLength(1)
  })

  it('🔴 收款码上传前先裁白边（issue #7536）：上传的是**裁后**的文件，落库的是它的 URL', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({ data: { data: {} } })
    const original = new File(['original'], 'qr-with-margin.png', { type: 'image/png' })
    const trimmed = new File(['trimmed'], 'qr-with-margin.png', { type: 'image/png' })
    mockTrimWhiteMarginFile.mockResolvedValue(trimmed)
    mockUploadImage.mockResolvedValue({ data: { data: { url: 'https://oss.example.com/wx-trimmed.png' } } })
    mockUpdatePaymentQrcode.mockResolvedValue({ data: { data: {} } })

    renderEnterprise()
    const panel = await screen.findByTestId('settings-payment-qrcodes')
    const input = panel.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [original] } })

    await waitFor(() => expect(mockUploadImage).toHaveBeenCalledTimes(1))
    // 上传的是**裁后**那份（不是用户选的原图）—— 把裁边去掉 ⇒ 这里当场红
    expect(mockUploadImage.mock.calls[0][0]).toBe(trimmed)
    await waitFor(() =>
      expect(mockUpdatePaymentQrcode).toHaveBeenCalledWith('wechat', {
        imageUrl: 'https://oss.example.com/wx-trimmed.png',
      })
    )
  })

  it('裁边失败（返回原文件）⇒ 照常上传，不把上传流程堵死（issue #7536）', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({ data: { data: {} } })
    const original = new File(['original'], 'qr.png', { type: 'image/png' })
    mockTrimWhiteMarginFile.mockResolvedValue(original)
    mockUploadImage.mockResolvedValue({ data: { data: { url: 'https://oss.example.com/qr.png' } } })
    mockUpdatePaymentQrcode.mockResolvedValue({ data: { data: {} } })

    renderEnterprise()
    const panel = await screen.findByTestId('settings-payment-qrcodes')
    const input = panel.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [original] } })

    await waitFor(() => expect(mockUploadImage).toHaveBeenCalledTimes(1))
    expect(mockUploadImage.mock.calls[0][0]).toBe(original)
    await waitFor(() => expect(mockUpdatePaymentQrcode).toHaveBeenCalled())
  })

  it('issue #10996：公司名称不可修改；企业编码首次可由超管修改一次，保存后立即锁定', async () => {
    mockUpdateSettings.mockResolvedValue({ data: {} })
    mockGetSettings.mockResolvedValue(
      ok({
        companyName: '测试企业',
        logo: '',
        notificationEnabled: true,
        code: 'migao',
        codeEditable: true,
        codeEditUsed: false,
        batchDispatchEnabled: false,
      }),
    )
    renderEnterprise()
    const name = await screen.findByLabelText('公司名称')
    expect(name).toBeDisabled()
    expect(screen.getByText('公司名称不允许修改')).toBeInTheDocument()
    fireEvent.change(name, { target: { value: '生意管家布艺' } })
    fireEvent.blur(name)
    expect(mockUpdateSettings).not.toHaveBeenCalledWith(expect.objectContaining({ companyName: '生意管家布艺' }))

    const code = await screen.findByLabelText('企业编码')
    expect(code).not.toBeDisabled()
    expect(screen.getByText(/企业编码仅超级管理员可修改一次/)).toBeInTheDocument()
    fireEvent.change(code, { target: { value: 'caiyuan_home' } })
    fireEvent.blur(code)
    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'caiyuan_home' }),
      ),
    )
    await waitFor(() => expect(code).toBeDisabled())
    expect(screen.getByText('企业编码已修改过，后续不可再修改')).toBeInTheDocument()
  })

  it('issue #10996：企业编码已修改过（codeEditUsed）⇒ 不可编辑、失焦不保存', async () => {
    mockGetSettings.mockResolvedValue(
      ok({
        companyName: '测试企业',
        logo: '',
        notificationEnabled: true,
        code: 'migao',
        codeEditable: false,
        codeEditUsed: true,
        batchDispatchEnabled: false,
      }),
    )
    renderEnterprise()
    const code = await screen.findByLabelText('企业编码')
    expect(code).toBeDisabled()
    fireEvent.change(code, { target: { value: 'other' } })
    fireEvent.blur(code)
    expect(mockUpdateSettings).not.toHaveBeenCalled()
  })

  it('issue #10996：公司基础信息整合在页面头部（Logo / 公司名称 / 企业编码），位于单据信息之前', async () => {
    renderEnterprise()
    const section = await screen.findByTestId('company-basic-info')
    expect(section).toHaveTextContent('公司基础信息')
    expect(within(section).getByText('Logo')).toBeInTheDocument()
    expect(within(section).getByLabelText('公司名称')).toBeInTheDocument()
    expect(within(section).getByLabelText('企业编码')).toBeInTheDocument()
    expect(within(section).getByText('上传 Logo')).toBeInTheDocument()
    const docPanel = await screen.findByTestId('stub-doc-headers')
    expect(
      section.compareDocumentPosition(docPanel) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('企业资料页：挂上「单据抬头」管理面板（issue #10373），并传入当前公司名称作为新增默认值', async () => {
    renderEnterprise()
    const panel = await screen.findByTestId('stub-doc-headers')
    expect(panel).toHaveAttribute('data-company', '测试企业')
  })

  it('经营设置域：启用批量派单开关默认关闭，点击即保存（issue #10026）', async () => {
    mockUpdateSettings.mockResolvedValue({ data: {} })
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=business'))
    render(<SettingsPage />)

    const toggle = await screen.findByRole('switch', { name: '启用批量派单开关' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith({ batchDispatchEnabled: true }),
    )
    expect(toast.success).toHaveBeenCalledWith('已开启批量派单')
  })

  it('经营设置域：批量派单开关已开启时回填为开，点击关闭即保存', async () => {
    mockGetSettings.mockResolvedValue(
      ok({ companyName: '测试企业', logo: '', notificationEnabled: true, code: 'migao', batchDispatchEnabled: true }),
    )
    mockUpdateSettings.mockResolvedValue({ data: {} })
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=business'))
    render(<SettingsPage />)

    const toggle = await screen.findByRole('switch', { name: '启用批量派单开关' })
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith({ batchDispatchEnabled: false }),
    )
    expect(toast.success).toHaveBeenCalledWith('已关闭批量派单')
  })

  it('AI 客服域：名称 / 欢迎语 失焦即保存，回填服务端值', async () => {
    mockUpdateAiConfig.mockResolvedValue({ data: {} })
    const user = userEvent.setup()
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=ai'))
    render(<SettingsPage />)
    const input = await screen.findByDisplayValue('智能客服')
    await user.clear(input)
    await user.type(input, '生意管家助手')
    fireEvent.blur(input)
    await waitFor(() =>
      expect(mockUpdateAiConfig).toHaveBeenCalledWith(
        expect.objectContaining({ botName: '生意管家助手' }),
      ),
    )
    expect(toast.success).toHaveBeenCalledWith('AI 客服名称已保存')
  })

  it('通知域：开关即时保存 + 失败回滚（#3119）', async () => {
    mockUpdateSettings.mockResolvedValue({ data: {} })
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=notifications'))
    render(<SettingsPage />)
    const toggle = await screen.findByRole('button', { name: '启用系统通知开关' })
    await waitFor(() => expect(mockGetSettings).toHaveBeenCalled())
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith({ notificationEnabled: false }),
    )
    expect(toast.success).toHaveBeenCalledWith('已关闭系统通知')
  })

  it('手机端入口（#7212）：企业信息域**不再**渲染入口块 —— 扫码入口只在顶栏右上角', async () => {
    // 用户 2026-10-18 逐字「这块直接移除吧，已经迁移到右上角了」。
    // 顶栏入口的行为判据在 components/MobileEntry.test.tsx；这里钉的是**设置页不再有第二个入口**。
    vi.stubEnv('NEXT_PUBLIC_BMINI_H5_URL', 'https://bmini-entry.invalid/b/')
    try {
      renderEnterprise()
      expect(await screen.findByTestId('config-domain-panel-enterprise')).toBeInTheDocument()
      expect(screen.queryByTestId('bmini-h5-entry')).toBeNull()
      expect(screen.queryByTestId('bmini-h5-url')).toBeNull()
      expect(screen.queryByTestId('bmini-h5-qr')).toBeNull()
      expect(screen.queryByRole('button', { name: '复制链接' })).toBeNull()
      expect(screen.queryByRole('button', { name: '显示二维码' })).toBeNull()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 4：主线「去配置」= **页内跳转**（设计 G3）—— 不把人送出页面
//
// 为什么这条是「引导」的核心：改前的形态里「去配置」是**跨页链接**（跳到 /production/routings），
// 人跳过去以后就**回不到那条主线**了 —— 一条「走得完的路」断在半路。设计 §0 把它定成形态要求。
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 4：主线的「去配置」直达承载该步的域子页', () => {
  it('展开主线 ⇒ 点「加工费组合」的去配置 ⇒ 跳到 /settings?domain=fee-combinations', async () => {
    renderHub()
    await waitFor(() =>
      expect(screen.getByTestId('config-readiness-headline')).toHaveTextContent('配置已完成 7/7'),
    )
    expect(screen.getByTestId('settings-hub')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('config-readiness-toggle'))
    fireEvent.click(screen.getByTestId('readiness-goto-fee-combinations'))

    expect(mockRouterPush).toHaveBeenCalledWith('/settings?domain=fee-combinations')
  })

  it('🔴 判别力：**多步共用一个域**时，任一步的去配置都落到同一个域（不会跳到不存在的域）', async () => {
    renderHub()
    await waitFor(() =>
      expect(screen.getByTestId('config-readiness-headline')).toHaveTextContent('配置已完成 7/7'),
    )
    fireEvent.click(screen.getByTestId('config-readiness-toggle'))
    const steps = mainlineStepsOfDomain(findDomain('craft-route')!)
    expect(steps.length).toBeGreaterThan(1)
    for (const step of steps) {
      mockRouterPush.mockClear()
      fireEvent.click(screen.getByTestId(`readiness-goto-${step}`))
      expect(mockRouterPush).toHaveBeenCalledWith('/settings?domain=craft-route')
    }
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 6：读失败的**归因**必须说真原因（issue #6580；真实浏览器验收实测的缺陷）
//
// 缺陷形态（改前）：算料读面**任何**失败都说「可能是当前岗位没有「工艺配置」权限 —— 请联系管理员」。
// 实测：本机 ai-agent 未启动 ⇒ 读面 5xx，商家被指去找管理员开一个**自己本来就有的**权限。
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 6：算料读失败的归因 —— 403 说权限、其余说服务（不许一律赖权限）', () => {
  it('服务不可用（500）⇒ 说「服务暂时不可用 / 不是你的权限问题」，**不**提权限、不喊找管理员', () => {
    const copy = calcReadErrorCopy({ response: { status: 500 } })
    expect(copy).toContain('不是你的权限问题')
    expect(copy).not.toContain('请联系管理员')
  })

  it('真·403 ⇒ 说权限并给去处（这一条才是权限问题）', () => {
    const copy = calcReadErrorCopy({ response: { status: 403 } })
    expect(copy).toContain('权限')
    expect(copy).toContain('请联系管理员')
  })

  it('🔴 判别力：入参形状变化（如 axios 直接把 status 挂在 error 上）也不许退回「一律赖权限」', () => {
    expect(calcReadErrorCopy({ status: 403 })).toContain('请联系管理员')
    // 没有状态码 = 归因不明 ⇒ 按服务侧说（**默认不猜测是权限**）
    expect(calcReadErrorCopy(new Error('network'))).toContain('不是你的权限问题')
  })

  it('页面上真的用上了：读面 rejected ⇒ 面板显示的是这条分流后的话术', async () => {
    mockGetCraftCalcConfig.mockRejectedValue({ response: { status: 503 } })
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=calc'))
    render(<SettingsPage />)
    await waitFor(() =>
      expect(screen.getByText(/不是你的权限问题/)).toBeInTheDocument(),
    )
    expect(screen.queryByText(/请联系管理员开/)).toBeNull()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 7：**域内零 tab**（issue #6585 / 设计 §2 判死线第 3 条）
//
// 缺陷形态（v1 实测）：左栏一套域导航，域内又是旧页面的 tab（工序管理 / 算料配置 / 裁高配置、
// 加工项 / 加工费组合）—— 两层导航并存正是用户说的「分不清该点哪个」。
// 本判据是 v1 漏掉的那条**类级**守卫：它不看某一个域，而是遍历**全部域**。
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 7：域内零 tab（两层导航并存 = 用户说的「分不清该点哪个」）', () => {
  /**
   * 🔴 **尚未拆域的域**（v2 分批把功能体按域拆开；这份清单**只许缩短**）。
   *
   * 每搬完一个域就从这里删一行 —— 留着一个已经拆好的条目 = 台账腐坏（下面的「无幽灵」断言会红）。
   */
  // 🔴 **2026-10-09（#6585）台账已清零** —— 10 个域全部拆到功能粒度，域内不再有第二层导航。
  // 这份清单**只许为空**：将来若真出现「拆不动」的域，必须在这里具名登记 + 在 PR 里说清为什么。
  const TABS_NOT_YET_SPLIT: string[] = []

  it('除已登记的未拆域外，**每个域的面板里都没有 `role="tablist"`**', async () => {
    for (const d of VISIBLE_DOMAINS) {
      if (TABS_NOT_YET_SPLIT.includes(d.key)) continue
      const { unmount } = renderDomain(d.key)
      const panel = await screen.findByTestId(`config-domain-panel-${d.key}`)
      expect(
        panel.querySelectorAll('[role="tablist"]').length,
        `域「${d.label}」内部还有一套 tab —— 索引页已经有一套导航了（设计 §2 判死线第 3 条）`,
      ).toBe(0)
      unmount()
    }
  })

  it('算料口径域保存：PUT 正文是**全量键**（页面这一跳也不许缺键 —— 后端整份替换，缺键静默回默认）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=calc'))
    render(<SettingsPage />)
    const input = await screen.findByTestId('calc-caliber-scalar-per_fold_single')

    /**
     * 🔴 改值必须建立在**读面那份草稿**上（issue #7685 / #8043 / #8409，同一机制三张 flaky 单）。
     *
     * 改前本页用一条 `useEffect(() => setCalcDraft(calc?.config ?? null), [calc])` 回写草稿 ⇒
     * 「输入框可见」与「草稿就绪」是两个提交。在这个窗口里改值会被随后的回写**盖回基线**，
     * `CalcCaliberPanel` 据此判 `calcConfigEqual(draft, baseline)`「没有变更」⇒ 撤掉待发的 `PUT`
     * ⇒ 请求一次都不发（诊断读数 = `expected "spy" to be called 1 times, but got 0 times`）。
     * 修复在**组件侧**：读面落地时草稿与 `calc` 同批提交（`page.tsx` 的 `load()`），窗口不存在。
     */
    expect(input).toHaveValue('0.25')
    fireEvent.change(input, { target: { value: '0.42' } })

    /**
     * issue #7183：保存按钮已退场 ⇒ 变更自己进**防抖窗口**（0.6 秒）后由面板发 `PUT`。
     * 这里等「请求真的发出去了」，**不点任何按钮**（点不到才是对的形态）。
     *
     * ⚠️ 等待预算**必须严格小于** vitest 的 `testTimeout`（默认 5000；`tests/setup.ts` 把
     * `asyncUtilTimeout` 也配成 5000）：改前两者相等 ⇒ 请求真没发出时**外层先到点**，报出来的
     * 只有 `Test timed out in 5000ms`，真断言（`toHaveBeenCalledTimes(1)`）被盖住 —— 这正是三张
     * flaky 单只能定位到「哪一行」、定位不到「什么状态没到」的原因。
     */
    await waitFor(() => expect(mockUpdateCraftCalcConfig).toHaveBeenCalledTimes(1), { timeout: 3000 })

    // 🔴 红证：页面把 `calcDraft` 解构掉一个键再发（「只发改过的那个键」那种写法）⇒ 本断言当场红。
    //    面板侧的同类判据用的是测试自建的宿主，**盖不到页面这一跳**（实测：注入丢键 ⇒ 页面用例全绿）。
    const body = mockUpdateCraftCalcConfig.mock.calls[0][0] as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(
      [
        'per_fold_single',
        'per_fold_mixed_times',
        'margin_single',
        'margin_multi',
        'margin_mixed_single',
        'margin_mixed_multi',
        'min_fullness',
        'tiers',
        'default_formula',
        'hem_margin',
        'join_band_max_gap',
        'meters_rounding_step',
        'oversize_width_threshold',
        'oversize_height_threshold',
      ].sort(),
    )
    expect(body.per_fold_single).toBe(0.42)
  })

  it('算料口径域：域内有**就地可改**的写面（issue #6825）—— 只剩只读展示即违规', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=calc'))
    render(<SettingsPage />)
    const panel = await screen.findByTestId('config-domain-panel-calc')
    // 10 个标量里至少有一个输入框常驻（类级守卫逐域遍历在
    // frontend/admin-web/tests/unit/lib/domain-write-surface.test.tsx）
    expect(within(panel).getByTestId('calc-caliber-scalar-per_fold_single')).toBeInTheDocument()
    // issue #7183：写面还在，但**保存按钮不在**了 —— 改由「保存态」这处可见证据承担写出口标记
    expect(within(panel).getByTestId('calc-caliber-save-state')).toBeInTheDocument()
    expect(within(panel).queryByTestId('calc-caliber-save')).toBeNull()
    expect(within(panel).queryByTestId('calc-caliber-restore-defaults')).toBeNull()
  })

  it('台账无幽灵 + 🔴 判别力自证（台账清零后循环体不执行 ⇒ 必须另有自证）', () => {
    const keys = CONFIG_DOMAINS.map((d) => d.key)
    /**
     * 判定式（真路径与自证**共用同一段**）：台账里每个 key 都必须是现役域 key。
     * 返回「幽灵」清单而不是布尔，是为了让自证能**具名**报出是哪个 key。
     */
    const ghostsOf = (ledger: readonly string[]) => ledger.filter((k) => !keys.includes(k))

    // 真路径：台账非空时逐条核；台账为空（#6585 清零后就是这一态）⇒ 这个数组恒空
    expect(
      ghostsOf(TABS_NOT_YET_SPLIT),
      '台账里的「未拆域」已不是域 key ⇒ 判据在空跑，请删掉该条目',
    ).toEqual([])

    // 🔴 **判别力自证**（migao-acceptance「空断言」形态的处置口径）：
    // 台账清零后**循环体一次都不执行** ⇒ 上面那条**自己证明不了自己还有判别力**（vacuous truth）。
    // ⇒ 用**内存里的假输入**证明同一段判定式**会响**：含一个非域 key ⇒ 必须报出它。
    expect(ghostsOf(['calc', 'not-a-domain']), '自证：判定式对幽灵 key 不响 ⇒ 判据是空断言').toEqual([
      'not-a-domain',
    ])
    expect(ghostsOf(['__probe__'])).toEqual(['__probe__'])
    // 反向对照：全是现役 key ⇒ 一个都不报（防「一律报警」那种反向假绿）
    expect(ghostsOf(['business', 'calc'])).toEqual([])
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 4b：域 key 是**可分享的 URL 契约** —— v2 拆域不许让旧 key 落空白（issue #6585）
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 4b：拆域后的旧 `?domain=` 兼容（不许点开一个链接看到空页）', () => {
  it('🔴 `?domain=processing-fee`（v1 的「一个域两件事」）落到「加工项与分类」域', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=processing-fee'))
    render(<SettingsPage />)
    await waitFor(() =>
      expect(screen.getByTestId('config-domain-panel-processing-items')).toBeInTheDocument(),
    )
  })

  it('别名表是**单一真值**：里面每个 key 要么是现役域，要么是已登记的旧 key（不许有幽灵）', () => {
    for (const [from, to] of Object.entries(LEGACY_DOMAIN_ALIASES)) {
      // 旧 key **不得**再是现役域（否则别名是死的）
      expect(CONFIG_DOMAINS.map((d) => d.key), `${from} 已是现役域 ⇒ 别名条目陈旧`).not.toContain(from)
      // 目标必须真是现役域（打错字 ⇒ 旧链接落到空白）
      expect(CONFIG_DOMAINS.map((d) => d.key), `${from} → ${to} 的目标不是现役域`).toContain(to)
      expect(resolveDomainKey(from)).toBe(to)
    }
    // 现役 key 直接透传；未知 key 退回 undefined（由页面兜底到第一个可见域，不在这里编默认域）
    expect(resolveDomainKey('calc')).toBe('calc')
    expect(resolveDomainKey('nope')).toBeUndefined()
    expect(resolveDomainKey(null)).toBeUndefined()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 8：读面失败 ≠ 空态 / 关闭态（issue #6663）
//
// 病灶（三维审计逐条复核）：改前两处 catch **什么都不设** ⇒ 页面把「读不到」画成业务事实：
//   ① 通知开关读失败 ⇒ `notificationEnabled` 保持 `false` ⇒ **画成「关闭」**（谎报状态）；
//   ② 简报开关读失败 ⇒ `briefingConfig` 保持 `EMPTY_BRIEFING` ⇒ 同样画成「关闭」。
// 口径 = `dashboard/page.tsx` 的失败/空态分离（issue #5792 ④）：失败要显式说出来，并给重试出口。
// 类级收口 = `tests/unit/read-failure-empty-state-guard.test.ts`（本文件是它的实例面）。
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 8：读面失败 ≠ 空态 / 关闭态（issue #6663）', () => {
  it('通知设置读失败 ⇒ **不画开关**、显式说明「这不代表通知是关闭的」（不谎报状态）', async () => {
    mockGetSettings.mockRejectedValue(new Error('500'))
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=notifications'))
    render(<SettingsPage />)

    const failure = await screen.findByTestId('settings-notification-read-error')
    expect(failure).toHaveTextContent('通知设置读取失败')
    expect(failure).toHaveTextContent('不代表通知是关闭的')
    // 🔴 核心：失败时**没有**开关 —— 有开关就等于告诉商家「通知是关的」
    expect(screen.queryByRole('button', { name: '启用系统通知开关' })).not.toBeInTheDocument()
  })

  it('通知设置读成功 ⇒ 开关在，且不再显示失败态（对照读数：不是恒显失败）', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=notifications'))
    render(<SettingsPage />)

    const toggle = await screen.findByRole('button', { name: '启用系统通知开关' })
    expect(toggle).toBeInTheDocument()
    expect(screen.queryByTestId('settings-notification-read-error')).not.toBeInTheDocument()
  })

  it('简报设置读失败 ⇒ 显式失败态 + 重试出口（不得画成「关闭」）', async () => {
    mockBriefingGetConfig.mockRejectedValue(new Error('500'))
    // 简报开关挂在「经营设置」域里（key=`business`）
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=business'))
    render(<SettingsPage />)

    const failure = await screen.findByTestId('settings-briefing-read-error')
    expect(failure).toHaveTextContent('简报设置读取失败')
    expect(failure).toHaveTextContent('不代表简报是关闭的')
    // 重试出口真可点（点了重新发请求）
    const retry = within(failure).getByRole('button', { name: '重新加载' })
    mockBriefingGetConfig.mockResolvedValue(ok({ enabled: true, generateTime: '06:00' }))
    fireEvent.click(retry)
    await waitFor(() => expect(mockBriefingGetConfig).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.queryByTestId('settings-briefing-read-error')).not.toBeInTheDocument(),
    )
  })

})

// ══════════════════════════════════════════════════════════════════════════════
// 判据 9：同一次读面失败**只许一处失败信号**（issue #6663 / §31 P1 常驻面克制 · P2 信息不重复）
//
// 真机截图实证（2026-10-10，1440×980，`/settings` 算料口径域）：同一次 `craft-calc-config` 失败
// 在**一屏之内渲染了四处重复信号** —— ① 面板顶部红条；② 参数数值位一排 `—`；
// ③ 每个参数卡下方印引擎键名；④ 面板底部又一行「加载失败 + 重试」。
// 本判据锚住「**一处**」这件事（②③ 已在 `CalcCaliberPanel.test.tsx` 逐条钉住）。
// ══════════════════════════════════════════════════════════════════════════════
describe('判据 9：同一次读面失败只留一处失败信号（issue #6663）', () => {
  it('算料读失败 ⇒ 一处失败行（含重试）+ **不画**参数卡、**不印**任何 `—` 冒充读数', async () => {
    mockGetCraftCalcConfig.mockRejectedValue(new Error('500'))
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=calc'))
    render(<SettingsPage />)

    const failure = await screen.findByTestId('param-calc-error')
    expect(failure).toHaveTextContent('读不到')
    // 失败态有出口（真可点一次重跑读面）
    expect(within(failure).getByRole('button', { name: '重试' })).toBeInTheDocument()
    // ① 参数卡整片不渲染 ⇒ 没有「一排 `—` 冒充读数」
    expect(screen.queryByTestId('param-per_fold_single')).toBeNull()
    expect(screen.queryByText('—')).toBeNull()
    // ② 引擎键名不上屏（§31 P3）
    expect(screen.queryByText('per_fold_single')).toBeNull()
    expect(screen.queryByText('oversize_width_threshold')).toBeNull()
    // ③ 同一屏里失败类文案**恰好一处**（改前是红条 + 徽标 + 一排 `—` + 底部重试行四处）
    expect(screen.getAllByTestId('param-calc-error')).toHaveLength(1)
  })

  it('读成功 ⇒ 失败行不在，参数卡与机器锚点齐备（对照读数：不是恒显失败）', async () => {
    // 用哨兵值给「有读数」的形态：值位显示的必须是**服务端那个数**（硬编码 / 占位符都必红）
    mockGetCraftCalcConfig.mockResolvedValue(ok({ source: 'stored', config: { per_fold_single: 0.37 } }))
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=calc'))
    render(<SettingsPage />)

    expect(await screen.findByTestId('param-per_fold_single')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('param-calc-error')).toBeNull())
    // ⚠️ 2026-10-13（§31 P2 返修）：本页算料域是**可写形态** ⇒ 值只由**输入框**承载
    //（改前这里断言右列值 `param-value-*` —— 那条判据测的是「同屏第二遍」，返修后按新形态改判）
    expect(screen.getByTestId('calc-caliber-scalar-per_fold_single')).toHaveValue('0.37')
    expect(screen.queryByTestId('param-value-per_fold_single')).toBeNull()
  })

  // ── 微信客服接入的**发现性**（2026-11-30 用户实测：只在页面右上角一行 12px 小链接，找不到）────
  // 判的是「入口在 AI 客服域里、指对路由、按权限显隐」三件事 —— 不是皮肤。
  it('微信客服接入入口在首页「相关入口」里可见，且指向 /settings/wechat-kf', async () => {
    renderHub()

    const entry = await screen.findByTestId('kf-onboarding-entry')
    expect(entry).toHaveAttribute('href', '/settings/wechat-kf')
    // issue #10805：入口说明文案已移除，只留名称
    expect(entry).toHaveTextContent('微信客服接入')
  })

  it('不持 `system:manage` ⇒ 微信客服接入入口不渲染（不摆一个点不动的壳）', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'system:manage')
    renderHub()

    await screen.findByTestId('config-group-quote')
    expect(screen.queryByTestId('kf-onboarding-entry')).toBeNull()
    expect(screen.queryByTestId('settings-related')).toBeNull()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// issue #9725 / #9723：设置页管理员入口（AI 记忆 / 操作日志）按 system:manage 显隐
// ══════════════════════════════════════════════════════════════════════════════
describe('issue #9725：设置页管理员入口显隐', () => {
  it('持 system:manage ⇒ 首页相关入口有 AI 记忆；操作日志已摘出到「组织管理」二级菜单（issue #10561）', async () => {
    renderHub()
    await screen.findByTestId('config-group-quote')
    const memory = await screen.findByTestId('ai-memory-entry')
    expect(memory).toHaveAttribute('href', '/settings/memories')
    expect(screen.queryByText('操作日志')).toBeNull()
  })

  it('不持 system:manage ⇒ 相关入口整块不渲染；操作日志不在设置页', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'system:manage')
    renderHub()
    await screen.findByTestId('config-group-quote')
    expect(screen.queryByTestId('ai-memory-entry')).toBeNull()
    expect(screen.queryByText('操作日志')).toBeNull()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// issue #9784：AI 客服域 = AI 能力的配置中心（入口在域内，不在角落按钮）
// 用户实测：「产品化的功能在页面上没看到入口」⇒ 记忆 / 口径学习读数进 AI 客服域，
// C 端下单开关 + 金额上限补上控件（此前只有 PUT 接口、页面上没有任何控件）。
// ══════════════════════════════════════════════════════════════════════════════
describe('issue #9784：AI 能力入口与 C 端下单', () => {
  it('AI 记忆 / 口径学习读数入口在首页相关入口里；C 端下单开关在 AI 客服域里', async () => {
    const { unmount } = renderHub()
    const memory = await screen.findByTestId('ai-memory-entry')
    expect(memory).toHaveAttribute('href', '/settings/memories')
    const learning = screen.getByTestId('ai-learning-entry')
    expect(learning).toHaveAttribute('href', '/knowledge?tab=playbooks')
    unmount()

    renderDomain('ai')
    expect(await screen.findByTestId('settings-ai-ordering')).toBeInTheDocument()
    // issue #9786：金额上限设置已按用户裁定移除（不再有该控件）
    expect(screen.queryByTestId('settings-ai-ordering-max-amount')).toBeNull()
  })

  it('不持 system:manage ⇒ AI 客服域整体不可见（相关入口同码也不渲染）', async () => {
    mockCanSee.mockImplementation((code?: string) => code !== 'system:manage')
    // `?domain=ai` 不存在（域不持码 ⇒ 不渲染）⇒ 回到首页目录
    renderDomain('ai')
    expect(await screen.findByTestId('settings-hub')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-ai-ordering')).toBeNull()
    expect(screen.queryByTestId('ai-memory-entry')).toBeNull()
    expect(screen.queryByTestId('ai-learning-entry')).toBeNull()
  })

  it('C 端下单开关：默认关，点击即保存 aiOrderingEnabled=true', async () => {
    mockUpdateAiConfig.mockResolvedValue({ data: {} })
    mockSearchParams.mockReturnValue(new URLSearchParams('domain=ai'))
    render(<SettingsPage />)
    const toggle = await screen.findByTestId('settings-ai-ordering-toggle')
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(mockUpdateAiConfig).toHaveBeenCalledWith(
        expect.objectContaining({ aiOrderingEnabled: true }),
      ),
    )
  })

})

// ══════════════════════════════════════════════════════════════════════════════
// issue #10749：首页目录 + 搜索 + 拆域（企业资料 / 经营设置）
// ══════════════════════════════════════════════════════════════════════════════
describe('issue #10749：首页目录、搜索与拆域', () => {
  it('首页 = 主线 + 搜索 + 必配三组 + 选配卡片（不挂任何域表单）', async () => {
    renderHub()
    expect(await screen.findByTestId('config-readiness')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '必配设置' })).toBeInTheDocument()
    expect(screen.queryByText('先把生意跑通')).toBeNull()
    expect(screen.getByRole('heading', { name: '企业经营' })).toBeInTheDocument()
    expect(screen.queryByText('门店与经营')).toBeNull()
    expect(screen.getByTestId('config-search')).toBeInTheDocument()
    for (const g of CONFIG_GROUPS) {
      expect(screen.getByTestId(`config-group-${g.key}`)).toBeInTheDocument()
    }
    for (const d of optionalDomains()) {
      expect(screen.getByTestId(`config-domain-card-${d.key}`)).toBeInTheDocument()
    }
    expect(screen.queryAllByTestId(/^config-domain-panel-/)).toHaveLength(0)
  })

  it('搜索「批量派单」⇒ 命中经营设置，直达链接 /settings?domain=business；清空恢复分组', async () => {
    renderHub()
    const input = await screen.findByTestId('config-search')
    fireEvent.change(input, { target: { value: '批量派单' } })
    const hit = await screen.findByTestId('config-search-result-business')
    expect(hit).toHaveAttribute('href', '/settings?domain=business')
    expect(screen.queryByTestId('config-group-quote')).toBeNull()
    expect(screen.queryByTestId('config-search-result-calc')).toBeNull()

    fireEvent.change(input, { target: { value: '' } })
    expect(await screen.findByTestId('config-group-quote')).toBeInTheDocument()
    expect(screen.queryByTestId('config-search-results')).toBeNull()
  })

  it('搜索无结果 ⇒ 说明换叫法（不落空白）', async () => {
    renderHub()
    fireEvent.change(await screen.findByTestId('config-search'), {
      target: { value: '不存在的叫法xyz' },
    })
    const results = await screen.findByTestId('config-search-results')
    expect(results).toHaveTextContent('没有找到')
  })

  it('issue #10828：收款码 / 企业资料只在「组织管理 → 企业资料」页；经营设置域只保留批量派单 / 简报', async () => {
    const r1 = renderDomain('business')
    expect(await screen.findByTestId('settings-batch-dispatch')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-payment-qrcodes')).toBeNull()
    expect(screen.queryByLabelText('公司名称')).toBeNull()
    expect(screen.queryByTestId('stub-doc-headers')).toBeNull()
    r1.unmount()

    renderEnterprise()
    expect(await screen.findByLabelText('公司名称')).toBeInTheDocument()
    expect(await screen.findByTestId('stub-doc-headers')).toBeInTheDocument()
    expect(await screen.findByTestId('settings-payment-qrcodes')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-batch-dispatch')).toBeNull()
  })

  it('域子页页头只留标题 + 状态徽标（说明文案已移除，issue #10805）；选配域标「选配」', async () => {
    renderDomain('business')
    await screen.findByTestId('config-domain-panel-business')
    expect(screen.queryByTestId('config-domain-impact-business')).toBeNull()
    expect(screen.queryByText(/改它会影响/)).toBeNull()
    expect(screen.getByRole('heading', { name: '经营设置' })).toBeInTheDocument()
    expect(await screen.findByTestId('config-domain-state-business')).toHaveTextContent('选配')
    expect(screen.getByTestId('settings-back')).toHaveAttribute('href', '/settings')
  })

  it('旧特殊选项深链仍进入统一页签面板（processing-items 域，特殊选项页签）', async () => {
    renderDomain('special-options')
    await screen.findByTestId('config-domain-panel-processing-items')
    expect(screen.getByRole('heading', { name: '加工项与分类' })).toBeInTheDocument()
    expect(screen.getByTestId('order-addons-tab-special')).toHaveAttribute('aria-selected', 'true')
  })
})
