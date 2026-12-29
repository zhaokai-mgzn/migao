// case_ids: OR-087
import { describe, expect, it } from 'vitest'
import { buildFabricExtraRows } from '@/lib/fabric-extra-display'

describe('费用明细：额外用料拆分行（issue #10507）', () => {
  it('接高布带与绑带并存时分别列出，金额 = 额外米数 × 行主布单价', () => {
    const rows = buildFabricExtraRows([
      {
        id: 'item-1',
        unitPrice: 8,
        processingInfo: {
          joinBand: { extraMeters: 0.75 },
          tieback: { style: '新式绑带', extraMeters: 0.4, materialMode: '加料' },
        },
      },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ label: '接高布带料', expr: '0.75 米 × ¥8.00/米 = ¥6.00', amount: 6 })
    expect(rows[1]).toMatchObject({
      label: '新式绑带料（加 0.4 米）',
      expr: '0.4 米 × ¥8.00/米 = ¥3.20',
      amount: 3.2,
    })
  })

  it('余料不加料不产生绑带料行；多套各自带套序', () => {
    const rows = buildFabricExtraRows([
      {
        id: 'item-1',
        unitPrice: 10,
        processingInfo: { tieback: { style: '老式绑带', extraMeters: 0, materialMode: '余料' } },
      },
      {
        id: 'item-2',
        unitPrice: 10,
        processingInfo: { tieback: { style: '新式绑带', extraMeters: 0.2, materialMode: '加料' } },
      },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      label: '第 2 套 · 新式绑带料（加 0.2 米）',
      expr: '0.2 米 × ¥10.00/米 = ¥2.00',
      amount: 2,
    })
  })
})
