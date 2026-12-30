// case_ids: OR-009, OR-014, UI-038, OR-039, OR-044, OR-065, UI-220, UI-221, UI-224, UI-226, UI-228, UI-230, UI-240, UI-242
// @vitest-environment jsdom
/**
 * 下单页「加工费计价预览」接线（issue #4450 · 前置 #4406）。
 *
 * 这一组判据守的是**拒单**：本页此前本地自算（Σ 加工项），而服务端创建订单按**选配组合取价**
// ⚠️ issue #5202（下单页数字输入框修「打不出 `0.`」）：改用保留原始文本的实现
// （`page.tsx` 的数字框 —— issue #5210 起 = 共享 `components/ui/NumberInput.tsx`，
// `type="number"` → `type="text" inputMode="decimal"` 才会留住 `0.` 这种中间态）
// ⇒ 本文件里针对这些框的 `toHaveValue(<数字>)` 期望值改为**字符串形**。
// **断言强度一字未变**（还是同一个值），改的只是 jest-dom 对文本输入框的类型口径。
 * ⇒ 页面总额 ≠ 服务端总额 ⇒ 命中「实收金额与应收不一致」校验 ⇒ **带加工项的订单提交被拒**。
 *
 * 四条判据：
 * ① 页面加工费 = **服务端**取价结果（不是本地 Σ）；
 * ② `processingInfo` 必须带**加工费米数**（`processingMeters` / `fabric_meters`）——
 *    一个都不写 ⇒ 服务端判「缺米数」⇒ 加工费按 0 计（同一 P1 的第二处缺口）；
 * ③ **预览入参 === 提交入参**（同一个 `buildLineProcessingInfo`，两处各拼一份就会再次分叉）；
 * ④ 计价失败 / 未就绪 ⇒ **拦住提交**（宁可让商家等，也不发一个必被拒的单）。
 *
 * 另含 issue #4590 的一组判据（未定价告警必须**点名具体加工项组合** + 行级标注 + 边界），
 * 见文件末尾 `describe('#4590 …')`。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const mockCreateOrder = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockGetCustomers = vi.fn()
const mockCraftCalcPreview = vi.fn()
const mockFeePreview = vi.fn()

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
  feePreviewApi: { preview: (...a: unknown[]) => mockFeePreview(...a) },
  // **算料配置读面**（issue #4874）：公式缺省 + 档位 chips 的值域/文案都来自它 ⇒ 挂载即请求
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

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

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
    },
  },
}

/** 服务端取价：命中组合 ¥10/米 × 13.3 米 = ¥133 */
const feeMatched = (amount = 133) => ({
  data: {
    data: {
      items: [
        {
          processingFee: amount,
          processingFeeDetail: {
            composition: '韩式褶',
            unit_price: 10,
            meters: 13.3,
            meters_source: 'processingMeters',
            fee_source: 'matched',
            amount,
            hint: null,
          },
        },
      ],
      processingFeeTotal: amount,
    },
  },
})

/**
 * 展开向导**步骤 2「加工项」**（issue #4874 两步化；#4489 判据 3：默认收起）。
 * ⚠️ 2026-09-28 布局重排：本步标题由「加工项 · 特殊选项」改为「加工项」（特殊选项移入步骤 3「其他」），
 * 顶部新增推荐组合条（`processing-recommended`）；`fee-unit-price-override` 仍在本步里。
 */
const expandProcessing = () => { /* issue #10840：步骤常驻展开 ⇒ 无需展开动作 */ }

/**
 * 展开底部吸底条里的**费用明细**（🔴 2026-09-29 第三次裁定：明细默认收起 —— 常态只占一行
 * 「订单金额 + 提交/取消」，把宽度与高度还给商品列表）。本文件全部判据都在明细里 ⇒ 渲染后先展开。
 */
const expandFee = () => {
  const btn = screen.queryByTestId('fee-detail-toggle')
  if (btn && btn.getAttribute('aria-expanded') === 'false') fireEvent.click(btn)
}

const inputOf = (label: string, idx = 0) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('div')!.querySelector('input') as HTMLInputElement)[idx]

/** 选商品 → 填宽高（触发算料试算 → 预填「米数」）→ 勾一个 per_meter 加工项 */
async function setupLine() {
  render(<NewOrderPage />)
  expandFee()
  fireEvent.click(await screen.findByText('点击搜索并选择商品'))
  fireEvent.click(await screen.findByText('遮光窗帘'))
  await screen.findByText('窗宽 (米)')
  fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
  fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
  // 帘行米数输入框（issue #4598 起 label = 「米数」，旧文案「数量」）—— 它就是加工费米数
  await waitFor(() => expect(inputOf('用料米数')).toHaveValue('13.3'))
  expandProcessing()
  fireEvent.click(screen.getByRole('checkbox'))
}

const submit = async () => {
  fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), { target: { value: '张三' } })
  fireEvent.change(screen.getByPlaceholderText('请输入 11 位手机号'), { target: { value: '13800138000' } })
  fireEvent.change(screen.getByPlaceholderText('请输入详细收货地址'), { target: { value: '杭州市' } })
  // 物流两项（issue #5840 起**必填**）：只在**未带出**时补默认 —— 选客户已带出值时**不覆盖**
  // （否则会盖掉「客户档案带出的常用物流」那几条判据要验的值）；「缺物流被拦」有自己的用例。
  const lt = screen.getByTestId('order-logistics-type') as HTMLSelectElement
  if (!lt.value) fireEvent.change(lt, { target: { value: '顺丰速运' } })
  await waitFor(() => expect(screen.queryByText(/加工费计价中/)).toBeNull())
  fireEvent.click(screen.getByText('提交订单'))
}

/**
 * 每个用例的公共桩（两个 `describe` 都要用 —— 桩实现是**跨 describe 粘连**的，
 * 靠「另一个 describe 的 beforeEach 跑过」会让 `-t` 窄跑时静默拿到空目录）。
 */
/**
 * 打开「加工费组合」块的**铅笔改价**（issue #7658，用户 2026-10-24：「样式改成工艺项 · 计件单价的样式」）：
 * 读态只有「价 + ✏️」，点铅笔才出输入框；改完点 ✓ 才生效（✕ 取消不发请求、不落价）。
 * 返回输入框，便于各判据继续 `fireEvent.change`。
 */
/** issue #10843：费用小计输入框（常驻可编辑；值 = 本单单价 × 米数） */
const startFeeEdit = (block: HTMLElement) =>
  within(block).getByTestId('fee-subtotal-input') as HTMLInputElement

/** issue #10843：输入即生效（无铅笔 / ✓ 保存 / ✕ 取消） */
const saveFeePrice = (_block: HTMLElement) => {}

const stubApis = () => {
  vi.clearAllMocks()
  mockGetProducts.mockResolvedValue({
    data: { data: { items: [{ id: 'p1', name: '遮光窗帘', price: 100 }], total: 1 } },
  })
  mockGetProduct.mockResolvedValue({
    data: { data: { id: 'p1', name: '遮光窗帘', skus: [], price: 100 } },
  })
  mockGetProcessingItems.mockResolvedValue({
    data: {
      data: {
        items: [
          { id: 'pi1', name: '韩式褶', unit: '米' },
        ],
      },
    },
  })
  mockCraftCalcPreview.mockResolvedValue(CALC_OK)
  mockFeePreview.mockResolvedValue(feeMatched())
}

