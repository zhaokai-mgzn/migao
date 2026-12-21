// case_ids: UI-161
/**
 * 类级元守卫（issue #10170）：后台页面 / 表单根容器**禁止**「固定 px 上限 + mx-auto 居中」。
 *
 * 为什么需要它：
 * - 2026-12-19 用户反馈「我们的页面分辨率设置不合理 / 大屏也浪费空间、还要拖拉」——
 *   根因之一是 `新增订单` / `新增入库单` 的页面根写死 `p-6 max-w-[1280px] mx-auto`，
 *   商品表单的共享 `ProductForm` 写死 `max-w-6xl mx-auto`（1152px）⇒ 屏幕再宽也只有窄栏居中，
 *   多出来的宽度全部变成空白；
 * - 修完这两三处 ≠ 修好：下一个新页面照抄旧模板就会复发。**未登记即红**的守卫放在这里：
 *   扫描 `src/app/(dashboard)/**\/page.tsx` 与共享的 `ProductForm.tsx`，
 *   任何一行同时出现「固定上限 max-w（px 任意值 / 2xl~7xl）」与 `mx-auto` 就判红。
 * - 官网 `(corporate)` 不在扫描面内：官网是独立的营销版式（有意 `max-w-7xl` 居中），
 *   与后台「内容填满可用宽度」是两套版面口径。
 *
 * 边界（照实登记）：
 * - 只判**同一行**的静态字符串（JSX className / cn() 参数），不解析 AST；
 *   把两个类名拆到模板字符串两行会漏判（有意接受：真正修复形态会被 E2E 几何判据抓到）；
 * - 它不判页面内部某个控件自身的有意上限（如 `max-w-md` 的分类下拉），只判页面根级别的居中窄栏；
 * - 判据默认不会「因空集而恒绿」：扫描面非空 + 两个已知页面文件必须命中。
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(process.cwd(), 'src')
const DASHBOARD = join(SRC, 'app', '(dashboard)')
const PRODUCT_FORM = join(SRC, 'components', 'products', 'ProductForm.tsx')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (entry === 'page.tsx') out.push(full)
  }
  return out
}

/** 去掉注释（含 JSX 注释 `{/* ... *\/}`），避免「注释里提到旧写法」被当成违规 */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1')
}

// ⚠️ `max-w-[1280px]` 的 `]` 与后面引号/空格之间**没有 `\b`**（两者都非单词字符）
// ⇒ 只给具名档位（2xl~7xl）加尾边界；px 任意值用 `]` 收尾即可（否则红证会静默变绿）。
const FIXED_CAP = /\bmax-w-(?:\[(?:\d+)px\]|(?:2xl|3xl|4xl|5xl|6xl|7xl)\b)/
const CENTERED = /\bmx-auto\b/

function fixedCenteredLines(file: string): string[] {
  const code = stripComments(readFileSync(file, 'utf8'))
  return code
    .split('\n')
    .map((line, i) => ({ line, no: i + 1 }))
    .filter(({ line }) => FIXED_CAP.test(line) && CENTERED.test(line))
    .map(({ line, no }) => `${relative(SRC, file)}:${no}: ${line.trim()}`)
}

describe('后台页面根容器流体宽度守卫（issue #10170）', () => {
  it('扫描面非空自证：> 20 个 dashboard page.tsx + 共享 ProductForm', () => {
    expect(existsSync(DASHBOARD), 'dashboard 目录不存在').toBe(true)
    expect(existsSync(PRODUCT_FORM), 'ProductForm.tsx 不存在').toBe(true)
    const pages = walk(DASHBOARD)
    expect(pages.length, 'dashboard page.tsx 数量异常（扫描器读空会导致恒绿）').toBeGreaterThan(20)
    expect(
      pages.some((f) => relative(SRC, f) === join('app', '(dashboard)', 'orders', 'new', 'page.tsx')),
      '订单新增页必须落在扫描面内',
    ).toBe(true)
  })

  it('禁止「固定最大宽度 + mx-auto 居中」的页面根（宽屏必须铺满可用宽度）', () => {
    const files = [...walk(DASHBOARD), PRODUCT_FORM]
    const violations = files.flatMap(fixedCenteredLines)
    expect(
      violations,
      '发现固定宽度居中容器（会让宽屏两侧留白）；请改成 w-full / 响应式栅格，并让默认态在 1440×700 一屏展示',
    ).toEqual([])
  })
})
