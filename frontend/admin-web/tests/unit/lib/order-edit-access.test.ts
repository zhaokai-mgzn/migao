// case_ids: OR-080
/**
 * 修改订单入口显隐（issue #10387）：与后端内容编辑闸门同口径，且已取消的作业单不算活跃。
 */
import { describe, it, expect } from 'vitest'
import { canEditOrderContent } from '@/lib/order-edit-access'

describe('canEditOrderContent（issue #10387）', () => {
  it('待付款：无作业单 / 已取消作业单 / 初始化态作业单 ⇒ 可改；已发加工及之后 ⇒ 不可改', () => {
    const order = { status: 'pending' } as any
    expect(canEditOrderContent(order, null)).toBe(true)
    expect(canEditOrderContent(order, { status: 'cancelled' } as any)).toBe(true)
    expect(canEditOrderContent(order, { status: 'generated' } as any)).toBe(true)
    for (const poStatus of ['issued', 'in_processing', 'completed', 'outbound_completed']) {
      expect(canEditOrderContent(order, { status: poStatus } as any)).toBe(false)
    }
  })

  it('已确认 / 生产中：只有初始化态作业单允许改', () => {
    for (const status of ['confirmed', 'producing', 'packed']) {
      const order = { status } as any
      expect(canEditOrderContent(order, null)).toBe(false)
      expect(canEditOrderContent(order, { status: 'cancelled' } as any)).toBe(false)
      expect(canEditOrderContent(order, { status: 'generated' } as any)).toBe(true)
      expect(canEditOrderContent(order, { status: 'issued' } as any)).toBe(false)
    }
  })

  it('已发货 / 已完成 / 已取消 / 已作废：一律不可改', () => {
    for (const status of ['shipped', 'completed', 'cancelled']) {
      expect(canEditOrderContent({ status } as any, { status: 'generated' } as any)).toBe(false)
    }
    expect(canEditOrderContent({ status: 'pending', voidedAt: '2026-12-22' } as any, null)).toBe(false)
  })
})
