// case_ids: DA-005, UI-003, UI-004
/**
 * 类级元守卫（issue #10566 F4 / F10 / F15 / F19）：经营看板的**文案口径**不许回退。
 *
 * 每条都是「实例判据在别处 + 本文件负责**让同类进不来**」的元守卫：
 *
 * | 发现 | 规则（源码级，机械可判） | 实例判据 |
 * |---|---|---|
 * | F4 | 看板面不得再出现无分母的「含加工订单占 X%」 | `TodayOverviewBar.test.tsx`（buildInsightSentence 矩阵）|
 * | F10 | 新鲜度不得写回 `PageHeader` 的 `subtitle`；`数据更新时间` 必须落在可见的 `dashboard-freshness` 上 | `dashboard.test.tsx`（可见 + 紧邻刷新按钮 + 加载/失败态）|
 * | F15 | 看板面不得再出现「待支付 / 待买家付款」；待付款卡用 `OrderStatusLabels.pending_payment` 同词 | `dashboard.test.tsx`（卡标题 = 统一口径）|
 * | F19 | 子集卡不得再用悬空的 `note="其中"` | `dashboard.test.tsx`（副标题自解释）|
 *
 * 射程 = `src/app/(dashboard)/dashboard/page.tsx` + `src/components/dashboard/` 下全部 `.tsx`
 * （本包白名单文件族）；其它包的页面由各自任务包负责，不在本台账内。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const PAGE = 'src/app/(dashboard)/dashboard/page.tsx'
const COMPONENTS_DIR = 'src/components/dashboard'

/** 去掉注释但保留行号（块注释换空格、换行保留）。判断 F15 时**不**去注释：连注释里也不许留旧叫法。 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

function collectTsx(dir: string): string[] {
  const abs = join(ROOT, dir)
  const out: string[] = []
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      if (entry === 'node_modules' || entry === '__tests__' || entry.startsWith('.')) continue
      const p = join(d, entry)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.tsx')) out.push(relative(ROOT, p))
    }
  }
  if (statSync(abs).isDirectory()) walk(abs)
  return out
}

interface SourceFile {
  file: string
  source: string
}

/** 看板文件族（真实源码；测试内探针用 `{file, source}` 直接喂） */
export function dashboardSources(): SourceFile[] {
  return [PAGE, ...collectTsx(COMPONENTS_DIR)].sort().map((file) => ({
    file,
    source: readFileSync(join(ROOT, file), 'utf-8'),
  }))
}

/** 在源码集合里找死串（原样，不去注释）—— 返回 `<file>:<line>:<命中>` */
export function literalHits(files: SourceFile[], re: RegExp, removeComments: boolean): string[] {
  const out: string[] = []
  for (const { file, source } of files) {
    const text = removeComments ? stripComments(source) : source
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(re)) out.push(`${file}:${i + 1}:${m[0]}`)
    })
  }
  return out
}

/** F4：无分母占比的旧句子（句尾百分比没有说明分母是什么） */
export const F4_BANNED = /含加工订单占/g

/** F15：非统一的待付款叫法（统一口径见 `types/index.ts` 的 `OrderStatusLabels` / `status-chip.ts`） */
export const F15_BANNED = /待支付|待买家付款/g

