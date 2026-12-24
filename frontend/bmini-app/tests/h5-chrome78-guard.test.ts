// case_ids: BM-019
/**
 * H5 产物 Chrome 78 门禁（issue #8302 → 门槛下调 issue #9969）
 *
 * 真机取证：2026-12-16 车间 Android 6.0.1 一体机（Allwinner YF_XXXG / WebView Chrome 78.0.3904.62）
 * 点「首页」整屏空白 —— 生产 `/b/js/app.js` 里 `??` 20 次、`?.` 35 次，Chrome 78 解析即 SyntaxError
 * ⇒ 整包不执行。上一版门禁只降到 **WebView 83 = ES2020**（`?.`/`??` 在 ecmaVersion 2020 里合法）
 * ⇒ 原样放过。现在与 `/w/` worker-h5 同一条门槛 = **Chrome 78（语言级 ≈ ES2019）**。
 *
 * 钉的是**构建产物**那一层，不是源码那一层：`node_modules` 里的依赖不进 babel，
 * 一句 ES2020 `?.` 或 ES2021 逻辑赋值（`x &&= y`）就能让老 WebView 整包 SyntaxError —— 页面全白，
 * 而桌面 / 新机型**一切正常**，所以只靠"我这儿能打开"永远发现不了。
 *
 * 判据：
 *  1. 产物含 `?.` / `??`（ES2020，Chrome 80+）或 ES2021 逻辑赋值 ⇒ `--check` **非零退出**并具名；
 *  1b. 产物用了 `String.prototype.replaceAll`（Chrome 85+）且无垫片 ⇒ 同样判红；垫片注入后幂等；
 *  2. 降级后**能按 acorn ecmaVersion 2019 解析**且 AST 里无 `?.` / `??` / 逻辑赋值，
 *     再 `--check` 通过（修法真的生效，不是"扫了一眼"）；
 *  3. 本来就能按 ES2019 解析的产物**逐字节不动**（不给正常产物制造 churn）；
 *  4. **接线**：`build:h5` 之后必须自动跑这道门禁（`postbuild:h5`），否则脚本再对也没人调用；
 *  5. esbuild 按 chrome78 降完仍过不了 ES2019 判据 ⇒ **非零退出**并具名（不许「降不了就放过」）。
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { parse } = require('acorn')

const APP_ROOT = resolve(__dirname, '..')
const SCRIPT = join(APP_ROOT, 'scripts/h5-chrome78.mjs')

/** 含 `?.` 与 `??` 的**最小样本**（ES2020 / Chrome 80+ —— 本次现场空白的形态）。 */
const CHROME78_SAMPLE = 'var a = { b: 1 };\nvar c = a?.b ?? 2;\nconsole.log(c);\n'
/** ES2021 逻辑赋值 —— 设备 WebView 83 也解析不了的最小样本（#8302 的形态，回归保留）。 */
const ES2021_SAMPLE = 'var a = 1;\na &&= 2;\nconsole.log(a);\n'
/** ES2019 干净样本：降级器**不该动它**。 */
const ES2019_SAMPLE = 'var a = 1;\nif (a) { a = 2; }\nconsole.log(a);\n'

function run(args: string[]) {
  try {
    const out = execFileSync('node', [SCRIPT, ...args], {
      cwd: APP_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, out }
  } catch (e: any) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

function dist(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'h5-chrome78-'))
  mkdirSync(join(dir, 'js'), { recursive: true })
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
  return dir
}

/** 用较新的 acorn 解析并走 AST：列出 Chrome 78 解析不了的语法节点（红证/绿证都从这里来）。 */
function forbiddenSyntax(code: string, sourceType: 'script' | 'module' = 'script'): string[] {
  const ast: any = parse(code, { ecmaVersion: 2022, sourceType })
  const hits: string[] = []
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node.type === 'ChainExpression') hits.push('?.')
    if (node.type === 'LogicalExpression' && node.operator === '??') hits.push('??')
    if (node.type === 'AssignmentExpression' && ['&&=', '||=', '??='].includes(node.operator)) {
      hits.push(node.operator)
    }
    for (const key of Object.keys(node)) {
      if (['loc', 'start', 'end', 'range'].includes(key)) continue
      visit(node[key])
    }
  }
  visit(ast)
  return hits
}

/** 递归列出目录下的 `.mjs` / `.js` 源码（report-h5 没有构建步骤，源码即产物）。 */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (statSync(file).isDirectory()) out.push(...sourceFiles(file))
    else if (/\.m?js$/.test(name)) out.push(file)
  }
  return out
}

