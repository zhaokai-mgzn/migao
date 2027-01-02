// case_ids: OR-080, OR-082, OR-089
/**
 * 修改订单复用创建订单界面（issue #10387）—— 页面级判据：
 * 同样是 `orders/new/page.tsx`，传 `initialOrder` 即进入编辑模式：
 * 订单级字段 / 明细回填、保存调用 updateOrderContent（不送 subtotal）、成功后回订单详情。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

const mockPush = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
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

const mockCreateOrder = vi.fn()
const mockUpdateOrderContent = vi.fn()
const mockGetProduct = vi.fn()
const mockGetProcessingItems = vi.fn()
const mockFeePreview = vi.fn()
const mockAutoFeaturesPreview = vi.fn()
const mockGetCraftCalcConfig = vi.fn()
const mockPoDetail = vi.fn()
const mockStopProduction = vi.fn()
const mockGetOrderOperations = vi.fn()
const mockCraftCalcPreview = vi.fn()

vi.mock('@/lib/api', () => ({
  orderApi: {
    createOrder: (...a: unknown[]) => mockCreateOrder(...a),
    updateOrderContent: (...a: unknown[]) => mockUpdateOrderContent(...a),
  },
  processingOrderApi: {
    detail: (...a: unknown[]) => mockPoDetail(...a),
  },
  productApi: {
    getProducts: () => Promise.resolve({ data: { data: { items: [], total: 0 } } }),
    getProduct: (...a: unknown[]) => mockGetProduct(...a),
  },
  processingItemApi: { getProcessingItems: (...a: unknown[]) => mockGetProcessingItems(...a) },
  customerApi: { getCustomers: () => Promise.resolve({ data: { data: { items: [], total: 0 } } }) },
  craftCalcApi: { preview: (...a: unknown[]) => mockCraftCalcPreview(...a) },
  autoFeaturesApi: { preview: (...a: unknown[]) => mockAutoFeaturesPreview(...a) },
  doorWidthPlanApi: { preview: () => Promise.resolve({ data: { data: null } }) },
  feePreviewApi: { preview: (...a: unknown[]) => mockFeePreview(...a) },
  productionApi: {
    getCraftCalcConfig: (...a: unknown[]) => mockGetCraftCalcConfig(...a),
    getOrderOperations: (...a: unknown[]) => mockGetOrderOperations(...a),
  },
}))

vi.mock('@/lib/order-stop-production', () => ({
  stopProduction: (...a: unknown[]) => mockStopProduction(...a),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import NewOrderPage from '@/app/(dashboard)/orders/new/page'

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
        tiers: { standard: { fullness: 2.0, label: '标准档（2.0倍）' } },
        default_formula: 'pleat',
        meters_rounding_step: 0.1,
      },
    },
  },
}

/** 一张已确认的卖布单（布料行不要求宽高，聚焦「复用建单界面 + 改单提交」这一条链） */
const INITIAL_ORDER = {
  id: 'order-1',
  orderNo: 'ORD-1',
  status: 'confirmed',
  customerName: '张三',
  customerPhone: '13800138000',
  customerAddress: '杭州市西湖区',
  installCommunity: '春江花园 3栋',
  totalAmount: 150,
  discountAmount: 0,
  actualAmount: 150,
  logisticsType: 'express',
  logisticsCompany: '顺丰',
  requiredDeliveryDate: '',
  isUrgent: false,
  isOutsourced: false,
  remark: '原备注',
  items: [
    {
      id: 'item-1',
      productId: 'p1',
      productName: '遮光布',
      quantity: 3,
      unitPrice: 50,
      subtotal: 150,
      sellingMethod: 'bulk_cut',
      processingInfo: { saleForm: '布料', sellingMethod: 'bulk_cut' },
    },
  ],
}

