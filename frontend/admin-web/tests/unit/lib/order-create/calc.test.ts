// case_ids: MC-243, OR-087, OR-089, UI-245
/**
 * `lib/order-create/calc.ts` —— 下单页切片的**算料联动**（issue #8725 第一档）。
 *
 * 单一职责：把「商家录入的一行」推导成引擎入参 / 加工信息 / 加工项数量（全纯）。
 * 本文件钉的是**取整与 fail-closed** 这两类最容易被「看起来一样」骗过去的点：
 * 加工项数量恒等于面料米数（下限 1）、越界输入一律 `null`（绝不猜一个默认值）。
 */
import { describe, it, expect } from 'vitest'
import { SPECIAL_OPTIONS } from '@/lib/order-craft-fields'
import {
  autoFeatureRowsOf,
  buildLineProcessingInfo,
  calcInputOf,
  createEmptyLineItem,
  cuttingModeOf,
  defaultRollLengthOf,
  deriveProcessingQty,
  edgeMetersOf,
  edgeUnitPriceOf,
  heightFromDoorWidth,
  nonNegativeOrNull,
  positiveOrNull,
  processingDetailsOf,
  rollFieldsOf,
  joinBandRequestedOf,
} from '@/lib/order-create/calc'

describe('calc — 加工项数量（#4882 口径：恒等于面料米数，下限 1）', () => {
  it('按米数取，不清零、不取整', () => {
    expect(deriveProcessingQty(13.8)).toBe(13.8)
    expect(deriveProcessingQty(0.5)).toBe(1)
    expect(deriveProcessingQty(0)).toBe(1)
    expect(deriveProcessingQty(120.25)).toBe(120.25)
  })
})

describe('calc — 空行初始态', () => {
  it('数量 1 / 成品帘 / 布帘 / 宽高未填（`null` 而不是 0）/ 卷数留空', () => {
    const line = createEmptyLineItem('g1')
    expect(line.groupId).toBe('g1')
    expect(line.quantity).toBe(1)
    expect(line.saleForm).toBe('成品帘')
    expect(line.curtainBody).toBe('布帘')
    expect(line.width).toBe(null)
    expect(line.height).toBe(null)
    expect(line.rollCount).toBe(null)
    expect(line.rollLengthM).toBe(null)
    expect(line.selectedProcessing).toEqual({})
    expect(line.cuttingModeTouched).toBe(false)
  })

  it('每行 id 唯一（同一组内多行不许撞 id）', () => {
    const a = createEmptyLineItem('g1')
    const b = createEmptyLineItem('g1')
    expect(a.id).not.toBe(b.id)
    expect(a.groupId).toBe(b.groupId)
  })
})

describe('calc — 越界输入 fail-closed（不猜默认值）', () => {
  it('positiveOrNull：非正 / 非有限 / null 一律 null', () => {
    expect(positiveOrNull(2.6)).toBe(2.6)
    expect(positiveOrNull(0)).toBe(null)
    expect(positiveOrNull(-1)).toBe(null)
    expect(positiveOrNull(Number.NaN)).toBe(null)
    expect(positiveOrNull(null)).toBe(null)
  })

  it('nonNegativeOrNull：0 合法、负数不合法', () => {
    expect(nonNegativeOrNull(0)).toBe(0)
    expect(nonNegativeOrNull(3)).toBe(3)
    expect(nonNegativeOrNull(-0.1)).toBe(null)
    expect(nonNegativeOrNull(null)).toBe(null)
  })

  it('heightFromDoorWidth：从门幅串里取数，取不到 ⇒ null（不回落默认门幅）', () => {
    expect(heightFromDoorWidth('2.8')).toBe(2.8)
    expect(heightFromDoorWidth('门幅 3.2 米')).toBe(3.2)
    expect(heightFromDoorWidth('')).toBe(null)
    expect(heightFromDoorWidth(undefined)).toBe(null)
    expect(heightFromDoorWidth('无')).toBe(null)
  })
})

describe('calc — 整卷售卖的落键口径（#5846）', () => {
  it('卷数为 null ⇒ 两个键都不进 payload（不是写 0）', () => {
    const line = createEmptyLineItem('g1')
    expect(rollFieldsOf(line)).toEqual({})
  })

  it('卷数填了 ⇒ 卷数一定进；卷长只在「填了」时进（与商品缺省相同也算填了）', () => {
    const line = createEmptyLineItem('g1')
    line.product = { id: 'p1', name: '布', rollLengthM: 50 } as never
    line.rollCount = 2
    expect(rollFieldsOf(line)).toEqual({ rollCount: 2 })

    line.rollLengthM = 50
    expect(rollFieldsOf(line)).toEqual({ rollCount: 2, rollLengthM: 50 })

    line.rollLengthM = 58.5
    expect(rollFieldsOf(line)).toEqual({ rollCount: 2, rollLengthM: 58.5 })
  })

  it('卷数留空但卷长被人工改过 ⇒ 只进卷长（两个键的准入条件不同）', () => {
    const line = createEmptyLineItem('g1')
    line.product = { id: 'p1', name: '布', rollLengthM: 50 } as never
    line.rollLengthM = 58.5
    expect(rollFieldsOf(line)).toEqual({ rollLengthM: 58.5 })

    line.rollLengthM = 50 // 等于商品缺省 ⇒ 不算「人工填过」
    expect(rollFieldsOf(line)).toEqual({})
  })

  it('defaultRollLengthOf：商品没有卷长 ⇒ null', () => {
    expect(defaultRollLengthOf(null)).toBe(null)
    expect(defaultRollLengthOf({ id: 'p', name: 'x' } as never)).toBe(null)
    expect(defaultRollLengthOf({ id: 'p', name: 'x', rollLengthM: 50 } as never)).toBe(50)
  })
})

