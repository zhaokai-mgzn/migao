// case_ids: OR-080, OR-089
/**
 * 修改订单回填（issue #10387）：订单落库真值 → 下单页行状态；
 * 以及编辑保存时处理 processing_info 的「表单键覆盖 / 未知键保留」合并口径。
 */
import { describe, it, expect } from 'vitest'
import { orderToEditLines, mergeProcessingInfoForEdit } from '@/lib/order-edit-prefill'
import type { Order, ProcessingItem } from '@/types'

const CATALOG: ProcessingItem[] = [
  { id: 'pi-han', name: '韩褶', categoryId: 'c', unit: '米', status: 'active', craftHint: '韩褶' },
]

const MAIN_ITEM = {
  id: 'item-main',
  productId: 'p1',
  productName: '定制窗帘',
  quantity: 2,
  unitPrice: 100,
  width: 2.5,
  height: 2.8,
  subtotal: 200,
  sellingMethod: 'bulk_cut',
  processingInfo: {
    saleForm: '成品帘',
    colorId: 'color-1',
    colorName: '米白',
    skuId: 'sku-1',
    skuCode: 'A-28',
    doorWidth: '2.8',
    curtainType: '布帘',
    componentRole: '主布',
    craftLineId: 'line-1',
    processingItems: [
      { id: 'pi-han', name: '韩褶', quantity: 2, unit: '米' },
      { id: 'pi-old', name: '旧工艺（已停用）', quantity: 1, unit: '米' },
      { name: '超高', quantity: 1 },
    ],
    specialOptions: ['对花'],
    craft: '韩褶',
    cuttingMode: '定高买宽',
    openCount: 2,
    style: '单色',
    formula: 'pleat',
    craftTier: 'standard',
    processingMeters: 2,
    pleat_count: 48,
    fabric_meters: 2.5,
    processingFeeOverride: 12,
    processingFeeManualRows: [{ name: '安装费', unitPrice: 10, unit: '项', quantity: 1 }],
    installRoom: '主卧',
    remark: '客户备注',
    processingFeeDetail: { stale: true },
    unknownExtension: 'keep-me',
  },
}

const EDGE_ITEM = {
  id: 'item-edge',
  productName: '配布边',
  quantity: 1.5,
  unitPrice: 8,
  subtotal: 12,
  processingInfo: { componentRole: '配布边', craftLineId: 'line-1' },
}

const ORDER = {
  id: 'order-1',
  orderNo: 'ORD-1',
  status: 'confirmed',
  customerName: '张三',
  customerPhone: '13800138000',
  totalAmount: 212,
  actualAmount: 212,
  items: [MAIN_ITEM, EDGE_ITEM],
} as unknown as Order

const PRODUCT = {
  id: 'p1',
  name: '定制窗帘',
  price: 100,
  skus: [
    { id: 'sku-1', productId: 'p1', colorId: 'color-1', colorName: '米白', doorWidth: '2.8', price: 100, skuCode: 'A-28' },
  ],
} as any

