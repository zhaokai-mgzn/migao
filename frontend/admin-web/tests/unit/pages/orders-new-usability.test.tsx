// case_ids: OR-084, OR-079, OR-052, PR-079, UI-194, UI-206, UI-212, UI-214, UI-215, UI-226, UI-227, UI-228, UI-239, UI-242
// @vitest-environment jsdom
/**
 * 新建订单页可用性修复（issue #10563）：
 * - F7：脏态判定 / 取消·返回确认 / beforeunload / 可恢复草稿（按租户与编辑单 key 隔离）；
 * - F12：选择客户降为 secondary，提交订单是唯一 primary；
 * - F16：交付日期共享 DateField（固定 YYYY-MM-DD、非法输入不落值）；
 * - F17：加急 / 外发开关标签可点、点击区 ≥44px（保留 role=switch / aria-checked）；
 * - F18：空表单不假报「共 1 个商品」/「合计 ¥0.00」。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const mockCreateOrder = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockGetCraftCalcConfig = vi.fn()
const mockGetCustomers = vi.fn()
const mockAutoFeaturesPreview = vi.fn()
const mockFeePreview = vi.fn()
const mockDoorWidthPlanPreview = vi.fn()

const { routerPush } = vi.hoisted(() => ({ routerPush: vi.fn() }))
const authState = vi.hoisted(() => ({ tenantId: 7 as number | null }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: routerPush,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/orders/new',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
}))

vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) => {
    const state = {
      user:
        authState.tenantId == null
          ? null
          : { id: 'u1', username: 'u1', name: '测试账号', tenantId: authState.tenantId },
    }
    return typeof selector === 'function' ? selector(state) : state
  },
}))

const PRODUCT = {
  id: 'p1',
  name: '测试窗帘',
  price: 100,
  category: '窗帘',
  unit: '米',
  skus: [
    { id: 'sku-28', productId: 'p1', colorId: 'c1', colorName: '米白', doorWidth: '2.8', price: 118, stock: 50, skuCode: 'A-28' },
    { id: 'sku-32', productId: 'p1', colorId: 'c1', colorName: '米白', doorWidth: '3.2', price: 126, stock: 50, skuCode: 'A-32' },
  ],
}

const CALC_CONFIG = {
  per_fold_single: 0.25,
  per_fold_mixed_times: {},
  margin_single: 0.3,
  margin_multi: 0.3,
  min_fullness: 1.5,
  tiers: { standard: { fullness: 2.0, label: '标准档' } },
  default_formula: 'pleat',
  meters_rounding_step: 0.1,
}

vi.mock('@/lib/api', () => ({
  approvalApi: { submit: vi.fn() },
  orderApi: {
    createOrder: (...a: unknown[]) => mockCreateOrder(...a),
  },
  productApi: {
    getProducts: (...a: unknown[]) => mockGetProducts(...a),
    getProduct: (...a: unknown[]) => mockGetProduct(...a),
  },
  processingItemApi: { getProcessingItems: (...a: unknown[]) => mockGetProcessingItems(...a) },
  customerApi: { getCustomers: (...a: unknown[]) => mockGetCustomers(...a) },
  craftCalcApi: { preview: () => new Promise(() => {}) },
  autoFeaturesApi: { preview: (...a: unknown[]) => mockAutoFeaturesPreview(...a) },
  doorWidthPlanApi: { preview: (...a: unknown[]) => mockDoorWidthPlanPreview(...a) },
  feePreviewApi: { preview: (...a: unknown[]) => mockFeePreview(...a) },
  productionApi: { getCraftCalcConfig: (...a: unknown[]) => mockGetCraftCalcConfig(...a) },
  uploadApi: { uploadImage: () => Promise.resolve({ data: { data: { url: 'https://cdn.test/x.png' } } }) },
  imageRecognizeApi: {
    recognize: () => Promise.resolve({ data: { data: { fields: [] } } }),
    interpret: () => Promise.resolve({ data: { data: { fields: [] } } }),
  },
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

// 交付日期默认值固定，避免跨午夜测试漂移
vi.mock('@/lib/order-urgency', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/order-urgency')>()
  return { ...actual, defaultDeliveryDate: () => '2026-12-31' }
})

import NewOrderPage from '@/app/(dashboard)/orders/new/page'

/** issue #10825：返回按钮已去掉 —— 离开拦截由站内链接（与新增商品同一套）触发 */
const clickLeaveLink = (href = '/orders') => {
  const a = document.createElement('a')
  a.setAttribute('href', href)
  a.textContent = '订单管理'
  document.body.appendChild(a)
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
  act(() => {
    a.dispatchEvent(ev)
  })
  a.remove()
  return ev
}