describe('h5 产物 Chrome 78 门禁（issue #9969 / #8302）', () => {
  it('report-h5 与 shared 源码（无构建步骤）同样不得含 Chrome 78 解析不了的语法（issue #10429 / #10298 回归）', () => {
    const sharedFiles = sourceFiles(join(APP_ROOT, 'shared'))
    expect(sharedFiles.length).toBeGreaterThan(0)
    const files = [...sourceFiles(join(APP_ROOT, 'report-h5/src')), ...sharedFiles]
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
      let hits: string[]
      try {
        hits = forbiddenSyntax(code, 'module')
      } catch (e: any) {
        throw new Error(`${file} 无法按 ES2022 module 解析：${e.message}`)
      }
      if (hits.length) throw new Error(`${file} 含 Chrome 78 解析不了的语法：${hits.join(' ')}`)
    }
  })

  it('含 ?. / ?? 的产物 --check ⇒ 非零退出且具名（本次现场的红证）', () => {
    const dir = dist({ 'js/app.js': CHROME78_SAMPLE })
    try {
      expect(forbiddenSyntax(CHROME78_SAMPLE)).toEqual(expect.arrayContaining(['?.', '??']))
      const r = run(['--dist=' + dir, '--check'])
      expect(r.code).not.toBe(0)
      expect(r.out).toContain('js/app.js')
      expect(r.out).toContain('Chrome 78')
      expect(r.out).toContain('ES2019')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ES2021 逻辑赋值 --check ⇒ 非零退出且具名（#8302 回归）', () => {
    const dir = dist({ 'js/app.js': ES2021_SAMPLE })
    try {
      expect(forbiddenSyntax(ES2021_SAMPLE)).toEqual(['&&='])
      const r = run(['--dist=' + dir, '--check'])
      expect(r.code).not.toBe(0)
      expect(r.out).toContain('js/app.js')
      expect(r.out).toContain('Chrome 78')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('降级后按 acorn 2019 可解析且 AST 无 ?. / ?? / 逻辑赋值，再 --check 通过', () => {
    const dir = dist({ 'js/app.js': CHROME78_SAMPLE, 'js/vendor.js': ES2021_SAMPLE })
    try {
      expect(run(['--dist=' + dir]).code).toBe(0)
      for (const name of ['js/app.js', 'js/vendor.js']) {
        const code = readFileSync(join(dir, name), 'utf8')
        expect(() => parse(code, { ecmaVersion: 2019, sourceType: 'script' })).not.toThrow()
        expect(forbiddenSyntax(code)).toEqual([])
      }
      expect(run(['--dist=' + dir, '--check']).code).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('本来就能按 ES2019 解析的产物逐字节不动', () => {
    const dir = dist({ 'js/clean.js': ES2019_SAMPLE })
    try {
      expect(run(['--dist=' + dir]).code).toBe(0)
      expect(readFileSync(join(dir, 'js/clean.js'), 'utf8')).toBe(ES2019_SAMPLE)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('用了 replaceAll 的产物会被前置垫片，且重复跑幂等', () => {
    const sample = 'var s = "a+b".replaceAll("+", " ");\nconsole.log(s);\n'
    const dir = dist({ 'js/app.js': sample })
    try {
      expect(run(['--dist=' + dir]).code).toBe(0)
      const once = readFileSync(join(dir, 'js/app.js'), 'utf8')
      expect(once).toContain('migao-compat:replaceAll')
      expect(run(['--dist=' + dir, '--check']).code).toBe(0)
      expect(run(['--dist=' + dir]).code).toBe(0)
      expect(readFileSync(join(dir, 'js/app.js'), 'utf8')).toBe(once)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('降完仍过不了 ES2019 判据 ⇒ 非零退出并具名（不许放过）', () => {
    // BigInt 字面量：esbuild `chrome78` 不降它，而 ES2019 解析不了 ⇒ 必须判红（fail-closed 的代理样本）。
    const sample = 'var x = 1n;\nconsole.log(x);\n'
    const dir = dist({ 'js/leftover.js': sample })
    try {
      const r = run(['--dist=' + dir])
      expect(r.code).not.toBe(0)
      expect(r.out).toContain('js/leftover.js')
      expect(r.out).toContain('仍不是 Chrome 78')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('接线：build:h5 之后自动跑门禁（postbuild:h5）', () => {
    const pkg = JSON.parse(readFileSync(join(APP_ROOT, 'package.json'), 'utf8'))
    expect(pkg.scripts['postbuild:h5']).toContain('scripts/h5-chrome78.mjs')
  })
})
