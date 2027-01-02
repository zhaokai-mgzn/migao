// case_ids: UI-062, UI-065
/**
 * 共享明细列清单（issue #11086）—— 报价单与加工类型销售单共用一份，顺序 / 权重 / 对齐是两份单据的共同契约。
 */
import { describe, it, expect } from 'vitest'
import { QUOTATION_COLUMN_META } from '@/lib/quotation-columns'

describe('quotation-columns 共享列清单', () => {
  it('8 列按序定义且权重 / 对齐固定（缺一列或换序都会让两份单据同时漂移）', () => {
    expect(QUOTATION_COLUMN_META.map((column) => column.label)).toEqual([
      '帘种',
      '宽*高',
      '工艺加工',
      '门幅货号',
      '用料项目',
      '用料数量',
      '单价',
      '小计',
    ])
    expect(QUOTATION_COLUMN_META.map((column) => column.key)).toEqual([
      'curtainType',
      'size',
      'processing',
      'spec',
      'material',
      'meters',
      'unitPrice',
      'subtotal',
    ])
    expect(QUOTATION_COLUMN_META.map((column) => column.width)).toEqual([6, 9, 18, 18, 11, 9, 10, 12])
    expect(QUOTATION_COLUMN_META.filter((column) => column.align === 'right').map((c) => c.key)).toEqual([
      'unitPrice',
      'subtotal',
    ])
    expect(QUOTATION_COLUMN_META.filter((column) => column.nowrap).map((c) => c.key)).toEqual([
      'size',
      'unitPrice',
      'subtotal',
    ])
    expect(QUOTATION_COLUMN_META.find((column) => column.key === 'processing')?.bold).toBe(true)
  })
})