describe('calc — 加工类型与配布边', () => {
  it('还没算（无规则结果 / 无试算）⇒ 回到默认档，不猜朝向', () => {
    const line = createEmptyLineItem('g1')
    expect(cuttingModeOf(line)).toBe(line.craft.cuttingMode)
  })

  it('商家人工选过 ⇒ 人工覆盖优先', () => {
    const line = createEmptyLineItem('g1')
    line.cuttingModeTouched = true
    line.craft = { ...line.craft, cuttingMode: '定宽买高' }
    expect(cuttingModeOf(line)).toBe('定宽买高')
  })

  it('配布边只对**拼色**有意义：非拼色 ⇒ 单价 null（不出这一行）', () => {
    const line = createEmptyLineItem('g1')
    line.edgeUnitPrice = 118
    expect(edgeUnitPriceOf(line)).toBe(null)
  })

  it('拼色且填了人工单价 ⇒ 用人工价；米数未填回落行米数（不是 0）', () => {
    const line = createEmptyLineItem('g1')
    line.craft = { ...line.craft, style: '拼色' }
    expect(edgeUnitPriceOf(line)).toBe(null)
    line.edgeUnitPrice = 118
    expect(edgeUnitPriceOf(line)).toBe(118)

    line.quantity = 13.8
    expect(edgeMetersOf(line)).toBe(13.8)
    line.edgeMeters = 0.6
    expect(edgeMetersOf(line)).toBe(0.6)
  })
})

describe('calc — 试算入参装配（算料联动的出口）', () => {
  it('宽高未填 ⇒ 入参里就是 null（由下游 fail-closed 拒发，前端不补默认值）', () => {
    const line = createEmptyLineItem('g1')
    const input = calcInputOf(line, null)
    expect(input.width).toBe(null)
    expect(input.height).toBe(null)
    expect(input.fabricWidth).toBe(null)
  })

  it('门幅来自所选 SKU（唯一解析点），加工类型只在人工点过时才算覆盖', () => {
    const line = createEmptyLineItem('g1')
    line.width = 6.6
    line.height = 2.6
    line.selectedSku = { id: 's1', colorId: 'c1', price: 118, doorWidth: '2.8' }
    expect(calcInputOf(line, null).fabricWidth).toBe(2.8)
    expect(calcInputOf(line, null).cuttingModeOverride).toBe(undefined)

    line.cuttingModeTouched = true
    line.craft = { ...line.craft, cuttingMode: '定宽买高' }
    expect(calcInputOf(line, null).cuttingModeOverride).toBe('定宽买高')
  })
})


