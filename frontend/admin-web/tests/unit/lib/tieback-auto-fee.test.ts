// case_ids: OR-087, OR-089
import { describe, expect, it } from 'vitest'
import type { SpecialOptionGroup } from '@/lib/api-option-catalog'
import type { TiebackCalcResult } from '@/lib/tieback-auto-fee'
import {
  readTiebackSnapshot,
  selectedTiebackConfig,
  syncTiebackAutoFeeRow,
  tiebackAutoFeeRow,
  tiebackDisplayName,
  tiebackMaterialOf,
} from '@/lib/tieback-auto-fee'
import { applyExtraMaterialsToCalc } from '@/lib/extra-material'

const groups: SpecialOptionGroup[] = [
  {
    key: '新式绑带',
    names: ['新式绑带'],
    customer_unit_price: 10,
    price_mixed: false,
    order_enabled: true,
    wash_label_print: true,
    exclusive_group: '绑带',
    auto_fee_enabled: true,
    auto_fee_unit_price: 10,
    auto_fee_count_mode: 'per_open',
    auto_material_per_piece: 0.2,
    auto_material_min_height: 2.4,
  },
  {
    key: '老式绑带',
    names: ['老式绑带'],
    customer_unit_price: 10,
    price_mixed: false,
    order_enabled: true,
    wash_label_print: true,
    exclusive_group: '绑带',
    auto_fee_enabled: true,
    auto_fee_unit_price: 10,
    auto_fee_count_mode: 'per_open',
    auto_material_per_piece: 0.2,
    auto_material_min_height: 2.4,
  },
]

const line = (height: number | null, openCount: number, specialOptions: string[]) =>
  ({ height, craft: { openCount, specialOptions } }) as never

const calc = (fabric_meters: number, joinBase?: number): TiebackCalcResult =>
  ({
    fabric_meters,
    plan: joinBase
      ? { meters: fabric_meters, join_band_base_m: joinBase, join_band_extra_m: fabric_meters - joinBase }
      : { meters: fabric_meters },
  }) as unknown as TiebackCalcResult