describe('修改订单复用创建订单界面（issue #10387）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetProduct.mockResolvedValue({
      data: { data: { id: 'p1', name: '遮光布', price: 50, skus: [] } },
    })
    mockGetProcessingItems.mockResolvedValue({ data: { data: { items: [] } } })
    mockGetCraftCalcConfig.mockResolvedValue(CALC_CONFIG_OK)
    mockGetOrderOperations.mockResolvedValue({ data: { data: { positions: [] } } })
    mockStopProduction.mockResolvedValue({
      data: { data: { new_processing_order_no: 'JG-20261001-0002', unmatched_operations: [] } },
    })
    mockAutoFeaturesPreview.mockResolvedValue({
      data: { data: { auto_features: [], door_width: null, fullness_used: 2.0, notice: 'missing-door-width' } },
    })
    mockFeePreview.mockResolvedValue({
      data: {
        data: {
          items: [{ processingFee: 0, processingFeeDetail: { fee_source: 'unpriced', composition: '' } }],
          processingFeeTotal: 0,
        },
      },
    })
    mockUpdateOrderContent.mockResolvedValue({ data: { data: { id: 'order-1' } } })
    mockPoDetail.mockResolvedValue({ data: { data: null } })
    mockCraftCalcPreview.mockResolvedValue({ data: { data: null } })
  })

  it('进入编辑模式：标题为「修改订单」、字段回填、保存走 updateOrderContent 且明细不带 subtotal', async () => {
    render(<NewOrderPage initialOrder={INITIAL_ORDER as any} />)

    await screen.findByText('修改订单')
    await waitFor(() => expect(mockGetProduct).toHaveBeenCalledWith('p1'))
    // 订单级字段回填
    expect(screen.getByPlaceholderText('请输入收货人姓名')).toHaveValue('张三')
    expect(screen.getByPlaceholderText('请输入 11 位手机号')).toHaveValue('13800138000')
    expect(screen.getByPlaceholderText('请输入详细收货地址')).toHaveValue('杭州市西湖区')
    // 编辑模式不挂图片识别入口（改的是既有单）
    expect(screen.queryByText('拍照 / 上传图片')).not.toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('请输入收货人姓名'), {
      target: { value: '李四' },
    })
    // 等加工费试算落地（提交闸门要求预览就绪）
    await waitFor(() => expect(mockFeePreview).toHaveBeenCalled(), { timeout: 3000 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    fireEvent.click(screen.getByText('保存修改'))
    await waitFor(() => expect(mockUpdateOrderContent).toHaveBeenCalledTimes(1))

    const [orderId, payload] = mockUpdateOrderContent.mock.calls[0]
    expect(orderId).toBe('order-1')
    expect(payload.customerName).toBe('李四')
    expect(payload.discountAmount).toBe(0)
    expect(payload.actualAmount).toBe(150)
    expect(payload.remark).toBe('原备注')
    expect(payload.installCommunity).toBe('春江花园 3栋')
    expect(payload.logisticsType).toBe('express')
    expect(payload.logisticsCompany).toBe('顺丰')
    expect(payload.items[0]).toMatchObject({
      productId: 'p1',
      productName: '遮光布',
      quantity: 3,
      unitPrice: 50,
      sellingMethod: 'bulk_cut',
      processingInfo: expect.objectContaining({ saleForm: '布料' }),
    })
    // 金额由服务端重算：改单请求里的明细不带 subtotal
    expect(payload.items[0]).not.toHaveProperty('subtotal')
    expect(payload.items[0].id).toBe('item-1')
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/orders/order-1'))
  })

  it('改单保存后有活跃加工单 ⇒ 先让操作员确认是否截停生产流程；不截停时旧码/旧单保持有效（issue #10418）', async () => {
    mockPoDetail.mockResolvedValue({
      data: { data: { id: 'po-1', processingOrderNo: 'JG-20261001-0001', status: 'generated' } },
    })
    render(<NewOrderPage initialOrder={INITIAL_ORDER as any} />)
    await screen.findByText('修改订单')
    await waitFor(() => expect(mockGetProduct).toHaveBeenCalledWith('p1'))
    await waitFor(() => expect(mockFeePreview).toHaveBeenCalled(), { timeout: 3000 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    fireEvent.click(screen.getByText('保存修改'))
    await waitFor(() => expect(mockUpdateOrderContent).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('订单已修改，是否截停生产流程？')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('order-edit-keep-production'))
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/orders/order-1'))
    expect(mockStopProduction).not.toHaveBeenCalled()
  })

  it('操作员确认截停 ⇒ 调 stop-production 生成新加工单，旧二维码将被明确拦截（issue #10418）', async () => {
    mockPoDetail.mockResolvedValue({
      data: { data: { id: 'po-1', processingOrderNo: 'JG-20261001-0001', status: 'generated' } },
    })
    render(<NewOrderPage initialOrder={INITIAL_ORDER as any} />)
    await screen.findByText('修改订单')
    await waitFor(() => expect(mockGetProduct).toHaveBeenCalledWith('p1'))
    await waitFor(() => expect(mockFeePreview).toHaveBeenCalled(), { timeout: 3000 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    fireEvent.click(screen.getByText('保存修改'))
    await waitFor(() => expect(mockUpdateOrderContent).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('订单已修改，是否截停生产流程？')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('order-edit-stop-production'))
    await waitFor(() => expect(mockStopProduction).toHaveBeenCalledWith('order-1', []))
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/orders/order-1'))
  })

  it('截停弹层列出已报工工序；勾选后带 revokeOperationIds 提交（issue #10418）', async () => {
    mockPoDetail.mockResolvedValue({
      data: { data: { id: 'po-1', processingOrderNo: 'JG-20261001-0001', status: 'in_processing' } },
    })
    mockGetOrderOperations.mockResolvedValue({
      data: {
        data: {
          positions: [
            {
              position_name: '遮光布',
              operations: [
                {
                  id: 'op-cut',
                  operation: '精裁-布',
                  logical_name: '精裁',
                  position: '布帘',
                  qty: 11,
                  done_qty: 6,
                  workers: ['张三'],
                },
                {
                  id: 'op-pack',
                  operation: '打包-布',
                  logical_name: '打包',
                  position: '布帘',
                  qty: 1,
                  done_qty: 0,
                },
              ],
            },
          ],
        },
      },
    })
    render(<NewOrderPage initialOrder={INITIAL_ORDER as any} />)
    await screen.findByText('修改订单')
    await waitFor(() => expect(mockGetProduct).toHaveBeenCalledWith('p1'))
    await waitFor(() => expect(mockFeePreview).toHaveBeenCalled(), { timeout: 3000 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    fireEvent.click(screen.getByText('保存修改'))
    await waitFor(() => expect(mockUpdateOrderContent).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('order-edit-stop-op-op-cut')).toBeInTheDocument()
    expect(screen.queryByTestId('order-edit-stop-op-op-pack')).toBeNull()
    fireEvent.click(screen.getByTestId('order-edit-stop-op-op-cut'))
    fireEvent.click(screen.getByTestId('order-edit-stop-production'))
    await waitFor(() => expect(mockStopProduction).toHaveBeenCalledWith('order-1', ['op-cut']))
  })

  it('改单回填接高布带手改 0.6：calc 未到达时不得清掉覆盖值（issue #10518）', async () => {
    const JOIN_ORDER = {
      ...INITIAL_ORDER,
      items: [
        {
          id: 'item-join',
          productId: 'p1',
          productName: '遮光布',
          quantity: 4.6,
          unitPrice: 50,
          width: 1.5,
          height: 2.8,
          sellingMethod: 'bulk_cut',
          processingInfo: {
            saleForm: '成品帘',
            colorId: 'c1',
            colorName: '米白',
            skuId: 'sku-28',
            doorWidth: '2.8',
            curtainType: '布帘',
            componentRole: '主布',
            processingItems: [
              { id: 'pi-han', name: '韩褶', quantity: 4, unit: '米' },
              { id: 'pi-join', name: '接高布带', quantity: 2, unit: '片' },
            ],
            specialOptions: [],
            craft: '韩褶',
            cuttingMode: '定高买宽',
            openCount: 2,
            style: '单色',
            formula: 'pleat',
            craftTier: 'standard',
            processingMeters: 4,
            fabric_meters: 4.6,
            joinBand: {
              pieces: 2,
              strips: 1,
              doorWidth: 2.8,
              baseMeters: 4,
              extraMeters: 0.6,
              baseOverridden: true,
              autoExtraMeters: 0.3,
              extraOverridden: true,
            },
          },
        },
      ],
    }
    mockGetProduct.mockResolvedValue({
      data: {
        data: {
          id: 'p1',
          name: '遮光布',
          price: 50,
          skus: [
            {
              id: 'sku-28',
              productId: 'p1',
              colorId: 'c1',
              colorName: '米白',
              doorWidth: '2.8',
              price: 50,
              stock: 10,
              skuCode: 'A-28',
            },
          ],
        },
      },
    })
    mockGetProcessingItems.mockResolvedValue({
      data: {
        data: {
          items: [
            { id: 'pi-han', name: '韩褶', categoryId: 'pc1', categoryName: '工艺', unit: '米', status: 'active', craftHint: '韩褶' },
            { id: 'pi-join', name: '接高布带', categoryId: 'pc1', categoryName: '加工费', unit: '片', status: 'active', craftHint: null },
          ],
        },
      },
    })
    mockCraftCalcPreview.mockResolvedValue({
      data: {
        data: {
          fabric_meters: 3.6,
          plan: {
            cutting_mode: '定高买宽',
            door_width: 2.8,
            panels: null,
            splice_times: 0,
            splice_option: null,
            join_height_m: null,
            join_width_m: null,
            join_band_strips: 1,
            join_band_pieces: 2,
            join_band_extra_m: 0.3,
            join_band_base_m: 3.3,
            meters: 3.6,
            auto: true,
            reason: '',
          },
        },
      },
    })

    render(<NewOrderPage initialOrder={JOIN_ORDER as any} />)
    await screen.findByText('修改订单')
    await waitFor(() => expect(mockCraftCalcPreview).toHaveBeenCalled())
    const joinInput = await screen.findByTestId('extra-material-input-joinBand')
    await waitFor(() => expect(joinInput.querySelector('input')).toHaveValue('0.6'))
  })

  it('改单回填整卷售卖方式 + 卷数 / 每卷米数，保存原样提交（#11055）', async () => {
    mockGetProduct.mockResolvedValue({
      data: {
        data: {
          id: 'p1',
          name: '遮光布',
          price: 50,
          skus: [],
          sellingMethods: ['bulk_cut', 'full_roll'],
          rollLengthM: 50,
        },
      },
    })
    const ROLL_ORDER = {
      ...INITIAL_ORDER,
      items: [
        {
          ...INITIAL_ORDER.items[0],
          quantity: 100,
          sellingMethod: 'full_roll',
          rollCount: 2,
          rollLengthM: 50,
          processingInfo: { saleForm: '布料', sellingMethod: 'full_roll' },
        },
      ],
    }
    render(<NewOrderPage initialOrder={ROLL_ORDER as any} />)
    await screen.findByText('修改订单')
    await waitFor(() => expect(mockGetProduct).toHaveBeenCalledWith('p1'))

    await waitFor(() => expect(screen.getByRole('radio', { name: '整卷' })).toBeChecked())
    expect(screen.getByLabelText('卷数')).toHaveValue('2')
    expect(screen.getByLabelText('每卷米数')).toHaveValue('50')
    expect(screen.getByLabelText('数量')).toHaveValue('100')
    expect(screen.getByLabelText('数量')).toHaveAttribute('readonly')

    await waitFor(() => expect(mockFeePreview).toHaveBeenCalled(), { timeout: 3000 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    fireEvent.click(screen.getByText('保存修改'))
    await waitFor(() => expect(mockUpdateOrderContent).toHaveBeenCalledTimes(1))

    const [, payload] = mockUpdateOrderContent.mock.calls[0]
    expect(payload.items[0]).toMatchObject({
      sellingMethod: 'full_roll',
      rollCount: 2,
      rollLengthM: 50,
      quantity: 100,
    })
  })
})
