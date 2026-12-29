// case_ids: OR-008, OR-036, OR-048, UI-226
/**
 * 订单侧「明细 → 匹配候选 → 选品 → 建订单行」的**页面接线**（issue #5345）。
 *
 * 纯函数半边见 `tests/unit/lib/order-line-match.test.ts`；本文件只钉**用户看得见的那一段**：
 *
 * | 判据 | 页面断言 |
 * |---|---|
 * | 1 不猜商品 | 识别到明细 ⇒ 先出**选品面板**（不是直接建行）；匹配不到 ⇒ 只有「都不是」+ **0 行** |
 * | 2 候选可解释 | 每个候选旁边**读得到理由**（相似度 / 规格命中） |
 * | 3 来源可区分 | 建出来的行带 `[图片识别]` 徽标（`recognized-marker-line-*`） |
 * | 4 不落库 | 本文件**任何一步都不触发**建单端点（全程 `mockCreateOrder` 零调用） |
 * | 6 单价来自 SKU | 单价框 = SKU 价 88（图上写的「120元」不作数） |
 * | 7 用户复核 | 选品前无行；选品后可**就地改**数量 / 单价（改完仍是我的值） |
 *
 * ⚠️ 触发通道取**深通道**（`mibao:page-fill` 内存事件）而不是上传按钮：两者最终都进
 * `handleRecognized`（同一条映射），但前者不需要替身上传端点 —— 判据不变、夹具更短。
 * 快通道的字段来源口径由 `image-recognize.test.ts` / `agent-page-fill.test.ts` 各自钉住。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react'

// Mock API —— 与 `orders-new-decoupled.test.tsx` 同一套替身（本文件再补选品要用的两个端点）
const mockCreateOrder = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
// 图片识别入口（#6531）：建单页与建品页同一条「识别 + 一次性推理」链路
const mockInterpret = vi.fn()
const mockRecognize = vi.fn()
// 客户档案按手机号联动（#9670）
const mockGetCustomers = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: { createOrder: (...args: any[]) => mockCreateOrder(...args) },
  productApi: {
    getProducts: (...args: any[]) => mockGetProducts(...args),
    getProduct: (...args: any[]) => mockGetProduct(...args),
  },
  processingItemApi: { getProcessingItems: (...args: any[]) => mockGetProcessingItems(...args) },
  customerApi: { getCustomers: (...args: any[]) => mockGetCustomers(...args) },
  productionApi: {
    getCraftCalcConfig: () =>
      Promise.resolve({
        data: {
          data: {
            source: 'default',
            config: {
              per_fold_single: 0.25,
              per_fold_mixed_times: {},
              margin_single: 0.3,
              margin_multi: 0.3,
              min_fullness: 1.5,
              tiers: { standard: { fullness: 2.0, label: '标准档' } },
              default_formula: 'pleat',
              meters_rounding_step: 0.1,
            },
          },
        },
      }),
  },
  craftCalcApi: { preview: () => new Promise(() => {}) },
  autoFeaturesApi: {
    preview: () =>
      Promise.resolve({
        data: {
          data: { auto_features: [], door_width: null, fullness_used: 2.0, notice: 'missing-door-width' },
        },
      }),
  },
  // 门幅规则（issue #5043 包 2b，服务端）：本文件的商品只有一个规格 ⇒ 规则面不参与判据
  doorWidthPlanApi: {
    preview: () =>
      Promise.resolve({
        data: {
          data: {
            state: 'undecidable',
            code: 'missing-size',
            effective_cutting_mode: null,
            door_width: null,
            panels: null,
            splice: false,
            verdict: 'unknown',
            suggestion: null,
            reason: '',
          },
        },
      }),
  },
  feePreviewApi: { preview: () => Promise.resolve({ data: { data: { items: [], processingFeeTotal: 0 } } }) },
  // 识别端点（本文件的参考明细判据走**深通道**内存事件；这两个替身只服务于入口判据）
  imageRecognizeApi: {
    recognize: (...a: unknown[]) => mockRecognize(...a),
    interpret: (...a: unknown[]) => mockInterpret(...a),
  },
  uploadApi: {
    uploadImage: () => Promise.resolve({ data: { data: { url: 'https://cdn.test/order.png' } } }),
  },
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import NewOrderPage from '@/app/(dashboard)/orders/new/page'
import { PAGE_FILL_EVENT, PAGE_FILL_COMPONENT, PAGE_FILL_SOURCE_RECOGNIZED } from '@/lib/agent-page-fill'
import { NO_MATCH_CHOICE } from '@/lib/order-line-match'

/** 「都不是」选项的 testid（**从常量拼**，不写死 `__none__` 字面量 —— 免得口径漂移） */
const noneOption = (index: number) => `order-line-picker-option-${index}-${NO_MATCH_CHOICE}`

