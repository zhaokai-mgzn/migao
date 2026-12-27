// case_ids: BM-034, BM-065
/**
 * 类级守卫：**颜色用在它该在的地方**（issue #10605 M2 / M3 / M4）
 *
 * | # | 判据 | 回归时会怎么红 |
 * |---|---|---|
 * | ① | 白字不得压在 `primary → primary-light` 的浅底渐变上（`primary-light` 只做浅底） | 把登录 / 改密按钮或页头改回 `linear-gradient(135deg, $primary-color 0%, $primary-light 100%)` ⇒ 具名红 |
 * | ② | `$text-tertiary` 只留给**装饰性图标 / 箭头 / disabled**（正常字号正文用 `$text-secondary`） | 在任何正文规则里写 `color: $text-tertiary` ⇒ 具名红（选择器须含 disabled / __arrow / __entry-go / not-logged-icon-text） |
 * | ③ | 浅底上的小字不得用语义原色 `$success-color` / `$warning-color` / `#059669` / `#d97706`（用深一档 `#047857` / `#b45309`） | 改回 `color: $success-color` / `color: #059669` ⇒ 具名红（border/background 填充不受影响） |
 *
 * 边界：本守卫只管**用法**，不改 token 值（token 与 PC 调色板同源，判据 = `bmini-pc-palette-parity.test.ts`）；
 * 判不了实际渲染色 / 观感（视觉验收另行读图）。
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

interface ScssRule {
  selector: string
  decls: string
}

/** 逐块抽取 SCSS 规则（只做括号配对；注释先剥掉）。 */
export function scssRules(source: string): ScssRule[] {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/[^\n]*$/gm, '')
  const rules: ScssRule[] = []
  const matching = (text: string, open: number): number => {
    let depth = 0
    for (let k = open; k < text.length; k += 1) {
      if (text[k] === '{') depth += 1
      else if (text[k] === '}') {
        depth -= 1
        if (depth === 0) return k
      }
    }
    return text.length
  }
  const qualify = (parent: string, sel: string): string =>
    sel
      .split(',')
      .map((part) => {
        const p = part.trim()
        if (p.includes('&')) return p.replace(/&/g, parent)
        return parent ? `${parent} ${p}` : p
      })
      .join(', ')
  const parse = (text: string, prefix: string): void => {
    let i = 0
    while (i < text.length) {
      const brace = text.indexOf('{', i)
      if (brace < 0) break
      const headStart = Math.max(i, text.lastIndexOf(';', brace) + 1, text.lastIndexOf('}', brace) + 1)
      const head = text.slice(headStart, brace).trim()
      const end = matching(text, brace)
      const body = text.slice(brace + 1, end)
      if (head.startsWith('@')) {
        parse(body, prefix)
        i = end + 1
        continue
      }
      const qualified = qualify(prefix, head)
      const firstNested = body.indexOf('{')
      const own = firstNested < 0 ? body : body.slice(0, body.lastIndexOf(';', firstNested) + 1)
      rules.push({ selector: qualified || head, decls: own })
      parse(body, qualified)
      i = end + 1
    }
  }
  parse(stripped, '')
  return rules
}

/** 装饰性 / 禁用态的合法名字（tertiary 只允许落在这些选择器里） */
const TERTIARY_ALLOWED = /(disabled|--arrow|__arrow|__entry-go|not-logged-icon-text|option-arrow)/

export function colorOffenders(source: string, label: string): string[] {
  const offenders: string[] = []
  for (const rule of scssRules(source)) {
    if (/linear-gradient\(\s*135deg\s*,\s*\$primary-color\s+0%\s*,\s*\$primary-light\s+100%\s*\)/.test(rule.decls)) {
      offenders.push(`${label}: ${rule.selector} → 白字压在 primary → primary-light 浅底渐变上（M2）`)
    }
    const decls = rule.decls
      .split(';')
      .map((d) => d.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    for (const decl of decls) {
      if (/^color\s*:\s*\$text-tertiary\b/.test(decl) && !TERTIARY_ALLOWED.test(rule.selector)) {
        offenders.push(`${label}: ${rule.selector} → ${decl}（M3：正文不得用 text-tertiary）`)
      }
      // ③ 语义原色当文字：只在 variables.scss 定义 token 处出现（该文件不进本扫描）
      if (/^color\s*:\s*(\$success-color|\$warning-color|#059669|#d97706)\b/i.test(decl)) {
        offenders.push(`${label}: ${rule.selector} → ${decl}（M4：浅底小字用深一档 #047857 / #b45309）`)
      }
    }
  }
  return offenders
}

describe('bmini 颜色用法类级守卫（issue #10605 M2 / M3 / M4）', () => {
  const files = walk(SRC, '.scss').filter((f) => !f.endsWith(`${path.sep}variables.scss`))

  it('真语料：零违规（渐变 / tertiary 正文 / 语义原色小字）', () => {
    expect(files.length).toBeGreaterThan(30)
    const offenders = files.flatMap((file) =>
      colorOffenders(fs.readFileSync(file, 'utf8'), path.relative(ROOT, file)),
    )
    expect(offenders).toEqual([])
  })

  it('判别力自证：三类坏形态各自判红，装饰 / disabled 与深一档不误报', () => {
    expect(
      colorOffenders('.a { background: linear-gradient(135deg, $primary-color 0%, $primary-light 100%); }', 'x'),
    ).toHaveLength(1)
    expect(colorOffenders('.a { font-size: 24px; color: $text-tertiary; }', 'x')).toHaveLength(1)
    expect(colorOffenders('.a { color: $success-color; }', 'x')).toHaveLength(1)
    expect(colorOffenders('.a { color: #d97706; }', 'x')).toHaveLength(1)
    // 对照：装饰性箭头 / disabled / 深一档语义色 / border 填充不误报
    expect(colorOffenders('.a__arrow { color: $text-tertiary; }', 'x')).toEqual([])
    expect(colorOffenders('.a--disabled { color: $text-tertiary; }', 'x')).toEqual([])
    expect(colorOffenders('.a { color: #047857; background: $success-color; }', 'x')).toEqual([])
    expect(colorOffenders('.a { color: #b45309; border: 1px solid $warning-color; }', 'x')).toEqual([])
    expect(colorOffenders('/* color: $success-color; */ .a { color: #047857; }', 'x')).toEqual([])
  })
})
