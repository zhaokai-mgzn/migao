// case_ids: OR-081
// @vitest-environment jsdom
/**
 * 下单库存不足提醒的纯函数（issue #10422）。
 *
 * 判据：
 * ① 需要米数按库存口径向上进位到 0.1 米（与后端同一判据；2.7 不能因浮点噪声变 2.8）；
 * ② SKU 总库存不足 ⇒ 行级提醒（商品名 / 需要 / 余量）；
 * ③ 服务端批次预览 `needsBatch && !batchSufficient` ⇒ 原样展示服务端文案（前端不另编口径）；
 * ④ 库存足够 / 不需要批次 / 无预览 ⇒ 不产生提醒（负控）。
 */
import { describe, it, expect } from 'vitest'
import { ceilStockMeters, stockWarningsOf } from '@/lib/order-create/stock-warning'
import type { OrderLineItem } from '@/lib/order-create/types'

const line = (over: Partial<OrderLineItem> = {}): OrderLineItem =>
  ({
    id: 'line-1',
    product: { id: 'p1', name: '遮光窗帘', skus: [] },
    selectedSku: { id: 's1', stock: 10 },
    quantity: 7.6,
    ...over,
  }) as unknown as OrderLineItem

describe('下单库存不足提醒（issue #10422）', () => {
  it('ceilStockMeters：向上进位到 0.1 米，且不被浮点噪声误进位', () => {
    expect(ceilStockMeters(7.6)).toBe(7.6)
    expect(ceilStockMeters(2.7)).toBe(2.7)
    expect(ceilStockMeters(7.61)).toBe(7.7)
    expect(ceilStockMeters(2.75)).toBe(2.8)
    expect(ceilStockMeters(0)).toBe(0)
  })

  it('SKU 总库存不足 ⇒ 提醒含商品名 / 需要米数 / 当前余量', () => {
    const out = stockWarningsOf([line({ selectedSku: { id: 's1', stock: 5 } as never })], null)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('sku')
    expect(out[0].message).toContain('遮光窗帘')
    expect(out[0].message).toContain('7.6')
    expect(out[0].message).toContain('5')
    expect(out[0].message).toContain('库存不足')
  })

  it('SKU 总库存足够 ⇒ 不提醒（负控）', () => {
    expect(stockWarningsOf([line({ selectedSku: { id: 's1', stock: 8 } as never })], null)).toEqual([])
  })

  it('批次预览不足 ⇒ 使用服务端文案（行索引对齐）', () => {
    const out = stockWarningsOf(
      [
        line({ id: 'a', selectedSku: { id: 's1', stock: 100 } as never }),
        line({ id: 'b', persistedProductName: '纱帘', selectedSku: { id: 's2', stock: 100 } as never }),
      ],
      {
        items: [
          { needsBatch: true, batchSufficient: true, message: null },
          { needsBatch: true, batchSufficient: false, message: '服务端：纱帘没有能裁出它的批次' },
        ],
      }
    )
    expect(out).toHaveLength(1)
    expect(out[0].lineId).toBe('b')
    expect(out[0].kind).toBe('batch')
    expect(out[0].message).toBe('服务端：纱帘没有能裁出它的批次')
  })

  it('不需要批次 / 批次足够 / 预览缺席 ⇒ 不产生批次提醒（负控）', () => {
    const lines = [line({ selectedSku: { id: 's1', stock: 100 } as never })]
    expect(stockWarningsOf(lines, null)).toEqual([])
    expect(stockWarningsOf(lines, { items: [{ needsBatch: false, batchSufficient: false }] })).toEqual([])
    expect(stockWarningsOf(lines, { items: [{ needsBatch: true, batchSufficient: true }] })).toEqual([])
  })

  it('SKU stock 缺席（旧数据/替身）⇒ 不凭空提醒', () => {
    expect(stockWarningsOf([line({ selectedSku: { id: 's1' } as never })], null)).toEqual([])
  })
})