/** 识别内核订单侧的**真实产出形态**：`items` 是顿号分隔的名称清单 */
const ITEMS_TEXT = '雪尼尔遮光窗帘、棉麻窗帘'

const CATALOG = [
  {
    id: 'p1',
    name: '雪尼尔遮光窗帘',
    categoryId: 'c1',
    categoryName: '成品帘',
    price: 88,
    unit: '米',
    status: 'on_sale',
    images: [],
    specifications: { 材质: '雪尼尔' },
  },
]

const PRODUCT_DETAIL = { ...CATALOG[0], skus: [{ id: 's1', colorId: 'col1', colorName: '藏青', doorWidth: '2.8', price: 88, stock: 10 }] }

function pageFillPlan() {
  return {
    component: PAGE_FILL_COMPONENT,
    target_type: 'order',
    fields: [
      { key: 'items', label: '商品明细', value: ITEMS_TEXT, source: PAGE_FILL_SOURCE_RECOGNIZED, reason: null, candidates: [], note: null, note_source: null },
      { key: 'quantity', label: '数量', value: '8米', source: PAGE_FILL_SOURCE_RECOGNIZED, reason: null, candidates: [], note: null, note_source: null },
    ],
  }
}

/** 把识别计划推给**当前页面**（深通道 = 内存事件；`emitPageFill` 的同一条路径） */
async function recognize() {
  await act(async () => {
    window.dispatchEvent(new CustomEvent(PAGE_FILL_EVENT, { detail: pageFillPlan() }))
  })
}

/**
 * 「参考明细」计划（#6529）：`items` 的 `value` 为空、`reference` 带图上原文
 * —— 内核在置信度不足时的**真实产出形态**（页面据此仍要去查目录）。
 */
async function recognizeReference(reference: string) {
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(PAGE_FILL_EVENT, {
        detail: {
          component: PAGE_FILL_COMPONENT,
          target_type: 'order',
          fields: [
            {
              key: 'items',
              label: '商品明细',
              value: null,
              source: null,
              reason: '置信度 0.75 低于订单侧阈值 0.85，宁可不填',
              reference,
              candidates: [],
              note: null,
              note_source: null,
            },
            {
              key: 'quantity',
              label: '数量',
              value: '8米',
              source: PAGE_FILL_SOURCE_RECOGNIZED,
              reason: null,
              candidates: [],
              note: null,
              note_source: null,
            },
          ],
        },
      }),
    )
  })
}

/** 识别计划（可指定明细原文）—— 用于「脏条目」检索召回的**页面接线**判据（issue #9665） */
async function recognizeItems(items: string) {
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(PAGE_FILL_EVENT, {
        detail: {
          component: PAGE_FILL_COMPONENT,
          target_type: 'order',
          fields: [
            { key: 'items', label: '商品明细', value: items, source: PAGE_FILL_SOURCE_RECOGNIZED, reason: null, candidates: [], note: null, note_source: null },
            { key: 'quantity', label: '数量', value: '6米', source: PAGE_FILL_SOURCE_RECOGNIZED, reason: null, candidates: [], note: null, note_source: null },
          ],
        },
      }),
    )
  })
}

