// case_ids: UI-189
import { describe, expect, it } from 'vitest'
import {
  allFieldIds,
  normalizePrintFieldsConfig,
  pickedColumnIds,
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