/** F19：悬空的「其中」副标题 */
export const F19_BANNED = /note\s*=\s*(?:"其中"|'其中'|\{\s*["'`]其中["'`]\s*\})/g

/**
 * F10：新鲜度的**位置**判据。
 * - `数据更新时间` 必须与 `data-testid="dashboard-freshness"` 落在同一行（可见承载元素）；
 * - 页面不得再挂 `subtitle`（2026-12-20 裁定：PageHeader 副标题视觉隐藏，不许把新鲜度藏回去；
 *   放在 PageHeader 的 `actions` 里可以 —— 那一块是可见的，由运行期判据核 `.closest('.sr-only')`）。
 */
export function freshnessPlacementViolations(source: string, file = PAGE): string[] {
  const code = stripComments(source)
  const out: string[] = []
  code.split('\n').forEach((line, i) => {
    if (!line.includes('数据更新时间')) return
    if (!line.includes('data-testid="dashboard-freshness"')) {
      out.push(`${file}:${i + 1}: 新鲜度文案未落在可见的 data-testid="dashboard-freshness" 元素上`)
    }
  })
  if (/\bsubtitle\s*=/.test(code)) {
    out.push(`${file}: 页面不得再挂 subtitle（副标题视觉隐藏，新鲜度必须在可见的 dashboard-freshness 上）`)
  }
  return out
}

describe('类级元守卫（F4/F10/F15/F19）：看板文案口径不许回退', () => {
  it('判据 1（F4）：看板面零「含加工订单占」无分母句子', () => {
    const hits = literalHits(dashboardSources(), F4_BANNED, true)
    expect(
      hits,
      `发现 ${hits.length} 处无分母占比文案（占比必须带分母，如「待发货 42 单中 40 单含加工（95%）」）：\n` +
        hits.map((h) => `  - ${h}`).join('\n'),
    ).toEqual([])
  })

  it('判据 2（F10）：`数据更新时间` 落在可见的 dashboard-freshness 上，页面不挂 subtitle', () => {
    const page = dashboardSources().find((f) => f.file === PAGE)!
    const violations = freshnessPlacementViolations(page.source)
    expect(violations, violations.join('\n')).toEqual([])
  })

  it('判据 3（F15）：看板面零「待支付 / 待买家付款」（含组件源码与注释）', () => {
    const hits = literalHits(dashboardSources(), F15_BANNED, false)
    expect(
      hits,
      `发现 ${hits.length} 处非统一状态叫法（统一口径 = types/index.ts 的 OrderStatusLabels / status-chip.ts：待付款）：\n` +
        hits.map((h) => `  - ${h}`).join('\n'),
    ).toEqual([])
  })

  it('判据 4（F19）：子集卡不得再用悬空的 note="其中"', () => {
    const hits = literalHits(dashboardSources(), F19_BANNED, true)
    expect(
      hits,
      `发现 ${hits.length} 处悬空「其中」副标题（必须自解释，如「待发货 8 单中 3 单含加工」）：\n` +
        hits.map((h) => `  - ${h}`).join('\n'),
    ).toEqual([])
  })

  it('判据 5：射程非空且含 page + dashboard 组件（防空跑自绿）', () => {
    const files = dashboardSources().map((f) => f.file)
    expect(files).toContain(PAGE)
    expect(files.filter((f) => f.startsWith(COMPONENTS_DIR)).length).toBeGreaterThanOrEqual(12)
  })

  it('判据 6a：探针 —— 四类坏形态各自判红', () => {
    expect(literalHits([{ file: 'probe.tsx', source: 'if (pct > 0) parts.push(`含加工订单占 ${pct}%`)' }], F4_BANNED, true)).toHaveLength(1)
    expect(literalHits([{ file: 'probe.tsx', source: '<PendingCard title="待支付订单" />' }], F15_BANNED, false)).toHaveLength(1)
    expect(literalHits([{ file: 'probe.tsx', source: '<PendingCard note="其中" />' }], F19_BANNED, true)).toHaveLength(1)
    expect(
      freshnessPlacementViolations(
        '<PageHeader title="经营报表" subtitle={`数据更新时间：${t}`} actions={<button>刷新</button>} />',
      ),
    ).not.toEqual([])
    expect(
      freshnessPlacementViolations(
        '<PageHeader title="经营报表" subtitle="数据更新时间" actions={<button>刷新</button>} />',
      ),
    ).not.toEqual([])
    expect(freshnessPlacementViolations('<span>数据更新时间：{t}</span>')).not.toEqual([])
  })

  it('判据 6b：探针 —— 合规形态不判红', () => {
    expect(literalHits([{ file: 'probe.tsx', source: 'parts.push(`待发货 42 单中 40 单含加工（95%）`)' }], F4_BANNED, true)).toEqual([])
    expect(literalHits([{ file: 'probe.tsx', source: '<PendingCard title="待付款订单" />' }], F15_BANNED, false)).toEqual([])
    expect(literalHits([{ file: 'probe.tsx', source: '<PendingCard note="待发货中含加工" />' }], F19_BANNED, true)).toEqual([])
    expect(
      freshnessPlacementViolations(
        '<PageHeader title="经营报表" actions={<><span data-testid="dashboard-freshness">数据更新时间：{t}</span><button>刷新</button></>} />',
      ),
    ).toEqual([])
  })
})
