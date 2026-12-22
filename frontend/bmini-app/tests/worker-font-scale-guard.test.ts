/** @jest-environment node */
// case_ids: BM-088
/**
 * 工人端字体大小设置的**类级守卫**（issue #10256）。
 *
 * | # | 判据 | 回归时会怎么红 |
 * |---|---|---|
 * | 1 | 每个工人页都消费 `useFontScale()` + `fontScaleClass()`（新增工人页漏接 ⇒ 红） | 删掉任一页的 hook / 根类挂载 ⇒ 具名红 |
 * | 2 | 工人页**页面根**类名不再写死（`worker-xxx` / `admin-surface` / `shipment-orders`） | 把根类改回字面量 ⇒ 具名红 |
 * | 3 | 工人端样式里不再有写死的 `font-size` 数值声明；全部走 `font-size-scaled()`，且参数 ≥ 24 | 绕开混入写 `font-size: 26px` / 写 `@include font-size-scaled(20)` ⇒ 具名红 |
 * | 4 | Sass 真编译：报工页标题在标准 / 大 / 特大 = 40 / 50 / 60 设计 px；共享扫一扫文字 = 26 / 32.5 / 39 | 混入倍数被改小 / 规则没生成 ⇒ 红 |
 *
 * 边界（照实登记）：判据 4 判的是**编译后的 CSS 规则**，不是真机渲染后的计算字号；
 * 真机/多模态验收（截图 + 读图）在 PR 记录里单独给。
 */
import fs from 'fs'
import path from 'path'
import * as sass from 'sass'

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const WORKER_PAGES = path.join(SRC, 'pages', 'worker')

/** 取 `dir` 下某个后缀的文件（递归）。 */
function walk(dir: string, suffix: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(full, suffix)
    return entry.name.endsWith(suffix) ? [full] : []
  })
}

/** 剥注释：注释里提到的 `font-size` / `className` 不算声明。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

/** 全部工人页面（`src/pages/worker/<name>/index.tsx`，现扫磁盘）。 */
function workerPageFiles(): string[] {
  return fs
    .readdirSync(WORKER_PAGES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(WORKER_PAGES, entry.name, 'index.tsx'))
    .filter((file) => fs.existsSync(file))
    .sort()
}

/** 工人端字号射程：工人页样式 + 工人共享组件 + 管理面共享样式 + 隐私弹窗。 */
function scalableScssFiles(): string[] {
  const shared = fs
    .readdirSync(path.join(SRC, 'components'))
    .filter((name) => name.startsWith('Worker') && name.endsWith('.scss'))
    .map((name) => path.join(SRC, 'components', name))
  return [
    ...walk(WORKER_PAGES, '.scss'),
    ...shared,
    path.join(SRC, 'styles', 'admin-surfaces.scss'),
    path.join(SRC, 'components', 'privacy', 'PrivacyPopup.scss'),
  ].sort()
}

/** 页面根类名的字面量形态（子元素类名都带 `__` / `--`，不会命中）。 */
const ROOT_CLASS_LITERAL = /className='(admin-surface|shipment-orders|worker-[a-z-]+)'/g

/** 从编译后的 CSS 里取某个选择器块的首个 `font-size`（单位 px）。 */
function fontSizeOf(css: string, selector: string): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{[^}]*?font-size:\\s*([0-9.]+)px`))
  return Number(match?.[1])
}

describe('工人端字体大小设置类级守卫（issue #10256）', () => {
  it('① 每个工人页都消费 useFontScale() + fontScaleClass()（漏一页 ⇒ 红）', () => {
    const pages = workerPageFiles()
    expect(pages.length).toBeGreaterThanOrEqual(13)
    const missing = pages
      .filter((file) => {
        const source = stripComments(fs.readFileSync(file, 'utf8'))
        return !source.includes('useFontScale()') || !source.includes('fontScaleClass(')
      })
      .map((file) => path.relative(ROOT, file))
    expect(missing).toEqual([])
  })

  it('② 页面根类名不再写死：全部经 fontScaleClass 挂载（漏挂根节点 ⇒ 红）', () => {
    const offenders: string[] = []
    for (const file of workerPageFiles()) {
      const source = stripComments(fs.readFileSync(file, 'utf8'))
      for (const match of source.matchAll(ROOT_CLASS_LITERAL)) {
        offenders.push(`${path.relative(ROOT, file)}: ${match[0]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('③ 工人端样式无写死 font-size，统一走 font-size-scaled() 且不破 24px 下限', () => {
    const files = scalableScssFiles()
    expect(files.length).toBeGreaterThanOrEqual(15)
    const literal: string[] = []
    const belowFloor: string[] = []
    for (const file of files) {
      const code = stripComments(fs.readFileSync(file, 'utf8'))
      if (/font-size\s*:\s*\d/.test(code)) literal.push(path.relative(ROOT, file))
      for (const match of code.matchAll(/@include\s+font-size-scaled\(\s*([0-9.]+)\s*\)/g)) {
        if (Number(match[1]) < 24) {
          belowFloor.push(`${path.relative(ROOT, file)}: ${match[0]}`)
        }
      }
    }
    expect({ literal, belowFloor }).toEqual({ literal: [], belowFloor: [] })
  })

  it('④ Sass 真编译：标准 / 大 / 特大三档字号逐值放大（报工页 + 共享扫一扫）', () => {
    const report = sass.compile(path.join(SRC, 'pages/worker/report/index.scss')).css
    expect(fontSizeOf(report, '.worker-report__title')).toBe(40)
    expect(fontSizeOf(report, '.font-scale--large .worker-report__title')).toBe(50)
    expect(fontSizeOf(report, '.font-scale--xlarge .worker-report__title')).toBe(60)

    const scanbar = sass.compile(path.join(SRC, 'components/WorkerScanBar.scss')).css
    expect(fontSizeOf(scanbar, '.worker-scanbar__text')).toBe(26)
    expect(fontSizeOf(scanbar, '.font-scale--large .worker-scanbar__text')).toBe(32.5)
    expect(fontSizeOf(scanbar, '.font-scale--xlarge .worker-scanbar__text')).toBe(39)

    // 页面根的继承基准也随档位放大（无显式字号的文本不再停在 28px）
    const app = sass.compile(path.join(SRC, 'app.scss')).css
    expect(fontSizeOf(app, '.font-scale--large')).toBe(35)
    expect(fontSizeOf(app, '.font-scale--xlarge')).toBe(42)

    // 放大档的「本套工序」行改为两行（工序名独占一行），避免 390 宽下名称被三个数字列挤成 0 宽
    expect(report).toMatch(
      /\.font-scale--xlarge \.worker-report__overview-name\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/,
    )
  })
})
