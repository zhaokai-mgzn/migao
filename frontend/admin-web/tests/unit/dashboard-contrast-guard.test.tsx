// case_ids: DA-005, UI-003, UI-004
/**
 * 类级元守卫（issue #10566 F9）：经营看板浅色底上的**信息性文字**不得再用
 * `neutral-400` / `neutral-500` / `red-500` / `amber-600`（白底对比度 2.28 / 3.28 / 3.76 / 3.19:1，
 * 均未达 WCAG AA 4.5:1）。
 *
 * ## 为什么是「类级」而不是只改这一处
 *
 * F9 的病灶不是某一行，而是**整页的辅助小字都在用 low-contrast 色阶**（看板 page ~20 处 +
 * 仪表盘组件几十处）。只把某一处改深 = 下一个人照抄旧类名 ⇒ 复发。本守卫把「看板面里
 * 信息性文字不许用这些色阶」钉成机械判据：新增一处 ⇒ 具名报红（文件:行:类名）。
 *
 * ## 射程与豁免（照实登记）
 *
 * - 射程 = `src/app/(dashboard)/dashboard/page.tsx` + `src/components/dashboard/` 下全部 `.tsx`
 *   （本包白名单的文件族）；其它包负责的页面（orders / shell / login / reports…）**不在本台账内**。
 * - 豁免形态**只有一种**：token 落在**自闭合图标标签**上（`<Newspaper className="... text-neutral-400" />`）
 *   —— 装饰性图标不是文字，4.5:1 的正文口径不适用（非文本对比度另按 3:1 审）。
 * - 图表网格线 / 硬编码 SVG 色值不是 Tailwind class，天然不在本扫描面；深色底（白字）不在射程。
 * - 不改任何 token 基线值（`tailwind.config.ts` 的 `neutral-400` 数值一字未动）——
 *   只改**使用处**。
 *
 * 判据源：本文件 `contrastViolationsFromSource()`（测试与探针共用同一份规则，不写第二份）。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { render, screen } from '@testing-library/react'
import TodayOverviewBar from '@/components/dashboard/TodayOverviewBar'

const ROOT = process.cwd()
const PAGE = 'src/app/(dashboard)/dashboard/page.tsx'
const COMPONENTS_DIR = 'src/components/dashboard'

/** 去掉注释但**保留行号**（块注释换空格、换行保留）—— 判红要能按行号定位。 */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** 递归收集 `.tsx`（只看产品源码） */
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

/** 看板文件族（本守卫的完整射程） */
export function dashboardScopeFiles(): string[] {
  return [PAGE, ...collectTsx(COMPONENTS_DIR)].sort()
}

/** 低对比度文字色阶：正文口径 4.5:1 不达标的四个（F9 实测读数见文件头） */
const LOW_CONTRAST_TEXT = /\btext-(?:neutral-(?:400|500)|red-500|amber-600)\b/g

/** 自闭合图标标签（只有它上面的低对比度色阶按「装饰图标」豁免） */
const SELF_CLOSING_ICON_TAG = /<[A-Z][A-Za-z0-9]*\s[^<>]*\/>/g

/**
 * 在**一段源码**上找低对比度文字色阶（探针与真实扫描共用）：
 * 返回 `<file>:<line>:<token>`，空数组 = 通过。
 */
export function contrastViolationsFromSource(source: string, file: string): string[] {
  const out: string[] = []
  stripComments(source).split('\n').forEach((line, index) => {
    const iconTags = line.match(SELF_CLOSING_ICON_TAG) ?? []
    for (const match of line.matchAll(LOW_CONTRAST_TEXT)) {
      const token = match[0]
      if (iconTags.some((tag) => tag.includes(token))) continue
      out.push(`${file}:${index + 1}:${token}`)
    }
  })
  return out
}

