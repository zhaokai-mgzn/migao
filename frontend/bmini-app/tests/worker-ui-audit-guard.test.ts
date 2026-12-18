// case_ids: BM-065
/**
 * 微信小程序前端页面 UI 审计的类级守卫（issue #10115）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | Taro `<Button disabled={...}>` 不得把可假值直接透传成属性（H5 会渲染 `disabled="false"`，命中 `[disabled]` 样式导致白底白字，例如移动坐席值班状态按钮） | 改回 `disabled={busy}` ⇒ 红 |
 * | ② | 报工页标题与选套按钮不得共用 `worker-report__set`（按钮的 padding/背景/行高会把标题染成按钮块） | 把标题改回 `worker-report__set` ⇒ 红 |
 * | ③ | 工人端登录表单 / 读面共享件不得用 flex `gap`（WebView 83 不支持） | 加回 `gap` ⇒ 红 |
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
})
