// case_ids: BM-065
/**
 * 微信小程序前端页面 UI 审计的类级守卫（issue #10115）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | Taro `<Button disabled={...}>` 不得把可假值直接透传成属性（H5 会渲染 `disabled="false"`，命中 `[disabled]` 样式导致白底白字，例如移动坐席值班状态按钮） | 改回 `disabled={busy}` ⇒ 红 |
 * | ② | 报工页标题与选套按钮不得共用 `worker-report__set`（按钮的 padding/背景/行高会把标题染成按钮块） | 把标题改回 `worker-report__set` ⇒ 红 |
 * | ③ | 工人端登录表单 / 读面共享件不得用 flex `gap`（WebView 83 不支持） | 加回 `gap` ⇒ 红 |
 * | ④ | 报工页返工表单操作区必须横排（与手持 H5 `.wh5-q-actions` 同形）：主按钮弹性、取消不被拉宽；Taro Button 默认块级 + 居中 margin 不得让它竖排堆叠 | 改回 `flex-direction: column` / 去掉 primary flex ⇒ 红 |
 * | ⑤ | 机台页动作行按钮不得折行（issue #10153）：已报工 / 报返工 3 字同排 | 去掉 nowrap / flex ⇒ 红 |
 */
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

function walk(dir: string, suffix: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(full, suffix)
    return entry.name.endsWith(suffix) ? [full] : []
  })
}

describe('bmini UI 审计守卫（issue #10115）', () => {
  it('① Taro Button 的 disabled 只传 true 或 undefined（H5 的 disabled="false" 会命中 [disabled] 样式）', () => {
    const offenders: string[] = []
    for (const file of walk(SRC, '.tsx')) {
      const code = fs.readFileSync(file, 'utf8')
      for (const m of code.matchAll(/<Button\b[\s\S]*?>/g)) {
        const tag = m[0]
        if (!/\bdisabled=\{/.test(tag)) continue
        if (!/\?\s*true\s*:\s*undefined/.test(tag)) {
          offenders.push(`${path.relative(ROOT, file)}: ${tag.replace(/\s+/g, ' ').slice(0, 120)}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('② 报工页标题用 __set-title，不与选套按钮共用 __set', () => {
    const tsx = fs.readFileSync(path.join(SRC, 'pages/worker/report/index.tsx'), 'utf8')
    const scss = fs.readFileSync(path.join(SRC, 'pages/worker/report/index.scss'), 'utf8')
    expect(tsx).not.toMatch(/<Text className='worker-report__set'/)
    expect(tsx).toContain("className='worker-report__set-title'")
    expect(scss).toMatch(/&__set-title\s*\{/)
  })

  it('④ 返工表单操作区横排（与手持 H5 同形）：主按钮弹性、取消不拉宽', () => {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    const scss = strip(fs.readFileSync(path.join(SRC, 'pages/worker/report/index.scss'), 'utf8'))
    const h5 = strip(fs.readFileSync(path.join(ROOT, 'report-h5/src/styles.css'), 'utf8'))
    expect(scss).not.toMatch(/&__rework-actions\s*\{[^}]*flex-direction:\s*column/)
    expect(scss).toMatch(/&__rework-actions\s*\{[^}]*flex-direction:\s*row/)
    expect(scss).toMatch(/&__rework-actions[\s\S]*?\.worker-report__primary\s*\{[^}]*flex:\s*1\s+1\s+auto/)
    expect(scss).toMatch(/&__rework-actions[\s\S]*?\.worker-report__primary\s*\{[^}]*margin:\s*0/)
    expect(scss).toMatch(/&__rework-actions[\s\S]*?\.worker-report__ghost\s*\{[^}]*flex:\s*0\s+0\s+auto/)
    expect(scss).toMatch(/&__rework-actions[\s\S]*?\.worker-report__ghost\s*\{[^}]*margin:\s*0/)
    expect(h5).toMatch(/\.wh5-q-actions\s*\{[^}]*display:\s*flex/)
    expect(h5).toMatch(/\.wh5-q-actions\s+\.wh5-primary\s*\{[^}]*flex:\s*1\s+1\s+auto/)
  })

  it('③ 工人登录表单 / 读面共享件不含 flex gap（WebView 83 不支持）', () => {
    for (const rel of ['components/WorkerLoginForm.scss', 'components/WorkerReadEntry.scss']) {
      const code = fs
        .readFileSync(path.join(SRC, rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .filter((line) => !line.trim().startsWith('//'))
        .join('\n')
      expect(code).not.toMatch(/(^|[^-])\bgap\s*:/)
    }
  })

  it('⑤ 机台页动作行按钮不得折行（issue #10153）：已报工 / 报返工 3 字同排', () => {
    const css = fs.readFileSync(path.join(ROOT, 'report-h5/src/styles.css'), 'utf8')
    const block = css.match(/\.wh5-machine__actions\s*>\s*\.wh5-machine__cta,\s*\.wh5-machine__actions\s*>\s*\.wh5-machine__back\s*\{([^}]*)\}/)
    expect(block).not.toBeNull()
    expect(block?.[1]).toMatch(/white-space:\s*nowrap/)
    expect(block?.[1]).toMatch(/flex:\s*0\s+0\s+auto/)
  })
})
