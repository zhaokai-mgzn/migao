// case_ids: OR-036
// 原声明 `OR-009, OR-014, UI-038` 是**借用式**（issue #4431 B7 核实并替换）：OR-009 是下单全流程、
// OR-014 是下单加工项数量规则、UI-038 是「选择已有客户回填收货信息」—— 三条都不覆盖本文件被测行为
// （下单页算料试算接线：褶数法自动算 + 公式串 + 四条 fail-closed）。
// 改用 **OR-036**（本 PR 新增，判据即本文件 + craft-calc-request.test.ts）。
// @vitest-environment jsdom
// ⚠️ issue #5202（下单页数字输入框修「打不出 `0.`」）：改用保留原始文本的实现
// （`page.tsx` 的数字框 —— issue #5210 起 = 共享 `components/ui/NumberInput.tsx`，
// `type="number"` → `type="text" inputMode="decimal"` 才会留住 `0.` 这种中间态）
// ⇒ 本文件里针对这些框的 `toHaveValue(<数字>)` 期望值改为**字符串形**。
// **断言强度一字未变**（还是同一个值），改的只是 jest-dom 对文本输入框的类型口径。
/**
 * 下单页「算料试算」接线（issue #4434 · 前置 #4421）。
 *
 * 判据聚焦用户裁定的「用料米数按褶数法自动算 + 把计算公式体现出来」，以及三条 fail-closed：
 * ① 宽高齐全 ⇒ 试算并**预填数量** + 展示**后端产出的公式串**；
 * ② 手改数量 ⇒ 标记「人工指定」，**试算不得静默改回**（只能显式「恢复按公式计算」）；
 * ③ 试算失败 ⇒ 行内显式提示，数量保持原样（**不退回任何估算值**）；
 * ④ 参数不全 ⇒ **不发请求**（不得用默认窗宽猜一个米数）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const mockCreateOrder = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockGetCustomers = vi.fn()
const mockCraftCalcPreview = vi.fn()
/** 算料配置读面（issue #4874）——「配置读不到 ⇒ 显式提示」那条判据要能把它切成失败 */
const mockGetCraftCalcConfig = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: { createOrder: (...a: unknown[]) => mockCreateOrder(...a) },
  productApi: {
    getProducts: (...a: unknown[]) => mockGetProducts(...a),
    getProduct: (...a: unknown[]) => mockGetProduct(...a),
  },
  processingItemApi: { getProcessingItems: (...a: unknown[]) => mockGetProcessingItems(...a) },
  customerApi: { getCustomers: (...a: unknown[]) => mockGetCustomers(...a) },
  craftCalcApi: { preview: (...a: unknown[]) => mockCraftCalcPreview(...a) },
  // **自动特征判定端点**（issue #4976 包 2b）：判定已移到服务端 ⇒ 页面挂载即请求。
  // 本文件与「自动特征」正交 ⇒ 服务端替身返回**不判**（`missing-door-width`）。
  // ⚠️ 必须**返回**：判定缺席会被提交闸门拦住 ⇒ 本文件无关的断言会连带红。
  autoFeaturesApi: {
    preview: () =>
      Promise.resolve({
        data: { data: { auto_features: [], door_width: null, fullness_used: 2.0, notice: 'missing-door-width' } },
      }),
  },
  // **算料配置读面**（issue #4874）：用料公式缺省 + 档位 chips 的值域/文案都来自它
  // （`GET /api/admin/production/craft-calc-config`）⇒ 页面挂载即请求。
  productionApi: {
    getCraftCalcConfig: (...a: unknown[]) => mockGetCraftCalcConfig(...a),
  },
  // 加工费计价预览（issue #4450）：本文件验的是**算料试算**接线，与加工费取价正交
  // ⇒ 桩成「无加工项 ⇒ 加工费 0」的服务端（本文件各用例都没选加工项）。
  // **必须 resolve**：预览未就绪时页面会拦住提交。
  feePreviewApi: {
    preview: (payload: { items?: Array<{ processingInfo?: { processingItems?: unknown[] } }> }) => {
      const items = (payload?.items ?? []).map(() => ({
        processingFee: 0,
        processingFeeDetail: { fee_source: 'unpriced', amount: 0 },
      }))
      return Promise.resolve({ data: { data: { items, processingFeeTotal: 0 } } })
    },
  },
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import NewOrderPage from '@/app/(dashboard)/orders/new/page'

