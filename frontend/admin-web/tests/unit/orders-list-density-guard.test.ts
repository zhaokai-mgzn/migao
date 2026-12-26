// case_ids: UI-020, UI-186
/**
 * 订单列表表头/操作列密度守卫（issue #10587）。
 *
 * 用户 2026-12-26：订单列表表头高度过高、操作区域占得版面过多，参考商品列表页改一版。
 * 根因：①「采购明细」表头两行（标题 + 小字说明）把整行表头撑高；② 行内动作间距 gap-3
 * 比商品列表的 gap-1 大一档。本守卫钉住源码形态，防止回退。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const ORDER_TABLE = fs.readFileSync(
  path.join(ROOT, 'src/components/orders/OrderTable.tsx'),
  'utf8',
)

describe('订单列表表头/操作列密度（issue #10587）', () => {
  it('采购明细表头不得再出现两行 flex-col（说明文字只进 title + sr-only）', () => {
    const start = ORDER_TABLE.indexOf("case 'items':")
    const end = ORDER_TABLE.indexOf("case 'totalAmount':")
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const block = ORDER_TABLE.slice(start, end)
    expect(block).not.toMatch(/flex-col/)
    expect(block).toMatch(/className="sr-only"/)
    expect(block).toMatch(/title="采购明细：名称:单价×数量\+加工费"/)
  })

  it('行内动作容器纵向排列（flex-col + gap-1），不再用横向 gap-3', () => {
    const start = ORDER_TABLE.indexOf('data-testid={`order-actions-${order.id}`}')
    expect(start).toBeGreaterThanOrEqual(0)
    const container = ORDER_TABLE.slice(Math.max(0, start - 200), start + 80)
    expect(container).toContain('flex flex-col items-start gap-1 whitespace-nowrap')
    expect(container).not.toContain('gap-3')
  })

  it('关闭订单动作已移除；备注动作排在所有动作最后（issue #10591）', () => {
    expect(ORDER_TABLE).not.toContain("key: 'close'")
    expect(ORDER_TABLE).not.toContain("label: '关闭订单'")
    const viewAt = ORDER_TABLE.indexOf("key: 'view'")
    const shipPageAt = ORDER_TABLE.indexOf("key: 'ship-page'")
    const remarkAt = ORDER_TABLE.indexOf("key: 'remark'")
    expect(viewAt).toBeGreaterThanOrEqual(0)
    expect(shipPageAt).toBeGreaterThan(0)
    expect(remarkAt).toBeGreaterThan(shipPageAt)
  })
})
