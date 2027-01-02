// case_ids: UI-061, UI-244
import { describe, expect, it } from 'vitest'
import { buildQuotationDetailRows } from '@/lib/quotation-detail-rows'

describe('报价单/加工单共享明细行（issue #11069）', () => {
  it('主布 → 加工费 → 额外用料 → 手工费用 → 余料带回置底', () => {
    const rows = buildQuotationDetailRows({
      quantity: 7.3,
      unitPrice: 100,
      processingFee: 179,
      processingInfo: {
        fabric_meters: 7.1,
        calcExtras: [{ type: 'extra_material', label: '绑带', extra_meters: 0.4 }],
        processingFeeDetail: {
          composition: '定型+韩褶',
          items: ['定型', '韩褶'],
          unit_price: 10,
          meters: 7,
          amount: 70,
          special_options: [
            { name: '余料带回-布', sets: 1, unit: '套', amount: 9, quantity: 1, unit_price: 9 },
          ],
          special_options_total: 9,
          manual_fee_rows: [
            { name: '安装费', quantity: 2, unit: '套', unit_price: 50, amount: 100 },
          ],
          manual_fee_total: 100,
        },
      },
    })
    expect(rows.map((row) => [row.label, row.text])).toEqual([
      ['主布', '6.7米'],
      ['加工费', '7米'],
      ['绑带', '0.4米'],
      ['安装费', '2套'],
      ['余料带回-布', '1套'],
    ])
  })
})
