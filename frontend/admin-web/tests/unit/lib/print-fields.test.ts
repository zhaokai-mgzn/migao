// case_ids: UI-189
import { describe, expect, it } from 'vitest'
import {
  allFieldIds,
  normalizePrintFieldsConfig,
  pickedColumnIds,
  presetFieldIds,
  presetOf,
  resolveFieldIds,
  PRINT_FIELD_SCHEMA,
} from '@/lib/print-fields'

describe('打印字段配置（issue #10475）', () => {
  it('未配置 / 坏值 ⇒ 默认全部字段（既有纸面不变）', () => {
    for (const doc of ['quotation', 'sales', 'processing'] as const) {
      expect(resolveFieldIds(doc, undefined)).toEqual(new Set(allFieldIds(doc)))
      expect(resolveFieldIds(doc, null as unknown as string[])).toEqual(new Set(allFieldIds(doc)))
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

describe('打印字段预设（issue #10488）', () => {
  it('标准 = 全选；精简 = 表头 + 明细列 + 金额汇总/页脚/收款码/套标题', () => {
    for (const doc of ['quotation', 'sales', 'processing'] as const) {
      expect(presetFieldIds(doc, 'standard')).toEqual(allFieldIds(doc))
      const compact = new Set(presetFieldIds(doc, 'compact'))
      expect(compact.has('customer')).toBe(true)
      expect(compact.has('col.code')).toBe(true)
      expect(compact.has('wash')).toBe(false)
      expect(compact.has('installRoom')).toBe(false)
      expect(compact.has('manualFee')).toBe(false)
      expect(compact.has('summary')).toBe(PRINT_FIELD_SCHEMA[doc].some((f) => f.id === 'summary'))
      if (doc === 'processing') expect(compact.has('setLabel')).toBe(true)
    }
  })

  it('识别已保存配置属于哪个预设；部分自定义返回 custom', () => {
    for (const doc of ['quotation', 'sales', 'processing'] as const) {
      expect(presetOf(doc, undefined)).toBe('standard')
      expect(presetOf(doc, allFieldIds(doc))).toBe('standard')
      expect(presetOf(doc, presetFieldIds(doc, 'compact'))).toBe('compact')
      expect(presetOf(doc, ['customer', 'col.code'])).toBe('custom')
    }
  })
})
