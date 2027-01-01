// case_ids: UI-053, UI-062, UI-065
/**
 * 类级守卫（issue #10000）：报价单 / 销售单的加工费展示必须同口径 ——
 * 主「加工费 / 加工组合」行 +「自定义加工费 / 其他费用」行都从 `@/lib/order-fee-display` 这一份真值读，
 * 主加工费一律 = `processingFee − manualFeeTotal`（不双算）。
 *
 * 病理：销售单曾只有自定义加工费子行、没有主加工费行 —— 应收取 2,533.90，
 * 面料 2,234.40 + 自定义 166.50 只能对上 2,400.90，差 133.00 无出处。
 *
 * 判据：
 * 1. 报价单 / 销售单都 import `manualFeeRowsOf` / `manualFeeTotalOf` / `readFeeDetail`；
 * 2. 两处都按 `processingFee − manualFeeTotal` 算主加工费（同一字符串源码口径）；
 * 3. 红证：删掉销售单的差减 ⇒ 必命中；只写注释不算。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripTsComments } from '../../scripts/print-doc-zero-fallback-scan.mjs'

const ROOT = process.cwd()

export const FEE_DOCS = [
  'src/components/orders/QuotationDoc.tsx',
  'src/components/orders/SalesDoc.tsx',
] as const

const FEE_HELPERS = ['manualFeeRowsOf', 'manualFeeTotalOf', 'readFeeDetail'] as const

/** 一份单据的费用口径违规点；空数组 = 合规 */
export function feeDisplayFindings(source: string): string[] {
  const code = stripTsComments(source)
  const hits: string[] = []
  for (const helper of FEE_HELPERS) {
    const importRe = new RegExp(
      `import\\s*\\{[^}]*\\b${helper}\\b[^}]*\\}\\s*from\\s*['"]@/lib/order-fee-display['"]`
    )
    if (!importRe.test(code)) hits.push(`未从 @/lib/order-fee-display import ${helper}`)
  }
  if (!/processingFee\s*-\s*manualFeeTotal/.test(code)) {
    hits.push('主加工费未按 processingFee − manualFeeTotal 计算')
  }
  if (!code.includes('加工费') && !code.includes('加工组合')) {
    hits.push('缺少主「加工费 / 加工组合」展示')
  }
  // issue #10911：报价单把「自定义加工费」改名为「其他费用」；销售单仍用旧文案，二者至少有一个
  if (!code.includes('自定义加工费') && !code.includes('其他费用')) {
    hits.push('缺少「自定义加工费」/「其他费用」展示')
  }
  return hits
}

describe('纸面加工费口径守卫（issue #10000）', () => {
  it('报价单 / 销售单同口径：同一份 helper + 主加工费扣除自定义合计', () => {
    for (const rel of FEE_DOCS) {
      expect(feeDisplayFindings(readFileSync(join(ROOT, rel), 'utf-8')), rel).toEqual([])
    }
  })

  it('红证：删掉销售单的差减 / 自定义标签 ⇒ 必命中；注释里的说明不顶数', () => {
    const good = `
      import { manualFeeRowsOf, manualFeeTotalOf, readFeeDetail } from '@/lib/order-fee-display'
      const x = processingFee - manualFeeTotal
      const label = '自定义加工费'
      const main = '加工费'
    `
    expect(feeDisplayFindings(good)).toEqual([])
    const noSubtract = `
      import { manualFeeRowsOf, manualFeeTotalOf, readFeeDetail } from '@/lib/order-fee-display'
      const x = processingFee
      const label = '自定义加工费'
      const main = '加工费'
    `
    expect(feeDisplayFindings(noSubtract)).toContain('主加工费未按 processingFee − manualFeeTotal 计算')
    const commentOnly = `
      import { manualFeeRowsOf, manualFeeTotalOf, readFeeDetail } from '@/lib/order-fee-display'
      // processingFee - manualFeeTotal
      const label = '自定义加工费'
      const main = '加工费'
    `
    expect(feeDisplayFindings(commentOnly)).toContain('主加工费未按 processingFee − manualFeeTotal 计算')
  })
})
