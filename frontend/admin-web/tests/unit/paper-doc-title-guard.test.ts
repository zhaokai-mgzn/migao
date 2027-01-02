// case_ids: UI-053, UI-061, UI-062
/**
 * 类级元守卫（issue #9972）：纸面标题 = **公司名称 + 单据名** —— 三份带标题的纸面单据
 * 必须共用 `PaperDocTitle`，不得各自再拼一份（否则改一处、另两处静默漂移）。
 *
 * 病理：改前公司名单独占一行（`text-sm`）+ 单据名另起一行，用户 2026-12-16 反馈
 * 「打印出来的title缺了公司logo，不如直接……格式就用公司名称+单据名」。
 *
 * 判据：
 * 1. 三份单据（报价单 / 加工单含面料单 / 销售单）必须 import 并渲染 `PaperDocTitle`；
 * 2. 它们自己不得再出现 `useCompanyName` / `doc-company-name`（公司名只在共享组件里拼一次）；
 * 3. 共享组件必须同时含 `doc-title` 与 `doc-company-name`（标题行内嵌企业名）；
 * 4. 注入式红证：旧形态（企业名独立块）必命中；好形态不命中；注释里的反例不命中；
 * 5. 字距统一正常（issue #9995）：共享组件与三处调用方都不得再出现 em 字距。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripTsComments } from '../../scripts/print-doc-zero-fallback-scan.mjs'

/** 带标题的纸面单据（洗水唛抬头是「企业名 / 成品定制」两行，按既有裁定不在本射程） */
export const TITLE_SCOPE = [
  'src/components/orders/QuotationDoc.tsx',
  'src/components/orders/ProcessingDoc.tsx',
  'src/components/orders/SalesDoc.tsx',
  // 加工类型销售单（issue #11086）—— 与其它纸面同一份标题组件 / 同一 hideMeta 口径
  'src/components/orders/ProcessingSalesDoc.tsx',
] as const
export const TITLE_COMPONENT = 'src/components/orders/PaperDocTitle.tsx'

/** 一份单据源码的违规点（纯函数，内存可注入）；空数组 = 合规 */
export function titleBypassFindings(source: string): string[] {
  const code = stripTsComments(source)
  const hits: string[] = []
  if (!/import\s*\{[^}]*\bPaperDocTitle\b[^}]*\}\s*from\s*['"]\.\/PaperDocTitle['"]/.test(code)) {
    hits.push('未从 ./PaperDocTitle import 共享标题组件')
  }
  if (!/<PaperDocTitle\b/.test(code)) hits.push('未渲染 <PaperDocTitle>')
  if (/\buseCompanyName\b/.test(code)) hits.push('仍在单据里自读 useCompanyName')
  if (code.includes('doc-company-name')) hits.push('仍在单据里自印 doc-company-name')
  // issue #10373：单据抬头的地址 / 电话也只允许由共享组件从 context 读，三份单据不得自印
  if (/\buseDocHeader\b/.test(code)) hits.push('仍在单据里自读 useDocHeader')
  if (code.includes('doc-header-meta')) hits.push('仍在单据里自印 doc-header-meta')
  return hits
}

/** 标题字距违规点（issue #9995；纯函数，内存可注入）；空数组 = 合规 */
export function titleLetterSpacingFindings(source: string): string[] {
  return /\btracking-\[[^\]]+\]/.test(stripTsComments(source))
    ? ['标题含 em 字距（tracking-[…]）']
    : []
}

const ROOT = process.cwd()

describe('纸面标题单源守卫（issue #9972）', () => {
  it('三份带标题的纸面单据都走 PaperDocTitle，且不再自拼公司名', () => {
    for (const rel of TITLE_SCOPE) {
      const source = readFileSync(join(ROOT, rel), 'utf-8')
      expect(titleBypassFindings(source), rel).toEqual([])
    }
  })

  it('issue #10965：三份单据抬头都不印地址 / 电话（均传 hideMeta）', () => {
    for (const rel of TITLE_SCOPE) {
      const code = stripTsComments(readFileSync(join(ROOT, rel), 'utf-8'))
      expect(code, rel).toMatch(/<PaperDocTitle\b[^>]*\bhideMeta\b/)
    }
  })

  it('共享组件同时渲染标题行与公司名（顺序：公司名在单据名之前）', () => {
    const code = stripTsComments(readFileSync(join(ROOT, TITLE_COMPONENT), 'utf-8'))
    expect(code).toContain('data-testid="doc-title"')
    expect(code).toContain('data-testid="doc-company-name"')
    expect(code).toContain('useCompanyName()')
    expect(code).toContain('useDocHeader()')
    expect(code).toContain('data-testid="doc-header-meta"')
    expect(code).toContain('{companyName}')
    expect(code).toContain('{title}')
  })

  it('红证：旧形态（企业名独立块 + 单据名另起一行）必被命中；注释里的反例不算', () => {
    const bad = `
      import { useCompanyName } from '@/lib/use-company-name'
      const companyName = useCompanyName()
      const x = (
        <>
          <div data-testid="doc-company-name">{companyName}</div>
          <div className="tracking-[0.5em]">报价单</div>
        </>
      )
    `
    expect(titleBypassFindings(bad).length).toBe(4)
    const good = `
      import { PaperDocTitle } from './PaperDocTitle'
      const x = <PaperDocTitle title="报价单" />
    `
    expect(titleBypassFindings(good)).toEqual([])
    const commentOnly = `
      // import { PaperDocTitle } from './PaperDocTitle'
      /* data-testid="doc-company-name" useCompanyName */
      const x = <PaperDocTitle title="报价单" />
    `
    expect(titleBypassFindings(commentOnly)).toEqual(['未从 ./PaperDocTitle import 共享标题组件'])
  })

  it('所有单据标题字距正常（issue #9995）：共享组件与三处调用方都不得出现 em 字距', () => {
    for (const rel of [TITLE_COMPONENT, ...TITLE_SCOPE]) {
      const source = readFileSync(join(ROOT, rel), 'utf-8')
      expect(titleLetterSpacingFindings(source), rel).toEqual([])
    }
    const componentCode = stripTsComments(readFileSync(join(ROOT, TITLE_COMPONENT), 'utf-8'))
    expect(componentCode).toContain('tracking-normal')
  })

  it('字距红证：旧 tracking-[0.5em] 必命中；注释里的说明不命中', () => {
    expect(titleLetterSpacingFindings('<div className="tracking-[0.5em]">报价单</div>')).toHaveLength(1)
    expect(titleLetterSpacingFindings('// tracking-[0.5em]')).toEqual([])
    expect(titleLetterSpacingFindings('/* tracking-[0.3em] */')).toEqual([])
  })
})