describe('calc — 接高布带（issue #10490）', () => {
  const joinBandLine = () => {
    const line = createEmptyLineItem('g1')
    line.width = 1.5
    line.height = 2.8
    line.quantity = 14.1
    line.processingItems = [
      { id: 'pi-join', name: '接高布带', unit: '片' } as never,
    ]
    line.selectedProcessing = { 'pi-join': { selected: true, qty: 1 } }
    line.calc = {
      fabric_meters: 14.1,
      pleat_count: 52,
      per_fold: 0.25,
      fullness: 2,
      formula_text: '',
      plan: {
        join_band_strips: 1,
        join_band_pieces: 5,
        join_band_extra_m: 0.75,
        join_band_base_m: 13.35,
        door_width: 2.8,
      },
    } as never
    return line
  }

  it('勾选加工项「接高布带」=> 请求面/试算入参带 joinBandRequested', () => {
    const line = joinBandLine()
    expect(joinBandRequestedOf(line)).toBe(true)
    expect(calcInputOf(line, null).joinBandRequested).toBe(true)
    line.selectedProcessing = { 'pi-join': { selected: false, qty: 1 } }
    expect(joinBandRequestedOf(line)).toBe(false)
    expect(calcInputOf(line, null).joinBandRequested).toBe(false)
  })

  it('加工项数量 = 裁片数 N（不是总米数）', () => {
    const line = joinBandLine()
    expect(processingDetailsOf(line)).toEqual([
      { id: 'pi-join', name: '接高布带', quantity: 5, unit: '片' },
    ])
  })

  it('落库：joinBand 快照 + 加工费米数用 T（基础定高用料）', () => {
    const info = buildLineProcessingInfo(joinBandLine(), null) as Record<string, unknown>
    expect(info.processingMeters).toBe(13.35)
    expect(info.fabric_meters).toBe(14.1)
    expect(info.joinBand).toEqual({
      strips: 1,
      pieces: 5,
      extraMeters: 0.75,
      baseMeters: 13.35,
      doorWidth: 2.8,
      autoExtraMeters: 0.75,
      extraOverridden: false,
      baseOverridden: false,
    })
  })

  it('主布手改：processingMeters / joinBand.baseMeters 用主布手改值，并标记 baseOverridden', () => {
    const line = joinBandLine()
    line.baseMaterialOverride = 14
    line.calc = {
      ...(line.calc as never as Record<string, unknown>),
      fabric_meters: 14.75,
      plan: {
        ...((line.calc as never as { plan: Record<string, unknown> }).plan),
        join_band_base_m: 14,
      },
    } as never
    const info = buildLineProcessingInfo(line, null) as Record<string, any>
    expect(info.processingMeters).toBe(14)
    expect(info.joinBand.baseMeters).toBe(14)
    expect(info.joinBand.baseOverridden).toBe(true)
    expect(info.fabric_meters).toBe(14.75)
  })

  it('落库：绑带快照 + 自动费标记；与接高布带并存时 processingMeters 仍是基础 T', () => {
    const line = joinBandLine()
    line.autoFeeOptionKeys = ['新式绑带']
    line.extraMaterialOverrides = { joinBand: 0.6 }
    line.calc = {
      ...(line.calc as never as Record<string, unknown>),
      fabric_meters: 14.35,
      plan: {
        ...((line.calc as never as { plan: Record<string, unknown> }).plan),
        join_band_extra_m: 0.6,
      },
      tieback: {
        style: '新式绑带',
        pieces: 2,
        extraMeters: 0.4,
        baseMeters: 13.35,
        materialMode: '加料',
        threshold: 2.4,
        autoExtraMeters: 0.4,
        extraOverridden: true,
      },
    } as never
    const info = buildLineProcessingInfo(line, null) as Record<string, unknown>
    expect(info.processingMeters).toBe(13.35)
    expect(info.fabric_meters).toBe(14.35)
    expect(info.autoFeeOptionKeys).toEqual(['新式绑带'])
    expect(info.joinBand).toMatchObject({
      extraMeters: 0.6,
      baseMeters: 13.35,
      extraOverridden: true,
    })
    expect(info.tieback).toMatchObject({
      style: '新式绑带',
      extraMeters: 0.4,
      baseMeters: 13.35,
      materialMode: '加料',
      extraOverridden: true,
    })
  })
})

describe('calc — 特殊选项单位/数量覆盖（issue #10908）', () => {
  it('只落有效值：合法 unit/quantity 进 processingInfo.specialOptionOverrides，空/非法不落', () => {
    const line = createEmptyLineItem('g1')
    line.craft = { ...line.craft, specialOptions: ['加铅块'] }
    line.specialOptionOverrides = {
      加铅块: { unit: ' 开 ', quantity: 3 },
      加花边: { unit: '米', quantity: 0 },
      空项: { unit: '', quantity: null },
    }
    const info = buildLineProcessingInfo(line, null) as Record<string, unknown>
    expect(info.specialOptionOverrides).toEqual({
      加铅块: { unit: '开', quantity: 3 },
      加花边: { unit: '米' },
    })
  })
})

describe('calc — 特殊选项与加工项完全独立（issue #10981）', () => {
  it('遍历全部 SPECIAL_OPTIONS + 接高/接宽/拼次几何 ⇒ processingDetailsOf 不产生任何加工项', () => {
    const line = createEmptyLineItem('g1')
    line.craft.specialOptions = [...SPECIAL_OPTIONS]
    line.planOverrides = { spliceTimes: 2, joinHeightM: 0.08, joinWidthM: 0.05 }
    line.calc = {
      plan: {
        splice_times: 2,
        splice_option: '拼2次',
        join_height_m: 0.08,
        join_width_m: 0.05,
      },
    } as never
    expect(processingDetailsOf(line)).toEqual([])
    expect(autoFeatureRowsOf(line).map((row) => row.name)).not.toContain('拼接')
  })

  it('手动勾选加工项「拼接」⇒ processingDetailsOf 含「拼接」（加工费组合由加工项驱动）', () => {
    const line = createEmptyLineItem('g1')
    line.craft.specialOptions = ['接高']
    line.processingItems = [{ id: 'pi-splice', name: '拼接', unit: '米' } as never]
    line.selectedProcessing = { 'pi-splice': { selected: true, qty: 1 } }
    expect(processingDetailsOf(line)).toEqual([
      { id: 'pi-splice', name: '拼接', quantity: 1, unit: '米' },
    ])
  })
})
