// case_ids: UI-020, UI-186
/**
 * 订单列表表头/操作列密度守卫（issue #10587 / #10591 / #10594）。
 *
 * 2026-12-26 用户连续裁定：操作列去掉关闭订单并纵向排列、备注最后；列表字段收敛为 10 列
 * （去掉加急 / 打印 / 采购明细 / 实收款），操作只保留收款 / 去发货 / 备注 / 查看详情 / 关闭订单 / 处理退款。
 * 本守卫钉住源码形态，防止回退。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const ORDER_TABLE = fs.readFileSync(
  path.join(ROOT, 'src/components/orders/OrderTable.tsx'),
  'utf8',
)

describe('订单列表表头/操作列密度（issue #10587 / #10594）', () => {
  it('旧列（加急 / 打印 / 采购明细 / 实收款）已从源码下线', () => {
    for (const removed of ['urgent', 'print', 'items', 'actualAmount']) {
      expect(ORDER_TABLE).not.toContain(`case '${removed}':`)
    }
    expect(ORDER_TABLE).not.toContain('采购明细')
    expect(ORDER_TABLE).not.toContain('累计金额(元)')
    expect(ORDER_TABLE).not.toContain('实收款(元)')
  })

  it('行内动作容器水平排列（items-center + gap-3），不再用 flex-col / gap-1', () => {
    const start = ORDER_TABLE.indexOf('data-testid={`order-actions-${order.id}`}')
    expect(start).toBeGreaterThanOrEqual(0)
    const container = ORDER_TABLE.slice(Math.max(0, start - 200), start + 80)
    expect(container).toContain('flex items-center gap-3 whitespace-nowrap')
    expect(container).not.toContain('flex-col')
  })

  it('发货 / 确认收货动作已移除；关闭订单（原作废订单）保留；备注动作排在所有动作最后（issue #10594 / #10610）', () => {
    expect(ORDER_TABLE).not.toContain("key: 'close'")
    expect(ORDER_TABLE).not.toContain("key: 'ship'")
    expect(ORDER_TABLE).not.toContain("key: 'receive'")
    expect(ORDER_TABLE).toContain("label: '关闭订单'")
    expect(ORDER_TABLE).not.toContain("label: '作废订单'")
    expect(ORDER_TABLE).not.toContain("label: '发货'")
    expect(ORDER_TABLE).not.toContain("label: '确认收货'")
    const viewAt = ORDER_TABLE.indexOf("key: 'view'")
    const shipPageAt = ORDER_TABLE.indexOf("key: 'ship-page'")
    const remarkAt = ORDER_TABLE.indexOf("key: 'remark'")
    expect(viewAt).toBeGreaterThanOrEqual(0)
    expect(shipPageAt).toBeGreaterThan(0)
    expect(remarkAt).toBeGreaterThan(shipPageAt)
  })

  it('采购商品列包含商品名称 / 货号 / 加工项 / 单价 / 购买米数（issue #10594）', () => {
    for (const text of ['商品名称', '货号', '加工项：', '单价：', '购买米数：']) {
      expect(ORDER_TABLE).toContain(text)
    }
    expect(ORDER_TABLE).toContain('姓名：')
    expect(ORDER_TABLE).toContain('电话：')
    expect(ORDER_TABLE).toContain('地址：')
  })

  it('订单号字号与货号一致且列留白收紧（issue #10610）', () => {
    expect(ORDER_TABLE).toContain('pl-4 pr-2 py-1 font-mono text-xs text-neutral-800 whitespace-nowrap')
    expect(ORDER_TABLE).toContain('货号 {item.productCode')
    // 去发货页 → 去发货；作废订单 → 关闭订单
    expect(ORDER_TABLE).toContain("label: '去发货'")
    expect(ORDER_TABLE).not.toContain("label: '去发货页'")
    expect(ORDER_TABLE).toContain("label: '关闭订单'")
    expect(ORDER_TABLE).not.toContain("label: '作废订单'")
  })
})
