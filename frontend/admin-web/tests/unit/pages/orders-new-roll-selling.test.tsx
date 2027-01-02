// case_ids: OR-046, OR-091
// @vitest-environment jsdom
/**
 * 下单页**布料售卖方式**（整卷 / 散剪）选择与录入联动（issue #11055）。
 *
 * 用户 2027-01-02 原话：「创建布料单时，丢失了整卷和散剪的选择，不知道什么时候做没了，
 * 你找回来吧，是需要的」+「这里的展示也不对吧，这里是不是要根据整卷和散剪方式做联动？」
 *
 * 口径：
 * - 布料行有「售卖方式」单选（选项来自商品 `sellingMethods`，默认散剪；只支持整卷的商品默认整卷）；
 * - **散剪**：只显示 数量（米）+ 单价；payload 发 `sellingMethod=bulk_cut`，不带卷数字段；
 * - **整卷**：显示 卷数 + 每卷米数 + 数量（= 卷数 × 每卷米数，自动计算、只读）+ 单价；
 *   payload 发 `sellingMethod=full_roll` + `rollCount` + `rollLengthM` + 计算后的 `quantity`；
 * - 整卷缺卷数 / 每卷米数、卷数非整数 / ≤ 0 ⇒ 阻止提交并给出可行动文案。
 *
 * 红证：删掉「售卖方式」单选 ⇒ 判据 1/2 红；不按方式隐藏卷数字段 ⇒ 判据 1 红；
 * 整卷不自动算数量 / 可编辑 ⇒ 判据 3/4 红；payload 不带 sellingMethod ⇒ 判据 2/3 红；
 * 删掉整卷必填校验 ⇒ 判据 5 红。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockCreateOrder = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockGetCustomers = vi.fn()
const mockCraftCalcPreview = vi.fn()
const mockFeePreview = vi.fn()
const mockDoorWidthPlan = vi.fn()
const mockBatchBatches = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: { createOrder: (...a: unknown[]) => mockCreateOrder(...a) },
  batchStockApi: { batches: (...a: unknown[]) => mockBatchBatches(...a) },
  productApi: {
    getProducts: (...a: unknown[]) => mockGetProducts(...a),
    getProduct: (...a: unknown[]) => mockGetProduct(...a),
  },
  processingItemApi: { getProcessingItems: (...a: unknown[]) => mockGetProcessingItems(...a) },
  customerApi: { getCustomers: (...a: unknown[]) => mockGetCustomers(...a) },
  craftCalcApi: { preview: (...a: unknown[]) => mockCraftCalcPreview(...a) },
  autoFeaturesApi: {
    preview: () =>
      Promise.resolve({
        data: { data: { auto_features: [], door_width: null, fullness_used: 2.0, notice: 'missing-door-width' } },
      }),
  },
  feePreviewApi: { preview: (...a: unknown[]) => mockFeePreview(...a) },
  doorWidthPlanApi: { preview: (...a: unknown[]) => mockDoorWidthPlan(...a) },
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

/** 商品卷长（`products.roll_length_m`）—— 下单页的**默认带出值** */
const PRODUCT_ROLL_LENGTH = 58.5

const stubApis = (
  sellingMethods: string[] = ['bulk_cut', 'full_roll'],
  detailPatch: Record<string, unknown> = {}
) => {
  vi.clearAllMocks()
  mockBatchBatches.mockResolvedValue({ data: { data: [] } })
  mockGetProducts.mockResolvedValue({
    data: { data: { items: [{ id: 'p1', name: '遮光窗帘', price: 100 }], total: 1 } },
  })
  mockGetProduct.mockResolvedValue({
    data: {
      data: {
        id: 'p1',
        name: '遮光窗帘',
        skus: [],
        price: 100,
        rollLengthM: PRODUCT_ROLL_LENGTH,
        sellingMethods,
        ...detailPatch,
      },
    },
  })
  mockGetProcessingItems.mockResolvedValue({ data: { data: { items: [] } } })
  mockGetCustomers.mockResolvedValue({ data: { data: { items: [] } } })
  mockCraftCalcPreview.mockResolvedValue({ data: { data: null } })
  mockDoorWidthPlan.mockResolvedValue({ data: { data: null } })
  mockFeePreview.mockResolvedValue({
    data: { data: { items: [{ processingFee: 0, processingFeeDetail: null }], processingFeeTotal: 0 } },
  })
}