describe('orderToEditLines（issue #10387）', () => {
  it('订单行 → 表单行：颜色/规格/加工项/特殊选项/加工费改价/手工行/安装位置/备注全部回填，配布边合并回主布行', () => {
    const lines = orderToEditLines(ORDER, { p1: PRODUCT }, CATALOG)

    expect(lines).toHaveLength(1)
    const line = lines[0]
    expect(line.quantity).toBe(2)
    expect(line.unitPrice).toBe(100)
    expect(line.width).toBe(2.5)
    expect(line.height).toBe(2.8)
    expect(line.product?.id).toBe('p1')
    expect(line.selectedColorId).toBe('color-1')
    expect(line.selectedSku?.id).toBe('sku-1')
    expect(line.saleForm).toBe('成品帘')
    expect(line.curtainBody).toBe('布帘')
    expect(line.selectedProcessing['pi-han']).toEqual({ selected: true, qty: 2 })
    // 不在目录里的旧加工项不能静默丢掉
    expect(line.extraProcessingItems?.map((item) => item.id)).toEqual(['pi-old'])
    expect(line.selectedProcessing['pi-old']).toEqual({ selected: true, qty: 1 })
    expect(line.selectedProcessing['']).toBeUndefined()
    expect(line.craft.specialOptions).toEqual(['对花'])
    expect(line.craft.cuttingMode).toBe('定高买宽')
    expect(line.craft.openCount).toBe(2)
    expect(line.craft.formula).toBe('pleat')
    expect(line.craft.craftTier).toBe('standard')
    expect(line.processingFeeOverride).toBe(12)
    expect(line.processingFeeManualRows).toHaveLength(1)
    expect(line.processingFeeManualRows[0]).toMatchObject({ name: '安装费', unitPrice: 10, unit: '项', quantity: 1 })
    expect(line.installRoom).toBe('主卧')
    expect(line.remark).toBe('客户备注')
    expect(line.sellingMethod).toBe('bulk_cut')
    expect(line.persistedProductName).toBe('定制窗帘')
    expect(line.persistedProcessingInfo).toEqual(MAIN_ITEM.processingInfo)
    // 数量是订单已固化事实：保存前不得被算料静默改写
    expect(line.metersSource).toBe('人工指定')
    expect(line.edgeMeters).toBe(1.5)
    expect(line.edgeUnitPrice).toBe(8)
    expect(line.persistedItemId).toBe('item-main')
    expect(line.persistedEdgeItemId).toBe('item-edge')
  })

  it('额外用料手改值只在 extraOverridden=true 时回填为覆盖值（issue #10510）', () => {
    const overridden = {
      ...ORDER,
      items: [
        {
          ...MAIN_ITEM,
          processingInfo: {
            ...MAIN_ITEM.processingInfo,
            joinBand: { extraMeters: 0.6, extraOverridden: true },
            tieback: { style: '新式绑带', extraMeters: 0.4, extraOverridden: true },
          },
        },
      ],
    } as unknown as Order
    expect(orderToEditLines(overridden, { p1: PRODUCT }, CATALOG)[0].extraMaterialOverrides).toEqual({
      joinBand: 0.6,
      'option:新式绑带': 0.4,
    })

    const automatic = {
      ...ORDER,
      items: [
        {
          ...MAIN_ITEM,
          processingInfo: {
            ...MAIN_ITEM.processingInfo,
            joinBand: { extraMeters: 0.75 },
            tieback: { style: '新式绑带', extraMeters: 0.4 },
          },
        },
      ],
    } as unknown as Order
    expect(orderToEditLines(automatic, { p1: PRODUCT }, CATALOG)[0].extraMaterialOverrides).toBeUndefined()
  })

  it('主布手改值只在 baseOverridden=true 时回填（issue #10516）', () => {
    const overridden = {
      ...ORDER,
      items: [
        {
          ...MAIN_ITEM,
          processingInfo: {
            ...MAIN_ITEM.processingInfo,
            joinBand: { baseMeters: 14, baseOverridden: true },
          },
        },
      ],
    } as unknown as Order
    expect(orderToEditLines(overridden, { p1: PRODUCT }, CATALOG)[0].baseMaterialOverride).toBe(14)

    const automatic = {
      ...ORDER,
      items: [
        {
          ...MAIN_ITEM,
          processingInfo: {
            ...MAIN_ITEM.processingInfo,
            joinBand: { baseMeters: 13.35 },
          },
        },
      ],
    } as unknown as Order
    expect(orderToEditLines(automatic, { p1: PRODUCT }, CATALOG)[0].baseMaterialOverride).toBeNull()
  })

  it('商品详情缺失也能回填（用订单快照兜底；不编造 productId）', () => {
    const lines = orderToEditLines(ORDER, {}, CATALOG)
    expect(lines).toHaveLength(1)
    expect(lines[0].product?.id).toBe('p1')
    expect(lines[0].selectedSku?.skuCode).toBe('A-28')
  })

  it('没有 productId 的订单行 ⇒ 不编造货号', () => {
    const order = {
      ...ORDER,
      items: [{ ...MAIN_ITEM, productId: undefined, productName: '手工项' }],
    } as unknown as Order
    const line = orderToEditLines(order, {}, CATALOG)[0]
    expect(line.product?.id).toBe('')
    expect(line.persistedProductName).toBe('手工项')
  })
})

describe('mergeProcessingInfoForEdit（issue #10387）', () => {
  it('表单清空的键不留旧值；未知扩展键保留；无新算料时保留旧算料输出', () => {
    const original = MAIN_ITEM.processingInfo as Record<string, unknown>
    const built = {
      saleForm: '成品帘',
      colorId: 'color-2',
      processingItems: [{ id: 'pi-han', name: '韩褶', quantity: 3 }],
      processingMeters: 3,
    }
    const merged = mergeProcessingInfoForEdit(original, built, false)!
    expect(merged.specialOptions).toBeUndefined()
    expect(merged.processingFeeOverride).toBeUndefined()
    expect(merged.processingFeeManualRows).toBeUndefined()
    expect(merged.installRoom).toBeUndefined()
    expect(merged.processingFeeDetail).toBeUndefined()
    expect(merged.craftLineId).toBeUndefined()
    expect(merged.colorId).toBe('color-2')
    expect(merged.processingItems).toEqual(built.processingItems)
    expect(merged.unknownExtension).toBe('keep-me')
    // 还没重新试算 ⇒ 旧算料输出字段先保留；本次传入的 processingMeters 照常覆盖
    expect(merged.processingMeters).toBe(3)
    expect(merged.pleat_count).toBe(48)
    expect(merged.fabric_meters).toBe(2.5)
    expect(merged.craftTier).toBeUndefined()
  })

  it('本次有新算料输出 ⇒ 旧算料输出被新值替换；新分量缺键时不保留旧值', () => {
    const original = MAIN_ITEM.processingInfo as Record<string, unknown>
    const built = {
      processingItems: [{ id: 'pi-han', name: '韩褶', quantity: 3 }],
      processingMeters: 3,
      pleat_count: 10,
    }
    const merged = mergeProcessingInfoForEdit(original, built, true)!
    expect(merged.pleat_count).toBe(10)
    expect(merged.processingMeters).toBe(3)
    expect(merged.craftTier).toBeUndefined()
    expect(merged.unknownExtension).toBe('keep-me')
  })
})