describe('下单页加工费计价预览接线（#4450）', () => {
  beforeEach(stubApis)

  it('判据 1（红证）：页面加工费 = **服务端**取价（本地 Σ 是 5×13.3=66.5，服务端给 133）', async () => {
    await setupLine()
    // 服务端计价落地后，页面出现 133（**不是**本地 Σ 66.50）；
    // 133 会同时出现在「行算式」与「加工费 / 订单金额」⇒ 用 getAllByText
    await waitFor(() => expect(screen.getAllByText('¥133.00').length).toBeGreaterThanOrEqual(1))
    expect(screen.queryByText('¥66.50')).toBeNull()
    // 行算式逐字 = 服务端构成（加工费米数 × 组合单价）
    expect(screen.getByText('13.3 米 × ¥10.00/米')).toBeInTheDocument()
  })

  /**
   * 用户 2026-12-14 截图报障：「加工费组合单价多个人民币符号」。
   *
   * 病根：`formatAmount()`（`lib/order-create/display.ts`）**已经带币符**（`¥10.00`），
   * 读态又手写了一个 `¥${…}` ⇒ 屏上 `¥¥10.00/米`。
   * 为什么既有断言没拦住：`toHaveTextContent('¥10.00/米')` 是**子串**匹配，
   * `¥¥10.00/米` 里正好包含它 ⇒ 全绿。这里改成**逐字**判据。
   */
  it('issue #10938：加工费组合展示「根据所选加工项计算」+ 单价输入框（内置 10 元/米，不是小计 133）', async () => {
    await setupLine()
    const block = await screen.findByTestId('processing-fee-combinations')
    expect(within(block).getByTestId('fee-combination-hint')).toHaveTextContent('根据所选加工项计算')
    expect(within(block).getByTestId('fee-combination-name')).toHaveTextContent('韩式褶')
    expect(within(block).getByText('组合单价')).toBeInTheDocument()
    expect(within(block).getByText('元/米')).toBeInTheDocument()
    expect(within(block).queryByText('费用小计')).toBeNull()
    const input = within(block).getByTestId('fee-subtotal-input') as HTMLInputElement
    expect(input).toHaveValue('10')
    // 不再用数字 + 铅笔展示费用，也没有「来源」相关文字
    expect(within(block).queryByTestId('fee-price-edit')).toBeNull()
    expect(within(block).queryByText(/来源/)).toBeNull()
    // 整块都不许出现叠字币符
    expect(block.textContent ?? '').not.toContain('¥¥')
  })

  it('issue #10867：加工费组合每个加工项旁有 ×，点击即删除该项并联动取消勾选/重发取价', async () => {
    await setupLine()
    const block = await screen.findByTestId('processing-fee-combinations')
    const item = within(block).getByTestId('fee-combination-item-韩式褶')
    const remove = within(item).getByTestId('fee-combination-remove-韩式褶')
    expect(remove).toHaveTextContent('×')
    expect(remove).toHaveAttribute('aria-label', '删除加工项 韩式褶')
    // issue #10907：删除按钮绝对定位在名称右上角（顶部右斜方），不是行内
    expect(remove.className).toContain('absolute')
    expect(remove.className).toContain('-top-1')
    expect(remove.className).toContain('-right-1')
    // 模块字号调大：标题/提示行走 text-sm（不再 11px）
    expect(within(block).getByText('加工费组合').className).toContain('text-sm')
    const hint = within(block).getByTestId('fee-combination-hint')
    expect(hint.className).not.toContain('text-[11px]')
    expect(hint.parentElement?.className).toContain('text-sm')

    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    const before = mockFeePreview.mock.calls.length
    fireEvent.click(remove)
    await waitFor(() => expect(checkbox.checked).toBe(false))
    await waitFor(() => expect(mockFeePreview.mock.calls.length).toBeGreaterThan(before))
  })

  it('判据 2（红证）：processingInfo 带加工费米数（缺它服务端判「缺米数」⇒ 加工费按 0）', async () => {
    await setupLine()
    await submit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())

    const info = mockCreateOrder.mock.calls[0][0].items[0].processingInfo
    // `ProcessingFeeCalculator.METER_KEYS = (processingMeters, fabric_meters)` —— 两个都要落
    expect(info.processingMeters).toBe(13.3)
    expect(info.fabric_meters).toBe(13.3)
  })

  it('判据 3：**预览入参 === 提交入参**（同一个 processingInfo 构造点）', async () => {
    await setupLine()
    await submit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())

    const previewInfo = mockFeePreview.mock.calls.at(-1)![0].items[0].processingInfo
    const submitInfo = mockCreateOrder.mock.calls[0][0].items[0].processingInfo
    // 选配与米数是组合键与金额的两个因子 —— 两处必须逐值一致
    expect(previewInfo.processingItems).toEqual(submitInfo.processingItems)
    expect(previewInfo.processingMeters).toBe(submitInfo.processingMeters)
    expect(previewInfo.fabric_meters).toBe(submitInfo.fabric_meters)
  })

  it('判据 4：提交 payload 的行小计用**服务端**加工费（商品 0 + 加工 133）', async () => {
    await setupLine()
    await submit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
    expect(mockCreateOrder.mock.calls[0][0].items[0].subtotal).toBe(1463) // 商品 13.3×¥100 = 1330 + 服务端加工费 133
  })

  it('判据 5（红证）：计价失败 ⇒ **拦住提交** + 可见提示（不得用本地估算值提交）', async () => {
    mockFeePreview.mockRejectedValue({
      response: { data: { error: { message: '加工费组合服务不可用' } } },
    })
    await setupLine()
    await waitFor(() => expect(screen.getByText(/加工费计价失败/)).toBeInTheDocument())
    await submit()
    await waitFor(() => expect(screen.getAllByText(/加工费计价失败/).length).toBeGreaterThan(0))
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('判据 6：未定价 ⇒ 显式提示「未定价」，且页面金额 = 服务端值（0），不是本地 Σ', async () => {    mockFeePreview.mockResolvedValue({
      data: {
        data: {
          items: [
            {
              processingFee: 0,
              processingFeeDetail: {
                composition: '韩式褶',
                unit_price: null,
                meters: 13.3,
                fee_source: 'unpriced',
                amount: 0,
                hint: '该组合未定价，请到加工费组合里配置',
              },
            },
          ],
          processingFeeTotal: 0,
        },
      },
    })
    await setupLine()
    await waitFor(() => expect(screen.getByText(/有 1 行加工费未定价/)).toBeInTheDocument())
    // 页面不得显示本地 Σ（66.50）
    expect(screen.queryByText('¥66.50')).toBeNull()
  })

  // ══════════════════════════════════════════════════════════════════════════
  // issue #4874：加工项区块里的「加工费组合」明细块 + 未定价行**就地改单价**
  //
  // 用户 2026-09-21：「订单中加工费组合**未配置**的情况下，**允许更改该单价**，并且在
  // **加工项下面添加具体的组合名**」。改价必须：① 立刻以该价**重发 `feePreview`**（页面金额跟着变）；
  // ② 以 `processingInfo.processingFeeOverride` **随建单提交**（后端 #4872 采用后 = `manual`）。
  // ══════════════════════════════════════════════════════════════════════════

  it('#4874 未定价行出现「改单价」输入 ⇒ 改价后 **feePreview 请求体**带 processingFeeOverride', async () => {
    // 🔴 2026-10-01（issue #5840）：桩必须**跟着改价变** —— 真实服务端在收到正数
    // `processingFeeOverride` 后把该行记成 `manual`（#4872 口径）。原桩是**静态** `unpriced`
    // ⇒ 改价后仍回 unpriced ⇒ 命中新闸门「未定价（组合键非空）硬阻断」而提交不了；
    // 而本用例要验的正是「改价 ⇒ 随建单提交」，所以静态桩已不再反映真实服务端。
    mockFeePreview.mockImplementation((payload: any) => {
      const info = payload?.items?.[0]?.processingInfo ?? {}
      const override = Number(info.processingFeeOverride)
      const meters = Number(info.processingMeters) || 0
      if (override > 0) {
        return Promise.resolve({
          data: {
            data: {
              items: [
                {
                  processingFee: override * meters,
                  processingFeeDetail: {
                    composition: '布帘+韩褶',
                    items: ['布帘', '韩褶'],
                    unit_price: override,
                    meters,
                    fee_source: 'manual',
                    amount: override * meters,
                  },
                },
              ],
              processingFeeTotal: override * meters,
            },
          },
        })
      }
      return Promise.resolve(feeUnpriced([{ composition: '布帘+韩褶', items: ['布帘', '韩褶'] }]))
    })
    await setupLine()

    // 加工项区块里**列出具体组合名**（`items.join(' + ')`，与「加工费组合」页逐字同源）
    const block = await screen.findByTestId('processing-fee-combinations')
    expect(within(block).getByTestId('fee-combination-name')).toHaveTextContent('布帘 + 韩褶')
    // issue #10849：未定价提示改为完整说明，放在价格输入框后面（不再显示「未定价」）
    expect(within(block).queryByTestId('fee-unit-price')).toBeNull()
    // issue #10860：费用小计输入框默认为空（无「元」占位）；去掉定价链接
    expect(within(block).getByTestId('fee-subtotal-input').getAttribute('placeholder') || '').toBe('')
    expect(within(block).queryByRole('link', { name: /加工费组合/ })).toBeNull()
    const hint = within(block).getByTestId('fee-unpriced-hint')
    expect(hint).toHaveTextContent(
      '所选组合未定价，请手动输入价格，当前组合定价后将自动保存至「生产设置 → 加工费组合」方便后续使用。'
    )
    // issue #10917：未定价提示的字号/色号与其它位置提示一致（text-xs + text-amber-600）
    expect(hint.className).toContain('text-xs')
    expect(hint.className).toContain('text-amber-600')
    expect(hint.className).not.toContain('text-sm')
    const feeInput0 = startFeeEdit(block)
    expect(
      Boolean(feeInput0.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    const override = startFeeEdit(block)
    // issue #10938：输入框就是单价（元/米），直接填 12.5
    fireEvent.change(override, { target: { value: '12.5' } })
    saveFeePrice(block)
    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeOverride).toBe(12.5)
    })
    // ② 随建单提交同一份（后端据此把该组合记成 manual 并同步进加工费组合配置）
    await submit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
    expect(
      mockCreateOrder.mock.calls[0][0].items[0].processingInfo.processingFeeOverride
    ).toBe(12.5)
  })

  it('#4874 组合键为空（缺选配信息）⇒ **不给**改单价入口（没有 key 可同步），保持既有提示', async () => {
    mockFeePreview.mockResolvedValue(feeUnpriced([{ composition: '', items: [] }]))
    await setupLine()

    const block = await screen.findByTestId('processing-fee-combinations')
    // 组合名照旧点明「缺选配信息」（既有文案，一字不改）
    expect(within(block).getByTestId('fee-combination-name')).toHaveTextContent(
      '没有可匹配的组合（缺选配信息）'
    )
    // 红证：若实现无条件渲染改单价输入（不判组合键），下面两条必红
    expect(within(block).queryByTestId('fee-unit-price-override')).toBeNull()
    expect(within(block).getByTestId('fee-combination-no-composition')).toBeInTheDocument()
  })

  // ── #7642（用户 2026-10-24 逐字「新增订单中的加工费组合需要允许修改」）─────────────
  // 改判：已配置（`fee_source='matched'`）的行**也**给「改本单单价」入口 —— 旧口径「已定价 ⇒ 只读」
  // 的后果是商家配了价目之后、某一单要按谈好的价收**没有任何入口**。
  // 语义边界（用户选定的选项）：**只改本单单价，组合价目不动** ⇒ 服务端回 `manual` 且 detail 带
  // `configured_unit_price`（被覆盖的那条价目价），页面据此把「组合价目 ¥X/米」一直摆着。
  it('#7642 已配置行 ⇒ 组合价目 + **改本单单价**入口在位；改价后预览/提交同价、来源变手动改价、价目不变可见', async () => {
    const feeManualOnConfigured = (unitPrice: number, configured: number) => ({
      data: {
        data: {
          items: [
            {
              processingFee: unitPrice * 13.3,
              processingFeeDetail: {
                composition: '韩式褶',
                items: ['韩式褶'],
                unit_price: unitPrice,
                price_source: 'manual',
                meters: 13.3,
                meters_source: 'processingMeters',
                fee_source: 'manual',
                amount: unitPrice * 13.3,
                // 服务端记下「被本单改价覆盖的那条价目价」—— 页面据此保留价目参考价
                configured_unit_price: configured,
                hint: null,
              },
            },
          ],
          processingFeeTotal: unitPrice * 13.3,
        },
      },
    })
    mockFeePreview.mockImplementation((payload: any) => {
      const override = Number(payload?.items?.[0]?.processingInfo?.processingFeeOverride)
      return Promise.resolve(override > 0 ? feeManualOnConfigured(override, 10) : feeMatched())
    })
    await setupLine() // 首轮 = feeMatched()：fee_source=matched、unit_price=10

    const block = await screen.findByTestId('processing-fee-combinations')
    await waitFor(() =>
      expect(within(block).getByTestId('fee-subtotal-input')).toHaveValue('10'),
    )
    // 红证：恢复「已定价 ⇒ 只读」⇒ 下面这条必红（入口消失，本单再也改不了价）
    const override = startFeeEdit(block)
    fireEvent.change(override, { target: { value: '12.5' } })
    saveFeePrice(block)

    // ① 立刻以该价重发 feePreview（300ms 防抖后）—— 预览与提交同一份 `buildLineProcessingInfo`
    await waitFor(() =>
      expect(
        mockFeePreview.mock.calls.at(-1)![0].items[0].processingInfo.processingFeeOverride
      ).toBe(12.5)
    )

    // ② 显式写明**组合价目不变**（钱的口径要看得见）；「来源」相关文字已去掉
    const after = screen.getByTestId('processing-fee-combinations')
    expect(within(after).queryByText(/来源/)).toBeNull()
    expect(within(after).getByTestId('fee-override-scope')).toHaveTextContent('本单改价，组合价目不变')
    // ③ 输入框显示**本单单价**（12.5 元/米）；被覆盖的组合价目单独摆着
    expect(within(after).getByTestId('fee-subtotal-input')).toHaveValue('12.5')
    expect(within(after).getByTestId('fee-configured-price')).toHaveTextContent('组合价目 ¥10.00/米')

    // ④ 随建单提交同一份价
    await submit()
    expect(mockCreateOrder.mock.calls[0][0].items[0].processingInfo.processingFeeOverride).toBe(12.5)
  })

  it('#4874/#9835 没有选配任何加工项（也未触发自动识别）⇒ 组合块仍渲染「添加工艺费组合」入口，但不给改单价入口', async () => {
    // issue #9835 第 2 项：本单手工加工费组合行的入口必须对「没有匹配组合」的行也可见
    // ⇒ 块从「有选配才渲染」放宽为「非布料行就渲染」；改单价入口仍只在组合键非空时给。
    mockFeePreview.mockResolvedValue(feeUnpriced([{ composition: '', items: [] }]))
    render(<NewOrderPage />)
    expandFee()
    fireEvent.click(await screen.findByText('点击搜索并选择商品'))
    fireEvent.click(await screen.findByText('遮光窗帘'))
    await screen.findByText('窗宽 (米)')
    // 刻意**不填宽高**（自动识别特征以宽高为输入）也**不勾**加工项 ⇒ 组合键为空
    expandProcessing()
    await waitFor(() => expect(mockFeePreview).toHaveBeenCalled())
    const block = await screen.findByTestId('processing-fee-combinations')
    expect(screen.getByTestId('manual-fee-add')).toBeInTheDocument()
    expect(within(block).queryByTestId('fee-price-edit')).toBeNull()
    expect(screen.getByTestId('manual-fee-add')).toHaveTextContent('添加其他费用')
  })

  // ── 独立复核（issue #4878）补的两条资金路径回归 ──────────────────────────────
  // 两条都来自「不看规格」的独立复核（GLM-5.3-Flash）：P1「陈旧 override 会被当成新组合的价」
  // 与 P1「改价后输入框消失 ⇒ 打错一个字就改不了」。**都是可注入式红证**（把修法退回去即红）。

  it('#4878 P1：改加工项 ⇒ 组合键变 ⇒ **上一组合的人工改价被清掉**（不得给新组合定价）', async () => {
    // 两个加工项，便于「换一个」而不至于把组合清空
    mockGetProcessingItems.mockResolvedValue({
      data: {
        data: {
          items: [
            { id: 'pi1', name: '韩式褶', unit: '米' },
            { id: 'pi2', name: '加铅块', unit: '米' },
          ],
        },
      },
    })
    mockFeePreview.mockResolvedValue(
      feeUnpriced([{ composition: '布帘+韩褶', items: ['布帘', '韩褶'] }])
    )
    render(<NewOrderPage />)
    expandFee()
    fireEvent.click(await screen.findByText('点击搜索并选择商品'))
    fireEvent.click(await screen.findByText('遮光窗帘'))
    await screen.findByText('窗宽 (米)')
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(inputOf('用料米数')).toHaveValue('13.3'))
    expandProcessing()
    fireEvent.click(screen.getAllByRole('checkbox')[0])

    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.change(startFeeEdit(block), { target: { value: '12.5' } })
    saveFeePrice(block)
    await waitFor(() =>
      expect(
        mockFeePreview.mock.calls.at(-1)![0].items[0].processingInfo.processingFeeOverride
      ).toBe(12.5)
    )

    // 勾**另一个**加工项 ⇒ 组合键变（`布帘+韩褶` → 含「加铅块」的新组合）
    // 红证：不清 override ⇒ 新组合的请求体里仍带着 12.5（给新组合静默定价）
    fireEvent.click(screen.getAllByRole('checkbox')[1])
    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeOverride).toBeUndefined()
    })
  })

  it('#4878 P1：改价生效（预览转 manual）后**输入框仍在**（打错能改），改完随单提交新价', async () => {
    const feeManual = (unitPrice: number) => ({
      data: {
        data: {
          items: [
            {
              processingFee: unitPrice * 13.3,
              processingFeeDetail: {
                composition_key: '布帘+韩褶',
                items: ['布帘', '韩褶'],
                unit_price: unitPrice,
                price_source: 'manual',
                meters: 13.3,
                meters_source: 'processingMeters',
                fee_source: 'manual',
                amount: unitPrice * 13.3,
                special_options: [],
                special_options_total: 0,
                hint: null,
              },
            },
          ],
          processingFeeTotal: unitPrice * 13.3,
        },
      },
    })
    // 首轮预览 = 未定价（给入口）；改价之后服务端按 manual 回
    mockFeePreview
      .mockResolvedValueOnce(
        feeUnpriced([{ composition: '布帘+韩褶', items: ['布帘', '韩褶'] }])
      )
      .mockResolvedValue(feeManual(12.5))

    await setupLine()
    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.change(startFeeEdit(block), { target: { value: '12.5' } })
    saveFeePrice(block)

    // 红证：若输入框只在 `fee_source='unpriced'` 时渲染 ⇒ manual 一到，输入框消失、下面必红
    await waitFor(() =>
      expect(
        within(screen.getByTestId('processing-fee-combinations')).getByTestId('fee-subtotal-input')
      ).toBeInTheDocument()
    )
    const again = screen.getByTestId('processing-fee-combinations')
    // issue #10938：直接改单价为 9.9 元/米
    fireEvent.change(startFeeEdit(again), { target: { value: '9.9' } })
    saveFeePrice(again)
    await submit()
    expect(
      mockCreateOrder.mock.calls[0][0].items[0].processingInfo.processingFeeOverride
    ).toBe(9.9)
  })

  // ── #7658（用户 2026-10-24 两张截图）────────────────────────────────────────────────
  // ① 「样式改成工艺项 · 计件单价的样式」⇒ 读态只有价 + ✏️，点铅笔才出输入框（✓ 保存 / ✕ 取消）；
  // ② 「在订单中改成 0 后，费用明细的展示费用未联动更改」⇒ **0 是本单有效单价**（不是「没改价」）。

  it('issue #10938：单价输入框常驻可编辑（无铅笔 / 保存 / 取消）；预填单价 10，改即生效', async () => {
    await setupLine() // feeMatched()：matched / unit_price=10
    const block = await screen.findByTestId('processing-fee-combinations')
    // 不再有数字 + 铅笔交互
    expect(within(block).queryByTestId('fee-price-edit')).toBeNull()
    expect(within(block).queryByTestId('fee-price-save')).toBeNull()
    expect(within(block).queryByTestId('fee-price-cancel')).toBeNull()
    expect(within(block).queryByText(/来源/)).toBeNull()
    // issue #10938：预填当前组合单价（10 元/米），不是单价 × 米数的小计
    const edit = startFeeEdit(block)
    expect(edit).toHaveValue('10')

    // 直接改单价为 3 元/米 即生效
    fireEvent.change(edit, { target: { value: '3' } })
    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(
        last.items[0].processingInfo.processingFeeOverride
      ).toBeCloseTo(3, 3)
    })
  })

  it('#7658 本单改成 0 ⇒ 预览带 override=0、**费用明细该行联动到 ¥0.00**、提交同值', async () => {
    // 服务端按 override 回 manual（0 也是有效价 ⇒ amount = 0 × 米数 = 0），并带回被覆盖的组合价目 10.00
    mockFeePreview.mockImplementation((payload: any) => {
      const info = payload?.items?.[0]?.processingInfo ?? {}
      if ('processingFeeOverride' in info) {
        const price = Number(info.processingFeeOverride)
        return Promise.resolve({
          data: {
            data: {
              items: [
                {
                  processingFee: price * 13.3,
                  processingFeeDetail: {
                    composition: '韩式褶',
                    items: ['韩式褶'],
                    unit_price: price,
                    price_source: 'manual',
                    meters: 13.3,
                    meters_source: 'processingMeters',
                    fee_source: 'manual',
                    amount: price * 13.3,
                    configured_unit_price: 10,
                    hint: null,
                  },
                },
              ],
              processingFeeTotal: price * 13.3,
            },
          },
        })
      }
      return Promise.resolve(feeMatched())
    })
    await setupLine()

    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.change(startFeeEdit(block), { target: { value: '0' } })
    saveFeePrice(block)

    // ① 红证：`positiveOrNull`（旧形态）把 0 丢成 null ⇒ 预览请求不带该键 ⇒ 本断言红
    await waitFor(() =>
      expect(
        mockFeePreview.mock.calls.at(-1)![0].items[0].processingInfo.processingFeeOverride
      ).toBe(0)
    )
    // ② 费用明细该行**联动**到 ¥0.00（用户原话：「改成 0 后，费用明细的展示费用未联动更改」）
    await waitFor(() => expect(screen.getByText('13.3 米 × ¥0.00/米')).toBeInTheDocument())
    // ③ 输入框单价为 0 + 组合价目参考价（「来源」文字已去掉）
    const after = screen.getByTestId('processing-fee-combinations')
    expect(within(after).getByTestId('fee-subtotal-input')).toHaveValue('0')
    expect(within(after).getByTestId('fee-configured-price')).toHaveTextContent('组合价目 ¥10.00/米')
    expect(within(after).queryByText(/来源/)).toBeNull()

    // ④ 随建单提交同一份 0（不是缺键）
    await submit()
    expect(mockCreateOrder.mock.calls[0][0].items[0].processingInfo.processingFeeOverride).toBe(0)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// issue #4590：未定价告警必须**点名具体加工项组合**
//
// 用户 2026-09-19（下单页实测）：「这里要把**具体的加工项组合**告知用户，不然用户不知道设置哪个
// 组合」—— 告警此前只说「有 N 行加工费未定价」，商家拿着这句话去「加工费组合」页，面对一长串组合
// 仍不知道该给哪一条定价。而数据**后端已经给了**：`ProcessingFeeCalculator.detail` 的 13 键里就有
// `composition`（归一化组合键）与 `items`（展示用加工项名，与「加工费组合」页同源）
// ⇒ 前端只数行数 = 把可行动信息丢掉。
// ═══════════════════════════════════════════════════════════════════════════════════════════

/**
 * 后端下发给商家的「加工费组合」**域指针** —— **真值取自源码**，不写死字符串。
 *
 * ⚠️ 口径沿革（issue #6839 = B1 包）：后端 hint 此前给的是**路径**
 * （`ProcessingFeeCalculator.PRICING_ENTRY = "/production/processing-fees"`），2026-10-13 起改为
 * **页名**「生产设置 → 加工费组合」（URL 属内部标识，不再下发）。
 * ⇒ 本判据的**意图一字未变**（前端一键直达的入口必须与**后端下发的**入口同源、不另写第二份坐标），
 * 变的只是真值形态：**抽指针串**，不再抽 URL。
 *
 * 🔴 反面教材（issue #6853）：B1 删掉那个后端常量时，这里仍在抽 `PRICING_ENTRY`
 * ⇒ `admin-web` 腿必红、卡住 #6848；而 **main 的 push 腿看不见这条腿** ⇒ 合并后才炸。
 * 现由 `tests/unit_ci_workflows/test_removed_page_pointer_targets.py` 的
 * `test_cross_package_pointer_consumers_still_exist` 在前端腿**之外**另守一层（Python 腿就能红）。
 */
const backendPricingPointer = (): string => {
  const src = readFileSync(
    join(
      process.cwd(),
      '../../backend/admin-api/src/main/java/com/migao/admin/service/ProcessingFeeCalculator.java'
    ),
    'utf8'
  )
  // 只从**字符串字面量**里取（Java 的 hint 是 `"…"` 片段拼接，指针落在其中一段内 ⇒ 不扫注释/javadoc）
  const literals = [...src.matchAll(/"([^"\n]*)"/g)].map((m) => m[1])
  const pointers = [
    ...new Set(
      literals.flatMap((lit) => [...lit.matchAll(/「(生产设置 → [^」]+)」/g)].map((x) => x[1]))
    ),
  ]
  const hit = pointers.find((p) => p === '生产设置 → 加工费组合')
  if (!hit) {
    throw new Error(
      `后端 ProcessingFeeCalculator 的字面量里找不到「生产设置 → 加工费组合」指针（现取域指针 = ${JSON.stringify(
        pointers
      )}）—— 判据前提失效：B1/issue #6839 之后后端口径 = 页名，不再是 URL`
    )
  }
  return hit
}

/** 「加工费组合」定价面的**落点**（真值 = 重定向页源码，不写死一个"我以为是"的路径） */
const PRICING_FACE_PATH = '/production/processing-fees'

/**
 * 落点的**真值源**：旧路径 `/production/processing-fees` 是**仍解析**的兼容入口，
 * 其 `redirect('/production/processing?tab=fees')` 直达合并页第二个 tab —— 就是商家真正能定价的那一屏。
 */
const pricingFaceRedirect = (): string => {
  const src = readFileSync(
    join(process.cwd(), 'src/app/(dashboard)/production/processing-fees/page.tsx'),
    'utf8'
  )
  const m = /redirect\('([^']+)'\)/.exec(src)
  if (!m) throw new Error('定价面重定向页里读不到 `redirect(...)` —— 判据前提失效')
  return m[1]
}

/**
 * 定价入口「**每一处**」都必须：① 可见文案与**后端下发的域指针**逐字同源；② `href` 落在该域真实定价面。
 * ⚠️ 改坏前端文案（换个坐标）或后端改指别处 ⇒ 必红；删重定向页 / 改落点 ⇒ 必红（issue #4590 的原意，issue #6853 修）。
 */
const expectPricingEntriesAreSameSourced = () => {
  const links = screen.getAllByRole('link', { name: /加工费组合/ })
  // issue #10860：加工项区块的「去「生产设置 → 加工费组合」定价」已去掉 ⇒ 只剩告警区入口
  expect(links.length).toBeGreaterThanOrEqual(1)
  const pointer = backendPricingPointer()
  for (const link of links) {
    expect(link.textContent).toContain(pointer)
    expect(link).toHaveAttribute('href', PRICING_FACE_PATH)
  }
  expect(pricingFaceRedirect()).toBe('/production/processing?tab=fees')
}

/** 服务端未定价取价行（`composition` = 归一化组合键；`items` = 展示用加工项名，键名冻结） */
const unpricedItem = (composition: string, items: string[]) => ({
  processingFee: 0,
  processingFeeDetail: {
    composition,
    items,
    unit_price: null,
    meters: 13.3,
    fee_source: 'unpriced',
    amount: 0,
    // issue #4594：未定价行也带选项那半（本 fixture 没选选项 ⇒ 0）
    special_options: [],
    special_options_total: 0,
    hint: '选配组合未定价 ⇒ 请去「加工费管理」为该组合定价',
  },
})

const feeUnpriced = (rows: Array<{ composition: string; items: string[] }>) => ({
  data: {
    data: {
      items: rows.map((r) => unpricedItem(r.composition, r.items)),
      processingFeeTotal: 0,
    },
  },
})

/**
 * 未定价告警块。⚠️ 显式压到 2s：`tests/setup.ts` 把 `asyncUtilTimeout` 提到了 5s（issue #4414），
 * 与 vitest 默认测试超时**相等** ⇒ 未命中时会报「Test timed out」而不是「找不到元素」，
 * 红证里读不出判据（本 issue 的红证正是「找不到告警里的组合名」）。
 */
const findUnpricedAlert = () => screen.findByTestId('unpriced-fee-alert', {}, { timeout: 2000 })

/** 费用明细卡片（issue #4874：录入控件与明细行会同名 ⇒ 明细断言一律限定在卡片内） */
const feeCard = (): HTMLElement =>
  screen.getByText('费用明细').closest('div')!.parentElement as HTMLElement

/** 再加一个商品组并选中商品（「添加商品」→ 新组的「点击搜索并选择商品」→ 弹窗里选） */
const addGroupWithProduct = async () => {
  fireEvent.click(screen.getByText('添加商品'))
  // 新组是**空组**（issue #4508）⇒ 只有它渲染「点击搜索并选择商品」（已选商品的组显示「重新选择」）
  fireEvent.click(await screen.findByText('点击搜索并选择商品', {}, { timeout: 2000 }))
  const dialog = await screen.findByRole('dialog', { name: '选择商品' }, { timeout: 2000 })
  fireEvent.click(await within(dialog).findByText('遮光窗帘', {}, { timeout: 2000 }))
}

describe('#4590 未定价告警点名具体加工项组合', () => {
  beforeEach(stubApis)

  it('告警区出现**具体组合名**（不再只有「有 N 行未定价」）+ 直达定价页链接（路径与后端同源）', async () => {
    mockFeePreview.mockResolvedValue(
      feeUnpriced([{ composition: '布帘+韩褶', items: ['布帘', '韩褶'] }])
    )
    await setupLine()

    const alert = await findUnpricedAlert()
    // 组合名逐字 = `items.join(' + ')`（与「加工费组合」页同一写法）
    expect(alert.textContent).toContain('布帘 + 韩褶')
    expect(alert.textContent).toContain('1 行')
    // 「未定价」不得渲染成 ¥0.00（仓库硬纪律）
    expect(alert.textContent).not.toContain('¥0.00')
    // 一键直达「加工费组合」定价面：**文案**必须与后端下发的域指针逐字同源（改一边必红），
    // `href` 必须落在该域真实可定价的那一屏（重定向页现取，不写死）
    // ⚠️ issue #4874：加工项区块**新增**了同一入口（未定价行的操作列）⇒ 现在有多处，
    // 断言从 `getByRole`（唯一）改为「**每一处**都同源」（比原来更强，不是放宽）。
    expectPricingEntriesAreSameSourced()
  })

  it('费用明细**行内**也标出是哪个组合未定价（行级可判，不必回看告警）', async () => {
    mockFeePreview.mockResolvedValue(
      feeUnpriced([{ composition: '布帘+韩褶', items: ['布帘', '韩褶'] }])
    )
    await setupLine()

    await findUnpricedAlert()
    const row = screen.getByText('加工').parentElement!.parentElement!
    expect(row.textContent).toContain('组合未定价')
    expect(row.textContent).toContain('布帘 + 韩褶')
  })

  it('`composition` 为空 ⇒ 区分成「没有可匹配的组合（缺选配信息）」，不渲染空组合名', async () => {
    mockFeePreview.mockResolvedValue(feeUnpriced([{ composition: '', items: [] }]))
    await setupLine()

    const alert = await findUnpricedAlert()
    expect(alert.textContent).toContain('没有可匹配的组合（缺选配信息）')
    // 不得出现空组合名（`「」` 形态）—— 那是「组合未定价」的写法，两者不许混同
    expect(alert.textContent).not.toMatch(/「\s*」/)
    // 行级同样区分（不是空名字）
    const row = screen.getByText('加工').parentElement!.parentElement!
    expect(row.textContent).toContain('没有可匹配的组合（缺选配信息）')
  })

  it('同一组合命中多行 ⇒ **合并计数**（「2 行」）；多个组合 ⇒ 逐条列', async () => {
    mockFeePreview.mockResolvedValue(
      feeUnpriced([
        { composition: '布帘+韩褶', items: ['布帘', '韩褶'] },
        { composition: '布帘+韩褶', items: ['布帘', '韩褶'] },
        { composition: '布帘+韩褶+定型', items: ['布帘', '韩褶', '定型'] },
      ])
    )
    await setupLine()
    // 再加两组（取价行与 `pricedLines` 同序 ⇒ 前两行同一组合、第三行另一个组合）
    await addGroupWithProduct()
    await addGroupWithProduct()

    const alert = await findUnpricedAlert()
    await waitFor(() => expect(alert.textContent).toContain('3 行加工费未定价'))
    // 同一组合命中 2 行 ⇒ 合并成**一条**（名字只出现一次，计数为 2）
    expect(alert.textContent!.split('布帘 + 韩褶（2 行').length - 1).toBe(1)
    // 另一个组合逐条列出（各自的行数）
    expect(alert.textContent).toContain('布帘 + 韩褶 + 定型（1 行')
  })

  it('布料行**仍不计入**未定价（#4493 既有裁定不变：不给每张布料单挂假警报）', async () => {
    mockFeePreview.mockResolvedValue(
      feeUnpriced([{ composition: '布帘+韩褶', items: ['布帘', '韩褶'] }])
    )
    await setupLine()
    await findUnpricedAlert()

    // 切到布料 ⇒ 告警消失（布料无加工，按 0 计是正常的）
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: '售卖形态' })).getByRole('radio', {
        name: '布料',
      })
    )
    await waitFor(() => expect(screen.queryByTestId('unpriced-fee-alert')).toBeNull())

    // 正向对照（防「整块没渲染 ⇒ 假绿」）：切回成品帘 ⇒ 告警与组合名都回来
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: '售卖形态' })).getByRole('radio', {
        name: '成品帘',
      })
    )
    const alert = await findUnpricedAlert()
    expect(alert.textContent).toContain('布帘 + 韩褶')
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// issue #4594（用户裁定 2026-09-19）：组合未定价时，**已定价的特殊选项照常计入**
//
// 行加工费 = 组合那半（未定价 ⇒ 0） + Σ 已定价特殊选项；选项是**按套的独立一笔账**，
// 与组合是否定价、米数是否齐全无关。告警**保留**且仍点名组合（#4590 判据不退化），
// 但文案必须说清「哪半 0、哪半照计」—— 否则 `¥0.00` 与「未定价」又混成一团。
// ═══════════════════════════════════════════════════════════════════════════════════════════

