// case_ids: UI-193
/**
 * 类级元守卫：**所有列表表格统一左对齐 + 紧凑列间距**（2026-12-27 用户裁定，issue #10620）。
 *
 * 口径：
 * ① 列表页 / 列表面板的表格（共享 `ui/Table` 与原生 `<table>`）统一带 `list-table` class；
 * ② 样式单一来源 = `globals.css` 的 `.list-table` 规则：表头与数据格左对齐，左右内边距收紧到 0.5rem；
 * ③ 打印单据 / 表单行 / 详情页 SKU 表等非列表表格在 `NON_LIST_TABLE_FILES` 白名单中（双向在册，
 *    新增表格漏登记或漏 class 即红）；
 * ④ 判别力自证：合成一段缺 class 的列表表格必须判红，补上 `list-table` 后放行。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ADMIN_WEB_ROOT = path.resolve(process.cwd(), '.')

/** 明确不按列表口径处理的表格（打印单据 / 表单行 / 详情页 SKU 表 / 键值说明表）。 */
const NON_LIST_TABLE_FILES = [
  'src/components/orders/SalesDoc.tsx',
  'src/components/orders/QuotationDoc.tsx',
  'src/components/orders/ProcessingDoc.tsx',
  // issue #11086：加工类型销售单（报价单版式打印单据）—— 与其它打印单据同为非列表表格
  'src/components/orders/ProcessingSalesDoc.tsx',
  'src/app/(dashboard)/orders/[id]/ship/ShipOrder.tsx',
  'src/app/(dashboard)/inbound-orders/new/page.tsx',
  'src/app/(dashboard)/products/[id]/ProductDetail.tsx',
  'src/components/products/BatchStocktakeForm.tsx',
  'src/components/products/SkuMatrix.tsx',
  'src/components/production/CraftCalcGlossary.tsx',
] as const

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walkTsx(full, out)
    else if (name.endsWith('.tsx')) out.push(full)
  }
  return out
}

const rel = (full: string) => path.relative(ADMIN_WEB_ROOT, full).split(path.sep).join('/')

/** 源码里缺少 `list-table` class 的 `<table>` 开标签（纯函数，便于判别力自证）。 */
export function missingListTableClass(source: string): string[] {
  return (source.match(/<table\b[^>]*>/g) ?? []).filter(
    (tag) => !/\bclassName="[^"]*\blist-table\b/.test(tag),
  )
}

const TABLE_FILES = walkTsx(path.join(ADMIN_WEB_ROOT, 'src'))
  .filter((full) => /<table\b/.test(fs.readFileSync(full, 'utf8')))
  .map(rel)

describe('类级守卫：全列表表格左对齐 + 收紧列间距（issue #10620）', () => {
  it('① 非列表表格白名单仍真实存在且含表格（防死条目）', () => {
    for (const file of NON_LIST_TABLE_FILES) {
      const source = fs.readFileSync(path.join(ADMIN_WEB_ROOT, file), 'utf8')
      expect(source, `白名单文件里已没有 <table>：${file}`).toMatch(/<table\b/)
    }
  })

  it('② 所有列表表格都带 list-table class（新增列表表格漏加即红）', () => {
    const offenders = TABLE_FILES
      .filter((file) => !(NON_LIST_TABLE_FILES as readonly string[]).includes(file))
      .flatMap((file) => {
        const source = fs.readFileSync(path.join(ADMIN_WEB_ROOT, file), 'utf8')
        return missingListTableClass(source).map((tag) => `${file} :: ${tag}`)
      })
    expect(
      offenders,
      '这些列表表格没有 `list-table` class ⇒ 表头/表体不会套用统一左对齐与紧凑列间距：\n' + offenders.join('\n'),
    ).toEqual([])
  })

  it('③ globals.css 的 .list-table 规则是左对齐 + 0.5rem 列间距的单一来源', () => {
    const css = fs.readFileSync(path.join(ADMIN_WEB_ROOT, 'src/app/globals.css'), 'utf8')
    const rule = css.match(/\.list-table th,\s*\.list-table td:not\(\[colspan\]\)\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule, '缺少 .list-table th / td 规则').not.toBe('')
    expect(rule).toMatch(/text-align:\s*left;/)
    expect(rule).toMatch(/padding-left:\s*0\.5rem;/)
    expect(rule).toMatch(/padding-right:\s*0\.5rem;/)
  })

  it('④ 判别力自证：缺 class 的表格必红，补上后放行', () => {
    const bad = '<table className="w-full text-sm"><tbody><tr><td>x</td></tr></tbody></table>'
    const good = '<table className="list-table w-full text-sm"><tbody><tr><td>x</td></tr></tbody></table>'
    expect(missingListTableClass(bad)).toHaveLength(1)
    expect(missingListTableClass(good)).toEqual([])
  })
})