/**
 * 算料配置读面桩（issue #4874）——档位**值域与文案都取自这里**（页面不写死档位真值）。
 * `label` 刻意与键名不同字，便于断言「chips 文案确实来自配置」。
 */
const CALC_CONFIG_OK = {
  data: {
    data: {
      source: 'stored',
      config: {
        per_fold_single: 0.25,
        per_fold_mixed_times: {},
        margin_single: 0.3,
        margin_multi: 0.3,
        min_fullness: 1.5,
        tiers: {
          standard: { fullness: 2.0, label: '标准档（2.0倍）' },
          economy: { fullness: 1.8, label: '经济档（1.8倍）' },
        },
        default_formula: 'pleat',
        meters_rounding_step: 0.1,
      },
    },
  },
}

/** 52 折双开 / 标准档 2.0 的算料结果（真值源 §8 算例口径） */
const CALC_OK = {
  data: {
    data: {
      fabric_meters: 13.3,
      pleat_count: 52,
      per_panel_pleats: 26,
      per_fold: 0.25,
      fullness: 2,
      fullness_actual: 1.86,
      formula_used: 'fixed_height_pleats',
      formula_text: '(6.6+0.3)×2.0 → 52折 → 0.25×52+0.3 = 13.3米',
      source: '公式计算',
      craft_tier: 'standard',
    },
  },
}

/** 双开 / 经济档 1.8 的算料结果（6.6 × 1.8 = 11.88 → 向上进位 11.9；#7649：档位真的参与倍数） */
const CALC_ECONOMY = {
  data: {
    data: {
      fabric_meters: 11.9,
      fullness: 1.8,
      fullness_actual: 1.8,
      formula_used: 'fixed_height_fullness',
      formula_text: '褶倍数公式：(6.6÷2)×1.8 → 每片 3.3×1.8=5.94米 ×2片 = 11.9米',
      source: '公式计算',
      craft_tier: 'economy',
    },
  },
}

/** 按 label 文本定位其所在容器里的 input（`Label` 无 htmlFor 关联） */
const inputOf = (label: string, idx = 0) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('div')!.querySelector('input') as HTMLInputElement)[idx]

// 帘（成品）行的米数输入框（issue #4598 起 label = 「用料米数」，旧文案「数量」）——
// 它就是**加工费米数**（`info.processingMeters = line.quantity`），也是试算写回的目标字段。
const qtyInput = (idx = 0) => inputOf('用料米数', idx)

/**
 * 2026-09-29（用户裁定「移除这种设计，当前编辑态就是允许用户直接更改的」）：
 * 「用料米数」**常态可编辑** —— 旧「只读展示 + 点『改』」已删除 ⇒ 本 helper 改成**自证可写**。
 */
const openMetersEdit = () => {
  expect(qtyInput().readOnly).toBe(false)
}

const pickProduct = async () => {
  fireEvent.click(await screen.findByText('点击搜索并选择商品'))
  fireEvent.click(await screen.findByText('遮光窗帘'))
  await screen.findByText('窗宽 (米)')
}

/** 填收货信息 → 等计价就绪 → 提交（落库 payload 的判据用；与 fee-preview 测试同一套流程） */
const submitOrder = async () => {
  fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), { target: { value: '张三' } })
  fireEvent.change(screen.getByPlaceholderText('请输入 11 位手机号'), {
    target: { value: '13800138000' },
  })
  fireEvent.change(screen.getByPlaceholderText('请输入详细收货地址'), {
    target: { value: '杭州市' },
  })
  // 物流两项（issue #5840 起**必填**）：只在**未带出**时补默认 —— 选客户已带出值时**不覆盖**
  // （否则会盖掉「客户档案带出的常用物流」那几条判据要验的值）；「缺物流被拦」有自己的用例。
  const lt = screen.getByTestId('order-logistics-type') as HTMLSelectElement
  if (!lt.value) fireEvent.change(lt, { target: { value: 'express' } })
  const lc = screen.getByTestId('order-logistics-company') as HTMLInputElement
  if (!lc.value) fireEvent.change(lc, { target: { value: '顺丰' } })
  await waitFor(() => expect(screen.queryByText(/加工费计价中/)).toBeNull())
  fireEvent.click(screen.getByText('提交订单'))
}

