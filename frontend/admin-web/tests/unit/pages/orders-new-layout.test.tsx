// case_ids: OR-052, OR-048, UI-162, UI-163, OR-084, UI-206, UI-212, UI-215, UI-216, UI-218, UI-220, UI-221, UI-222, UI-224, UI-226, UI-228, UI-229, UI-230, UI-231, UI-233
// @vitest-environment jsdom
/**
 * 下单页**版面重排**（2026-09-28 用户裁定，逐字见 `.github/cases/order.yml` 的 OR-052）。
 *
 * 用户口径（**原话**）：「订单这里的布局得优化，正常用户提供净窗高/窗宽，然后再确认是否要韩折/打孔
 * 定型等信息即可，其他信息尽量推导，加工项组合可以让用户确认是否采纳」+「这个拍照/上传识别
 * 功能应该放到商品信息那」。
 *
 * 落地形态（**只动版面与默认预选，不动任何推导链路**）：
 * ① **净尺寸**（窗宽 / 窗高）提到**组级**：紧跟在「选择商品 / 颜色」之后、**门幅之前**
 *    —— 门幅规则要等尺寸填齐才能自动选最省门幅（#4877 裁定 C / #4899），改前是「先撞上选门幅」；
 * ② ~~门幅、米数、单价**常态只读**（「其他信息尽量推导」），各自一个「改」入口就地变输入框~~
 *    —— **2026-09-29 改判**（用户逐字「**移除这种设计**，当前编辑态就是允许用户直接更改的」）：
 *    三个「改」入口**整条退场**，门幅 chips 与米数 / 单价**常态直接可用**；
 * ③ 加工项区顶部是**系统推荐组合**（韩褶 + 布帘「定型」）并**预选**，商家一键**采纳 / 全不采纳**；
 * ④ ~~特殊选项 / 部位备注收进第三步「其他」（默认收起）~~ —— **2026-09-29 改判**：两块并入
 *    **②加工项**（并改名「特殊选项」），下单页只剩**两步**；
 * ⑤ 「拍照 / 上传识别」从「收货信息」卡移到**「商品信息」卡标题行**（它一次产出明细 + 收货信息 + 备注）。
 * ⑥ **2026-09-30 第四批**（用户逐字，附 3 张截图）：「净尺寸能否和售卖形态放一行？」+「门幅放进用料与规格中，
 *    和米数、单价放一行？」+「人工加 / 改先隐藏，本期不需要该功能」+「这里的 fixed_height，用中文术语，
 *    不要用英文」+「这个米数输入框无法自由更改数值，修，改这个输入框不需要对其他参数进行联动」
 *    ⇒ 判据 11 **改判**（人工加 / 改 ⇒ 常态不可见）、**新增判据 16~18**（组级输入行 / 规格三格行 / 中文术语 /
 *    米数可自由录入）。**顺序口径（判据 1）一字未动**：净尺寸 → 用料 → 米数。
 *
 * ⚠️ 本文件钉的是**版面与默认值**，不复制任何算料 / 判定口径（那些各有单一真值源与自己的判据）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const mockCreateOrder = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockCraftCalcPreview = vi.fn()
const mockFeePreview = vi.fn()
// 图片识别（issue #5794 / #6531）：页面入口 = 「识别 + 一次性推理」两个端点（判据 12 驱动它们）
const mockImageRecognize = vi.fn()
const mockImageInterpret = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: { createOrder: (...a: unknown[]) => mockCreateOrder(...a) },
  productApi: {
    getProducts: (...a: unknown[]) => mockGetProducts(...a),
    getProduct: (...a: unknown[]) => mockGetProduct(...a),
  },
  processingItemApi: { getProcessingItems: (...a: unknown[]) => mockGetProcessingItems(...a) },
  customerApi: {
    getCustomers: () => Promise.resolve({ data: { data: { items: [], total: 0 } } }),
  },
  craftCalcApi: { preview: (...a: unknown[]) => mockCraftCalcPreview(...a) },
  // 图片识别（issue #5794 判据 12）：上传拿 URL → 识别端点回字段表
  uploadApi: {
    uploadImage: () => Promise.resolve({ data: { data: { url: 'https://cdn.test/order.png' } } }),
  },
  imageRecognizeApi: {
    recognize: (...a: unknown[]) => mockImageRecognize(...a),
    interpret: (...a: unknown[]) => mockImageInterpret(...a),
  },
  // 自动特征判定面（issue #4976 包 2b）：本文件与它正交 ⇒ 服务端替身返回「不判」，
  // 免得提交闸门拦住无关断言（同 `orders-new-item-remark.test.tsx` 的口径）。
  autoFeaturesApi: {
    preview: () =>
      Promise.resolve({
        data: {
          data: {
            auto_features: [],
            door_width: null,
            fullness_used: 2.0,
            notice: 'missing-door-width',
          },
        },
      }),
  },
  // 门幅规则面（issue #5043 包 2b）：本文件用**单 SKU 颜色**（规则面无从发挥），
  // 仍给一个确定替身 —— 页面尺寸一变就会问它，缺桩会走异常分支（噪声，但不是本文件的口径）。
  doorWidthPlanApi: {
    preview: () =>
      Promise.resolve({
        data: {
          data: {
            state: 'single_panel',
            code: '',
            effective_cutting_mode: '定高买宽',
            door_width: 2.8,
            panels: null,
            splice: false,
            verdict: 'optimal',
            suggestion: null,
            reason: '替身：单幅可做',
          },
        },
      }),
  },
  feePreviewApi: { preview: (...a: unknown[]) => mockFeePreview(...a) },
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

import { toast } from 'sonner'
import NewOrderPage from '@/app/(dashboard)/orders/new/page'

const CALC_OK = {
  data: {
    data: {
      fabric_meters: 13.3,
      pleat_count: 52,
      per_panel_pleats: 26,
      per_fold: 0.25,
      fullness: 2,
      fullness_actual: 1.86,
      formula_text: '(6.6+0.3)×2.0 → 52折 → 0.25×52+0.3 = 13.3米',
      source: '公式计算',
      craft_tier: 'standard',
      // 推导方案（形状同 `CraftCalcPlan`）——**必须给**，否则页面按「推导方案暂不可用」降级，
      // 「用料方案（系统推导）」块（`craft-plan-*`）整块不出（判定折叠 / 结论常显的判据就无从断言）。
      plan: {
        cutting_mode: '定高买宽',
        door_width: 2.8,
        panels: null as number | null,
        splice_option: null as string | null,
        splice_times: 0,
        join_height_m: null as number | null,
        join_width_m: null as number | null,
        meters: 13.3,
        auto: true,
        // ⚠️ reason 是**具体算例的事实陈述**（不得复述「选优顺序」——那份口径的单一真值源在
        // `docs/design/order-auto-derivation.md`，在别处复述会被 C1/C2 守卫判红）。
        reason: '自动推导：定高买宽单幅可做，用料 13.3 米',
        candidates: [
          { key: 'fixed_height', feasible: true, meters: 13.3, splice_times: 0, reason: null },
          {
            key: 'reversed',
            feasible: false,
            meters: null,
            splice_times: 3,
            reason: '倒幅 + 接宽不可行',
          },
        ],
      },
    },
  },
}

const feeMatched = () => ({
  data: {
    data: {
      items: [
        {
          processingFee: 133,
          processingFeeDetail: {
            composition: '韩褶+定型',
            unit_price: 10,
            meters: 13.3,
            meters_source: 'processingMeters',
            fee_source: 'matched',
            amount: 133,
            hint: null,
          },
        },
      ],
      processingFeeTotal: 133,
    },
  },
})

const inputOf = (label: string, idx = 0) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('div')!.querySelector('input') as HTMLInputElement)[idx]

/** a 是否排在 b **之前**（DOM 顺序 —— 版面重排的判据就是它，别用「存在性」代替） */
const appearsBefore = (a: HTMLElement, b: HTMLElement) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

