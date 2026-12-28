// case_ids: UI-192
/**
 * 类级元守卫：**所有列表页「操作」列按钮竖排**（2026-12-27 用户裁定，issue #10612）。
 *
 * 订单列表已按「主行动在上、其余动作逐条在下」竖排。本守卫把同一形态推广到全部列表操作面：
 * ① 扫描出的每个「操作」列动作面都在册（新列表页漏改会红）；
 * ② 多动作操作列的容器必须是 `flex flex-col items-start gap-1 whitespace-nowrap`；
 * ③ 单动作操作列（无需包装）单独列册，避免把「只有一个按钮」误判成未竖排。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rowActionSites, actionItemTagsFromSource } from '../../scripts/row-action-flat-scan.mjs'

const ADMIN_WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 多动作操作列：容器上有 testid，必须竖排（与 OrderTable 同形） */
const STACKED_ACTION_SURFACES = [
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
  { file: 'src/components/orders/OrderTable.tsx', testId: 'order-actions-${order.id}' },
  { file: 'src/components/production-config/FeeCombinationsPanel.tsx', testId: 'fee-combination-actions-${id}' },
  { file: 'src/components/production-config/ProcessingItemsPanel.tsx', testId: 'processing-item-actions-${item.id}' },
  { file: 'src/components/products/ProductTable.tsx', testId: 'product-actions-${record.id}' },
  { file: 'src/components/stock/WarehouseLocationPanel.tsx', testId: 'warehouse-location-actions-${row.id}' },
] as const

/** 单动作操作列：按钮只有一个，天然满足竖排；仍纳入在册检查，防止新增横向按钮组 */
const SINGLE_ACTION_SURFACES = [
  'src/app/(dashboard)/after-sales/page.tsx',
  'src/app/(dashboard)/inbound-orders/page.tsx',
  'src/app/(dashboard)/knowledge/PlaybookPanel.tsx',
  'src/app/(dashboard)/production/pool/page.tsx',
  'src/app/(dashboard)/settings/memories/page.tsx',
  'src/app/(dashboard)/shipments/page.tsx',
  'src/app/(dashboard)/stocktakes/page.tsx',
  'src/components/production-config/OperationPricePanel.tsx',
  'src/components/production/QualityCheckPanel.tsx',
  'src/components/settings/OptionCatalogPanel.tsx',
] as const

const STACK_TOKENS = ['flex', 'flex-col', 'items-start', 'gap-1', 'whitespace-nowrap']

function read(file: string): string {
  return fs.readFileSync(path.join(ADMIN_WEB_ROOT, file), 'utf8')
}

describe('类级守卫：全列表操作列按钮竖排（issue #10612）', () => {
  it('① 扫描到的「操作」列动作面全部在册（新增列表页必须归类）', () => {
    const scanned = rowActionSites(ADMIN_WEB_ROOT).sites.map((s) => s.key).sort()
    const expected = [
      ...STACKED_ACTION_SURFACES.map((s) => s.file),
      ...SINGLE_ACTION_SURFACES,
    ].sort()
    expect(scanned, '扫描结果与竖排/单动作清单不一致 ⇒ 新页面漏改或清单过时').toEqual(expected)
  })

  it('② 多动作操作列容器都是 flex-col + items-start + gap-1 + whitespace-nowrap', () => {
    for (const { file, testId } of STACKED_ACTION_SURFACES) {
      const source = read(file)
      const marker = `data-testid={\`${testId}\`}`
      const markerIndex = source.indexOf(marker)
      expect(markerIndex, `${file} 找不到操作容器 ${marker}`).toBeGreaterThan(-1)
      const tagStart = source.lastIndexOf('<div', markerIndex)
      expect(tagStart, `${file} 的操作容器不是 <div>`).toBeGreaterThan(-1)
      const tag = source.slice(tagStart, markerIndex)
      const classes = (tag.match(/className="([^"]*)"/)?.[1] ?? '').split(/\s+/)
      for (const token of STACK_TOKENS) {
        expect(classes, `${file} 操作容器缺少 ${token}`).toContain(token)
      }
      expect(classes, `${file} 操作容器仍在横排`).not.toContain('items-center')
      expect(classes, `${file} 操作容器仍在横排`).not.toContain('flex-row')
    }
  })

  it('③ 操作列行内动作统一为 RowActionLink 文字链（不混用 Button / 裸 button）', () => {
    const files = [...STACKED_ACTION_SURFACES.map((s) => s.file), ...SINGLE_ACTION_SURFACES]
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