describe('下单页算料试算接线（#4434）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetProducts.mockResolvedValue({
      data: { data: { items: [{ id: 'p1', name: '遮光窗帘', price: 100 }], total: 1 } },
    })
    mockGetProduct.mockResolvedValue({
      data: { data: { id: 'p1', name: '遮光窗帘', skus: [], price: 100 } },
    })
    mockGetProcessingItems.mockResolvedValue({ data: { data: { items: [] } } })
    mockCraftCalcPreview.mockResolvedValue(CALC_OK)
    mockGetCraftCalcConfig.mockResolvedValue(CALC_CONFIG_OK)
  })

  it('判据 1（红证）：宽高齐全 ⇒ 试算并预填数量（推导公式文案已随 #10600 移除；修复前数量恒为手填 1）', async () => {
    render(<NewOrderPage />)
    await pickProduct()

    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })

    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalledTimes(1))
    // 入参 = 标准档 + 韩褶 + 开数（**缺省双开**，2026-09-29 用户裁定：「打开方式默认改成双开，
    // 不要自动推算」——旧「宽 → 打开方式」启发式（>5m 四开）已整体删除 ⇒ 入参恒带 open_count=2）
    expect(mockCraftCalcPreview.mock.calls[0][0]).toMatchObject({
      width: 6.6,
      height: 2.6,
      open_count: 2,
      mounting: 's_hook',
      craft_tier: 'standard',
    })

    await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))
    // 2026-12-26（issue #10600）：用料推导文案整块移除 ⇒ 公式串不再上屏（数量回写链路不变）
    expect(screen.queryByText(/0\.25×52\+0\.3 = 13\.3米/)).toBeNull()
    expect(screen.queryByTestId('meters-formula-text')).toBeNull()
  })

  it('判据 2：改宽 ⇒ 重新试算并更新数量（防抖后）', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))

    mockCraftCalcPreview.mockResolvedValue({
      data: {
        data: {
          ...CALC_OK.data.data,
          fabric_meters: 9.8,
          pleat_count: 38,
          formula_text: '(5+0.3)×2.0 → 38折 → 0.25×38+0.3 = 9.8米',
        },
      },
    })
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '5' } })

    await waitFor(() => expect(qtyInput()).toHaveValue('9.8'))
    // 2026-12-26（issue #10600）：推导公式文案已移除
    expect(screen.queryByText(/= 9\.8米/)).toBeNull()
  })

  it('判据 3（红证）：手改数量 ⇒ 标记「人工指定」，且**不被试算静默改回**', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))

    // 商家手改（真值源 §8：用料必须带来源）—— 2026-09-28 布局重排：常态只读 ⇒ 先点「改」
    openMetersEdit()
    fireEvent.change(qtyInput(), { target: { value: '20' } })
    expect(qtyInput()).toHaveValue('20')
    expect(screen.getByText('人工指定')).toBeInTheDocument()

    // 再改宽：**不得**触发试算覆盖手工值
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '5' } })
    // 负向断言没有可等的元素 ⇒ 等一个短窗口后确认请求数没涨、值没被改
    await new Promise((r) => setTimeout(r, 600))
    expect(mockCraftCalcPreview).toHaveBeenCalledTimes(1)
    expect(qtyInput()).toHaveValue('20')
  })

  it('判据 4：点「恢复按公式计算」⇒ 显式切回并重新预填（唯一的回切通道）', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))

    // 2026-09-28 布局重排：用料米数常态只读 ⇒ 先点「改」再手改（回切通道判据一字未变）
    openMetersEdit()
    fireEvent.change(qtyInput(), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: '恢复按公式计算' }))

    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))
  })

  it('判据 5（红证）：试算失败 ⇒ 行内显式提示，数量保持原样（不退回估算值）', async () => {
    mockCraftCalcPreview.mockRejectedValue({
      response: {
        data: { error: { message: '特殊选项「拼3次」的拼色用料系数纸表未登记' } },
      },
    })
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })

    await waitFor(() =>
      expect(screen.getByText(/算料试算失败.*拼3次/)).toBeInTheDocument()
    )
    // 数量保持原样（默认 1）—— **绝不**静默估一个米数
    expect(qtyInput()).toHaveValue('1')
  })

  it('判据 6：参数不全（只有宽没有高）⇒ **不发请求**（不得用默认窗宽猜米数）', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    // 负向断言：等过防抖窗口后确认一次请求都没发
    await new Promise((r) => setTimeout(r, 600))
    expect(mockCraftCalcPreview).not.toHaveBeenCalled()
    expect(qtyInput()).toHaveValue('1')
  })

  it('#4527 打孔 ⇒ **照常发请求**且走倍数法（eyelet + fullness）——「打孔按倍数法算布料」必须在页面上真的发生', async () => {
    // ⚠️ #4566（用户 2026-09-19 裁定「工艺…直接通过加工项来勾选」）：工艺不再是「工艺规格」里的
    // 选择器 ⇒ 从**加工项**勾选（目录形状 = V83 种子：名字「打孔」+ `craftHint='打孔'`）。
    mockGetProcessingItems.mockResolvedValue({
      data: {
        data: {
          items: [
            {
              id: 'pi-punch',
              name: '打孔',
              craftHint: '打孔',
              unit: '米',
            },
          ],
        },
      },
    })
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalledTimes(1))

    mockCraftCalcPreview.mockClear()
    // issue #4511 手风琴：加工项是向导③ ⇒ 先展开该步，再勾选（勾选即改入参签名 ⇒ 重发试算）
    const processingStep = screen.getAllByRole('button', { name: /^\d+\s*加工项/ })[0]
    if (processingStep.getAttribute('aria-expanded') === 'false') fireEvent.click(processingStep)
    fireEvent.click(await screen.findByRole('checkbox', { name: '打孔' }))
    // 旧口径下打孔返回 null ⇒ 永不发请求 ⇒ 本断言红（这正是本条要防的形态）
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalledTimes(1))
    expect(mockCraftCalcPreview.mock.calls[0][0]).toMatchObject({
      craft: '打孔',
      mounting: 'eyelet',
      formula: 'fullness',
    })
  })

  it('判据 7：无自动算料口径的工艺（穿杆）⇒ 不发请求（后端答不出）', async () => {
    // ⚠️ #4566：工艺从加工项派生 ⇒ 本判据改用 V83 目录里的「穿杆」（`craftHint='穿杆'`，
    // `curtain_calc` 无该工艺的自动算料口径）。
    // 原判据用「四爪钩」——它**不是工艺**（是配件 / 加工项），issue #4365（2026-09-27 用户裁定
    // 「移除四爪钩这个场景」）已把它移出工艺枚举 ⇒ 下单页不可达（不是「阶段 2 待办」）。
    // `isAutoCalcUnavailable('四爪钩')` 的**纯函数**判据仍保留在
    // `craft-calc-request.test.ts`（存量单的回显 / fail-closed 口径没丢，只是页面入口随裁定退场）。
    mockGetProcessingItems.mockResolvedValue({
      data: {
        data: {
          items: [
            {
              id: 'pi-rod',
              name: '穿杆',
              craftHint: '穿杆',
              unit: '米',
            },
          ],
        },
      },
    })
    render(<NewOrderPage />)
    await pickProduct()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalledTimes(1))

    mockCraftCalcPreview.mockClear()
    const processingStep = screen.getAllByRole('button', { name: /^\d+\s*加工项/ })[0]
    if (processingStep.getAttribute('aria-expanded') === 'false') fireEvent.click(processingStep)
    fireEvent.click(await screen.findByRole('checkbox', { name: '穿杆' }))
    await new Promise((r) => setTimeout(r, 600))
    expect(mockCraftCalcPreview).not.toHaveBeenCalled()
  })

  // issue #4546：算料公式串**落库**（详情页要能告知商家「用料是怎么算出来的」）。
  // 真值源仍是算料试算响应 —— 前端只**透传**，不拼串（拼串 = 第二份算料逻辑）。
  describe('算料公式串落库（#4546）', () => {
    it('判据 1/3（红证）：提交 payload 的 formulaText **逐字** = 试算响应的 formula_text（前端不得自拼）', async () => {
      // 注入法：刻意让后端串里的数值与 `fabric_meters`（13.3）**不一致**（这里写 7.7米）——
      // 前端若按数字自拼，产出必然 ≠ 本串 ⇒ 本断言红。正解 = 只从试算响应取。
      const backendFormula = '韩褶公式（商家自定义档）：(6.6+0.3)×2 → 52折 → 0.25×52+0.3 = 7.7米'
      mockCraftCalcPreview.mockResolvedValue({
        data: { data: { ...CALC_OK.data.data, formula_text: backendFormula } },
      })

      render(<NewOrderPage />)
      await pickProduct()
      fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
      fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
      await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))
      await submitOrder()
      await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())

      const info = mockCreateOrder.mock.calls[0][0].items[0].processingInfo
      expect(info.formulaText).toBe(backendFormula)
    })

    it('判据 5（红证）：无试算结果 ⇒ **不写该键**（写空串 / 写 undefined 都算红）', async () => {
      mockCraftCalcPreview.mockRejectedValue({
        response: { data: { error: { message: '算料服务不可用' } } },
      })

      render(<NewOrderPage />)
      await pickProduct()
      fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
      fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
      await waitFor(() => expect(screen.getByText(/算料试算失败/)).toBeInTheDocument())
      await submitOrder()
      await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())

      const info = mockCreateOrder.mock.calls[0][0].items[0].processingInfo
      // 键**整个缺席**（不是空串、也不是值为 undefined 的键）⇒ 详情页不会多出一行空值
      expect(Object.keys(info)).not.toContain('formulaText')
    })
  })
})

