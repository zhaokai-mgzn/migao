// case_ids: UI-192
/**
 * 类级元守卫：**列表页「操作」列动作形态统一**（2026-12-27 issue #10612；
 * 2026-12-28 issue #10758 仅员工 / 工人档案水平；2026-12-28 issue #10789 改判：
 * **除商品管理 / 订单管理外**，其余列表「操作」列统一为员工列表风格 —— RowActionLink 文字链 + 横向排列）。
 *
 * ① 扫描出的每个「操作」列动作面都在册（新增列表页漏改会红）；
 * ② 商品管理 / 订单管理（排除面）保持竖排 `flex flex-col items-start gap-1 whitespace-nowrap`；
 * ③ 其余多动作操作列容器必须水平排列 `flex items-center gap-1 whitespace-nowrap`；
 * ④ 单动作操作列（无需包装）单独列册，避免把「只有一个动作」误判成未横排；
 * ⑤ 操作列动作面内的可点元素只允许 `RowActionLink`，不得混用 `Button` / 裸 `<button>`（行内编辑 input 除外）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rowActionSites, actionItemTagsFromSource } from '../../scripts/row-action-flat-scan.mjs'

const ADMIN_WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 排除面：商品管理 / 订单管理保持竖排（用户指令：不改这两个列表） */
const VERTICAL_ACTION_SURFACES = [
  { file: 'src/components/orders/OrderTable.tsx', testId: 'order-actions-${order.id}' },
  { file: 'src/components/products/ProductTable.tsx', testId: 'product-actions-${record.id}' },
] as const

/** 多动作操作列：员工列表风格（水平文字链） */
const HORIZONTAL_ACTION_SURFACES = [
  { file: 'src/app/(dashboard)/approvals/page.tsx', testId: 'approval-actions-${row.id}' },
  { file: 'src/app/(dashboard)/employees/page.tsx', testId: 'employee-actions-${record.id}' },
  { file: 'src/app/(dashboard)/knowledge/KnowledgeGapPanel.tsx', testId: 'knowledge-gap-actions-${gap.id}' },
  { file: 'src/app/(dashboard)/knowledge/page.tsx', testId: 'knowledge-actions-${entry.id}' },
  { file: 'src/app/(dashboard)/production/page.tsx', testId: 'production-actions-${po.id}' },
  { file: 'src/app/(dashboard)/production/piecework/page.tsx', testId: 'settlement-actions-${row.id}' },
  { file: 'src/app/(dashboard)/purchase-orders/page.tsx', testId: 'purchase-actions-${o.poNo}' },
  { file: 'src/app/(dashboard)/rework-orders/page.tsx', testId: 'rework-actions-${row.id}' },
  { file: 'src/app/(dashboard)/suppliers/page.tsx', testId: 'supplier-actions-${s.id}' },
  { file: 'src/components/employees/WorkerProfilesPanel.tsx', testId: 'worker-actions-${record.id}' },
  { file: 'src/components/production-config/FeeCombinationsPanel.tsx', testId: 'fee-combination-actions-${id}' },
  { file: 'src/components/production-config/ProcessingItemsPanel.tsx', testId: 'processing-item-actions-${item.id}' },
  { file: 'src/components/stock/WarehouseLocationPanel.tsx', testId: 'warehouse-location-actions-${row.id}' },
] as const

/** 单动作操作列：只有一个动作；仍纳入在册检查，防止新增未归类按钮组 */
const SINGLE_ACTION_SURFACES = [
  'src/app/(dashboard)/customers/page.tsx',
  'src/app/(dashboard)/after-sales/page.tsx',
  'src/app/(dashboard)/inbound-orders/page.tsx',
  'src/app/(dashboard)/knowledge/PlaybookPanel.tsx',
  'src/app/(dashboard)/production/pool/page.tsx',
  'src/app/(dashboard)/settings/memories/page.tsx',
  'src/app/(dashboard)/shipments/page.tsx',
  'src/app/(dashboard)/stocktakes/page.tsx',
  'src/components/production-config/OperationPricePanel.tsx',
  'src/components/production/ProductionProgressTable.tsx',
  'src/components/production/QualityCheckPanel.tsx',
  'src/components/settings/OptionCatalogPanel.tsx',
] as const

