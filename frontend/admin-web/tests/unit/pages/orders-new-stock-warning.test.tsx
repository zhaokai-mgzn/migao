// case_ids: OR-081
// @vitest-environment jsdom
/**
 * 下单页库存不足提醒接线（issue #10422）。
 *
 * 判据：
 * ① 页面把**即将提交的明细**送给 `POST /api/admin/orders/stock-preview`，并按返回的逐行读数
 *    在下单界面（吸底条）显示库存不足提醒（不等订单创建后才发现）；
 * ② 有不足提醒时点「提交订单」⇒ 先弹确认（而不是直接建单）；「返回修改」不建单；
 * ③ 确认「仍然提交订单」⇒ 才真正调用 createOrder（提醒不是静默拦截，也不丢原流程）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const mockCreateOrder = vi.fn()
const mockStockPreview = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockGetCustomers = vi.fn()
const mockCraftCalcPreview = vi.fn()
const mockFeePreview = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: {
    createOrder: (...a: unknown[]) => mockCreateOrder(...a),
    stockPreview: (...a: unknown[]) => mockStockPreview(...a),
  },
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
        data: {
          data: { auto_features: [], door_width: null, fullness_used: 2.0, notice: 'missing-door-width' },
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

const stockShortage = (message = '商品「遮光窗帘」需要 13.3 米，当前可用批次最大余量仅 5 米 —— 下单后无法分配布料批次，请先补货或调整数量') => ({
  data: {
    data: {
      items: [
        {
          index: 0,
          productName: '遮光窗帘',
          needsBatch: true,
          requiredMeters: 13.3,
          maxBatchRemaining: 5,
          batchSufficient: false,
          message,
        },
      ],
    },
  },
})

const expandProcessing = () => {
  const btn = screen.getAllByRole('button', { name: /^\d+\s*加工项/ })[0]
  if (btn.getAttribute('aria-expanded') === 'false') fireEvent.click(btn)
}

const inputOf = (label: string, idx = 0) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('div')!.querySelector('input') as HTMLInputElement)[idx]

async function setupLine() {
  render(<NewOrderPage />)
  fireEvent.click(await screen.findByText('点击搜索并选择商品'))
  fireEvent.click(await screen.findByText('遮光窗帘'))
  await screen.findByText('窗宽 (米)')
  fireEvent.change(inputOf('窗宽 (米)'), { target: { value: '6.6' } })
  fireEvent.change(inputOf('窗高 (米)'), { target: { value: '2.6' } })
  await waitFor(() => expect(inputOf('用料米数')).toHaveValue('13.3'))
  expandProcessing()
  fireEvent.click(screen.getByRole('checkbox'))
}

const fillCustomerAndSubmit = async () => {
  fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), { target: { value: '张三' } })
  fireEvent.change(screen.getByPlaceholderText('请输入 11 位手机号'), { target: { value: '13800138000' } })
  fireEvent.change(screen.getByPlaceholderText('请输入详细收货地址'), { target: { value: '杭州市' } })
  const lt = screen.getByTestId('order-logistics-type') as HTMLSelectElement
  if (!lt.value) fireEvent.change(lt, { target: { value: 'express' } })
  const lc = screen.getByTestId('order-logistics-company') as HTMLInputElement
  if (!lc.value) fireEvent.change(lc, { target: { value: '顺丰' } })
  await waitFor(() => expect(screen.queryByText(/加工费计价中/)).toBeNull())
  await waitFor(() => expect(screen.queryByText(/库存检查中/)).toBeNull())
  fireEvent.click(screen.getByText('提交订单'))
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetProducts.mockResolvedValue({
    data: { data: { items: [{ id: 'p1', name: '遮光窗帘', price: 100 }], total: 1 } },
  })
  mockGetProduct.mockResolvedValue({
    data: { data: { id: 'p1', name: '遮光窗帘', skus: [], price: 100 } },
  })
  mockGetProcessingItems.mockResolvedValue({
    data: { data: { items: [{ id: 'pi1', name: '韩式褶', unit: '米' }] } },
  })
  mockCraftCalcPreview.mockResolvedValue(CALC_OK)
  mockFeePreview.mockResolvedValue(feeMatched())
  mockStockPreview.mockResolvedValue(stockShortage())
  mockCreateOrder.mockResolvedValue({ data: { data: { id: 'o-1' } } })
})

describe('下单页库存不足提醒（issue #10422）', () => {
  it('① 页面把即将提交的明细送库存预览，并在吸底条显示逐行提醒', async () => {
    await setupLine()

    const warning = await screen.findByTestId('order-stock-warning')
    expect(within(warning).getByText(/需要 13.3 米/)).toBeInTheDocument()
    expect(within(warning).getByText(/无法分配布料批次/)).toBeInTheDocument()

    await waitFor(() => {
      const payload = mockStockPreview.mock.calls.at(-1)![0]
      expect(payload.items[0].quantity).toBeCloseTo(13.3, 5)
    })
    const payload = mockStockPreview.mock.calls.at(-1)![0]
    expect(payload.items[0]).toMatchObject({ productId: 'p1', productName: '遮光窗帘' })
    expect(payload.items[0].processingInfo).toBeTruthy()
  })

  it('② ③ 有提醒时提交先确认：「返回修改」不建单，「仍然提交订单」才建单', async () => {
    await setupLine()
    await screen.findByTestId('order-stock-warning')
    await fillCustomerAndSubmit()

    const modal = await screen.findByTestId('order-stock-confirm-warning')
    expect(within(modal).getByText(/需要 13.3 米/)).toBeInTheDocument()
    expect(mockCreateOrder).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('返回修改'))
    await waitFor(() => expect(screen.queryByTestId('order-stock-confirm-warning')).toBeNull())
    expect(mockCreateOrder).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('提交订单'))
    await screen.findByTestId('order-stock-confirm-warning')
    fireEvent.click(screen.getByText('仍然提交订单'))
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalledTimes(1))
  })

  it('库存充足（batchSufficient=true）⇒ 无提醒、无确认弹窗，提交直接建单', async () => {
    mockStockPreview.mockResolvedValue({
      data: {
        data: {
          items: [
            {
              index: 0,
              productName: '遮光窗帘',
              needsBatch: true,
              batchSufficient: true,
              message: null,
            },
          ],
        },
      },
    })
    await setupLine()
    await waitFor(() => expect(mockStockPreview).toHaveBeenCalled())
    expect(screen.queryByTestId('order-stock-warning')).toBeNull()

    await fillCustomerAndSubmit()
    await waitFor(() => expect(mockCreateOrder).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('order-stock-confirm-warning')).toBeNull()
  })
})
