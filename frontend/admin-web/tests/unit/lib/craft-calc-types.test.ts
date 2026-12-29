// case_ids: OR-087
import { describe, expect, it } from 'vitest'
import type { CalcExtra, CraftCalcResult } from '@/lib/craft-calc-types'
import type { CraftCalcResult as Reexported } from '@/lib/api'

describe('craft-calc-types：算料规则结果类型从 api 兼容重导出', () => {
  it('形状与 /lib/api 的重导出类型一致', () => {
    const extra: CalcExtra = {
      key: '接高布带',
      type: 'join_band',
      base_meters: 6,
      pieces: 2,
      extra_meters: 0.3,
    }
    const result: CraftCalcResult = {
      fabric_meters: 6.3,
      base_meters: 6,
      processing_meters: 6,
      calc_extras: [extra],
      pleat_count: 24,
      per_fold: 0.25,
      fullness: 2,
      formula_text: '6 × 2',
    }
    const viaApi: Reexported = result
    expect(viaApi.calc_extras?.[0]).toMatchObject({ key: '接高布带', extra_meters: 0.3 })
    expect(viaApi.processing_meters).toBe(6)
  })
})