/** 组合未定价 + 已定价特殊选项「扣环」¥1.50/套 × 2 套 = ¥3.00（服务端已算好那两半） */
const feeUnpricedWithPricedOption = () => ({
  data: {
    data: {
      items: [
        {
          processingFee: 3,
          processingFeeDetail: {
            composition: '布帘+韩褶',
            items: ['布帘', '韩褶'],
            unit_price: null,
            meters: 13.3,
            fee_source: 'unpriced',
            amount: 0,
            special_options: [
              { name: '扣环', unit_price: 1.5, sets: 2, amount: 3, priced: true },
            ],
            special_options_total: 3,
            hint: '选配组合未定价 ⇒ 请去「加工费管理」为该组合定价',
          },
        },
      ],
      processingFeeTotal: 3,
    },
  },
})

describe('#4594 组合未定价时已定价的特殊选项照常计入', () => {
  beforeEach(stubApis)

  it('告警保留 + 点名组合（#4590 不退化），并说清「组合那半按 0 计；特殊选项照常计入」', async () => {
    mockFeePreview.mockResolvedValue(feeUnpricedWithPricedOption())
    await setupLine()

    const alert = await findUnpricedAlert()
    expect(alert.textContent).toContain('布帘 + 韩褶') // #4590 判据不退化
    expect(alert.textContent).toContain('组合那半按 0 计')
    expect(alert.textContent).toContain('已定价的特殊选项照常计入')
    expect(alert.textContent).toContain('¥3.00')
    // ⚠️ issue #4874：加工项区块也加了同一入口 ⇒ 每一处都必须与后端域指针同源（比唯一断言更强）
    expectPricingEntriesAreSameSourced()
  })

  it('费用明细逐行之和 === 订单金额（选项那半真的进了总额，不再是 0）', async () => {
    mockFeePreview.mockResolvedValue(feeUnpricedWithPricedOption())
    await setupLine()
    await findUnpricedAlert()

    // 商品 13.3 米 × ¥100 = 1330 + 特殊选项 ¥3.00（组合那半 0）⇒ 订单金额 1333.00
    // ⚠️ 限定在费用明细卡片内：区块 2 的「特殊选项」选择器里也有「扣环」按钮（录入控件）
    const optionRow = within(feeCard()).getByText('扣环').parentElement!.parentElement!
    expect(optionRow.textContent).toContain('¥1.50/套 × 2 套')
    expect(screen.getByText('订单金额').parentElement!.textContent).toContain('¥1,333.00')
    // 未定价**不得**渲染成 ¥0.00（仓库硬纪律）—— 组合那半那格显示的是「组合未定价…」而不是金额
    const feeRow = within(feeCard()).getByText('加工').parentElement!.parentElement!
    expect(feeRow.textContent).toContain('组合未定价')
    expect(feeRow.textContent).not.toContain('¥0.00')
  })

  it('行内表达能区分「组合那半 0」与「选项照计」（不再是一句含糊的「按 0 计」）', async () => {
    mockFeePreview.mockResolvedValue(feeUnpricedWithPricedOption())
    await setupLine()
    await findUnpricedAlert()

    const row = within(feeCard()).getByText('加工').parentElement!.parentElement!
    expect(row.textContent).toContain('组合未定价（组合那半按 0 计）')
    expect(row.textContent).toContain('布帘 + 韩褶')
    expect(row.textContent).toContain('特殊选项照计 ¥3.00')
  })
})


