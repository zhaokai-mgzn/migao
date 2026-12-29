// case_ids: OR-089
import { describe, expect, it } from 'vitest'
import {
  EXTRA_MATERIAL_KINDS,
  applyExtraMaterialsToCalc,
  extraMaterialEntries,
  extraMaterialOverrideOf,
} from '@/lib/extra-material'
import type { TiebackCalcResult } from '@/lib/tieback-auto-fee'
import type { OrderLineItem } from '@/lib/order-create/types'

const calc: TiebackCalcResult = {
  fabric_meters: 14.35,
  plan: {
    meters: 14.35,
    cutting_mode: '定高买宽',
    door_width: 2.8,
    panels: null,
    splice_times: 0,
    splice_option: null,
    join_height_m: null,
    join_width_m: null,
    join_band_strips: 1,
    join_band_pieces: 5,
    join_band_base_m: 13.35,
    join_band_extra_m: 0.6,
    join_band_auto_extra_m: 0.75,
    auto: true,
    reason: '',
  },
  tieback: {
    style: '新式绑带',
    pieces: 2,
    extraMeters: 0.4,
    baseMeters: 13.35,
    materialMode: '加料',
    threshold: 2.4,
    autoExtraMeters: 0.4,
    extraOverridden: false,
  },
} as unknown as TiebackCalcResult

const line = (overrides: Record<string, number | null> = {}): Pick<
  OrderLineItem,
  'height' | 'craft' | 'extraMaterialOverrides'
> => ({
  height: 2.5,
  craft: { openCount: 2, specialOptions: ['新式绑带'] } as never,
  extraMaterialOverrides: overrides,
})

describe('额外用料统一表达（issue #10510）', () => {
  it('按注册顺序列出当前生效的额外用料，自动值 / 覆盖值 / 基础 T / 模式都可读', () => {
    const entries = extraMaterialEntries(calc, line({ joinBand: 0.5, tieback: 0.3 }))
    expect(entries.map((entry) => entry.kind)).toEqual(['joinBand', 'option:新式绑带'])
    expect(entries[0]).toMatchObject({
      label: '接高布带',
      autoMeters: 0.75,
      overrideMeters: 0.5,
      effectiveMeters: 0.5,
      baseMeters: 13.35,
      feeRowQuantityFollowsExtra: true,
      supportsMode: false,
    })
    expect(entries[1]).toMatchObject({
      label: '新式绑带',
      autoMeters: 0.4,
      overrideMeters: 0.3,
      effectiveMeters: 0.3,
      baseMeters: 13.35,
      mode: '加料',
      feeRowQuantityFollowsExtra: false,
      supportsMode: true,
    })
  })

  it('0 是合法手改值；null / undefined 才表示跟随自动', () => {
    expect(extraMaterialOverrideOf(line({ tieback: 0 }), 'tieback')).toBe(0)
    expect(extraMaterialOverrideOf(line({ tieback: null }), 'tieback')).toBeNull()
    expect(extraMaterialOverrideOf(line(), 'tieback')).toBeNull()
  })

  it('总用料 = 基础 T + Σ 生效额外用料；恢复自动回到 0.75 / 0.4', () => {
    const overridden = applyExtraMaterialsToCalc(
      calc,
      line({ joinBand: 0.5, tieback: 0.3 }),
      null,
    )!
    expect(overridden.fabric_meters).toBe(14.15)
    expect(overridden.plan?.join_band_extra_m).toBe(0.5)
    expect(overridden.tieback?.extraMeters).toBe(0.3)
    expect(overridden.tieback?.extraOverridden).toBe(true)

    const reset = applyExtraMaterialsToCalc(overridden, line(), null)!
    expect(reset.fabric_meters).toBe(14.5)
    expect(reset.plan?.join_band_extra_m).toBe(0.75)
    expect(reset.tieback?.extraMeters).toBe(0.4)
    expect(reset.tieback?.extraOverridden).toBe(false)
  })

  it('主布可手改：基础 T 用覆盖值，总用料 = 主布 + Σ 加工（issue #10516）', () => {
    const l = { ...line({ joinBand: 0.5 }), baseMaterialOverride: 14 }
    const entries = extraMaterialEntries(calc, l)
    expect(entries.map((entry) => entry.baseMeters)).toEqual([14, 14])

    const applied = applyExtraMaterialsToCalc(calc, l, null)!
    expect(applied.fabric_meters).toBe(14.9)
    expect(applied.plan?.join_band_base_m).toBe(14)
    expect(applied.tieback?.baseMeters).toBe(14)
    expect(applied.tieback?.baseOverridden).toBe(true)
  })

  it('主布手改后清空/填 0：恢复引擎自动基础 T，而非手改后的快照（issue #10520）', () => {
    const l = { ...line({ joinBand: 0.5 }), baseMaterialOverride: 14 }
    const applied = applyExtraMaterialsToCalc(calc, l, null)!
    expect(applied.autoBaseMeters).toBe(13.35)

    const cleared = { ...line(), baseMaterialOverride: null }
    const reset = applyExtraMaterialsToCalc(applied, cleared, null)!
    expect(reset.autoBaseMeters).toBe(13.35)
    expect(reset.fabric_meters).toBe(14.5)
    expect(reset.plan?.join_band_base_m).toBe(13.35)
    expect(reset.tieback?.baseMeters).toBe(13.35)
    expect(extraMaterialEntries(reset, cleared).map((entry) => entry.baseMeters)).toEqual([13.35, 13.35])
  })

  it('接高布带与绑带在注册表里各自声明费用行是否跟随额外米数', () => {
    expect(EXTRA_MATERIAL_KINDS).toEqual([
      expect.objectContaining({ kind: 'joinBand', feeRowQuantityFollowsExtra: true }),
      expect.objectContaining({ kind: 'option', feeRowQuantityFollowsExtra: false }),
    ])
  })
})