import type { Order } from '@/types'

let keySeq = 0
async function renderNew(initialOrder?: Order) {
  const view = render(<NewOrderPage initialOrder={initialOrder} />)
  await waitFor(() =>
    expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-ready', 'true'),
  )
  return view
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  authState.tenantId = 7
  keySeq += 1
  mockGetProducts.mockResolvedValue({ data: { data: { items: [PRODUCT], total: 1 } } })
  mockGetProduct.mockResolvedValue({ data: { data: PRODUCT } })
  mockGetProcessingItems.mockResolvedValue({ data: { data: { items: [] } } })
  mockGetCraftCalcConfig.mockResolvedValue({ data: { data: { source: 'default', config: CALC_CONFIG } } })
  mockGetCustomers.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
  mockAutoFeaturesPreview.mockResolvedValue({
    data: { data: { auto_features: [], door_width: null, fullness_used: 2.0, notice: 'missing-door-width' } },
  })
  mockDoorWidthPlanPreview.mockResolvedValue({ data: { data: null } })
  mockFeePreview.mockResolvedValue({
    data: { data: { items: [], processingFeeTotal: 0 } },
  })
  mockCreateOrder.mockResolvedValue({ data: { data: { id: `order-${keySeq}` } } })
})

const DRAFT_KEY_NEW = 'migao:order-draft:v1:7:new'