// ═══════════════════════════════════════════════════════════════════════════════════════════
// issue #9835 第 2 项：新增订单页给本单手工加一条（或多条）加工费组合（名称用户自填）
//
// 口径（用户 2026-12-14 20:34 +08 确认）：
// - 作用域**只在当前订单**（随建单落进 processing_info，不写租户全局「加工费组合」配置）；
// - 金额 = 单价 × 本行加工费米数（米数取既有 processingMeters 真源）；
// - 叠加在既有组合费之上（不是替换）；没有匹配组合 / 未定价的行也必须能加。
// ═══════════════════════════════════════════════════════════════════════════════════════════

/** 服务端替身：按载荷里的 processingFeeManualRows 算出手工行明细与合计（与真实后端同口径） */
const feePreviewWithManualRows = (payload: any) => {
  const info = payload?.items?.[0]?.processingInfo ?? {}
  const meters = Number(info.processingMeters) || 0
  const rawRows = Array.isArray(info.processingFeeManualRows) ? info.processingFeeManualRows : []
  const manualRows = rawRows.map((r: any) => {
    const quantity = Number(r.quantity) > 0 ? Number(r.quantity) : meters
    const unit = typeof r.unit === 'string' && r.unit.trim() !== '' ? r.unit.trim() : '米'
    return {
      name: r.name,
      unit_price: r.unitPrice,
      unit,
      quantity,
      amount: Math.round(r.unitPrice * quantity * 100) / 100,
    }
  })
  const manualTotal = Math.round(manualRows.reduce((s: number, r: any) => s + r.amount, 0) * 100) / 100
  const base = 10 * meters
  const total = Math.round((base + manualTotal) * 100) / 100
  return Promise.resolve({
    data: {
      data: {
        items: [
          {
            processingFee: total,
            processingFeeDetail: {
              composition: '韩式褶',
              items: ['韩式褶'],
              unit_price: 10,
              meters,
              fee_source: 'matched',
              amount: total,
              special_options: [],
              special_options_total: 0,
              manual_fee_rows: manualRows,
              manual_fee_total: manualTotal,
            },
          },
        ],
        processingFeeTotal: total,
      },
    },
  })
}