/** 选商品 → 切「布料」售卖形态 ⇒ 出现售卖方式单选（默认散剪） */
async function setupFabricLine() {
  render(<NewOrderPage />)
  fireEvent.click(await screen.findByText('点击搜索并选择商品'))
  fireEvent.click(await screen.findByText('遮光窗帘'))
  fireEvent.click(await screen.findByRole('radio', { name: '布料' }))
  await screen.findByRole('radiogroup', { name: '售卖方式' })
}

const inputByLabel = (label: string) => screen.getByLabelText(label) as HTMLInputElement

const selectSellingMethod = (name: '散剪' | '整卷') =>
  fireEvent.click(screen.getByRole('radio', { name }))

const fillCustomer = () => {
  fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), { target: { value: '张三' } })
  fireEvent.change(screen.getByPlaceholderText('请输入 11 位手机号'), { target: { value: '13800138000' } })
  fireEvent.change(screen.getByPlaceholderText('请输入详细收货地址'), { target: { value: '杭州市' } })
  fireEvent.change(screen.getByTestId('order-logistics-type'), { target: { value: '顺丰速运' } })
}

const submit = async () => {
  fillCustomer()
  await waitFor(() => expect(screen.queryByText(/加工费计价中/)).toBeNull())
  fireEvent.click(screen.getByText('提交订单'))
}

const submittedItem = async (): Promise<Record<string, unknown>> => {
  await submit()
  await waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())
  return mockCreateOrder.mock.calls[0][0].items[0]
}