describe('新建订单页可用性修复（issue #10563）', () => {
  // ===== F12 =====
  it('F12：选择客户降为 secondary，提交订单是唯一 primary', async () => {
    await renderNew()

    const submit = screen.getByRole('button', { name: '提交订单' })
    expect(submit.className).toContain('bg-primary-600')

    const pick = screen.getByRole('button', { name: /选择客户/ })
    expect(pick.className).toContain('bg-white')
    expect(pick.className).toContain('border-neutral-300')
    expect(pick.className).not.toContain('bg-primary-600')

    // 选图前：启用态的 primary 只剩提交订单（「生成」未选图时 disabled）
    const enabledPrimary = () =>
      Array.from(document.querySelectorAll('button'))
        .filter((b) => b.className.split(/\s+/).includes('bg-primary-600') && !b.disabled)
        .map((b) => b.textContent?.trim())
    expect(enabledPrimary()).toEqual(['提交订单'])

    // 选图后「生成」会启用；它必须仍是 secondary ⇒ 页面仍只有一个启用 primary（#10563 收尾）
    fireEvent.change(screen.getByTestId('image-recognize-input'), {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    })
    const generate = screen.getByTestId('image-recognize-generate') as HTMLButtonElement
    await waitFor(() => expect(generate.disabled).toBe(false))
    expect(generate.className).toContain('bg-white')
    expect(generate.className).not.toContain('bg-primary-600')
    expect(enabledPrimary()).toEqual(['提交订单'])
  })

  // ===== F16 =====
  it('F16：交付日期是固定 YYYY-MM-DD 的文本框；非法输入不落值、失焦回退', async () => {
    await renderNew()

    const input = screen.getByLabelText('交付日期') as HTMLInputElement
    expect(input.type).toBe('text')
    expect(input.value).toBe('2026-12-31')

    fireEvent.change(input, { target: { value: '2027-13-01' } })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    fireEvent.blur(input)
    expect(input.value).toBe('2026-12-31')

    fireEvent.change(input, { target: { value: '2027-02-03' } })
    expect(input.value).toBe('2027-02-03')
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  // ===== issue #10635：交付日期前置 + 日期选择器 =====
  it('issue #10635：交付日期在加急之前；点开交付日期是日期选择器', async () => {
    await renderNew()

    const date = screen.getByLabelText('交付日期')
    const urgent = screen.getByRole('switch', { name: '加急' })
    expect(date.compareDocumentPosition(urgent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(date)
    const picker = screen.getByRole('dialog', { name: '选择日期' })
    expect(picker).toBeInTheDocument()
    expect(within(picker).getByLabelText('年份')).toBeInTheDocument()
    expect(within(picker).getByLabelText('月份')).toBeInTheDocument()
  })

  // ===== F17 =====
  it('F17：加急/外发开关标签可点、点击区 ≥44px，保留 role=switch / aria-checked', async () => {
    await renderNew()

    const urgent = screen.getByRole('switch', { name: '加急' })
    expect(urgent.className).toContain('min-h-[44px]')
    expect(urgent).toHaveAttribute('aria-checked', 'false')
    const urgentLabel = screen.getByText('加急（插队）')
    expect(urgentLabel.closest('button')).toBe(urgent)
    fireEvent.click(urgentLabel)
    expect(urgent).toHaveAttribute('aria-checked', 'true')
    expect(urgent).toHaveAttribute('role', 'switch')

    const outsourced = screen.getByRole('switch', { name: '外发加工' })
    expect(outsourced.className).toContain('min-h-[44px]')
    fireEvent.click(screen.getByText('外发加工（交给加工厂）'))
    expect(outsourced).toHaveAttribute('aria-checked', 'true')
  })

  // ===== F18 =====
  it('F18：空表单不假报「共 1 个商品」/「合计 ¥0.00」；选了商品才统计', async () => {
    await renderNew()

    expect(screen.queryByText(/共 1 个商品/)).toBeNull()
    expect(screen.queryByText('¥0.00')).toBeNull()
    expect(screen.getByTestId('orders-new-product-count')).toHaveTextContent('尚未选择商品')
    expect(screen.getByTestId('fee-summary-empty')).toHaveTextContent('尚未选择商品')
    expect(screen.queryByTestId('fee-summary-total')).toBeNull()

    fireEvent.click(screen.getByText('点击搜索并选择商品'))
    fireEvent.click(await screen.findByText('测试窗帘'))

    await waitFor(() =>
      expect(screen.getByTestId('orders-new-product-count')).toHaveTextContent('共 1 个商品'),
    )
    expect(screen.queryByTestId('fee-summary-empty')).toBeNull()
    expect(screen.getByTestId('fee-summary-total')).toBeInTheDocument()
  })

  // ===== F7 =====
  it('F7 / #10816 脏态与返回确认：净表单直接离开；改动后先确认，可继续填写或选择离开', async () => {
    await renderNew()
    const root = screen.getByTestId('orders-new-root')
    expect(root).toHaveAttribute('data-dirty', 'false')

    // 净表单：不拦截（站内链接按浏览器默认导航放行，不弹确认）
    const cleanEv = clickLeaveLink()
    expect(cleanEv.defaultPrevented).toBe(false)
    expect(screen.queryByRole('dialog', { name: '确认离开' })).toBeNull()
    routerPush.mockClear()

    // 改动后：dirty
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '加急发货' } })
    await waitFor(() => expect(root).toHaveAttribute('data-dirty', 'true'))

    // 站内跳转 ⇒ 被拦截 ⇒ 确认弹窗，不导航
    const dirtyEv = clickLeaveLink()
    expect(dirtyEv.defaultPrevented).toBe(true)
    expect(screen.getByRole('dialog', { name: '确认离开' })).toBeInTheDocument()
    expect(routerPush).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '继续填写' }))
    expect(screen.queryByRole('dialog', { name: '确认离开' })).toBeNull()
    expect(screen.getByLabelText('备注')).toHaveValue('加急发货')

    // 直接退出（不保存）⇒ 导航且不写草稿
    clickLeaveLink()
    fireEvent.click(screen.getByRole('button', { name: '直接退出' }))
    expect(routerPush).toHaveBeenCalledWith('/orders')
    expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toBeNull()
  })

  it('F7 beforeunload：净表单不拦，脏表单阻止离开', async () => {
    await renderNew()

    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '改一下' } })
    await waitFor(() =>
      expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'true'),
    )

    const dirtyEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyEvent)
    expect(dirtyEvent.defaultPrevented).toBe(true)
  })

  it('F7 / #10816 草稿只在离开弹窗选「存草稿」时写入：按租户隔离，重进自动恢复（无顶部提示）', async () => {
    const first = await renderNew()
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '草稿备注' } })
    fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), {
      target: { value: '张三' },
    })
    await waitFor(() =>
      expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'true'),
    )
    // 不再脏即自动写草稿
    expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toBeNull()

    // 返回 → 确认离开 → 存草稿
    clickLeaveLink()
    expect(screen.getByRole('dialog', { name: '确认离开' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '存草稿' }))
    expect(routerPush).toHaveBeenCalledWith('/orders')
    const saved = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY_NEW)!) as {
      customerName: string
      remark: string
      v: number
    }
    expect(saved.v).toBe(1)
    expect(saved.customerName).toBe('张三')
    expect(saved.remark).toBe('草稿备注')
    first.unmount()

    // 换租户：不同 key ⇒ 不恢复别人的草稿
    authState.tenantId = 8
    const other = await renderNew()
    expect(screen.getByLabelText('备注')).toHaveValue('')
    other.unmount()

    // 回原租户：自动恢复草稿（静默，无顶部恢复提示）
    authState.tenantId = 7
    await renderNew()
    await waitFor(() => expect(screen.getByLabelText('备注')).toHaveValue('草稿备注'))
    expect(screen.getByPlaceholderText('请输入收货人姓名')).toHaveValue('张三')
    expect(screen.queryByTestId('order-draft-restored')).toBeNull()
    expect(screen.queryByText(/已恢复上次未提交的草稿/)).toBeNull()
  })

  it('issue #10816：离开确认弹窗「直接退出」清掉草稿，下次进入是全新空表单', async () => {
    // 先经「存草稿」落一份草稿
    const first = await renderNew()
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '旧草稿' } })
    await waitFor(() =>
      expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'true'),
    )
    clickLeaveLink()
    fireEvent.click(screen.getByRole('button', { name: '存草稿' }))
    expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toContain('旧草稿')
    first.unmount()

    // 重新进入 → 自动恢复；改动后选「直接退出」⇒ 草稿清掉
    const second = await renderNew()
    await waitFor(() => expect(screen.getByLabelText('备注')).toHaveValue('旧草稿'))
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '改后草稿' } })
    clickLeaveLink()
    fireEvent.click(screen.getByRole('button', { name: '直接退出' }))
    expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toBeNull()
    second.unmount()

    // 第三次进入 → 全新空表单
    await renderNew()
    expect(screen.getByLabelText('备注')).toHaveValue('')
  })

  it('issue #10763 / #10816：一键清除草稿并重置（不必等提交成功），重置后不再写回草稿', async () => {
    await renderNew()
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '草稿备注' } })
    fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), { target: { value: '张三' } })
    await waitFor(() =>
      expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'true'),
    )
    // 先经「存草稿」落一份草稿
    clickLeaveLink()
    fireEvent.click(screen.getByRole('button', { name: '存草稿' }))
    expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toContain('草稿备注')

    fireEvent.click(screen.getByTestId('order-draft-clear'))

    // 草稿已清、表单已重置回初始空态
    expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toBeNull()
    expect(screen.getByLabelText('备注')).toHaveValue('')
    expect(screen.getByPlaceholderText('请输入收货人姓名')).toHaveValue('')
    await waitFor(() =>
      expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'false'),
    )
    await waitFor(() => expect(window.sessionStorage.getItem(DRAFT_KEY_NEW)).toBeNull())
  })

  it('F7 草稿按编辑单 key 隔离：改单 A 的草稿不会被改单 B 读到', async () => {
    const base = {
      id: 'order-9',
      orderNo: 'ORD-9',
      status: 'confirmed',
      customerName: '原客户',
      customerPhone: '13800138000',
      customerAddress: '原地址',
      totalAmount: 0,
      discountAmount: 0,
      actualAmount: 0,
      requiredDeliveryDate: '',
      items: [],
    } as unknown as Order

    const edit1 = await renderNew(base)
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '改单草稿' } })
    await waitFor(() =>
      expect(screen.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'true'),
    )
    clickLeaveLink()
    fireEvent.click(screen.getByRole('button', { name: '存草稿' }))
    expect(window.sessionStorage.getItem('migao:order-draft:v1:7:edit:order-9')).toContain(
      '改单草稿',
    )
    edit1.unmount()

    // 另一张单：不恢复
    const edit2 = await renderNew({ ...base, id: 'order-10', orderNo: 'ORD-10' } as Order)
    expect(screen.getByLabelText('备注')).toHaveValue('')
    edit2.unmount()

    // 回到原单：恢复
    await renderNew(base)
    await waitFor(() => expect(screen.getByLabelText('备注')).toHaveValue('改单草稿'))
  })

  // ===== issue #10818 / #10817 布局 =====
  it('issue #10818：顶部标题卡（新增订单 + 拍照/上传图片 + 清除草稿并重置）；底部去掉取消按钮', async () => {
    await renderNew()
    const titleCard = screen.getByTestId('orders-new-title-card')
    expect(within(titleCard).getByRole('heading', { name: '新增订单' })).toBeInTheDocument()
    const actions = within(titleCard).getByTestId('orders-new-title-actions')
    const recognize = within(actions).getByTestId('image-recognize-button')
    const clear = within(actions).getByTestId('order-draft-clear')
    // 清除草稿并重置在拍照/上传图片右边
    expect(
      recognize.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // 识别入口全页只有一处（已从商品信息卡标题行移走）
    expect(screen.getAllByTestId('image-recognize-button')).toHaveLength(1)
    // 底部条：费用明细 + 提交订单，无取消、无清除草稿
    const bar = screen.getByTestId('fee-summary-bar')
    expect(within(bar).getByTestId('fee-detail-toggle')).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: '提交订单' })).toBeInTheDocument()
    expect(within(bar).queryByRole('button', { name: '取消' })).toBeNull()
    expect(within(bar).queryByTestId('order-draft-clear')).toBeNull()
  })

  it('issue #10817：外发加工开关紧跟加急开关，两个开关同容器 gap-x-6 间距一致', async () => {
    await renderNew()
    const date = screen.getByLabelText('交付日期')
    const urgent = screen.getByRole('switch', { name: '加急' })
    const outsourced = screen.getByRole('switch', { name: '外发加工' })
    expect(date.compareDocumentPosition(urgent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(urgent.compareDocumentPosition(outsourced) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(urgent.parentElement).toBe(outsourced.parentElement)
    expect(urgent.parentElement?.className).toContain('flex')
    expect(urgent.parentElement?.className).toContain('gap-x-6')
    const row = urgent.parentElement?.parentElement as HTMLElement
    expect(row.className).toContain('flex-wrap')
    expect(row.className).toContain('gap-x-6')
    expect(row.contains(date)).toBe(true)
  })
})

describe('issue #10860 / #10940：进入新增订单页默认展示用料模块（用料 / 用料米数；费用小计已移除）', () => {
  it('空表单默认渲染 用料 / 用料米数（用料下拉占位可点前禁用）；费用小计已移除且米数拉满剩余行宽', async () => {
    render(<NewOrderPage />)
    const mod = await screen.findByTestId('empty-material-module')
    expect(mod).toHaveTextContent('用料')
    expect(mod).toHaveTextContent('门幅/规格')
    expect(mod).toHaveTextContent('用料米数')
    expect(within(mod).getByLabelText('门幅/规格')).toBeDisabled()
    expect(within(mod).getByLabelText('用料米数')).toBeInTheDocument()
    expect(within(mod).queryByLabelText('费用小计')).toBeNull()
    const row = within(mod).getByTestId('spec-input-row')
    expect(row.className).toContain('flex')
    expect(row.className).toContain('sm:flex-row')
    expect(within(mod).getByLabelText('门幅/规格').className).toContain('w-full')
    expect(within(mod).getByLabelText('门幅/规格').className).not.toContain('w-auto')
    // issue #10949：门幅/规格选择框加长至可展示 35 个字符
    expect(within(mod).getByLabelText('门幅/规格').className).toContain('min-w-[35ch]')
    expect(within(mod).getByLabelText('用料米数').closest('div')?.className).toContain('sm:flex-1')
  })
})