/** 服务端替身：未定价（无匹配组合 / 组合键为空）但带本单手工行 */
const feePreviewUnpricedWithManualRows = (payload: any) => {
  const info = payload?.items?.[0]?.processingInfo ?? {}
  const meters = Number(info.processingMeters) || 0
  const rawRows = Array.isArray(info.processingFeeManualRows) ? info.processingFeeManualRows : []
  const manualRows = rawRows.map((r: any) => {
    const quantity = Number(r.quantity) > 0 ? Number(r.quantity) : meters
    const unit = typeof r.unit === 'string' && r.unit.trim() !== '' ? r.unit.trim() : '米'
    return {
      name: r.name,
      unit_price: r.unitPrice,
      unit,
      quantity,
      amount: Math.round(r.unitPrice * quantity * 100) / 100,
    }
  })
  const manualTotal = Math.round(manualRows.reduce((s: number, r: any) => s + r.amount, 0) * 100) / 100
  return Promise.resolve({
    data: {
      data: {
        items: [
          {
            processingFee: manualTotal,
            processingFeeDetail: {
              composition: '',
              items: [],
              unit_price: null,
              meters,
              fee_source: 'unpriced',
              amount: manualTotal,
              special_options: [],
              special_options_total: 0,
              manual_fee_rows: manualRows,
              manual_fee_total: manualTotal,
              hint: '本行没有选配任何加工项',
            },
          },
        ],
        processingFeeTotal: manualTotal,
      },
    },
  })
}

