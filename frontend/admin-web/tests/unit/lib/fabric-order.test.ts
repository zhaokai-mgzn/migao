// case_ids: UI-061, UI-062
import { describe, expect, it } from 'vitest'
import {
  fabricRollNote,
  fabricSellingMethodOf,
  fabricUsageText,
  isFabricOrder,
} from '@/lib/fabric-order'

describe('布料订单判定与取值口（issue #11051）', () => {
  it('整单全部布料行 ⇒ 布料订单；空单 / 混合单 / 含成品帘行 ⇒ false', () => {
    expect(isFabricOrder([{ processingInfo: { saleForm: '布料' } }])).toBe(true)
    expect(
      isFabricOrder([
        { processingInfo: { saleForm: '布料' } },
        { processingInfo: { saleForm: '布料' } },
      ])
    ).toBe(true)
    expect(
      isFabricOrder([
        { processingInfo: { saleForm: '布料' } },
        { processingInfo: { saleForm: '成品帘' } },
      ])
    ).toBe(false)
    expect(isFabricOrder([])).toBe(false)
    expect(isFabricOrder(null)).toBe(false)
    expect(isFabricOrder(undefined)).toBe(false)
  })

  it('售卖方式：行字段优先 → processingInfo.sellingMethod；机器值归一，缺值空串，未登记值原样回显', () => {
    expect(fabricSellingMethodOf({ sellingMethod: 'bulk_cut' })).toBe('散剪')
    expect(fabricSellingMethodOf({ sellingMethod: 'full_roll' })).toBe('整卷')
    expect(fabricSellingMethodOf({ processingInfo: { sellingMethod: 'full_roll' } })).toBe('整卷')
    expect(fabricSellingMethodOf({ sellingMethod: '散剪' })).toBe('散剪')
    expect(
      fabricSellingMethodOf({
        sellingMethod: 'bulk_cut',
        processingInfo: { sellingMethod: 'full_roll' },
      })
    ).toBe('散剪')
    expect(fabricSellingMethodOf({})).toBe('')
    expect(fabricSellingMethodOf({ sellingMethod: '定制' })).toBe('定制')
  })

  it('整卷补充：卷数 × 卷长；卷长缺只报卷数；非整卷 / 缺卷数 ⇒ 空串', () => {
    expect(fabricRollNote({ sellingMethod: 'full_roll', rollCount: 2, rollLengthM: 70 })).toBe(
      '整卷 2 卷 × 70 米'
    )
    expect(fabricRollNote({ sellingMethod: 'full_roll', rollCount: 2 })).toBe('整卷 2 卷')
    expect(fabricRollNote({ sellingMethod: 'full_roll' })).toBe('')
    expect(fabricRollNote({ sellingMethod: 'bulk_cut', rollCount: 2, rollLengthM: 70 })).toBe('')
  })

  it('用料文案：散剪 40米；整卷 140米（整卷 2 卷 × 70 米）；数量缺值空串', () => {
    expect(fabricUsageText({ sellingMethod: 'bulk_cut', quantity: 40 }, '米')).toBe('40米')
    expect(
      fabricUsageText({ sellingMethod: 'full_roll', quantity: 140, rollCount: 2, rollLengthM: 70 })
    ).toBe('140米（整卷 2 卷 × 70 米）')
    expect(fabricUsageText({ sellingMethod: 'bulk_cut', quantity: 40 }, '卷')).toBe('40卷')
    expect(fabricUsageText({ sellingMethod: 'bulk_cut' })).toBe('')
  })
})
