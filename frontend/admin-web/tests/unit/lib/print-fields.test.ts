// case_ids: UI-189
import { describe, expect, it } from 'vitest'
import {
  allFieldIds,
  balancedFieldIds,
  isBalancedSelection,
  normalizePrintFieldsConfig,
  pickedColumnIds,
  resolveFieldIds,
  PRINT_FIELD_SCHEMA,
} from '@/lib/print-fields'

describe('打印字段配置（issue #10475）', () => {
  it('未配置 / 坏值 ⇒ 默认「省纸 + 关键信息」平衡字段（不是全字段，也不是极简）', () => {
    for (const doc of ['quotation', 'sales', 'processing'] as const) {
      expect(resolveFieldIds(doc, undefined)).toEqual(new Set(balancedFieldIds(doc)))
      expect(resolveFieldIds(doc, null as unknown as string[])).toEqual(new Set(balancedFieldIds(doc)))
      const fields = resolveFieldIds(doc, undefined)
      expect(fields.has('customer')).toBe(true)
      expect(fields.has('col.code')).toBe(true)
      expect(fields.has('wash')).toBe(false)
      expect(fields.has('gapNote')).toBe(false)
      // 关键信息不能因为省纸被拿掉
      if (doc !== 'processing') {
        expect(fields.has('installRoom')).toBe(true)
        expect(fields.has('processingFee')).toBe(true)
        expect(fields.has('manualFee')).toBe(true)
        expect(fields.has('summary')).toBe(true)
      }
    }
    expect(normalizePrintFieldsConfig(null)).toEqual({})
  })

  it('只保留已知字段 id，未知字段被丢弃', () => {
    const fields = resolveFieldIds('sales', ['customer', 'col.code', '不存在的字段'])
    expect(fields.has('customer')).toBe(true)
    expect(fields.has('col.code')).toBe(true)
    expect(fields.has('不存在的字段')).toBe(false)
  })

  it('明细列至少保留一列：全关 ⇒ 回落全部列（不允许表格没有列）', () => {
    const fields = resolveFieldIds('processing', ['customer'])
    const columnIds = pickedColumnIds(fields, 'processing')
    expect(columnIds.length).toBe(PRINT_FIELD_SCHEMA.processing.filter((f) => f.group === 'column').length)
  })

  it('store 归一：只为三份单据保留字符串数组，且明细列兜底', () => {
    const normalized = normalizePrintFieldsConfig({
      quotation: ['customer', 'col.code', 123],
      sales: 'not-an-array',
      unknownDoc: ['x'],
    })
    expect(normalized.quotation).toEqual(['customer', 'col.code'])
    expect(normalized.sales).toBeUndefined()
    expect((normalized as Record<string, unknown>).unknownDoc).toBeUndefined()
  })
})

describe('打印字段平衡默认（issue #10491）', () => {
  it('平衡默认 = 全字段去掉水洗唛补充/未采集说明；保留安装位置、加工费、自定义加工费、汇总', () => {
    for (const doc of ['quotation', 'sales', 'processing'] as const) {
      const balanced = new Set(balancedFieldIds(doc))
      expect(balanced.has('customer')).toBe(true)
      expect(balanced.has('col.code')).toBe(true)
      expect(balanced.has('setLabel')).toBe(PRINT_FIELD_SCHEMA[doc].some((f) => f.id === 'setLabel'))
      expect(balanced.has('wash')).toBe(false)
      expect(balanced.has('gapNote')).toBe(false)
      const excluded = PRINT_FIELD_SCHEMA[doc].filter((f) => f.id === 'wash' || f.id === 'gapNote').length
      expect(balanced.size).toBe(allFieldIds(doc).length - excluded)
    }
  })

  it('识别是否平衡默认：未配置 / 平衡集合为 true，部分自定义为 false', () => {
    for (const doc of ['quotation', 'sales', 'processing'] as const) {
      expect(isBalancedSelection(doc, undefined)).toBe(true)
      expect(isBalancedSelection(doc, balancedFieldIds(doc))).toBe(true)
      expect(isBalancedSelection(doc, allFieldIds(doc))).toBe(false)
      expect(isBalancedSelection(doc, ['customer', 'col.code'])).toBe(false)
    }
  })
})