describe('下单页布料售卖方式选择与联动（#11055）', () => {
  beforeEach(() => stubApis())

  it('判据 1：布料行有「售卖方式」散剪 / 整卷；默认散剪只显示 数量 + 单价（不显示卷数 / 每卷米数）', async () => {
    await setupFabricLine()
    expect(screen.getByRole('radio', { name: '散剪' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '整卷' })).not.toBeChecked()
    expect(screen.getByLabelText('数量')).toBeInTheDocument()
    expect(screen.getByLabelText('单价 (¥/米)')).toBeInTheDocument()
    expect(screen.queryByLabelText('卷数')).toBeNull()
    expect(screen.queryByLabelText('每卷米数')).toBeNull()
  })

  it('判据 2：散剪提交 ⇒ payload 带 sellingMethod=bulk_cut，且不带卷数字段', async () => {
    await setupFabricLine()
    fireEvent.change(inputByLabel('数量'), { target: { value: '100' } })
    fireEvent.change(inputByLabel('单价 (¥/米)'), { target: { value: '100' } })

    const item = await submittedItem()

    expect(item.sellingMethod).toBe('bulk_cut')
    expect(item.quantity).toBe(100)
    expect('rollCount' in item).toBe(false)
    expect('rollLengthM' in item).toBe(false)
  })

  it('判据 3：切到整卷 ⇒ 显示卷数 / 每卷米数；每卷米数默认带出商品卷长；数量 = 卷数 × 每卷米数（只读）', async () => {
    await setupFabricLine()
    selectSellingMethod('整卷')

    expect(await screen.findByLabelText('卷数')).toBeInTheDocument()
    expect(inputByLabel('每卷米数')).toHaveValue(String(PRODUCT_ROLL_LENGTH))
    expect(inputByLabel('数量')).toHaveAttribute('readonly')

    fireEvent.change(inputByLabel('卷数'), { target: { value: '2' } })
    await waitFor(() => expect(inputByLabel('数量')).toHaveValue('117'))

    fireEvent.change(inputByLabel('每卷米数'), { target: { value: '50' } })
    await waitFor(() => expect(inputByLabel('数量')).toHaveValue('100'))
  })

  it('判据 4：整卷提交 ⇒ payload 带 sellingMethod=full_roll + rollCount + rollLengthM + 计算后的 quantity', async () => {
    await setupFabricLine()
    selectSellingMethod('整卷')
    fireEvent.change(await screen.findByLabelText('卷数'), { target: { value: '2' } })
    fireEvent.change(inputByLabel('单价 (¥/米)'), { target: { value: '100' } })

    const item = await submittedItem()

    expect(item.sellingMethod).toBe('full_roll')
    expect(item.rollCount).toBe(2)
    expect(item.rollLengthM).toBe(PRODUCT_ROLL_LENGTH)
    expect(item.quantity).toBe(117)
  })

  it('判据 6：商品卷长为空但库存批次有卷长 ⇒ 整卷自动带出每卷米数并联动数量（#11080）', async () => {
    stubApis(undefined, {
      rollLengthM: null,
      skus: [
        {
          id: 'sku1',
          colorId: 'c1',
          colorName: '米白',
          doorWidth: '2.8',
          price: 30.8,
          stock: 51,
          skuCode: 'EVAL-001',
        },
      ],
    })
    mockBatchBatches.mockResolvedValue({ data: { data: [{ batchId: 1, rollLengthM: 70 }] } })
    await setupFabricLine()

    fireEvent.click(await screen.findByRole('button', { name: '米白' }))
    const skuSelect = await screen.findByTestId('sku-select') as HTMLSelectElement
    fireEvent.change(skuSelect, { target: { value: 'sku1' } })
    selectSellingMethod('整卷')

    await waitFor(() => expect(inputByLabel('每卷米数')).toHaveValue('70'))
    fireEvent.change(inputByLabel('卷数'), { target: { value: '2' } })
    await waitFor(() => expect(inputByLabel('数量')).toHaveValue('140'))
    expect(mockBatchBatches).toHaveBeenCalledWith({
      productId: 'p1',
      skuId: 'sku1',
      onlyAvailable: true,
    })
  })

  it('判据 4b：整卷 → 切回散剪 ⇒ 卷数 / 每卷米数隐藏，payload 不带卷数字段', async () => {
    await setupFabricLine()
    selectSellingMethod('整卷')
    fireEvent.change(await screen.findByLabelText('卷数'), { target: { value: '2' } })
    expect(inputByLabel('数量')).toHaveValue('117')
    selectSellingMethod('散剪')

    expect(screen.queryByLabelText('卷数')).toBeNull()
    expect(screen.queryByLabelText('每卷米数')).toBeNull()
    fireEvent.change(inputByLabel('单价 (¥/米)'), { target: { value: '100' } })
    fireEvent.change(inputByLabel('数量'), { target: { value: '90' } })

    const item = await submittedItem()

    expect(item.sellingMethod).toBe('bulk_cut')
    expect(item.quantity).toBe(90)
    expect('rollCount' in item).toBe(false)
    expect('rollLengthM' in item).toBe(false)
  })

  it('判据 5：整卷未填卷数 ⇒ 阻止提交并提示', async () => {
    await setupFabricLine()
    selectSellingMethod('整卷')
    fireEvent.change(await screen.findByLabelText('单价 (¥/米)'), { target: { value: '100' } })

    await submit()

    expect(await screen.findByTestId('roll-count-error')).toHaveTextContent(/卷数/)
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('判据 5b：整卷卷数非整数（2.5）/ 0 ⇒ 阻止提交（不静默取整）', async () => {
    await setupFabricLine()
    selectSellingMethod('整卷')
    fireEvent.change(await screen.findByLabelText('卷数'), { target: { value: '2.5' } })
    fireEvent.change(inputByLabel('单价 (¥/米)'), { target: { value: '100' } })

    await submit()

    expect(await screen.findByTestId('roll-count-error')).toHaveTextContent(/卷数必须是整数/)
    expect(mockCreateOrder).not.toHaveBeenCalled()

    fireEvent.change(inputByLabel('卷数'), { target: { value: '0' } })
    await submit()
    expect(await screen.findByTestId('roll-count-error')).toHaveTextContent(/卷数必须大于 0/)
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('判据 5c：整卷每卷米数 ≤ 0 ⇒ 阻止提交', async () => {
    await setupFabricLine()
    selectSellingMethod('整卷')
    fireEvent.change(await screen.findByLabelText('卷数'), { target: { value: '2' } })
    fireEvent.change(inputByLabel('每卷米数'), { target: { value: '0' } })
    fireEvent.change(inputByLabel('单价 (¥/米)'), { target: { value: '100' } })

    await submit()

    expect(await screen.findByTestId('roll-length-error')).toHaveTextContent(/每卷米数必须大于 0/)
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('判据 6：商品只支持整卷 ⇒ 不出现散剪选项，默认选中整卷', async () => {
    stubApis(['full_roll'])
    await setupFabricLine()
    expect(screen.getByRole('radio', { name: '整卷' })).toBeChecked()
    expect(screen.queryByRole('radio', { name: '散剪' })).toBeNull()
    expect(screen.getByLabelText('卷数')).toBeInTheDocument()
  })

  it('判据 6b：商品只支持散剪 ⇒ 不出现整卷选项，默认选中散剪', async () => {
    stubApis(['bulk_cut'])
    await setupFabricLine()
    expect(screen.getByRole('radio', { name: '散剪' })).toBeChecked()
    expect(screen.queryByRole('radio', { name: '整卷' })).toBeNull()
    expect(screen.queryByLabelText('卷数')).toBeNull()
  })
})