/** 识别计划：只带一个识别到的客户手机号（#9670 客户档案联动判据） */
async function recognizePhone(phone: string) {
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(PAGE_FILL_EVENT, {
        detail: {
          component: PAGE_FILL_COMPONENT,
          target_type: 'order',
          fields: [
            { key: 'customer_phone', label: '电话', value: phone, source: PAGE_FILL_SOURCE_RECOGNIZED, reason: null, candidates: [], note: null, note_source: null },
          ],
        },
      }),
    )
  })
}

/** 识别计划（**全字段**）—— 用于「撤销本次识别」判据（#9678） */
async function recognizeFull(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    customer_name: '张三',
    customer_phone: '13800138000',
    customer_address: '杭州市西湖区文三路 1 号',
    items: '雪尼尔遮光窗帘',
    quantity: '2套',
    curtain_width: '2.8',
    curtain_height: '2.6',
    open_count: '双开',
    style: '拼色',
    ...overrides,
  }
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(PAGE_FILL_EVENT, {
        detail: {
          component: PAGE_FILL_COMPONENT,
          target_type: 'order',
          fields: Object.entries(values).map(([key, value]) => ({
            key,
            label: key,
            value,
            source: PAGE_FILL_SOURCE_RECOGNIZED,
            reason: null,
            candidates: [],
            note: null,
            note_source: null,
          })),
        },
      }),
    )
  })
}

/** 识别计划：多行单（issue #9677）—— 行级名称 / 数量 / 帘宽 / 帘高 */
async function recognizeRows(
  rows: Array<{ name: string; quantity?: string; width?: string; height?: string }>,
) {
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(PAGE_FILL_EVENT, {
        detail: {
          component: PAGE_FILL_COMPONENT,
          target_type: 'order',
          fields: [
            {
              key: 'customer_name',
              label: '客户名',
              value: '张三',
              source: PAGE_FILL_SOURCE_RECOGNIZED,
              reason: null,
              candidates: [],
              note: null,
              note_source: null,
            },
          ],
          line_items: rows,
        },
      }),
    )
  })
}

/** 客户档案（字段口径 = `handlePickCustomer` 读的那几个；#9670） */
const MATCHED_CUSTOMER = {
  id: 'c1',
  wechatNickname: '张女士',
  phone: '13800138000',
  defaultReceiverName: '张女士',
  defaultReceiverPhone: '13800138000',
  defaultReceiverAddress: '杭州市西湖区文三路 1 号',
  defaultLogisticsType: 'express',
  defaultLogisticsCompany: '顺丰速运',
}

const priceInputs = () =>
  screen
    .queryAllByLabelText('费用小计')
    .filter((el) => !el.closest('[data-testid="empty-material-module"]')) as HTMLInputElement[]

/** 组级「净尺寸」输入框（与 `orders-new-number-parity.test.tsx::inputOf` 同一套取法：
 *  标签是独立 `Label`、输入框靠 `closest('div')` 找，`getByLabelText` 关联不上） */
const sizeInput = (label: string, idx = 0) =>
  screen.getAllByText(label).map(
    (el) => el.closest('div')!.querySelector('input') as HTMLInputElement,
  )[idx]

