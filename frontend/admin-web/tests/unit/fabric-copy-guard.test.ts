// case_ids: PG-091, UI-115
/**
 * 类级元守卫（issue #10796）：面料单相关文案必须跟现行口径一致。
 *
 * 现行口径（#10390 / #10408）：面料单只有「裁剪」一道工序；整卷面料单（full_roll）不进入生产。
 * 本仓曾出现三类残留：
 *   ① 出库作业单说明仍写「裁剪 / 打包」；
 *   ② 整卷面料单订单详情「作业单」区误报「不是卖布单 / 还没有标记售卖形态」；
 *   ③ 布料单「精裁输出清单」提示「未选加工类型（定高买宽 / 定宽买高）」。
 * 实例判据在 `ProcessingOrderBlock.test.tsx` / `order-detail.test.tsx` / `ProcessingSetReadServiceTest`；
 * 本守卫盯**用户可见字面量**里不许再出现已退场的口径词（字符串 / 模板串 / JSX 文本节点）。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const ROOT = process.cwd()
const SRC_DIR = join(ROOT, 'src')

const FORBIDDEN: Array<{ needle: string; why: string }> = [
  { needle: '裁剪 / 打包', why: '面料单只有裁剪一道（#10390 / #10408）' },
  { needle: '裁剪/打包', why: '同上' },
  { needle: '未选加工类型', why: '布料单按米卖，没有加工类型' },
  { needle: '精裁输出清单', why: '精裁输出清单已整体移除（#10812）' },
]

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

/** 取源码里**用户可见字面量**（字符串 / 模板串片段 / JSX 文本），不含注释。 */
export function copyTexts(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const texts: string[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      texts.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return texts
}

describe('面料单文案类级守卫（issue #10796）', () => {
  it('用户可见字面量里不再出现已退场的面料单口径词', () => {
    const files = walk(SRC_DIR)
    // 扫描面自证活着：文件数下限 + 已知对象在场
    expect(files.length).toBeGreaterThan(300)
    const corpus = new Map(files.map((f) => [relative(SRC_DIR, f).split('\\').join('/'), f]))
    expect(corpus.has('components/orders/ProcessingOrderBlock.tsx')).toBe(true)
    expect(corpus.has('components/production-config/ProcessConfigBoard.tsx')).toBe(true)

    const hits: string[] = []
    for (const file of files) {
      const texts = copyTexts(file, readFileSync(file, 'utf8'))
      for (const needle of FORBIDDEN) {
        if (texts.some((t) => t.includes(needle.needle))) {
          hits.push(`${relative(SRC_DIR, file)} :: ${needle.needle}（${needle.why}）`)
        }
      }
    }
    expect(hits).toEqual([])
  })

  it('判别力自证：注入历史形态（字符串 / JSX 文本）必被检出；注释不算', () => {
    const injected = `
      // 裁剪 / 打包 只在注释里，不算
      const a = '卖布单只做出库作业（裁剪 / 打包）'
      export const B = () => <p>未选加工类型（定高买宽 / 定宽买高）</p>
    `
    const texts = copyTexts('Injected.tsx', injected)
    expect(texts.some((t) => t.includes('裁剪 / 打包'))).toBe(true)
    expect(texts.some((t) => t.includes('未选加工类型'))).toBe(true)
    const commentOnly = `// 裁剪 / 打包 已退场\n/* 裁剪/打包 */\nexport const x = 1`
    expect(copyTexts('Comment.tsx', commentOnly).some((t) => t.includes('裁剪'))).toBe(false)
  })

  it('新口径文案在语料里（整卷面料单不进入生产 / 面料单只做裁剪）', () => {
    const block = readFileSync(join(SRC_DIR, 'components/orders/ProcessingOrderBlock.tsx'), 'utf8')
    expect(block).toContain('整卷面料单不进入生产')
    expect(block).toContain('卖布单只做出库作业（裁剪）')
  })
})