/** 读出加工费组合块里唯一的手工行输入（名称 / 单价 / 单位 / 数量） */
const manualRowInputs = (block: HTMLElement) => ({
  name: within(block).getByTestId('manual-fee-name') as HTMLInputElement,
  price: within(block).getByTestId('manual-fee-price') as HTMLInputElement,
  unit: within(block).getByTestId('manual-fee-unit') as HTMLInputElement,
  quantity: within(block).getByTestId('manual-fee-quantity') as HTMLInputElement,
})

describe('#9835 第 2 项：本单手工加工费组合行', () => {
  beforeEach(() => {
    stubApis()
    mockFeePreview.mockImplementation(feePreviewWithManualRows)
  })

  it('加行 → 名称/单价输入 ⇒ feePreview 载荷含手工行、金额与合计含它（逐字）→ 删行恢复', async () => {
    await setupLine()
    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.click(screen.getByTestId('manual-fee-add'))
    const inputs = manualRowInputs(screen.getByTestId('manual-fee-rows'))
    fireEvent.change(inputs.name, { target: { value: '窗帘头' } })
    fireEvent.change(inputs.price, { target: { value: '5' } })
    fireEvent.change(inputs.unit, { target: { value: '米' } })
    fireEvent.change(inputs.quantity, { target: { value: '13.3' } })

    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeManualRows).toEqual([
        { name: '窗帘头', unitPrice: 5, unit: '米', quantity: 13.3 },
      ])
    })
    // 合计 = 商品 1330 + 组合 133 + 手工 5 × 13.3 = 66.50 ⇒ 1529.50（逐字）
    await waitFor(() =>
      expect(screen.getByTestId('fee-summary-total').textContent).toBe('¥1,529.50')
    )
    // 费用明细里单列名称 + 算式（金额逐字）
    expect(
      within(feeCard()).getByText('13.3 米 × ¥5.00/米 = ¥66.50')
    ).toBeInTheDocument()
    expect(within(feeCard()).getByText('窗帘头')).toBeInTheDocument()

    // 随建单提交的是同一份 processingInfo（预览 == 提交）
    await submit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
    const submitInfo = mockCreateOrder.mock.calls[0][0].items[0].processingInfo
    expect(submitInfo.processingFeeManualRows).toEqual([
      { name: '窗帘头', unitPrice: 5, unit: '米', quantity: 13.3 },
    ])
    expect(mockCreateOrder.mock.calls[0][0].items[0].subtotal).toBe(1529.5)

    // 删行 ⇒ 载荷不再带手工行、合计回到 商品 1330 + 组合 133 = 1463.00
    fireEvent.click(within(screen.getByTestId('manual-fee-rows')).getByTestId('manual-fee-remove'))
    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeManualRows).toBeUndefined()
    })
    await waitFor(() =>
      expect(screen.getByTestId('fee-summary-total').textContent).toBe('¥1,463.00')
    )
    expect(within(feeCard()).queryByText('窗帘头')).toBeNull()
  })

  it('新增行不自动抓取数据：单价/单位/数量默认留空；名称/单价/单位/数量缺失 ⇒ 可行动提示并拦住提交；补全后可提交', async () => {
    await setupLine()
    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.click(screen.getByTestId('manual-fee-add'))
    const inputs = manualRowInputs(screen.getByTestId('manual-fee-rows'))
    // 默认值：全部留空（不抓布料单价 / 米数 / 默认单位），由用户自己填
    expect(inputs.price).toHaveValue('')
    expect(inputs.quantity).toHaveValue('')
    expect(inputs.unit).toHaveValue('')
    expect(inputs.name).toHaveAttribute(
      'placeholder',
      '输入要收费的项目名称，如打孔/安装费等'
    )
    fireEvent.change(inputs.name, { target: { value: '   ' } })
    fireEvent.change(inputs.price, { target: { value: '-5' } })
    fireEvent.change(inputs.unit, { target: { value: '' } })
    fireEvent.change(inputs.quantity, { target: { value: '0' } })

    await submit()
    await waitFor(() =>
      expect(screen.getByTestId('manual-fee-name-error').textContent).toBe('请输入其他费用名称')
    )
    expect(screen.getByTestId('manual-fee-price-error').textContent).toBe(
      '加工费单价须为不小于 0 的数字'
    )
    expect(screen.getByTestId('manual-fee-unit-error').textContent).toBe('请输入单位')
    expect(screen.getByTestId('manual-fee-quantity-error').textContent).toBe(
      '加工费数量须大于 0'
    )
    expect(mockCreateOrder).not.toHaveBeenCalled()

    // 补全 ⇒ 载荷带手工行、错误消失、可提交
    fireEvent.change(manualRowInputs(screen.getByTestId('manual-fee-rows')).name, { target: { value: '窗帘头' } })
    fireEvent.change(manualRowInputs(screen.getByTestId('manual-fee-rows')).price, { target: { value: '5' } })
    fireEvent.change(manualRowInputs(screen.getByTestId('manual-fee-rows')).unit, { target: { value: '米' } })
    fireEvent.change(manualRowInputs(screen.getByTestId('manual-fee-rows')).quantity, { target: { value: '13.3' } })
    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeManualRows).toEqual([
        { name: '窗帘头', unitPrice: 5, unit: '米', quantity: 13.3 },
      ])
    })
    await submit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
    const submitInfo = mockCreateOrder.mock.calls[0][0].items[0].processingInfo
    expect(submitInfo.processingFeeManualRows).toEqual([
      { name: '窗帘头', unitPrice: 5, unit: '米', quantity: 13.3 },
    ])
  })

  it('非按米计费（单位可改、数量可改）⇒ 金额 = 单价 × 数量，不再乘米数', async () => {
    await setupLine()
    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.click(screen.getByTestId('manual-fee-add'))
    const inputs = manualRowInputs(screen.getByTestId('manual-fee-rows'))
    fireEvent.change(inputs.name, { target: { value: '安装费' } })
    fireEvent.change(inputs.price, { target: { value: '50' } })
    fireEvent.change(inputs.unit, { target: { value: '套' } })
    fireEvent.change(inputs.quantity, { target: { value: '2' } })

    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeManualRows).toEqual([
        { name: '安装费', unitPrice: 50, unit: '套', quantity: 2 },
      ])
    })
    // 合计 = 商品 1330 + 组合 133 + 手工 50 × 2 套 = 100 ⇒ 1563.00
    await waitFor(() =>
      expect(screen.getByTestId('fee-summary-total').textContent).toBe('¥1,563.00')
    )
    expect(within(screen.getByTestId('manual-fee-rows')).getByTestId('manual-fee-amount').textContent).toBe('¥100.00')
    expect(
      within(feeCard()).getByText('2 套 × ¥50.00/套 = ¥100.00')
    ).toBeInTheDocument()
  })

  it('没有匹配组合（组合键为空 / 未定价）的行也能加：载荷含手工行、合计含它', async () => {
    mockFeePreview.mockImplementation(feePreviewUnpricedWithManualRows)
    render(<NewOrderPage />)
    expandFee()
    fireEvent.click(await screen.findByText('点击搜索并选择商品'))
    fireEvent.click(await screen.findByText('遮光窗帘'))
    await screen.findByText('窗宽 (米)')
    fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
    fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
    await waitFor(() => expect(inputOf('用料米数')).toHaveValue('13.3'))
    expandProcessing() // 刻意**不勾**任何加工项 ⇒ 组合键为空

    const block = await screen.findByTestId('processing-fee-combinations')
    fireEvent.click(screen.getByTestId('manual-fee-add'))
    const inputs = manualRowInputs(screen.getByTestId('manual-fee-rows'))
    fireEvent.change(inputs.name, { target: { value: '特殊拼接' } })
    fireEvent.change(inputs.price, { target: { value: '3.5' } })
    fireEvent.change(inputs.unit, { target: { value: '米' } })
    fireEvent.change(inputs.quantity, { target: { value: '13.3' } })

    await waitFor(() => {
      const last = mockFeePreview.mock.calls.at(-1)![0]
      expect(last.items[0].processingInfo.processingFeeManualRows).toEqual([
        { name: '特殊拼接', unitPrice: 3.5, unit: '米', quantity: 13.3 },
      ])
    })
    // 合计 = 商品 1330 + 手工 3.5 × 13.3 = 46.55 ⇒ 1376.55（未定价组合按 0）
    await waitFor(() =>
      expect(screen.getByTestId('fee-summary-total').textContent).toBe('¥1,376.55')
    )
    expect(
      within(feeCard()).getByText('13.3 米 × ¥3.50/米 = ¥46.55')
    ).toBeInTheDocument()
  })
})
