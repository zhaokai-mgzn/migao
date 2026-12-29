// case_ids: UI-204
/**
 * 类级元守卫（issue #10756）：**返回按钮不许再独占一行**。
 *
 * 用户截图：新增入库单顶部返回按钮自己占一行，下面「单据信息」卡片才出现内容；同类问题不止一页。
 * 本守卫锁三件事：
 *
 * ① 返回箭头只能通过共享 `BackButton` 渲染（除原语自身外全仓不得出现裸 `<ArrowLeft>`）；
 * ② 全部受影响页面都改用 `BackButton`（防止回退到文字链接 / 私有按钮）；
 * ②b issue #10825（2026-12-29 用户逐字「去掉客户信息前面的退出按钮」）：`orders/new` **按用户要求
 *    去掉返回按钮** ⇒ 移出 MIGRATED、改由反向判据钉住（不得再出现 `<BackButton`）；
 * ③ JSX AST 判「BackButton 所在容器是否只有这一个可见子元素」（`PageHeader` 是 sr-only，
 *    不算同行内容）—— 只包返回控件的 `<div>` / `<section>` / `<Card>` 即红。
 *
 * 未固化项：返回控件旁只有装饰性图标、或返回控件嵌在条件表达式里的「单子元素行」不在射程；
 * 页面级返回落点是否与产品口径一致由各页面单测 / E2E 承担。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ADMIN_WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

const MIGRATED = [
  'src/app/(dashboard)/inbound-orders/new/page.tsx',
  'src/components/migration/MigrationWizard.tsx',
  'src/app/(dashboard)/customers/[id]/CustomerDetail.tsx',
  'src/app/(dashboard)/after-sales/[id]/AfterSalesDetail.tsx',
  'src/app/(dashboard)/products/[id]/ProductDetail.tsx',
  'src/app/(dashboard)/processing-orders/[id]/production/page.tsx',
  'src/app/(dashboard)/settings/print-stations/page.tsx',
  'src/app/(dashboard)/settings/memories/page.tsx',
  'src/app/(dashboard)/settings/wechat-kf/page.tsx',
  'src/app/(dashboard)/settings/page.tsx',
]

/** issue #10825：用户明确要求去掉返回按钮的页面（不得再接入 BackButton，反向钉住） */
const REMOVED_BACK_BUTTON = ['src/app/(dashboard)/orders/new/page.tsx']

function relative(file: string): string {
  return path.relative(ADMIN_WEB_ROOT, file)
}

function jsxTagName(node: ts.JsxElement | ts.JsxSelfClosingElement, sourceFile: ts.SourceFile): string {
  return (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText(sourceFile)
}

/** 容器里「算同行内容」的子节点：sr-only 的 PageHeader 与注释/空白不算。 */
function isMeaningfulChild(child: ts.JsxChild, sourceFile: ts.SourceFile): boolean {
  if (ts.isJsxText(child)) return child.getText(sourceFile).trim().length > 0
  if (ts.isJsxExpression(child)) {
    const expression = child.expression
    if (!expression) return false
    if (ts.isJsxText(expression)) return expression.getText(sourceFile).trim().length > 0
    return true
  }
  if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
    return jsxTagName(child, sourceFile) !== 'PageHeader'
  }
  return true
}

interface Finding {
  rawArrow: string[]
  standaloneBack: string[]
}

/** 用 TypeScript 的 JSX AST 扫描（不靠正则跨标签，避免把兄弟节点贪心吃进去）。 */
function inspect(file: string): Finding {
  const text = fs.readFileSync(file, 'utf8')
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const rawArrow: string[] = []
  const standaloneBack: string[] = []

  function at(node: ts.Node): string {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    return `${relative(file)}:${line + 1}`
  }

  function visit(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxElement(node)) {
      const tag = jsxTagName(node, sourceFile)
      if (tag === 'ArrowLeft') rawArrow.push(at(node))
      if (tag === 'BackButton' && ts.isJsxElement(node.parent)) {
        const siblings = node.parent.children.filter((child) => isMeaningfulChild(child, sourceFile))
        if (siblings.length <= 1) standaloneBack.push(at(node))
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return { rawArrow, standaloneBack }
}

describe('类级守卫：返回按钮并入首个内容行（issue #10756）', () => {
  it('① 除 BackButton 自身外，全仓不得出现裸 <ArrowLeft> 图标', () => {
    const hits: string[] = []
    for (const dir of ['src/app/(dashboard)', 'src/components']) {
      for (const file of walk(path.join(ADMIN_WEB_ROOT, dir))) {
        if (relative(file) === 'src/components/ui/BackButton.tsx') continue
        hits.push(...inspect(file).rawArrow)
      }
    }
    expect(hits, `以下位置绕过 BackButton 直接画箭头（统一改走 @/components/ui 的 BackButton）：\n${hits.join('\n')}`).toEqual([])
  })

  it('② 受影响页面全部使用 BackButton（逐页点名，不允许漏改）', () => {
    const missing = MIGRATED.filter(
      (rel) => !fs.readFileSync(path.join(ADMIN_WEB_ROOT, rel), 'utf8').includes('<BackButton'),
    )
    expect(missing, `这些页面仍没接入 BackButton：\n${missing.join('\n')}`).toEqual([])
  })

  it('②b 用户要求去掉返回按钮的页面不得再出现 BackButton（issue #10825）', () => {
    const readded = REMOVED_BACK_BUTTON.filter((rel) =>
      fs.readFileSync(path.join(ADMIN_WEB_ROOT, rel), 'utf8').includes('<BackButton'),
    )
    expect(readded, `这些页面已按用户要求去掉返回按钮，不得回潮：\n${readded.join('\n')}`).toEqual([])
  })

  it('③ 禁止只包一个返回控件的容器（含 BackButton + sr-only PageHeader 的旧版式）', () => {
    const hits: string[] = []
    for (const dir of ['src/app/(dashboard)', 'src/components']) {
      for (const file of walk(path.join(ADMIN_WEB_ROOT, dir))) {
        hits.push(...inspect(file).standaloneBack)
      }
    }
    expect(hits, `返回按钮仍独占一行（并入首个内容标题行 / 步骤条 / 已有头部行）：\n${hits.join('\n')}`).toEqual([])
  })

  it('④ 原语已从 UI 桶导出（页面可以从统一入口拿到）', () => {
    const source = fs.readFileSync(path.join(ADMIN_WEB_ROOT, 'src/components/ui/index.ts'), 'utf8')
    expect(source).toContain("export { default as BackButton } from './BackButton'")
  })
})