describe('绑带自动加工费 / 用料（issue #10507）', () => {
  it('既有布/纱族选中时，费用行名称取组展示名「绑带」（issue #10532）', () => {
    const family: SpecialOptionGroup[] = [{
      key: '绑带', names: ['布绑带', '纱绑带'], customer_unit_price: 10, price_mixed: false,
      order_enabled: true, wash_label_print: true, exclusive_group: '绑带', auto_fee_enabled: true,
      auto_fee_unit_price: 10, auto_fee_count_mode: 'per_open', auto_material_per_piece: 0.2,
      auto_material_min_height: 2.4,
    }]
    const config = selectedTiebackConfig(family, line(2.5, 2, ['布绑带']))!
    expect(config.optionName).toBe('绑带')
    expect(config.optionKeys).toEqual(['布绑带'])
    expect(tiebackAutoFeeRow(line(2.5, 2, ['布绑带']), config)?.name).toBe('绑带')
    const sync = syncTiebackAutoFeeRow(
      { id: 'line-family', height: 2.5, craft: { openCount: 2, specialOptions: ['布绑带'] } } as never,
      family,
    )
    expect(sync?.autoFeeOptionKeys).toEqual(['布绑带'])
  })
  it('按开数计算额外用料，2.4 米为门槛（含等于）', () => {
    const config = selectedTiebackConfig(groups, line(2.5, 2, ['新式绑带']) as never)!
    expect(config.optionName).toBe('新式绑带')
    expect(tiebackMaterialOf(line(2.39, 2, ['新式绑带']), config)).toEqual({
      extraMeters: 0,
      mode: '余料',
      pieces: 2,
    })
    expect(tiebackMaterialOf(line(2.4, 2, ['新式绑带']), config)).toEqual({
      extraMeters: 0.4,
      mode: '加料',
      pieces: 2,
    })
    expect(tiebackMaterialOf(line(2.5, 3, ['新式绑带']), config).extraMeters).toBe(0.6)
  })

  it('计料单位按套：额外用料不乘开数（套 = 当前订单行）', () => {
    const perSet: SpecialOptionGroup[] = [{
      key: '绑带', names: ['布绑带'], customer_unit_price: 10, price_mixed: false,
      order_enabled: true, wash_label_print: true, exclusive_group: '绑带',
      calc_rule: { type: 'extra_material', params: {
        condition: { field: 'height', op: '>=', value: 2.4 }, basis: 'fixed_1', meters_per_unit: 0.2,
      } },
    }]
    const config = selectedTiebackConfig(perSet, line(2.5, 2, ['布绑带']) as never)!
    expect(config.autoMaterialCountMode).toBe('per_set')
    expect(tiebackMaterialOf(line(2.5, 2, ['布绑带']), config)).toEqual({
      extraMeters: 0.2,
      mode: '加料',
      pieces: 1,
    })
  })

  it('额外用料并入 fabric_meters，基础米数保留为加工费米数；plan.meters 同步', () => {
    const config = selectedTiebackConfig(groups, line(2.5, 2, ['新式绑带']) as never)!
    const result = applyExtraMaterialsToCalc(calc(5.3, 4.9), line(2.5, 2, ['新式绑带']), config)!
    expect(result.fabric_meters).toBe(5.7)
    expect(result.plan?.meters).toBe(5.7)
    expect(result.tieback).toMatchObject({
      style: '新式绑带',
      pieces: 2,
      extraMeters: 0.4,
      baseMeters: 4.9,
      materialMode: '加料',
    })
  })

  it('操作员只改额外用料：总用料 = 基础 + 两项额外，清空覆盖恢复自动（issue #10510）', () => {
    const config = selectedTiebackConfig(groups, line(2.5, 2, ['新式绑带']) as never)!
    const engine = {
      fabric_meters: 5.65,
      plan: {
        meters: 5.65,
        join_band_base_m: 4.9,
        join_band_extra_m: 0.75,
        join_band_pieces: 5,
        join_band_auto_extra_m: 0.75,
      },
    } as unknown as TiebackCalcResult
    const baseLine = {
      height: 2.5,
      craft: { openCount: 2, specialOptions: ['新式绑带'] },
    }
    const overridden = applyExtraMaterialsToCalc(
      engine,
      { ...baseLine, extraMaterialOverrides: { joinBand: 0.5, tieback: 0.3 } } as never,
      config,
    )!
    expect(overridden.fabric_meters).toBe(5.7)
    expect(overridden.plan?.join_band_extra_m).toBe(0.5)
    expect(overridden.plan?.join_band_auto_extra_m).toBe(0.75)
    expect(overridden.tieback).toMatchObject({
      extraMeters: 0.3,
      autoExtraMeters: 0.4,
      extraOverridden: true,
      baseMeters: 4.9,
      materialMode: '加料',
    })

    const reset = applyExtraMaterialsToCalc(overridden, baseLine as never, config)!
    expect(reset.fabric_meters).toBe(6.05)
    expect(reset.plan?.join_band_extra_m).toBe(0.75)
    expect(reset.tieback?.extraMeters).toBe(0.4)
    expect(reset.tieback?.extraOverridden).toBe(false)
  })

  it('自动加工费行按开数/固定 1 套生成；关闭自动费不出行', () => {
    const config = selectedTiebackConfig(groups, line(2.5, 2, ['新式绑带']) as never)!
    const row = tiebackAutoFeeRow({ id: 'line-1', craft: { openCount: 2, specialOptions: ['新式绑带'] } } as never, config)!
    expect(row).toMatchObject({
      id: 'tieback-fee-line-1',
      name: '新式绑带',
      unit: '套',
      unitPrice: 10,
      quantity: 2,
    })
    expect(
      tiebackAutoFeeRow(
        { id: 'line-2', craft: { openCount: 2, specialOptions: ['新式绑带'] } } as never,
        { ...config, autoFeeEnabled: false },
      ),
    ).toBeNull()
    expect(
      tiebackAutoFeeRow(
        { id: 'line-3', craft: { openCount: 2, specialOptions: ['新式绑带'] } } as never,
        { ...config, autoFeeCountMode: 'per_set' },
      )?.quantity,
    ).toBe(1)
  })

  it('非绑带选项即使残留 auto_material_* 也不按绑带规则加料（issue #10803）', () => {
    const logo: SpecialOptionGroup[] = [{
      key: '加logo条', names: ['加logo条'], customer_unit_price: 5, price_mixed: false,
      order_enabled: true, wash_label_print: false, auto_fee_enabled: true,
      auto_fee_unit_price: 5, auto_fee_count_mode: 'per_set',
      auto_material_per_piece: 0.2, auto_material_min_height: 2.4,
    }]
    const config = selectedTiebackConfig(logo, line(2.5, 2, ['加logo条']))!
    expect(config.autoFeeEnabled).toBe(true)
    expect(config.autoMaterialPerPiece).toBeNull()
    expect(config.autoMaterialMinHeight).toBeNull()
    expect(tiebackMaterialOf(line(2.5, 2, ['加logo条']), config).extraMeters).toBe(0)
    const stale: SpecialOptionGroup[] = [{ ...logo[0], auto_fee_enabled: false }]
    expect(selectedTiebackConfig(stale, line(2.5, 2, ['加logo条']))).toBeNull()
  })

  it('自动费行生命周期：补行、改开数更新数量、保留商家改名/改价、取消绑带移除', () => {
    const base = {
      id: 'line-1',
      height: 2.5,
      craft: { openCount: 2, specialOptions: ['新式绑带'] },
      processingFeeManualRows: [],
      autoFeeOptionKeys: undefined,
      tiebackFeeRowDismissed: undefined,
    }
    const added = syncTiebackAutoFeeRow(base as never, groups)!
    expect(added.processingFeeManualRows[0]).toMatchObject({
      name: '新式绑带',
      unitPrice: 10,
      unit: '套',
      quantity: 2,
    })
    expect(added.autoFeeOptionKeys).toEqual(['新式绑带'])

    const renamed = {
      ...base,
      craft: { openCount: 3, specialOptions: ['新式绑带'] },
      processingFeeManualRows: [{ ...added.processingFeeManualRows[0], name: '我的绑带', unitPrice: 12 }],
      autoFeeOptionKeys: ['新式绑带'],
    }
    const changed = syncTiebackAutoFeeRow(renamed as never, groups)!
    expect(changed.processingFeeManualRows[0]).toMatchObject({
      name: '我的绑带',
      unitPrice: 12,
      quantity: 3,
    })

    const removed = syncTiebackAutoFeeRow(
      { ...renamed, craft: { openCount: 3, specialOptions: [] } } as never,
      groups,
    )!
    expect(removed.processingFeeManualRows).toEqual([])
    expect(removed.autoFeeOptionKeys).toEqual([])
  })

  it('既有布/纱族的商家改名不被自动费同步重置（issue #10532）', () => {
    const family: SpecialOptionGroup[] = [{
      key: '绑带', names: ['布绑带', '纱绑带'], customer_unit_price: null, price_mixed: false,
      order_enabled: true, wash_label_print: true, exclusive_group: '绑带', auto_fee_enabled: true,
      auto_fee_unit_price: 10, auto_fee_count_mode: 'per_open', auto_material_per_piece: 0.2,
      auto_material_min_height: 2.4,
    }]
    const line = {
      id: 'line-family-rename', height: 2.5,
      craft: { openCount: 3, specialOptions: ['布绑带'] },
      processingFeeManualRows: [{ id: 'tieback-fee-line-family-rename', name: '我的绑带', unitPrice: 10, unit: '套', quantity: 2 }],
      autoFeeOptionKeys: ['布绑带'],
    }
    const result = syncTiebackAutoFeeRow(line as never, family)!
    expect(result.processingFeeManualRows[0].name).toBe('我的绑带')
    expect(result.autoFeeOptionKeys).toEqual(['布绑带'])
  })

  it('用户删过自动费行 ⇒ 标记保留期间不强补；重选风格才可恢复', () => {
    const dismissed = {
      id: 'line-1',
      height: 2.5,
      craft: { openCount: 2, specialOptions: ['新式绑带'] },
      processingFeeManualRows: [],
      autoFeeOptionKeys: ['新式绑带'],
      tiebackFeeRowDismissed: true,
    }
    expect(syncTiebackAutoFeeRow(dismissed as never, groups)).toBeNull()
    const next = syncTiebackAutoFeeRow(
      { ...dismissed, tiebackFeeRowDismissed: undefined } as never,
      groups,
    )!
    expect(next.processingFeeManualRows[0].id).toBe('tieback-fee-line-1')
  })

  it('快照可读，展示名带余料/加料后缀', () => {
    const item = {
      processingInfo: {
        tieback: {
          style: '老式绑带',
          extraMeters: 0.2,
          materialMode: '余料',
          baseMeters: 14,
          baseOverridden: true,
        },
      },
    }
    expect(readTiebackSnapshot(item)).toMatchObject({
      style: '老式绑带',
      extraMeters: 0.2,
      materialMode: '余料',
      baseMeters: 14,
      baseOverridden: true,
    })
    expect(tiebackDisplayName('老式绑带', item)).toBe('老式绑带-余料')
    expect(tiebackDisplayName('加logo条', item)).toBe('加logo条')
  })
})