// ══════════════════════════════════════════════════════════════════════════
// issue #4874（用户 2026-09-21）：「**加上用料公式字段**，如果选择韩褶公式，那就自动算出褶数，
// 如果选择的是褶倍数公式，那就展示是经济档还是标准档，这里需要**和工艺配置的算料配置保持一致**」
//
// ⇒ 值域与文案**一律从算料配置读面取**（`GET /api/admin/production/craft-calc-config`），
// 档位进算料请求 `craft_tier` **并且**落库 `processingInfo.craftTier`（不再钉死 `standard`）。
// ══════════════════════════════════════════════════════════════════════════
describe('#4874 用料公式 / 档位（与「工艺配置 → 算料配置」同源）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetProducts.mockResolvedValue({
      data: { data: { items: [{ id: 'p1', name: '遮光窗帘', price: 100 }], total: 1 } },
    })
    mockGetProduct.mockResolvedValue({
      data: { data: { id: 'p1', name: '遮光窗帘', skus: [], price: 100 } },
    })
    mockGetProcessingItems.mockResolvedValue({ data: { data: { items: [] } } })
    mockCraftCalcPreview.mockResolvedValue(CALC_OK)
    mockGetCraftCalcConfig.mockResolvedValue(CALC_CONFIG_OK)
  })

  /**
   * 展开**步骤 1「用料与规格（系统推导）」**（2026-09-28 布局重排：原标题「尺寸与数量 · 工艺规格」
   * 已退场，净尺寸提到**组级**常显）+ 按需展开「改工艺参数」区（`用料公式` / 档位由
   * `components/orders/OrderCraftFields.tsx` 渲染在它里面 —— 算料响应无 `plan` 时该区缺省展开）。
   */
  const openStep1 = () => {
    const btn = screen.getAllByRole('button', { name: /^\d+\s*用料与规格/ })[0]
    if (btn.getAttribute('aria-expanded') === 'false') fireEvent.click(btn)
    const craftEdit = screen.queryAllByTestId('craft-plan-edit')[0]
    if (craftEdit?.getAttribute('aria-expanded') === 'false') fireEvent.click(craftEdit)
  }
  /** 用料公式**下拉**的当前选中项（🔴 2026-09-29 第三次裁定：chips ⇒ 原生下拉） */
  const formulaSelected = () =>
    (screen.getByRole('combobox', { name: '用料公式' }) as HTMLSelectElement).selectedOptions[0]
      ?.textContent ?? ''
  /** 可选档文案清单（旧 `getAllByRole('radio').map(textContent)` 的等价读数面） */
  const optionLabels = (group: string) =>
    Array.from((screen.getByRole('combobox', { name: group }) as HTMLSelectElement).options).map(
      (o) => o.textContent ?? ''
    )
  /** 选某一档（旧 `fireEvent.click(formulaRadio(...))` 的等价写法） */
  const pickOption = (group: string, name: string) => {
    const select = screen.getByRole('combobox', { name: group }) as HTMLSelectElement
    const hit = Array.from(select.options).find((o) => (o.textContent ?? '') === name)
    if (!hit) throw new Error(`下拉「${group}」里没有「${name}」`)
    fireEvent.change(select, { target: { value: hit.value } })
  }

  it('判据 1（🔴 2026-09-30 第五批改判）：**没勾韩褶** ⇒ 缺省公式 = 倍数法；选韩褶公式 ⇒ 展示**自动算出的褶数**', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    openStep1()
    // 红证（改前）：页面既没有「用料公式」控件，也没有褶数展示块 ⇒ 下面两行必红
    expect(formulaSelected()).toBe('褶倍数公式（倍数法）')
    // 🔴 2026-09-30 第五批：倍数法**没有**「自动算出的褶数」这一块（褶数是韩褶公式独有的读数）
    expect(screen.queryByTestId('craft-pleat-count')).toBeNull()
    // 选韩褶公式 ⇒ 褶数块出现；试算还没发（宽高未填）⇒ 显示「—」：**不编数**
    pickOption('用料公式', '韩褶公式（褶数法）')
    expect(within(screen.getByTestId('craft-pleat-count')).getByText('—')).toBeInTheDocument()

    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    // 试算回来（`pleat_count: 52`）⇒ 褶数展示**照抄响应**（页面不自己算褶数）
    await waitFor(() =>
      expect(
        within(screen.getByTestId('craft-pleat-count')).getByText('52')
      ).toBeInTheDocument()
    )
    expect(mockCraftCalcPreview.mock.calls[0][0]).toMatchObject({
      formula: 'pleat',
      // 缺省档 = 配置里**真实存在**的档位键（fixture 里 standard 在 ⇒ 用它）
      craft_tier: 'standard',
    })
  })

  it('判据 1b（🔴 2026-09-30 第五批改判）：算料配置 `default_formula=pleat` ⇒ 下单页缺省**仍为倍数法**（不勾韩褶时）', async () => {
    // 2026-09-29 的口径是「缺省恒定 = 韩褶公式」；🔴 2026-09-30 第五批按用户逐字收窄为
    // 「**没勾韩褶 ⇒ 倍数法**，勾了韩褶 ⇒ 韩褶公式」⇒ 判据的**对照面也换了**：
    // 配置给 `pleat` 而页面仍出「倍数法」，才真正证明「缺省不随租户配置漂移」这条口径还活着
    // （配置给与缺省相同的值 ⇒ 本判据什么都证不了 = 空断言）。
    // 红证：把 `defaultCraftCalcFormula(配置)` 装回第 ③ 档 ⇒ chips 会选中「韩褶公式（褶数法）」⇒ 红。
    mockGetCraftCalcConfig.mockResolvedValue({
      data: {
        data: {
          source: 'stored',
          config: { ...CALC_CONFIG_OK.data.data.config, default_formula: 'pleat' },
        },
      },
    })
    render(<NewOrderPage />)
    await pickProduct()
    openStep1()
    expect(formulaSelected()).toBe('褶倍数公式（倍数法）')

    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalled())
    expect(mockCraftCalcPreview.mock.calls[0][0]).toMatchObject({ formula: 'fullness' })
  })

  it('判据 2（红证）：选褶倍数公式 ⇒ 出现档位 chips，文案逐字 = 算料配置 `tiers[*].label`', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    openStep1()
    pickOption('用料公式', '褶倍数公式（倍数法）')

    await screen.findByTestId('craft-tier-options')
    // fixture label 与键名不同字（`标准档（2.0倍）` ≠ `standard`）⇒ 页面写死中文档位名必红
    expect(optionLabels('档位')).toEqual(['标准档（2.0倍）', '经济档（1.8倍）'])
    // 褶数块只在韩褶公式下出现
    expect(screen.queryByTestId('craft-pleat-count')).toBeNull()
  })

  it('判据 3b（接线，#7649）：切档位 ⇒ 新试算的 `fabric_meters` **写回「用料米数」**（不只换请求）', async () => {
    // 用户 2026-10-24：「切换倍数法的档位没有再去算用料米数」。
    // 真因在**引擎**（`backend/ai-agent-service/app/tools/curtain_calc.py::build_quote` 的倍数法分支
    // 只回显 `craft_tier`、不按档位取倍数）—— 口径判据 =
    // `backend/ai-agent-service/tests/test_craft_calc_formula.py::test_fullness_follows_craft_tier`。
    // 本条守**页面这半**：档位一变就重发试算，并把新结果的米数**写回输入框**
    // （只重发不写回 = 服务端算对了、商家看到的仍是旧数）。
    mockCraftCalcPreview.mockImplementation((p: { craft_tier?: string }) =>
      Promise.resolve(p?.craft_tier === 'economy' ? CALC_ECONOMY : CALC_OK)
    )
    render(<NewOrderPage />)
    await pickProduct()
    openStep1()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(qtyInput()).toHaveValue('13.3'))

    pickOption('用料公式', '褶倍数公式（倍数法）')
    await screen.findByTestId('craft-tier-options')
    pickOption('档位', '经济档（1.8倍）')

    // 红证：把「写回 / 重发」任一半退回去 ⇒ 输入框停在 13.3 ⇒ 本断言红
    await waitFor(() => expect(qtyInput()).toHaveValue('11.9'))
    expect(mockCraftCalcPreview.mock.calls.at(-1)![0].craft_tier).toBe('economy')
  })

  it('判据 3（红证）：改档位 ⇒ 算料请求 `craft_tier` 与落库 `processingInfo.craftTier` 都是所选档', async () => {
    render(<NewOrderPage />)
    await pickProduct()
    openStep1()
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalledTimes(1))

    pickOption('用料公式', '褶倍数公式（倍数法）')
    await screen.findByTestId('craft-tier-options')
    pickOption('档位', '经济档（1.8倍）')
    // 签名变化（formula / craft_tier 都进了签名）⇒ 必须重发试算，且带上所选档
    await waitFor(() => {
      const params = mockCraftCalcPreview.mock.calls.map((c) => c[0])
      expect(params.some((p) => p.formula === 'fullness' && p.craft_tier === 'economy')).toBe(true)
    })

    await submitOrder()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
    // 落库同源（改前 `craft_tier` 钉死 standard、`craftTier` 键根本不存在）
    expect(mockCreateOrder.mock.calls[0][0].items[0].processingInfo.craftTier).toBe('economy')
  })

  it('判据 4（🔴 2026-09-30 第五批改判）：算料配置读不到 ⇒ 按缺省（倍数法 + standard）走 **且显式提示**', async () => {
    mockGetCraftCalcConfig.mockRejectedValue(new Error('boom'))
    render(<NewOrderPage />)
    await pickProduct()
    // 红证：改前没有这个提示元素（配置读不到时页面**静默**按钉死的档位算）
    expect(await screen.findByTestId('craft-calc-config-missing')).toBeInTheDocument()
    openStep1()
    // 公式值域与引擎常量同源（不依赖配置）⇒ chips 仍在；档位值域取不到 ⇒ 不渲染 chips
    expect(formulaSelected()).toBe('褶倍数公式（倍数法）')
    expect(screen.queryByTestId('craft-tier-options')).toBeNull()

    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalled())
    // 不阻断录入：试算照发，缺省档 = 常量 `standard`
    expect(mockCraftCalcPreview.mock.calls.at(-1)![0]).toMatchObject({
      craft_tier: 'standard',
      formula: 'fullness',
    })
  })
})