/** 展开某一步手风琴（互斥：展开一步会收起同级其它步） */
const openStep = (title: RegExp) => { /* issue #10840：步骤常驻展开 ⇒ 无需展开动作 */ }

/** 已勾选的加工项名（按目录顺序） */
const checkedItems = () =>
  screen
    .getAllByRole('checkbox')
    // 识别结果卡（#6531：订单侧入口与建品页同形）自己也有勾选框（「一键填入」用）——
    // 它不是加工项目录，剔除；**真加工项的 `aria-label` 仍必须都在**（缺一个 ⇒ 读数是 `null` ⇒ 红）。
    .filter((c) => !(c.getAttribute('data-testid') || '').startsWith('form-interpret-check-'))
    .filter((c) => (c as HTMLInputElement).checked)
    .map((c) => c.getAttribute('aria-label'))

/** 某个单选 chips 组里**当前选中**的档（用于打开方式 / 加工类型这类 `radiogroup`） */
const checkedChips = (label: string) =>
  // 2026-09-29 第三次裁定：下拉**恒有一档选中**（含「未指定」档）⇒ 读数 = 当前选中项
  [ (screen.getByRole('combobox', { name: label }) as HTMLSelectElement).selectedOptions[0]?.textContent ?? '' ]

/** 工艺参数常驻展示（issue #10826：去掉展开收起）—— 只做在场自证 */
const openCraftParams = () => {
  expect(document.getElementById('craft-plan-fields')).toBeTruthy()
}

const submit = async () => {
  fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), { target: { value: '张三' } })
  fireEvent.change(screen.getByPlaceholderText('请输入 11 位手机号'), {
    target: { value: '13800138000' },
  })
  fireEvent.change(screen.getByPlaceholderText('请输入详细收货地址'), { target: { value: '杭州市' } })
  // 物流两项（issue #5840 起**必填**）：只在**未带出**时补默认 —— 选客户已带出值时**不覆盖**
  // （否则会盖掉「客户档案带出的常用物流」那几条判据要验的值）；「缺物流被拦」有自己的用例。
  const lt = screen.getByTestId('order-logistics-type') as HTMLSelectElement
  if (!lt.value) fireEvent.change(lt, { target: { value: '顺丰速运' } })
  await waitFor(() => expect(screen.queryByText(/加工费计价中/)).toBeNull())
  fireEvent.click(screen.getByText('提交订单'))
}

const submittedLine = async (idx = 0) => {
  await submit()
  await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
  return mockCreateOrder.mock.calls[0][0].items[idx]
}

/**
 * 选商品 → 选颜色（**单 SKU 颜色** ⇒ 规格自动选中）→ 填净尺寸（触发算料写回米数）。
 * 目录里给「韩褶 / 定型 / 打孔」三项（V83 种子形状的名字，见 `orders-new.test.tsx` 的同类注释）。
 */
const openInference = () => {
  if (screen.queryByTestId('auto-detected-features')) return
  const entry = screen.queryByRole('button', { name: '查看用料和加工项推导' })
  if (entry) fireEvent.click(entry)
}

async function setupLine() {
  render(<NewOrderPage />)
  fireEvent.click(await screen.findByText('点击搜索并选择商品'))
  fireEvent.click(await screen.findByText('遮光窗帘'))
  await screen.findByText('窗宽 (米)')
  fireEvent.click(await screen.findByRole('button', { name: '米白' }))
  fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
  fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
  await waitFor(() => expect(inputOf('用料米数')).toHaveValue('13.3'))
  // 系统识别 + 推导出的工序项（issue #10764）收进弹窗：内容断言前点开入口
  openInference()
}

const stubApis = () => {
  vi.clearAllMocks()
  mockGetProducts.mockResolvedValue({
    data: { data: { items: [{ id: 'p1', name: '遮光窗帘', price: 100 }], total: 1 } },
  })
  mockGetProduct.mockResolvedValue({
    data: {
      data: {
        id: 'p1',
        name: '遮光窗帘',
        price: 100,
        skus: [
          { id: 'sku-28', colorId: 'c1', colorName: '米白', doorWidth: '2.8米', price: 100, stock: 73 },
        ],
      },
    },
  })
  mockGetProcessingItems.mockResolvedValue({
    data: {
      data: {
        items: [
          { id: 'pi-hz', name: '韩褶', craftHint: '韩褶', unit: '米' },
          { id: 'pi-dx', name: '定型', unit: '米' },
          { id: 'pi-dk', name: '打孔', craftHint: '打孔', unit: '米' },
        ],
      },
    },
  })
  mockCraftCalcPreview.mockResolvedValue(CALC_OK)
  mockFeePreview.mockResolvedValue(feeMatched())
  // 缺省：识别端点回「零可用字段」（degraded）—— 只有判据 12 会真的驱动它
  mockImageRecognize.mockResolvedValue({ data: { data: { degraded: true, fields: [] } } })
  mockImageInterpret.mockResolvedValue({ data: { data: { degraded: true, fields: [] } } })
}