describe('NewOrderPage — 明细 → 候选 → 选品 → 建订单行（#5345）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetProducts.mockResolvedValue({ data: { data: { items: CATALOG, total: 1 } } })
    mockGetProduct.mockResolvedValue({ data: { data: PRODUCT_DETAIL } })
    mockGetCustomers.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
    mockGetProcessingItems.mockResolvedValue({ data: { data: { items: [] } } })
    mockInterpret.mockResolvedValue({ data: { data: { degraded: true, fields: [] } } })
    mockRecognize.mockResolvedValue({ data: { data: { degraded: true, fields: [] } } })
  })

  it('判据 1/2/7：识别到明细先出**选品面板**（候选 + 理由 + 「都不是」），选品前一行都不建', async () => {
    render(<NewOrderPage />)
    await recognize()

    const panel = await screen.findByTestId('order-line-picker')
    // 两条明细 ⇒ 两条待选（N 条明细 ⇒ N 个候选，不是直接建 N 行）
    expect(screen.getByTestId('order-line-picker-entry-0')).toBeInTheDocument()
    expect(screen.getByTestId('order-line-picker-entry-1')).toBeInTheDocument()
    // 判据 2：理由**用户读得到**（相似度 / 规格命中），不是黑箱
    const reason = screen.getByTestId('order-line-picker-reason-0-p1')
    expect(reason.textContent || '').toMatch(/相似|重合|包含/)
    expect(reason.textContent || '').toMatch(/雪尼尔/)
    // 判据 1：「都不是」恒在
    expect(screen.getByTestId(noneOption(0))).toBeInTheDocument()
    // 判据 7：这一刻**还没有**任何识别建的行（单价框一个都没有 = 新行还没建）
    expect(priceInputs()).toHaveLength(0)
    expect(screen.queryAllByTestId(/^recognized-marker-line-/)).toHaveLength(0)
    // 判据 4：全程不落库
    expect(mockCreateOrder).not.toHaveBeenCalled()
    expect(panel).toBeInTheDocument()
  })

  it('判据 10（#9665）：条目带房间/数量 ⇒ 按语义段查目录（命中即不补查），候选照常出', async () => {
    mockGetProducts.mockImplementation((params: { keyword: string }) =>
      Promise.resolve({
        data: { data: { items: params.keyword === '雪尼尔遮光窗帘' ? CATALOG : [], total: 1 } },
      }),
    )
    render(<NewOrderPage />)
    await recognizeItems('雪尼尔遮光窗帘 客厅 6米')

    await waitFor(() => expect(mockGetProducts).toHaveBeenCalled())
    // 整条原文不做 LIKE（改前 keyword = '雪尼尔遮光窗帘 客厅 6米' ⇒ 0 命中 ⇒ 面板只剩「都不是」）
    expect(mockGetProducts.mock.calls.map((c) => c[0].keyword)).toEqual(['雪尼尔遮光窗帘'])
    expect(await screen.findByTestId('order-line-picker-option-0-p1')).toBeInTheDocument()
    expect(screen.queryByTestId('order-line-picker-no-candidate-0')).toBeNull()
  })

  it('识别结果卡挂到订单页专属落点 `of-interpret-slot`（#9669）', async () => {
    mockInterpret.mockResolvedValue({
      data: {
        data: {
          component: 'page_fill',
          target_type: 'order',
          fields: [
            { key: 'customer_name', label: '客户名', value: '张三', source: PAGE_FILL_SOURCE_RECOGNIZED, reason: null, candidates: [], note: null, note_source: null },
          ],
        },
      },
    })
    render(<NewOrderPage />)
    fireEvent.change(screen.getByTestId('image-recognize-input'), {
      target: { files: [new File(['x'], 'order.png', { type: 'image/png' })] },
    })
    // #9856：选图只上传，点「生成」才出结果卡
    const generate = screen.getByTestId('image-recognize-generate') as HTMLButtonElement
    await waitFor(() => expect(generate.disabled).toBe(false))
    fireEvent.click(generate)

    const card = await screen.findByTestId('form-interpret-card')
    // 卡片必须落在订单页落点**内部**（改前没有落点 ⇒ 退回内嵌在标题行里）
    expect(within(screen.getByTestId('of-interpret-slot')).getByTestId('form-interpret-card')).toBe(card)
  })

  it('识别到手机号且唯一命中客户档案 ⇒ 出「带入」提示；带入后收货信息与常用物流生效（#9670）', async () => {
    mockGetCustomers.mockResolvedValue({ data: { data: { items: [MATCHED_CUSTOMER], total: 1 } } })
    render(<NewOrderPage />)
    await recognizePhone('13800138000')

    const hint = await screen.findByTestId('orders-new-customer-match')
    expect(hint.textContent).toContain('张女士')
    // 按手机号查、只取前 5 条（页面口径；客户档案查询复用既有端点）
    expect(mockGetCustomers.mock.calls[0][0]).toMatchObject({ keyword: '13800138000', page: 1, size: 5 })

    fireEvent.click(screen.getByTestId('orders-new-customer-match-apply'))

    expect((screen.getByPlaceholderText('请输入收货人姓名') as HTMLInputElement).value).toBe('张女士')
    expect((screen.getByPlaceholderText('请输入详细收货地址') as HTMLInputElement).value).toBe(
      '杭州市西湖区文三路 1 号',
    )
    expect((screen.getByTestId('order-logistics-type') as HTMLSelectElement).value).toBe('顺丰速运')
    // 带入后提示退场（不留一条已处理的常驻面）
    expect(screen.queryByTestId('orders-new-customer-match')).toBeNull()
  })

  it('多命中 ⇒ 不提示、不猜客户（#9670）', async () => {
    mockGetCustomers.mockResolvedValue({
      data: { data: { items: [MATCHED_CUSTOMER, { ...MATCHED_CUSTOMER, id: 'c2' }], total: 2 } },
    })
    render(<NewOrderPage />)
    await recognizePhone('13800138000')

    await waitFor(() => expect(mockGetCustomers).toHaveBeenCalled())
    expect(screen.queryByTestId('orders-new-customer-match')).toBeNull()
  })

  it('档案查询失败 ⇒ **失败可见**（不冒充「没匹配到」），识别填的字段照旧生效（#9670）', async () => {
    mockGetCustomers.mockRejectedValue(new Error('boom'))
    render(<NewOrderPage />)
    await recognizePhone('13800138000')

    // 读失败不许被吞成空态（本仓「读失败被吞」类级守卫）：有可见失败提示、且**没有**匹配卡片
    expect(await screen.findByTestId('orders-new-customer-match-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('orders-new-customer-match')).toBeNull()
    expect((screen.getByPlaceholderText('请输入 11 位手机号') as HTMLInputElement).value).toBe(
      '13800138000',
    )
  })

  it('撤销本次识别：清回空字段 / 撤回备注行 / 清尺寸 / 撤工艺留痕 / 去徽标（#9678）', async () => {
    render(<NewOrderPage />)
    // 识别前没有撤销入口
    expect(screen.queryByTestId('order-recognize-undo')).toBeNull()

    // 先选商品：尺寸行与行内工艺留痕**只在选了商品后渲染**（没有商品时组里只有「选择商品」入口）
    fireEvent.click(await screen.findByText('点击搜索并选择商品'))
    fireEvent.click(await screen.findByText('雪尼尔遮光窗帘'))
    await screen.findByText('窗宽 (米)')

    await recognizeFull()

    expect((screen.getByPlaceholderText('请输入收货人姓名') as HTMLInputElement).value).toBe('张三')
    expect(screen.getByTestId('recognized-marker-customerPhone')).toBeInTheDocument()
    expect(screen.getByTestId('recognized-craft-note').textContent).toContain('打开方式')
    expect(Number(sizeInput('窗宽 (米)').value)).toBe(2.8)
    expect((screen.getByPlaceholderText(/可填写发货要求/) as HTMLTextAreaElement).value).toContain(
      '[图片识别]',
    )

    fireEvent.click(screen.getByTestId('order-recognize-undo'))

    expect((screen.getByPlaceholderText('请输入收货人姓名') as HTMLInputElement).value).toBe('')
    expect((screen.getByPlaceholderText('请输入 11 位手机号') as HTMLInputElement).value).toBe('')
    expect((screen.getByPlaceholderText('请输入详细收货地址') as HTMLInputElement).value).toBe('')
    expect(screen.queryByTestId('recognized-marker-customerPhone')).toBeNull()
    expect(screen.queryByTestId('recognized-craft-note')).toBeNull()
    expect(sizeInput('窗宽 (米)').value).toBe('')
    expect((screen.getByPlaceholderText(/可填写发货要求/) as HTMLTextAreaElement).value).toBe('')
    // 撤销后入口退场（没有可撤销的东西）
    expect(screen.queryByTestId('order-recognize-undo')).toBeNull()
  })

  it('撤销只回滚仍等于识别值的字段：手改过的手机号不动、徽标保留（#9678）', async () => {
    render(<NewOrderPage />)
    await recognizeFull()
    fireEvent.change(screen.getByPlaceholderText('请输入 11 位手机号'), {
      target: { value: '13900000000' },
    })

    fireEvent.click(screen.getByTestId('order-recognize-undo'))

    // 手改过的值**不覆盖**（撤销不是「清空表单」），其余识别值照常回滚
    expect((screen.getByPlaceholderText('请输入 11 位手机号') as HTMLInputElement).value).toBe(
      '13900000000',
    )
    expect(screen.getByTestId('recognized-marker-customerPhone')).toBeInTheDocument()
    expect((screen.getByPlaceholderText('请输入收货人姓名') as HTMLInputElement).value).toBe('')
  })

  it('多行单按行落值（#9677）：尺寸不预填到第一行空行，选中该行商品建行后才落值', async () => {
    render(<NewOrderPage />)
    // 先给第一组选商品，让尺寸行渲染（没有商品时组里只有「选择商品」入口）
    fireEvent.click(await screen.findByText('点击搜索并选择商品'))
    fireEvent.click(await screen.findByText('雪尼尔遮光窗帘'))
    await screen.findByText('窗宽 (米)')

    await recognizeRows([
      { name: '雪尼尔遮光窗帘', quantity: '2', width: '2.8', height: '2.6' },
    ])

    // 行级尺寸属于**该行**：不再预填到第一行空尺寸行（改前会填成 2.8）
    expect(sizeInput('窗宽 (米)').value).toBe('')

    fireEvent.click(await screen.findByTestId('order-line-picker-option-0-p1'))

    // 建出来的那一行带走行级尺寸 + 尺寸徽标
    await waitFor(() =>
      expect(screen.getAllByTestId('recognized-marker-curtain_width').length).toBeGreaterThan(0),
    )
    const widthInputs = screen
      .getAllByText('窗宽 (米)')
      .map((el) => el.closest('div')!.querySelector('input') as HTMLInputElement)
    expect(widthInputs.length).toBe(2)
    expect(Number(widthInputs[1].value)).toBe(2.8)
  })

  it('判据 3/6/7：选品 ⇒ 建行（带 [图片识别] 徽标 + 单价取 SKU 价）且可就地改', async () => {
    render(<NewOrderPage />)
    await recognize()

    fireEvent.click(await screen.findByTestId('order-line-picker-option-0-p1'))

    // 建行：识别来源徽标挂在**那一行**上
    await waitFor(() => {
      expect(screen.getAllByTestId(/^recognized-marker-line-/).length).toBeGreaterThan(0)
    })
    // 判据 6：单价 = SKU 价 88（图上/备注里的数不作数）
    await waitFor(() => expect(priceInputs()[0]).toBeTruthy())
    // 单价取 SKU 价 88（数量 1 ⇒ 费用小计 88）
    await waitFor(() => expect(Number(priceInputs()[0].value)).toBe(88))
    // 判据 7：可就地改（改完仍是我的值 —— 不被任何推导静默改回）
    fireEvent.change(priceInputs()[0], { target: { value: '99' } })
    await waitFor(() => expect(Number(priceInputs()[0].value)).toBe(99))
    // 判据 4：建行 ≠ 落库 —— 建单端点一次都没被调用
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('判据 1/4：「都不是」⇒ **不建行**，明细留在备注（原行为不变）', async () => {
    render(<NewOrderPage />)
    await recognize()

    fireEvent.click(await screen.findByTestId(noneOption(0)))

    // 第 1 条已跳过（该条不建行），但第 2 条**还在等商家选** ⇒ 面板留着
    expect(await screen.findByTestId('order-line-picker-resolved-0')).toBeInTheDocument()
    expect(screen.getByTestId('order-line-picker-entry-1')).toBeInTheDocument()
    // 「都不建行（跳过剩余）」⇒ 面板关闭，全程 0 行
    fireEvent.click(screen.getByTestId('order-line-picker-skip-all'))
    await waitFor(() => {
      expect(screen.queryByTestId('order-line-picker')).not.toBeInTheDocument()
    })
    // 不建行：依然没有识别建的行
    expect(priceInputs()).toHaveLength(0)
    expect(screen.queryAllByTestId(/^recognized-marker-line-/)).toHaveLength(0)
    // 「留在备注」：明细原文仍在备注里（不因为"跳过"就丢掉图上的信息）
    const remark = screen.getByPlaceholderText(/可填写发货要求/) as HTMLTextAreaElement
    expect(remark.value).toContain('雪尼尔遮光窗帘')
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('候选查询失败 ⇒ fail-closed：仍给「都不是」，仍然**不建行**（不猜）', async () => {
    mockGetProducts.mockRejectedValue(new Error('网络错误'))
    render(<NewOrderPage />)
    await recognize()

    // 面板照旧打开（商家要有"都不是"这个出口），只是没有候选
    expect(await screen.findByTestId(noneOption(0))).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('order-line-picker-skip-all'))
    await waitFor(() => {
      expect(screen.queryByTestId('order-line-picker')).not.toBeInTheDocument()
    })
    expect(priceInputs()).toHaveLength(0)
    expect(mockGetProduct).not.toHaveBeenCalled() // 没选品 ⇒ 连详情都不取
  })

  it('参考明细（#6529）：图上读到但没采纳 ⇒ 照旧查目录，并把「目录里没有匹配的商品」说给商家', async () => {
    mockGetProducts.mockResolvedValue({ data: { data: { items: [], total: 0 } } })
    render(<NewOrderPage />)
    await recognizeReference('2698-11、C31')

    // ① 面板照旧打开（两条参考明细 → 两条待选）
    expect(await screen.findByTestId('order-line-picker')).toBeInTheDocument()
    expect(mockGetProducts.mock.calls.map((c) => c[0].keyword)).toEqual(['2698-11', 'C31'])
    // ② 未采纳这件事**如实说清**（不冒充「识别到了」）
    expect(screen.getByTestId('order-line-picker-reference-0').textContent).toContain('未采纳')
    // ③ 结论明确：目录里没有匹配的商品（这就是用户要的那句提示）
    expect((await screen.findByTestId('order-line-picker-no-candidate-0')).textContent).toContain(
      '目录里没有匹配的商品',
    )
    // ④ 🔴 参考明细**不进备注**（备注只记「有值」的识别结果）—— 它只是查目录的输入
    const remark = screen.getByPlaceholderText(/可填写发货要求/) as HTMLTextAreaElement
    expect(remark.value).not.toContain('2698-11')
    expect(remark.value).toContain('数量：8米')
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('参考明细：候选**查询失败**与「目录里没有」**分开说**（#6529）', async () => {
    mockGetProducts.mockRejectedValue(new Error('网络错误'))
    render(<NewOrderPage />)
    await recognizeReference('2698-11')

    expect(await screen.findByTestId('order-line-picker-failed-0')).toBeInTheDocument()
    expect(screen.queryByTestId('order-line-picker-no-candidate-0')).toBeNull()
  })

  it('订单侧入口与建品页同形（#6531/#9856）：有「补充一句（可选）」，选图只上传、点「生成」才一次性推理（不调 recognize）', async () => {
    render(<NewOrderPage />)

    expect(screen.getByTestId('image-recognize-hint')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('image-recognize-input'), {
      target: { files: [new File(['x'], 'order.png', { type: 'image/png' })] },
    })

    // #9856：选图不自动生成；等上传落定后点「生成」
    const generate = screen.getByTestId('image-recognize-generate') as HTMLButtonElement
    await waitFor(() => expect(generate.disabled).toBe(false))
    expect(mockInterpret).not.toHaveBeenCalled()
    fireEvent.click(generate)

    await waitFor(() => expect(mockInterpret).toHaveBeenCalledTimes(1))
    expect(mockInterpret.mock.calls[0][0]).toBe('order')
    expect(mockInterpret.mock.calls[0][1]).toEqual(['https://cdn.test/order.png'])
    // 认绿对照：入口换了通道 ⇒ 快通道端点**一次都没被调**
    expect(mockRecognize).not.toHaveBeenCalled()
  })
})