const VERTICAL_TOKENS = ['flex', 'flex-col', 'items-start', 'gap-1', 'whitespace-nowrap']
const HORIZONTAL_TOKENS = ['flex', 'items-center', 'gap-1', 'whitespace-nowrap']

function read(file: string): string {
  return fs.readFileSync(path.join(ADMIN_WEB_ROOT, file), 'utf8')
}

function containerClasses(file: string, testId: string): string[] {
  const source = read(file)
  const marker = `data-testid={\`${testId}\`}`
  const markerIndex = source.indexOf(marker)
  expect(markerIndex, `${file} 找不到操作容器 ${marker}`).toBeGreaterThan(-1)
  const tagStart = source.lastIndexOf('<div', markerIndex)
  expect(tagStart, `${file} 的操作容器不是 <div>`).toBeGreaterThan(-1)
  const tag = source.slice(tagStart, markerIndex)
  return (tag.match(/className="([^"]*)"/)?.[1] ?? '').split(/\s+/)
}

describe('类级守卫：列表操作列动作形态统一（issue #10612 / #10758 / #10789）', () => {
  it('① 扫描到的「操作」列动作面全部在册（新增列表页必须归类）', () => {
    const scanned = rowActionSites(ADMIN_WEB_ROOT).sites.map((s) => s.key).sort()
    const expected = [
      ...VERTICAL_ACTION_SURFACES.map((s) => s.file),
      ...HORIZONTAL_ACTION_SURFACES.map((s) => s.file),
      ...SINGLE_ACTION_SURFACES,
    ].sort()
    expect(scanned, '扫描结果与竖排/水平/单动作清单不一致 ⇒ 新页面漏改或清单过时').toEqual(expected)
  })

  it('② 商品管理 / 订单管理（排除面）操作列保持竖排', () => {
    for (const { file, testId } of VERTICAL_ACTION_SURFACES) {
      const classes = containerClasses(file, testId)
      for (const token of VERTICAL_TOKENS) {
        expect(classes, `${file} 排除面操作容器缺少 ${token}`).toContain(token)
      }
      expect(classes, `${file} 排除面操作容器被改成横排`).not.toContain('items-center')
    }
  })

  it('③ 其余多动作操作列统一为员工列表风格（水平排列）', () => {
    for (const { file, testId } of HORIZONTAL_ACTION_SURFACES) {
      const classes = containerClasses(file, testId)
      for (const token of HORIZONTAL_TOKENS) {
        expect(classes, `${file} 操作容器缺少 ${token}`).toContain(token)
      }
      expect(classes, `${file} 操作容器不是水平排列`).not.toContain('flex-col')
      expect(classes, `${file} 操作容器不是水平排列`).not.toContain('items-start')
    }
  })

  it('④ 操作列行内动作统一为 RowActionLink 文字链（不混用 Button / 裸 button）', () => {
    const files = [
      ...VERTICAL_ACTION_SURFACES.map((s) => s.file),
      ...HORIZONTAL_ACTION_SURFACES.map((s) => s.file),
      ...SINGLE_ACTION_SURFACES,
    ]
    for (const file of files) {
      const tags = actionItemTagsFromSource(read(file), { file })
      expect(tags, `${file} 操作列必须至少有一个 RowActionLink 动作`).toContain('RowActionLink')
      expect(
        tags.filter((tag) => tag === 'Button' || tag === 'button'),
        `${file} 操作列不得再混用 Button / 裸 button（统一走 RowActionLink）`,
      ).toEqual([])
    }
  })
})