describe('#OR-052 下单页版面重排（2026-09-29 两步化：尺寸优先 / 常态可编辑 / 推荐组合 / 特殊选项并入加工项）', () => {
  beforeEach(stubApis)

  it('判据 33（2026-12-26，issue #10600）：创建订单页不再展示用料推导过程文案', async () => {
    await setupLine()
    // 用户逐字：「创建订单时的用料推导过程文案都移除掉」——整块「推导细节」及其三块内容都不再渲染。
    expect(screen.queryByTestId('derivation-panel')).toBeNull()
    expect(screen.queryByTestId('wizard-aside-1')).toBeNull()
    expect(screen.queryByTestId('door-width-details')).toBeNull()
    expect(screen.queryByTestId('meters-formula-block')).toBeNull()
    expect(screen.queryByTestId('craft-plan')).toBeNull()
    expect(screen.queryByText(/推导细节/)).toBeNull()
    expect(screen.queryByText(/② 用料公式/)).toBeNull()
    expect(screen.queryByText(/③ 用料方案/)).toBeNull()
    expect(screen.queryByText(/候选门幅/)).toBeNull()
    // 保留下来的输入与交互入口不随之消失
    expect(screen.getByTestId('sku-select')).toBeInTheDocument()
    expect(screen.getByTestId('craft-select-cutting-mode')).toBeInTheDocument()
    expect(screen.getByTestId('auto-detected-features')).toBeInTheDocument()
    expect(inputOf('用料米数')).toHaveValue('13.3')
  })

  it('issue #10763：去掉成品帘提示语；工艺参数默认展开；用料与规格 / 加工项两步独立展开收起', async () => {
    await setupLine()
    // ① 成品帘提示语不再渲染
    expect(screen.queryByText(/成品帘：做成帘，需要宽高/)).toBeNull()
    // ② 工艺参数（加工类型 / 打开方式 / 款式 / 用料公式）常驻展示（issue #10826：去掉展开收起与说明文案）
    expect(screen.queryByTestId('craft-plan-edit')).toBeNull()
    expect(screen.queryByText('收起工艺参数')).toBeNull()
    expect(screen.queryByText(/加工类型默认「定高买宽」/)).toBeNull()
    expect(document.getElementById('craft-plan-fields')).toBeTruthy()
    expect(screen.getByTestId('craft-select-cutting-mode')).toBeInTheDocument()
    // ③ issue #10840：去掉展开/收起 ⇒ 标题不再是折叠按钮，正文常驻全部展开
    // issue #10849：拆为 用料 / 制作工艺 / 加工项 三个模块
    const step1 = screen.getByTestId('wizard-step-1')
    const step2 = screen.getByTestId('wizard-step-2')
    const step3 = screen.getByTestId('wizard-step-3')
    expect(within(step1).queryByRole('button', { name: /^用料/ })).toBeNull()
    expect(within(step3).queryByRole('button', { name: /^加工项/ })).toBeNull()
    expect(within(step1).getByTestId('spec-input-row')).toBeInTheDocument()
    expect(within(step2).getByTestId('craft-select-cutting-mode')).toBeInTheDocument()
    expect(within(step3).getByText('特殊加工')).toBeInTheDocument()
    expect(within(step3).getByTestId('processing-item-list')).toBeInTheDocument()
  })

  it('判据 1：净尺寸排在**门幅与用料之前**（用户口径「用户先提供净窗宽 / 净窗高」）', async () => {
    await setupLine()
    const size = screen.getByText('窗宽 (米)')
    const specRow = screen.getByTestId('spec-input-row')
    const spec = within(specRow).getByText('门幅/规格')
    const meters = within(specRow).getByText('用料米数')
    // 红证方向：把净尺寸块放回门幅之下（改前形态）⇒ 前两条断言红
    expect(appearsBefore(size, spec)).toBe(true)
    expect(appearsBefore(spec, meters)).toBe(true)
    // 与「商品 / 颜色」同段（尺寸是商家的输入面，不是推导读数）
    expect(appearsBefore(screen.getByText('颜色'), size)).toBe(true)
  })

  it('判据 2 / issue #10818：识别入口挂在顶部标题行（不再挂在收货信息 / 商品信息卡里）', async () => {
    render(<NewOrderPage />)
    const button = await screen.findByTestId('image-recognize-button')
    // 用 Card 的阴影 token 定位（`shadow-card`）—— 卡内边距可随版面收紧（p-6→p-4），
    // 不能再把 `p-6` 当卡片标记（issue #10170 改版时这里曾被判成「卡不存在」）。
    const cardOf = (title: string) => screen.getByText(title).closest('.shadow-card') as HTMLElement
    // 前置自证：两张卡都在（否则「不在卡里」是空断言）
    expect(cardOf('商品信息')).toBeTruthy()
    expect(cardOf('收货信息')).toBeTruthy()
    const titleCard = screen.getByTestId('orders-new-title-card')
    expect(titleCard.contains(button)).toBe(true)
    expect(cardOf('商品信息').contains(button)).toBe(false)
    expect(cardOf('收货信息').contains(button)).toBe(false)
  })

  it('判据 3（2026-09-29 改判）：米数 / 单价**常态可编辑**（「改」这一步已删除）；改完照旧落 payload', async () => {
    await setupLine()
    // 用户 2026-09-29 逐字：「**移除这种设计**，当前编辑态就是允许用户直接更改的」
    // ⇒ 两个框常态 `readOnly === false`，且**不再存在** `meters-edit` / `price-edit` 开关。
    // ⚠️ 与旧判据同一纪律：刻意**不**断言「只读态下 fireEvent.change 不生效」—— jsdom 的 fireEvent
    // 会绕过 readOnly（真实浏览器里敲不进去、这里却敲得进）⇒ 那种断言测不到被测行为（假判据）。
    // 真正的行为由下面两段落库证据承担。
    expect(inputOf('用料米数').readOnly).toBe(false)
    expect(inputOf('费用小计').readOnly).toBe(false)
    expect(screen.queryByTestId('meters-edit')).toBeNull()
    expect(screen.queryByTestId('price-edit')).toBeNull()

    // issue #10849：费用小计 = 米数 × 单价 ⇒ 改小计（9.5 × 88 = 836）按米数反推单价 88
    fireEvent.change(inputOf('用料米数'), { target: { value: '9.5' } })
    fireEvent.change(inputOf('费用小计'), { target: { value: '836' } })

    const line = await submittedLine()
    expect(line.processingInfo.processingMeters).toBe(9.5)
    expect(line.unitPrice).toBe(88)
  })

  it('判据 4（2026-12-26，issue #10600 改判）：门幅常态可选；推导细节已整块移除', async () => {
    await setupLine()
    const select = screen.getByTestId('sku-select') as HTMLSelectElement
    expect(select.selectedOptions[0]?.textContent).toContain('2.8米')
    expect(screen.queryByTestId('sku-picker-toggle')).toBeNull()
    // 旧两块重复文案仍不存在；旧「推导细节」的三块内容也已随用户 2026-12-26 指令移除。
    expect(screen.queryByTestId('sku-summary')).toBeNull()
    expect(screen.queryByTestId('sku-choice-reason')).toBeNull()
    expect(screen.queryByTestId('derivation-panel')).toBeNull()
    expect(screen.queryByTestId('door-width-details')).toBeNull()
    expect(screen.queryByTestId('door-width-candidates')).toBeNull()
    expect(screen.queryByTestId('door-width-rule-solution')).toBeNull()
    expect(screen.queryByTestId('door-width-plan-reason')).toBeNull()
    expect(screen.queryByTestId('door-width-manual-note')).toBeNull()
    expect(screen.queryByText(/候选门幅/)).toBeNull()
  })

  it('判据 4b（2026-12-26，issue #10600 改判）：改下拉 ⇒ 规格照旧换掉；手选说明不再渲染', async () => {
    await setupLine()
    const select = screen.getByTestId('sku-select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: select.options[0].value } })
    expect(select.selectedOptions[0]?.textContent).toContain('2.8米')
    expect(screen.queryByTestId('door-width-manual-note')).toBeNull()
    expect(screen.queryByTestId('sku-choice-reason')).toBeNull()
  })

  it('判据 5：推荐组合**默认预选**（韩褶 + 布帘定型），推荐条逐字给出这组名字', async () => {
    await setupLine()
    openStep(/^加工项/)
    expect(checkedItems()).toEqual(['韩褶', '定型'])
    expect(screen.getByTestId('processing-recommended-names').textContent).toBe('韩褶 + 定型')
  })

  it('判据 5b：「全不采纳」⇒ 两项都取消，且落库不再含它们', async () => {
    await setupLine()
    openStep(/^加工项/)
    fireEvent.click(screen.getByTestId('processing-recommended-reject'))
    expect(checkedItems()).toEqual([])

    // 勾一个**非推荐**项，让本行仍有选配（否则「落库不含韩褶/定型」缺少对照面）
    fireEvent.click(screen.getByRole('checkbox', { name: '打孔' }))
    const line = await submittedLine()
    expect(line.processingInfo.processingItems.map((i: { name: string }) => i.name)).toEqual(['打孔'])
    expect(line.processingInfo.craft).toBe('打孔')
  })

  it('判据 5c：「采纳」把推荐组合勾回来，并按**工艺单值护栏**顶掉别的工艺项', async () => {
    await setupLine()
    openStep(/^加工项/)
    fireEvent.click(screen.getByTestId('processing-recommended-reject'))
    fireEvent.click(screen.getByRole('checkbox', { name: '打孔' }))
    expect(checkedItems()).toEqual(['打孔'])

    fireEvent.click(screen.getByTestId('processing-recommended-adopt'))
    // 韩褶（工艺项）顶掉打孔；定型（非工艺项）不受单值护栏影响
    expect(checkedItems()).toEqual(['韩褶', '定型'])
    expect(toast.info).toHaveBeenCalledWith('一张单只能有一个工艺：已把「打孔」换成「韩褶」')
  })

  it('判据 6：撤销过（手改留痕）⇒ 改帘体**不再**把推荐组合勾回来', async () => {
    await setupLine()
    openStep(/^加工项/)
    fireEvent.click(screen.getByTestId('processing-recommended-reject'))
    expect(checkedItems()).toEqual([])

    fireEvent.click(screen.getByRole('radio', { name: '纱帘' }))
    fireEvent.click(screen.getByRole('radio', { name: '布帘' }))
    openStep(/^加工项/)
    // 红证方向：删掉 `craftItemTouched` / `shapedItemTouched` 的留痕 ⇒ 换帘体时被勾回 ⇒ 红
    expect(checkedItems()).toEqual([])
  })

  it('判据 7（issue #10849 改判）：三个模块常驻展开；特殊加工在③加工项内，无独立「其他」步骤', async () => {
    await setupLine()
    // ① 结构面：用料 / 制作工艺 / 加工项 三步；步骤不再是折叠按钮
    expect(screen.getAllByTestId(/^wizard-step-/)).toHaveLength(3)
    expect(screen.queryByTestId('wizard-step-4')).toBeNull()
    expect(screen.queryByRole('button', { name: /^加工项/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^用料/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^其他/ })).toBeNull()
    // ② 无需点击展开：加工项 / 特殊选项 / 部位备注 / 安装位置全部常驻可见
    expect(screen.getByTestId('processing-recommended')).toBeTruthy()
    expect(screen.getByRole('button', { name: '加铅块' })).toBeTruthy()
    expect(screen.getByText('特殊加工')).toBeTruthy()
    expect(screen.getByTestId('line-item-remark')).toBeTruthy()
    expect(screen.getByTestId('line-item-install-room')).toBeTruthy()
    // ③ issue #10840 新顺序：安装位置在备注之前；「添加其他费用」在特殊选项下方
    const install = screen.getByTestId('line-item-install-room')
    const remark = screen.getByTestId('line-item-remark')
    expect(
      Boolean(install.compareDocumentPosition(remark) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    const special = screen.getByTestId('special-options')
    const addFee = screen.getByRole('button', { name: '添加其他费用' })
    expect(
      Boolean(special.compareDocumentPosition(addFee) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
  })

  it('issue #10843：用料公式后紧跟 褶数 / 档位（都在 是否对花 之前）', async () => {
    await setupLine()
    const formula = screen.getByRole('combobox', { name: '用料公式' })
    const hasPattern = screen.getByRole('combobox', { name: '是否对花' })
    const pleat = screen.getByTestId('craft-pleat-count')
    expect(appearsBefore(formula, pleat)).toBe(true)
    expect(appearsBefore(pleat, hasPattern)).toBe(true)
    // 切到褶倍数公式 ⇒ 档位紧跟用料公式、也在是否对花之前
    fireEvent.change(formula, { target: { value: 'fullness' } })
    const tier = await screen.findByTestId('craft-tier-options')
    expect(appearsBefore(formula, tier)).toBe(true)
    expect(appearsBefore(tier, hasPattern)).toBe(true)
    expect(screen.queryByTestId('craft-pleat-count')).toBeNull()
  })

  it('issue #10849：「带「单选」的工艺项只能选一个」提示直接放在「加工项」标题后面', async () => {
    await setupLine()
    const step3 = screen.getByTestId('wizard-step-3')
    const title = within(step3).getByText('加工项')
    const hint = within(step3).getByTestId('processing-single-hint')
    expect(hint).toHaveTextContent('带「单选」的工艺项只能选一个 —— 换选会自动取消前一个')
    // 提示紧跟模块名「加工项」之后（在列表之前）
    expect(appearsBefore(title, hint)).toBe(true)
    expect(appearsBefore(hint, within(step3).getByTestId('processing-item-list'))).toBe(true)
  })

  it('issue #10860：特殊加工点选不自动计入「添加其他费用」（manual-fee-rows 不因点选出现）', async () => {
    await setupLine()
    fireEvent.click(screen.getByRole('button', { name: '加铅块' }))
    expect(screen.getByTestId('special-option-fees')).toBeInTheDocument()
    expect(screen.queryByTestId('manual-fee-rows')).toBeNull()
    // 添加入口仍独立可用
    fireEvent.click(screen.getByRole('button', { name: '添加其他费用' }))
    expect(screen.getByTestId('manual-fee-rows')).toBeInTheDocument()
  })

  it('issue #10843：「特殊选项」改名「特殊加工」；「加工费名称」改名「其他费用名称」', async () => {
    await setupLine()
    expect(screen.getByText('特殊加工')).toBeInTheDocument()
    expect(screen.queryByText('特殊选项')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '添加其他费用' }))
    const rows = screen.getByTestId('manual-fee-rows')
    expect(within(rows).getByText('其他费用名称')).toBeInTheDocument()
    expect(screen.getByLabelText('其他费用名称')).toBeInTheDocument()
    expect(within(rows).queryByText('加工费名称')).toBeNull()
  })

  it('issue #10845：是否对花换到下一行（basis-full），花距与它同一行', async () => {
    await setupLine()
    const row = screen.getByTestId('craft-has-pattern-row')
    expect(row.className.split(' ')).toContain('basis-full')
    // 是否对花在该行内（不再与用料公式 / 褶数同行）
    expect(within(row).getByRole('combobox', { name: '是否对花' })).toBeInTheDocument()
    expect(within(row).queryByText('花距')).toBeNull()
    // 对花 = 是 ⇒ 花距出现在同一行容器里
    fireEvent.change(within(row).getByRole('combobox', { name: '是否对花' }), {
      target: { value: 'true' },
    })
    expect(within(row).getByText('花距')).toBeInTheDocument()
    expect(within(row).getByPlaceholderText('米，如 0.6')).toBeInTheDocument()
    // 第一行的用料公式 / 是否对花不在同一个直接父容器里（是否对花已换行）
    const formula = screen.getByRole('combobox', { name: '用料公式' })
    expect(formula.parentElement).not.toBe(row)
  })

  it('判据 8（2026-09-29 新增）：打开方式缺省 = **双开**；改窗宽**不再**自动推算开数', async () => {
    await setupLine()
    openCraftParams()
    // 用户裁定逐字：「打开方式默认改成双开，**不要自动推算**」⇒ 新建行缺省就是双开
    // 红证方向：把 `deriveOpenCount` 的启发式装回来（6.6 > 2.2 ⇒ 2 会**巧合**相同）⇒ 见下面那次 8 米
    expect(checkedChips('打开方式')).toEqual(['双开'])
    // 旧启发式：> 5 米 ⇒ **四开**。新行为：改窗宽**不动**开数（只有商家手改才变）
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '8' } })
    expect(checkedChips('打开方式')).toEqual(['双开'])
  })

  it('判据 9（2026-12-26，issue #10600 改判）：用料公式 / 参数说明 / 算料口径深链不再展示', async () => {
    await setupLine()
    expect(screen.queryByTestId('meters-formula-block')).toBeNull()
    expect(screen.queryByTestId('meters-formula-text')).toBeNull()
    expect(screen.queryByTestId('meters-formula-legend')).toBeNull()
    expect(screen.queryByTestId('meters-formula-legend-where')).toBeNull()
    expect(screen.queryByTestId('craft-calc-entry')).toBeNull()
    expect(screen.queryByText(/参数说明：/)).toBeNull()
    // 用料公式这个**输入面**没有随之删除（仍在「改工艺参数」里）
    openCraftParams()
    // 用文本读数（不是存在性断言）：公式控件确实渲染出来了，弱断言门禁不认 not.toBeNull
    expect(document.getElementById('craft-plan-fields')?.textContent ?? '').toContain('用料公式')
  })

  it('判据 10（2026-12-26，issue #10600 改判）：推导细节折叠区不再存在', async () => {
    await setupLine()
    expect(screen.queryByTestId('derivation-panel')).toBeNull()
    expect(screen.queryByText(/推导细节/)).toBeNull()
    expect(screen.queryByText('① 门幅')).toBeNull()
    expect(screen.queryByText('② 用料公式')).toBeNull()
    expect(screen.queryByText('③ 用料方案')).toBeNull()
    expect(screen.queryByTestId('craft-plan')).toBeNull()
    expect(screen.queryByTestId('craft-plan-reason')).toBeNull()
    expect(screen.queryByTestId('craft-plan-candidates')).toBeNull()
  })

  it('issue #10894 / #10905：推导入口与窗高输入框底部对齐，宽高推导出的加工项展示在入口上方', async () => {
    await setupLine()
    const entry = screen.getByRole('button', { name: '查看用料和加工项推导' })
    const sizeRow = screen.getByTestId('size-row')
    expect(sizeRow.contains(entry)).toBe(true)
    // 入口与宽高推导出的加工项（徽标）同一个纵向栈，栈底随 size-row 的 items-end 对齐窗高输入框底部
    const stack = screen.getByTestId('size-inference-stack')
    expect(stack.className).toContain('flex-col')
    expect(stack.className).toContain('justify-end')
    expect(sizeRow.className).toContain('items-end')
    expect(stack.parentElement).toBe(sizeRow)
    expect(stack.contains(entry)).toBe(true)
    expect(entry.className).not.toContain('pb-2')
    const heightInput = inputOf('窗高 (米)')
    expect(
      Boolean(heightInput.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    // 不再在加工项模块里
    expect(screen.getByTestId('wizard-step-3').contains(entry)).toBe(false)
    fireEvent.click(entry)
    expect(within(screen.getByRole('dialog')).getByTestId('auto-detected-features')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('auto-detected-features')).toBeNull()
  })

  it('issue #10900：费用小计放在所选加工项后面，与所选加工项同一行展示', async () => {
    await setupLine()
    const hint = screen.getByTestId('fee-combination-hint')
    const name = screen.getByTestId('fee-combination-name')
    const subtotal = screen.getByTestId('fee-subtotal-input')
    // 同一个 flex-wrap 容器（不再另起一行）
    expect(hint.parentElement).toBe(subtotal.closest('div'))
    expect(hint.parentElement?.className).toContain('flex-wrap')
    // 费用小计在所选加工项之后
    expect(
      Boolean(name.compareDocumentPosition(subtotal) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
  })

  it('判据 11（2026-12-28，issue #10764 改判）：系统识别入口常态可见（内容收进弹窗）；**人工加 / 改本期隐藏**', async () => {
    await setupLine()
    // 工艺参数常驻展示（issue #10826：无展开收起）
    expect(screen.queryByTestId('craft-plan-edit')).toBeNull()
    // 用户 2026-12-28：「在『用料与规格』旁边加个暗文字入口『查看用料和加工项推导』」⇒ 入口常态可见，
    // 弹窗里才是系统识别 / 推导出的工序项（关闭弹窗 ⇒ 页面内不再常驻该块）
    expect(screen.getByRole('button', { name: '查看用料和加工项推导' })).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByTestId('auto-detected-features')).toBeTruthy()
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(screen.queryByTestId('auto-detected-features')).toBeNull()
    // 🔴 2026-09-30（第四批）：`craft-plan-manual` 本期**隐藏** —— 形态 = `display:none`
    // （`hidden` 类 ⇒ 屏幕上与**无障碍树**上都不存在，不是「藏在折叠里还能展开」），
    // 而**节点仍在 DOM** ⇒ 11 条既有页面判据（接高上限 / 拼次落库 / 项级来源 / 引擎拒绝态）
    // **一条不降**（铁律 8「只简化实现代码、不降测试门禁」）。
    // 红证方向：① 去掉 `hidden`（入口重新露面）⇒ 第 1 条红；② 整块删掉（连根拔掉那 11 条）⇒ 第 2 条红。
    const manual = screen.getByTestId('craft-plan-manual')
    expect(manual).toHaveClass('hidden')
    expect(manual).toBeInTheDocument()
    // 反向自证：工艺参数字段常驻（#10826 后不再受任何折叠壳控制）
    expect(screen.getByTestId('craft-select-cutting-mode')).toBeInTheDocument()
  })

  it('判据 12（2026-09-29 新增）：图片下单 ⇒ **按图中客户要求**选工艺规格与加工项（不按系统默认）', async () => {
    // issue #6531：订单侧入口改成与建品页同一条「识别 + 一次性推理」（可补充一句话）⇒
    // 识别端点由 `recognize` 换成 `interpret`，且结果**先落卡片、点「一键填入」才进表单**。
    // 本判据的断言面（按图选工艺规格与加工项）**一个字不改**，只换触发路径。
    mockImageInterpret.mockResolvedValue({
      data: {
        data: {
          component: 'page_fill',
          target_type: 'order',
          fields: [
            { key: 'open_count', label: '打开方式', value: '单开', source: '[图片识别]', reason: null, candidates: [], note: null, note_source: null },
            { key: 'style', label: '款式', value: '拼色', source: '[图片识别]', reason: null, candidates: [], note: null, note_source: null },
            {
              key: 'processing_items',
              label: '加工项',
              value: '打孔、定型',
              source: '[图片识别]',
              reason: null,
              candidates: [],
              note: null,
              note_source: null,
            },
          ],
        },
      },
    })
    await setupLine()
    // 前置自证：**系统默认**是「双开 + 韩褶 + 定型」（判据 5 / 8 钉的就是它们）
    openCraftParams()
    expect(checkedChips('打开方式')).toEqual(['双开'])
    openStep(/^加工项/)
    expect(checkedItems()).toEqual(['韩褶', '定型'])
    openStep(/^用料与规格/)

    const file = new File(['x'], 'order.png', { type: 'image/png' })
    fireEvent.change(screen.getByTestId('image-recognize-input'), { target: { files: [file] } })
    // #9856：选图只上传，点「生成」才推理；结果**不自动填表** ⇒ 再点「一键填入」
    const generate = screen.getByTestId('image-recognize-generate') as HTMLButtonElement
    await waitFor(() => expect(generate.disabled).toBe(false))
    fireEvent.click(generate)
    fireEvent.click(await screen.findByTestId('form-interpret-fill'))

    // ① 留痕可见（①用料与规格 里逐字说出「按图选了什么」）
    const note = await screen.findByTestId('recognized-craft-note')
    expect(note.textContent).toContain('打开方式 单开')
    expect(note.textContent).toContain('款式 拼色')
    expect(note.textContent).toContain('加工项 打孔、定型')
    // ② 打开方式 / 款式按图（**盖过**缺省双开、缺省单色）
    openCraftParams()
    expect(checkedChips('打开方式')).toEqual(['单开'])
    expect(checkedChips('款式')).toEqual(['拼色'])
    // ③ 加工项按图 = 打孔 + 定型；**默认的「韩褶」被取消**（客户没提它 ⇒ 不能选错）
    openStep(/^加工项/)
    expect(checkedItems()).toEqual(['定型', '打孔'])
  })

  it('判据 16（issue #10849 改判）：净尺寸与售卖形态同一行；用料 / 米数 / 费用小计同一网格行且在①用料内', async () => {
    await setupLine()
    // ① 组级「输入行」= 售卖形态 + 帘体 + 净尺寸（商家唯二要选/要填的组级输入）
    const inputRow = screen.getByTestId('group-input-row')
    expect(inputRow.contains(screen.getByText('售卖形态'))).toBe(true)
    expect(inputRow.contains(screen.getByText('帘体'))).toBe(true)
    expect(inputRow.contains(screen.getByTestId('size-row'))).toBe(true)
    expect(inputRow.contains(inputOf('窗宽 (米)'))).toBe(true)
    expect(inputRow.contains(inputOf('窗高 (米)'))).toBe(true)
    // ② 规格行 = 用料 + 米数 + 费用小计
    const specRow = screen.getByTestId('spec-input-row')
    expect(specRow.contains(screen.getByTestId('sku-select'))).toBe(true)
    expect(specRow.contains(inputOf('用料米数'))).toBe(true)
    expect(specRow.contains(inputOf('费用小计'))).toBe(true)
    // ③ 它在 **①用料** 模块里
    expect(screen.getByTestId('wizard-step-1').contains(specRow)).toBe(true)
    // ④ 判据 1 的顺序口径不倒退：净尺寸 → 用料 → 米数
    const sizeRow = screen.getByTestId('size-row')
    const specLabel = within(specRow).getByText('门幅/规格')
    expect(appearsBefore(sizeRow, specLabel)).toBe(true)
    expect(appearsBefore(specLabel, within(specRow).getByText('用料米数'))).toBe(true)
  })

  it('判据 17（2026-12-26，issue #10600 改判）：引擎推导依据 / 候选不再展示', async () => {
    mockCraftCalcPreview.mockResolvedValue({
      data: {
        data: {
          ...CALC_OK.data.data,
          plan: {
            ...CALC_OK.data.data.plan,
            reason:
              '自动推导：选定 fixed_height —— 成品高 2.6 + 上下卷边 0.15 = 2.75 米 ≤ 门幅 2.8 米 ⇒ 定高买宽单幅可做',
          },
        },
      },
    })
    await setupLine()
    expect(screen.queryByTestId('craft-plan-reason')).toBeNull()
    expect(screen.queryByTestId('craft-plan-candidates')).toBeNull()
    expect(screen.queryByTestId('craft-plan-candidate-fixed_height')).toBeNull()
    expect(screen.queryByText(/自动推导：/)).toBeNull()
    expect(screen.queryByText('fixed_height')).toBeNull()
  })

  it('判据 18（2026-09-30 第四批）：米数**可自由录入小数**（原值 13.3 ⇒ 全选改 6.5，逐键都留得住）', async () => {
    await setupLine()
    const meters = inputOf('用料米数')
    expect(meters.value).toBe('13.3')
    // 商家全选改写 ⇒ 逐键序列 "6" → "6." → "6.5"（中间态不得被回显洗成 "0"）
    fireEvent.change(meters, { target: { value: '6' } })
    expect(meters.value).toBe('6')
    fireEvent.change(meters, { target: { value: '6.' } })
    // 红证（单点变异，实测）：把 `NumberInput` 渲染期回显守卫换回 `draftNumber(draft)` 形态
    // ⇒ 本断言收到 `'0'`，再敲 "5" 得到 `"05"` —— 用户现场截图里的「06」同形。
    expect(meters.value).toBe('6.')
    fireEvent.change(meters, { target: { value: '6.5' } })
    expect(meters.value).toBe('6.5')
    // 落库证据：改完就是商家敲的那个数（不被推导改回）
    expect((await submittedLine()).processingInfo.processingMeters).toBe(6.5)
  })

  it('判据 25（2026-09-30 第五批）：勾选 / 反选「韩褶」⇒ 用料公式与米数**自动联动**', async () => {
    // 用户逐字：「如果加工项这里没有勾选韩折，用料公式默认得用倍数法，如果勾选了韩折，默认用韩褶公式。
    // 而且勾选/反选韩折要自动联动用料公式和米数」
    // 公式跟着工艺 ⇒ 试算入参的 `formula` 变 ⇒ 试算签名变 ⇒ 米数按新公式重算（无第二份状态）。
    mockCraftCalcPreview.mockImplementation((params: Record<string, unknown>) => {
      const pleat = params.formula === 'pleat'
      return Promise.resolve({
        data: {
          data: {
            ...CALC_OK.data.data,
            fabric_meters: pleat ? 13.3 : 12.0,
            formula_text: pleat ? '韩褶公式：… 13.3米' : '褶倍数公式：… 12.0米',
          },
        },
      })
    })
    await setupLine()
    openStep(/^加工项/)
    const lastFormula = () => mockCraftCalcPreview.mock.calls.at(-1)?.[0]?.formula
    // 缺省：推荐组合把「韩褶」勾上了 ⇒ 韩褶公式
    await waitFor(() => expect(lastFormula()).toBe('pleat'), { timeout: 5000 })
    // 反选韩褶 ⇒ 缺省翻**倍数法**，米数按倍数法重算
    fireEvent.click(screen.getByRole('checkbox', { name: '韩褶' }))
    await waitFor(() => expect(lastFormula()).toBe('fullness'), { timeout: 5000 })
    // ⚠️ 米数在 **①** 里，而手风琴是互斥的（打开 ② 时 ① 已收起）⇒ 读之前先把 ① 打开
    openStep(/用料与规格/)
    await waitFor(() => expect(inputOf('用料米数')).toHaveValue('12'), { timeout: 5000 })
    // 再勾回来 ⇒ 回到韩褶公式，米数跟着回来
    openStep(/^加工项/)
    fireEvent.click(screen.getByRole('checkbox', { name: '韩褶' }))
    await waitFor(() => expect(lastFormula()).toBe('pleat'), { timeout: 5000 })
    openStep(/用料与规格/)
    await waitFor(() => expect(inputOf('用料米数')).toHaveValue('13.3'), { timeout: 5000 })
  }, 30000)

  it('判据 22（2026-12-26，issue #10600 改判）：① 标题右侧不再有推导细节栏', async () => {
    await setupLine()
    expect(screen.queryByTestId('wizard-aside-1')).toBeNull()
    expect(screen.queryByTestId('door-width-details')).toBeNull()
    expect(screen.queryByTestId('meters-formula-block')).toBeNull()
    expect(screen.queryByTestId('craft-plan')).toBeNull()
    // 三格行仍在主体里；系统识别改走「用料与规格」旁的入口弹窗（issue #10764）
    expect(screen.getByTestId('spec-input-row')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查看用料和加工项推导' })).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByTestId('auto-detected-features')).toBeInTheDocument()
  })

  it('判据 23（2026-12-29，issue #10866 改判）：弹窗不再展示推导出的工序项块，系统识别仍保留', async () => {
    mockCraftCalcPreview.mockResolvedValue({
      data: {
        data: {
          ...CALC_OK.data.data,
          plan: {
            ...CALC_OK.data.data.plan,
            cutting_mode: '定高买宽',
            splice_times: 2,
            splice_option: '拼2次',
            join_height_m: 0.05,
          },
        },
      },
    })
    await setupLine()
    const features = screen.getByTestId('auto-detected-features')
    expect(features).toBeInTheDocument()
    // issue #10866：用户要求去掉的整块内容（推导出的工序项 + 拼接人工档）不再渲染
    expect(screen.queryByTestId('craft-plan-derived-options')).toBeNull()
    expect(screen.queryByText(/推导出的工序项/)).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: '拼接（人工加）' })).toBeNull()
  })

  it('判据 24（2026-12-29，issue #10866 改判）：拼接人工选档入口已移除', async () => {
    await setupLine()
    expect(screen.queryByRole('radiogroup', { name: '拼接（人工加）' })).toBeNull()
    expect(screen.queryByText('由推导决定')).toBeNull()
    expect(screen.queryByText('不拼接')).toBeNull()
  })

  it('判据 28（2026-12-29，issue #10826 改判）：工艺参数常驻展示，无「收起工艺参数」与摘要块', async () => {
    await setupLine()
    // 展开 / 收起入口与其摘要块都已移除（用户逐字：「去掉『收起工艺参数…』这些文案和这个位置的展开收起功能」）
    expect(screen.queryByTestId('craft-plan-edit')).toBeNull()
    expect(screen.queryByTestId('craft-plan-current')).toBeNull()
    expect(screen.queryByText('收起工艺参数')).toBeNull()
    // 字段本体照旧可用（加工类型 / 打开方式 / 款式 / 用料公式）
    expect(screen.getByTestId('craft-select-cutting-mode')).toBeInTheDocument()
    expect(screen.getByTestId('craft-select-open-count')).toBeInTheDocument()
    expect(screen.getByTestId('craft-select-style')).toBeInTheDocument()
    expect(screen.getByTestId('craft-select-formula')).toBeInTheDocument()
    // 改款式照旧生效（没有折叠壳后字段仍绑定到唯一派生点）
    fireEvent.change(screen.getByTestId('craft-select-style'), { target: { value: '拼色' } })
    expect(screen.getByTestId('craft-select-style')).toHaveValue('拼色')
  })

  it('判据 30（2026-12-29，issue #10826 改判）：无折叠引导（chevron / 摘要块均不再渲染）', async () => {
    await setupLine()
    expect(screen.queryByTestId('craft-plan-edit')).toBeNull()
    expect(screen.queryByTestId('craft-plan-current')).toBeNull()
  })

  it('issue #10829：「褶数」= 输入框（自动算出 52 填入），手改 40 后算料再变不覆盖，且随建单落 processingInfo.pleat_count', async () => {
    await setupLine()
    const pleatInput = () => screen.getByTestId('craft-pleat-count-input') as HTMLInputElement
    // 默认展示输入框，自动算出值填入（不再有只读的「自动算出的褶数」文案）
    await waitFor(() => expect(pleatInput()).toHaveValue('52'))
    expect(screen.getByText('褶数')).toBeInTheDocument()
    expect(screen.queryByText('自动算出的褶数')).toBeNull()
    // 手改 ⇒ 保留手改值（改宽触发新一轮算料，响应里的 pleat_count 不再覆盖手改值）
    fireEvent.change(pleatInput(), { target: { value: '40' } })
    expect(pleatInput()).toHaveValue('40')
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '5' } })
    await waitFor(() => expect(mockCraftCalcPreview.mock.calls.length).toBeGreaterThan(1))
    expect(pleatInput()).toHaveValue('40')
    const line = await submittedLine()
    expect(line.processingInfo.pleat_count).toBe(40)
  })

  it('issue #10829：收货信息 / 商品信息 / 加急 / 订单备注 分区标题为「竖条 + 标题」（与新增商品同款，无圆角图标块）', async () => {
    await setupLine()
    for (const title of ['收货信息', '商品信息', '加急 / 交付日期', '订单备注']) {
      const heading = screen.getByRole('heading', { name: title })
      expect(heading.className).toContain('flex')
      const bar = heading.querySelector('span')
      expect(bar?.className).toContain('w-1')
      expect(bar?.className).toContain('h-4')
      expect(bar?.className).toContain('bg-primary-600')
    }
    // 旧图标块（主色圆角方块包裹 lucide 图标）不再渲染在分区标题里：标题内只有竖条 + 文字
    for (const title of ['收货信息', '商品信息', '加急 / 交付日期', '订单备注']) {
      const heading = screen.getByRole('heading', { name: title })
      expect(heading.querySelectorAll('span')).toHaveLength(1)
      expect(heading.querySelectorAll('span[data-testid^="icon-"]')).toHaveLength(0)
    }
  })

  it('判据 29（2026-10-26，issue #7849）：②特殊选项的**勾选态 = 生效集**（系统推导的项也在选中态）', async () => {
    // 用户逐字（两张截图：系统识别写「拼1次 已并入特殊选项」，而②特殊选项里「拼1次」没有选中）：
    // 「推导出拼一次，但是在特殊选项中没有选中」。
    // 病灶 = 那一排 chips 读的是**人工勾选态**（`craft.specialOptions`），而推导行 / 落库 / 插工序 / 计件
    // 读的是**生效集**（人工 ∪ 推导 − 不采纳）⇒ 同屏两处对同一件事各说各话（与判据 26「勾选上的和显示的
    // 不一致」同一类：**可见面不许有两个真值**）。
    mockCraftCalcPreview.mockResolvedValue({
      data: {
        data: {
          ...CALC_OK.data.data,
          plan: {
            ...CALC_OK.data.data.plan,
            cutting_mode: '定宽买高',
            splice_times: 1,
            splice_option: '拼1次',
          },
        },
      },
    })
    await setupLine()

    // ② 推导出的项在特殊选项选择器里就是选中态（同一个真值，谁都不许另说一份）
    const chips = () => screen.getByTestId('special-options')
    const spliceChip = () => within(chips()).getByRole('button', { name: '拼1次' })
    expect(spliceChip().getAttribute('aria-pressed')).toBe('true')

    // ③ 取消 = **不采纳**（推导项不能只从人工勾选态删掉 —— 推导会立刻把它加回来 ⇒ 变成「点不掉的选中」）
    fireEvent.click(spliceChip())
    await waitFor(() => expect(spliceChip().getAttribute('aria-pressed')).toBe('false'))

    // ④ 再勾回来 = **采纳**（不新增状态：仍是 `rejectedDerivedOptions` 那一位取反）
    fireEvent.click(spliceChip())
    expect(spliceChip().getAttribute('aria-pressed')).toBe('true')

    // ⑤ 落库证据：生效集才是 `processingInfo.specialOptions`（推导项不因「没手勾」而漏）
    const line = await submittedLine()
    expect(line.processingInfo.specialOptions).toContain('拼1次')
  }, 30000)

  it('判据 31（2026-12-19，issue #10189）：主区上下区块、收货信息置顶，不再左右分栏', async () => {
    render(<NewOrderPage />)
    const layout = await screen.findByTestId('orders-new-layout')
    // 顶部主栅格只允许单列；`xl:grid-cols-[1.5fr_1fr]` 之类的两栏写法回流即红。
    const columns = layout.className
      .split(/\s+/)
      .filter((c) => /(?:^|:)grid-cols-(?:[2-9]|[1-9]\d+)/.test(c) || /(?:^|:)grid-cols-\[/.test(c))
    expect(columns, '主区出现多列栅格（会把工艺规格 / 加工项压窄）').toEqual([])
    // DOM 顺序与视觉顺序一致：收货信息 → 商品信息 → 加急 / 交付日期 → 备注。
    const headings = within(layout)
      .getAllByRole('heading', { level: 2 })
      .map((el) => el.textContent?.trim())
    expect(headings).toEqual(['收货信息', '商品信息', '加急 / 交付日期', '订单备注'])
  })

  it('判据 32（2026-12-19，issue #10192）：订单级备注沉到最下面，收货信息卡不再留备注', async () => {
    render(<NewOrderPage />)
    const layout = await screen.findByTestId('orders-new-layout')
    const headings = within(layout).getAllByRole('heading', { level: 2 })
    const cardOf = (title: string) => {
      const heading = headings.find((el) => el.textContent?.trim() === title)
      if (!heading) throw new Error(`缺少区块标题：${title}`)
      const card = heading.closest('.shadow-card') as HTMLElement | null
      if (!card) throw new Error(`找不到 ${title} 卡片`)
      return card
    }
    const receiver = cardOf('收货信息')
    const urgency = cardOf('加急 / 交付日期')
    const remark = cardOf('订单备注')
    expect(appearsBefore(urgency, remark), '订单备注卡应排在加急 / 交付日期之后').toBe(true)
    // 订单备注字段在「订单备注」卡内（可访问名 = 备注），且只保留这一份。
    const remarkField = within(remark).getByRole('textbox', { name: '备注' })
    expect(remarkField.tagName).toBe('TEXTAREA')
    if (within(receiver).queryByRole('textbox', { name: '备注' })) {
      throw new Error('收货信息卡仍留着订单备注（重复渲染）')
    }
  })
})