/** 现取真实文件族的全部违规点（判红可归因、可复算） */
export function findDashboardContrastViolations(): string[] {
  return dashboardScopeFiles().flatMap((file) =>
    contrastViolationsFromSource(readFileSync(join(ROOT, file), 'utf-8'), file),
  )
}

describe('类级元守卫（F9）：看板面信息性文字不得使用 low-contrast 色阶', () => {
  it('判据 1：看板 page + dashboard 组件零低对比度文字色阶（neutral-400/500、red-500、amber-600）', () => {
    const hits = findDashboardContrastViolations()
    expect(
      hits,
      `发现 ${hits.length} 处低对比度文字色阶（白底实测：neutral-400 2.28:1 / neutral-500 3.28:1 / ` +
        `red-500 3.76:1 / amber-600 3.19:1，AA 正文要 4.5:1）。\n` +
        `逐条改用 neutral-600+ / red-600 / amber-700（装饰图标须是自闭合图标标签）：\n` +
        hits.map((h) => `  - ${h}`).join('\n'),
    ).toEqual([])
  })

  it('判据 2：射程非空且包含 page 与全部 dashboard 组件（防文件改名后空跑自绿）', () => {
    const files = dashboardScopeFiles()
    expect(files).toContain(PAGE)
    expect(files.filter((f) => f.startsWith(COMPONENTS_DIR)).length).toBeGreaterThanOrEqual(12)
  })

  it('判据 3a：信息性文字用 neutral-400 / red-500 / amber-600 ⇒ 判红（探针）', () => {
    // 探针的 file 标签**故意不带扩展名**（`probe`）：带 `.tsx` 扩展名再加行号会被 Case Trust Gate
    // 的 CASE-TRUST-STALE-LINE-REF 当成仓库 `path:NNN` 行号引用（该假文件名不存在 ⇒ 判红）；
    // 输出格式（`<file>:<line>:<token>`）与守卫语义不变。
    expect(contrastViolationsFromSource('<p className="text-xs text-neutral-400">辅助说明</p>', 'probe')).toEqual([
      'probe:1:text-neutral-400',
    ])
    expect(contrastViolationsFromSource('<span className="text-red-500">▼ 5%</span>', 'probe')).toEqual([
      'probe:1:text-red-500',
    ])
    expect(contrastViolationsFromSource('<span className="text-amber-600">未达标</span>', 'probe')).toEqual([
      'probe:1:text-amber-600',
    ])
    expect(contrastViolationsFromSource('<p className="text-neutral-500">表头</p>', 'probe')).toEqual([
      'probe:1:text-neutral-500',
    ])
  })

  it('判据 3b：自证判别力 —— neutral-600 / 自闭合装饰图标 / 注释都不判红', () => {
    expect(contrastViolationsFromSource('<p className="text-xs text-neutral-600">辅助说明</p>', 'probe')).toEqual([])
    expect(
      contrastViolationsFromSource('<Newspaper className="h-3.5 w-3.5 flex-shrink-0 text-neutral-400" />', 'probe'),
    ).toEqual([])
    expect(
      contrastViolationsFromSource(
        '<p className="text-neutral-600">说明</p><ShieldCheck className="h-4 w-4 text-neutral-400" />',
        'probe',
      ),
    ).toEqual([])
    expect(contrastViolationsFromSource('// 旧写法 text-neutral-400 已退场', 'probe')).toEqual([])
  })

  it('判据 4：实例 —— TodayOverviewBar 的「AI 生成内容仅供参考」用 neutral-600（不再是 neutral-400）', () => {
    render(
      <TodayOverviewBar
        todayOrders={10}
        todaySales={39800}
        orderChange={25.5}
        salesChange={-12.3}
        processingCount={3}
        pendingCount={8}
        lowStockCount={2}
      />,
    )
    const label = screen.getByText('AI 生成内容仅供参考')
    expect(label.className).toContain('text-neutral-600')
    expect(label.className).not.toContain('text-neutral-400')
    expect(label.className).not.toContain('text-neutral-500')
  })
})
