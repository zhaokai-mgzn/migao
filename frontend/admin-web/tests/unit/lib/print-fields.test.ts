// case_ids: UI-189, UI-234, UI-235, UI-250
import { describe, expect, it } from 'vitest'
import {
  allFieldIds,
  balancedFieldIds,
  isBalancedSelection,
  normalizePrintFieldsConfig,
  pickedColumnIds,
  resolveFieldIds,
  PRINT_FIELD_SCHEMA,
  PRINT_FIELD_DOCS,
  PRINT_FIELD_DOC_LABELS,
} from '@/lib/print-fields'

describe('打印字段配置（issue #10475）', () => {
  it('未配置 / 坏值 ⇒ 默认「省纸 + 关键信息」平衡字段（不是全字段，也不是极简）', () => {
    for (const doc of ['quotation', 'sales', 'processing', 'fabric'] as const) {
      expect(resolveFieldIds(doc, undefined)).toEqual(new Set(balancedFieldIds(doc)))
      expect(resolveFieldIds(doc, null as unknown as string[])).toEqual(new Set(balancedFieldIds(doc)))
      const fields = resolveFieldIds(doc, undefined)
      expect(fields.has('customer')).toBe(true)
      expect(fields.has(doc === 'sales' ? 'col.code' : 'col.spec')).toBe(true)
      expect(fields.has('wash')).toBe(false)
      expect(fields.has('gapNote')).toBe(false)
      // 关键信息不能因为省纸被拿掉
      if (doc !== 'processing' && doc !== 'fabric') {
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

  it('store 归一：只为四份单据保留字符串数组，且明细列兜底', () => {
    const normalized = normalizePrintFieldsConfig({
      quotation: ['customer', 'col.code', 123],
      sales: 'not-an-array',
      fabric: ['phone', 'col.code'],
      unknownDoc: ['x'],
    })
    expect(normalized.quotation).toEqual(['customer', 'col.spec'])
    expect(normalized.sales).toBeUndefined()
    expect(normalized.fabric).toEqual(['phone', 'col.spec'])
    expect((normalized as Record<string, unknown>).unknownDoc).toBeUndefined()
  })

  it('加工单与面料单是两份独立单据：标签分开、配置互不串用（issue #10554）', () => {
    expect(PRINT_FIELD_DOCS).toEqual(['quotation', 'sales', 'processing', 'fabric'])
    expect(PRINT_FIELD_DOC_LABELS.processing).toBe('加工单')
    expect(PRINT_FIELD_DOC_LABELS.fabric).toBe('面料单')

    const normalized = normalizePrintFieldsConfig({
      processing: ['customer', 'col.code'],
      fabric: ['phone', 'col.code'],
    })
    expect(normalized.processing).toEqual(['customer', 'col.spec'])
    expect(normalized.fabric).toEqual(['phone', 'col.spec'])
    expect(PRINT_FIELD_SCHEMA.fabric.map((f) => f.id)).toContain('col.spec')
    // issue #11008：加工单不提供安装小区，面料单保留
    expect(PRINT_FIELD_SCHEMA.processing.map((f) => f.id)).not.toContain('installCommunity')
    expect(PRINT_FIELD_SCHEMA.fabric.map((f) => f.id)).toContain('installCommunity')
  })
})

describe('打印字段单据标签类级守卫（issue #10554）', () => {
  it('每份单据各自一个标签：标签不得把多份单据合并展示，且互不重名', () => {
    const labels = PRINT_FIELD_DOCS.map((doc) => PRINT_FIELD_DOC_LABELS[doc])
    for (const label of labels) {
      expect(label.trim()).not.toBe('')
      expect(label).not.toMatch(/[\/、,，+()（）]/)
    }
    expect(new Set(labels).size).toBe(labels.length)
    expect(new Set(PRINT_FIELD_DOCS).size).toBe(PRINT_FIELD_DOCS.length)
  })
})

describe('打印字段平衡默认（issue #10491）', () => {
  it('平衡默认 = 全字段去掉水洗唛补充/未采集说明；保留安装位置、加工费、自定义加工费、汇总', () => {
    for (const doc of ['quotation', 'sales', 'processing', 'fabric'] as const) {
      const balanced = new Set(balancedFieldIds(doc))
      expect(balanced.has('customer')).toBe(true)
      expect(balanced.has(doc === 'sales' ? 'col.code' : 'col.spec')).toBe(true)
      expect(balanced.has('setLabel')).toBe(PRINT_FIELD_SCHEMA[doc].some((f) => f.id === 'setLabel'))
      expect(balanced.has('wash')).toBe(false)
      expect(balanced.has('gapNote')).toBe(false)
      // issue #11012：加工单「加工方式 / 特殊选项」字段已移除（工艺加工格与报价单逐字一致）
      expect(balanced.has('craft')).toBe(false)
      expect(PRINT_FIELD_SCHEMA[doc].some((f) => f.id === 'craft')).toBe(false)
      const excluded = PRINT_FIELD_SCHEMA[doc].filter(
        (f) => f.id === 'wash' || f.id === 'gapNote'
      ).length
      expect(balanced.size).toBe(allFieldIds(doc).length - excluded)
    }
  })

  it('识别是否平衡默认：未配置 / 平衡集合为 true，部分自定义为 false', () => {
    for (const doc of ['quotation', 'sales', 'processing', 'fabric'] as const) {
      expect(isBalancedSelection(doc, undefined)).toBe(true)
      expect(isBalancedSelection(doc, balancedFieldIds(doc))).toBe(true)
      expect(isBalancedSelection(doc, allFieldIds(doc))).toBe(false)
      expect(isBalancedSelection(doc, ['customer', 'col.code'])).toBe(false)
    }
  })
})


describe('旧打印字段配置迁移（issue #11064）', () => {
  it('加工单/面料单旧 col.quantity ⇒ 用料项目 + 用料数量', () => {
    for (const doc of ['processing', 'fabric'] as const) {
      const fields = resolveFieldIds(doc, ['customer', 'col.quantity'])
      expect(fields.has('col.material')).toBe(true)
      expect(fields.has('col.meters')).toBe(true)
      expect(fields.has('col.quantity')).toBe(false)
    }
  })

  it('报价单旧 col.fee ⇒ 用料项目 + 用料数量 + 单价 + 小计', () => {
    const fields = resolveFieldIds('quotation', ['customer', 'col.fee'])
    expect(fields.has('col.material')).toBe(true)
    expect(fields.has('col.meters')).toBe(true)
    expect(fields.has('col.unitPrice')).toBe(true)
    expect(fields.has('col.subtotal')).toBe(true)
    expect(fields.has('col.fee')).toBe(false)
  })
})
