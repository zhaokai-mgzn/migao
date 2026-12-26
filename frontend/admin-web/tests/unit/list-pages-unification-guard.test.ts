// case_ids: UI-086, UI-165
/**
 * 列表页统一形态类级守卫（issue #10561）。
 *
 * 用户 2026-12-26 裁定：
 * 1. 所有列表页去掉固定高度、内部上下滚动（改回页面自然滚动），当前页固定 20 条；
 * 2. 表头字段全部左对齐，字号 / 粗细 / 底色统一（design-baseline：neutral-50 底、text-sm、600 字重、neutral-600）；
 * 3. 列表行只认「真正的单击」，横向滑动 / 拖拽不触发行跳转。
 *
 * 本判据守「形态」；数值与行为由各页面测试 + 真实浏览器验收兜底。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

const LIST_PAGES = [
  'after-sales/page.tsx',
  'approvals/page.tsx',
  'categories/page.tsx',
  'customers/page.tsx',
  'employees/page.tsx',
  'finance/page.tsx',
  'inbound-orders/page.tsx',
  'knowledge/page.tsx',
  'notifications/page.tsx',
  'orders/page.tsx',
  'outbound-orders/page.tsx',
  'price-books/page.tsx',
  'production/page.tsx',
  'production/remnants/page.tsx',
  'production/saving-board/page.tsx',
  'products/page.tsx',
  'purchase-orders/page.tsx',
  'quality-inspections/page.tsx',
  'rework-orders/page.tsx',
  'roles/page.tsx',
  'shipments/page.tsx',
  'stock-ledger/page.tsx',
  'stocktakes/page.tsx',
  'suppliers/page.tsx',
  'production/piecework/page.tsx',
  'production/pool/page.tsx',
  'production/material-shortage/page.tsx',
  'settings/memories/page.tsx',
  'settings/audit-logs/page.tsx',
]

const read = (rel: string) => fs.readFileSync(path.join(ROOT, 'src/app/(dashboard)', rel), 'utf8')

describe('列表页统一形态（issue #10561）', () => {
  it('列表页不再使用「固定高度 + 内部上下滚动」容器', () => {
    for (const rel of LIST_PAGES) {
      const src = read(rel)
      expect(src, `${rel} 仍有 min-h-0 flex-1 固定高度链`).not.toMatch(/min-h-0\s+flex-1/)
      // 主表头不再吸顶（sticky top-0 是内部纵向滚动时代的形态）
      expect(src, `${rel} 的表头仍在 sticky top-0 吸顶`).not.toMatch(/sticky\s+top-0/)
    }
  })

  it('表头字段统一：左对齐 / text-sm / 600 字重 / neutral-600 / neutral-50 底 / nowrap', () => {
    const missing: string[] = []
    for (const rel of LIST_PAGES) {
      const src = read(rel)
      for (const match of src.matchAll(/<th\b[^>]*className="([^"]*)"/g)) {
        const cls = match[1]
        const ok = [
          'bg-neutral-50',
          'px-4',
          'py-3',
          'text-left',
          'text-sm',
          'font-semibold',
          'text-neutral-600',
          'whitespace-nowrap',
        ].every((token) => cls.includes(token))
        if (!ok) missing.push(`${rel} :: ${cls}`)
      }
    }
    expect(missing, `以下表头不符合统一规格：\n${missing.join('\n')}`).toEqual([])
  })

  it('每页固定 20 条：统一常量 = 20，且不再有每页条数切换器', () => {
    const listPage = fs.readFileSync(path.join(ROOT, 'src/lib/list-page.ts'), 'utf8')
    expect(listPage).toMatch(/export const LIST_PAGE_SIZE = 20/)
    for (const rel of [...LIST_PAGES, 'orders/page.tsx']) {
      expect(read(rel), `${rel} 仍提供每页条数切换`).not.toContain('onPageSizeChange')
    }
    expect(fs.readFileSync(path.join(ROOT, 'src/components/products/ProductTable.tsx'), 'utf8')).not.toContain('onPageSizeChange')
  })

  it('列表页不再被布局锁成一屏定高（h-dvh + overflow-hidden 只留给在线接待）', () => {
    const layout = fs.readFileSync(path.join(ROOT, 'src/app/(dashboard)/layout.tsx'), 'utf8')
    const fullHeightLine = layout
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith('const isFullHeightPage'))
    expect(fullHeightLine, '找不到 isFullHeightPage 声明').toBe(
      "const isFullHeightPage = pathname.startsWith('/agent-workspace/human-sessions')",
    )
  })

  it('行点击守卫已接入：共享 Table / 销售订单表 / 售后工单行，滑动不触发行跳转', () => {
    const table = fs.readFileSync(path.join(ROOT, 'src/components/ui/Table.tsx'), 'utf8')
    const orders = fs.readFileSync(path.join(ROOT, 'src/components/orders/OrderTable.tsx'), 'utf8')
    const afterSales = read('after-sales/page.tsx')
    expect(table).toContain('useRowClickGuard')
    expect(orders).toContain('useRowClickGuard')
    expect(afterSales).toContain('useRowClickGuard')
    // 判据不能只是「名字在文件里」：销售订单行/售后行必须挂到守卫的回调上
    expect(orders).toContain('rowClickGuard.handleRowClick(order, event)')
    expect(afterSales).toContain('rowClickGuard.handleRowClick(ticket, event)')
    expect(table).toContain('rowClickGuard.handleRowClick(record, event)')
  })
})
