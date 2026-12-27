// case_ids: BM-065
/**
 * 微信小程序前端页面 UI 审计的类级守卫（issue #10115；issue #10605 扩面）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | Taro `<Button disabled={...}>` 不得把可假值直接透传成属性（H5 会渲染 `disabled="false"`，命中 `[disabled]` 样式导致白底白字，例如移动坐席值班状态按钮） | 改回 `disabled={busy}` ⇒ 红 |
 * | ② | 报工页标题与选套按钮不得共用 `worker-report__set`（按钮的 padding/背景/行高会把标题染成按钮块） | 把标题改回 `worker-report__set` ⇒ 红 |
 * | ③ | **全部** `src/pages/**`、`src/components/**`、`src/styles/**` 的 SCSS 不得用 flex `gap` / `row-gap` / `column-gap`（WebView 83 / Chrome 83 不支持；grid gap 可用，按 `display:grid` 放行） | 在任一页面 / 组件 / 样式里加回 flex `gap` ⇒ 具名红；把 grid gap 一起删掉 ⇒ 不影响本判据（另有对照自证） |
 * | ④ | 报工页返工表单操作区必须横排（与手持 H5 `.wh5-q-actions` 同形）：主按钮弹性、取消不被拉宽；Taro Button 默认块级 + 居中 margin 不得让它竖排堆叠 | 改回 `flex-direction: column` / 去掉 primary flex ⇒ 红 |
 * | ⑤ | 机台页动作行按钮不得折行（issue #10153）：已报工 / 报返工 3 字同排 | 去掉 nowrap / flex ⇒ 红 |
 * | ⑥ | 每个页面 `pages/**\/index.tsx` 必须有同目录 `index.config.ts`（原生导航标题）；三个补标题的页面逐字：待出库单 / 库存修正 / 本单裁剪 | 删掉任一 `index.config.ts` 或改空标题 ⇒ 具名红 |
 * | ⑦ | 涉钱卡片（商品卡 / 商品表单列表 / 订单卡）不得把缺失价格印成 `0.00`：禁 `price || '0.00'` 与 `(unit_price ?? 0) * (quantity ?? 0)`；缺失走 `priceText(...) === null` 的「未定价」分支 | 改回 `\|\| '0.00'` / `?? 0` 乘法 ⇒ 具名红 |
 * | ⑧ | **WXSS 兼容**：全部 SCSS 规则选择器不得含通配符 `*`（WeChat 编译报 `编译 .wxss 文件错误`），也不得用 `:is()` / `:where()` / `:has()`；flex 间距改用显式子类选择器 | 任一处写回 `& > * + *` / `*` / `:is(...)` ⇒ 具名红；显式 `.a > .b + .b` 不误报 |
 *
 * ⑥ / ⑦ / ⑧ 是 issue #10605（M9 / M26 / M1 WXSS）的实例判据 + 类级元守卫：防「新增页面漏配标题」、
 * 防「下一个涉钱沿用 `|| '0.00'`」、防「下一次图省事用通配符做间距导致真机编译失败」。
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

/** 全部样式文件（页面 + 共享组件 + 全局样式）—— 都是 H5 端会加载的 SCSS。 */
function scopedScssFiles(): string[] {
  return [
    ...walk(path.join(SRC, 'pages'), '.scss'),
    ...walk(path.join(SRC, 'components'), '.scss'),
    ...walk(path.join(SRC, 'styles'), '.scss'),
    ...walk(SRC, '.scss').filter((f) => !f.includes(`${path.sep}pages${path.sep}`) && !f.includes(`${path.sep}components${path.sep}`) && !f.includes(`${path.sep}styles${path.sep}`)),
  ].sort()
}

interface ScssRule {
  selector: string
  /** 本级声明（第一个嵌套块之前的部分；嵌套块内的声明归它自己的规则） */
  decls: string
}

/** 逐块抽取 SCSS 规则（只做括号配对，不做语义解析；注释先剥掉，注释里的 gap 不算）。 */
function scssRules(source: string): ScssRule[] {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/[^\n]*$/gm, '')
  const rules: ScssRule[] = []

  const parse = (text: string, prefix: string): void => {
    let i = 0
    while (i < text.length) {
      const brace = text.indexOf('{', i)
      if (brace < 0) break
      const headStart = Math.max(i, text.lastIndexOf(';', brace) + 1, text.lastIndexOf('}', brace) + 1)
      const head = text.slice(headStart, brace).trim()
      const end = matchingBrace(text, brace)
      const body = text.slice(brace + 1, end)
      if (head.startsWith('@')) {
        parse(body, prefix)
        i = end + 1
        continue
      }
      const qualifier = (parent: string, sel: string): string =>
        sel
          .split(',')
          .map((part) => {
            const p = part.trim()
            if (p.includes('&')) return p.replace(/&/g, parent)
            return parent ? `${parent} ${p}` : p
          })
          .join(', ')
      const qualified = qualifier(prefix, head)
      const firstNested = body.indexOf('{')
      const own = firstNested < 0 ? body : body.slice(0, body.lastIndexOf(';', firstNested) + 1)
      rules.push({ selector: qualified || head, decls: own })
      parse(body, qualified)
      i = end + 1
    }
  }

  const matchingBrace = (text: string, open: number): number => {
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

  parse(stripped, '')
  return rules
}

/**
 * flex gap 判据（③）的核心：非 grid 规则里的 `gap` / `row-gap` / `column-gap`（值为 0 不算）。
 * `display: grid` / `inline-grid` 的规则放行（Chrome 66+ 支持 grid gap）。
 */
function flexGapOffenders(source: string, label: string): string[] {
  const offenders: string[] = []
  for (const rule of scssRules(source)) {
    const decls = rule.decls
      .split(';')
      .map((d) => d.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    const gapDecls = decls.filter((d) => /^(gap|row-gap|column-gap)\s*:/.test(d))
    if (gapDecls.length === 0) continue
    // grid 容器：显式 display:grid，或只覆写 grid 模板/行列（继承自同一元素的 grid 规则）
    const grid = decls.some(
      (d) => /^display\s*:\s*(inline-)?grid\b/.test(d) || /^grid-(template|column|row|auto)/.test(d),
    )
    for (const decl of gapDecls) {
      const value = decl.split(':').slice(1).join(':').trim()
      if (/^0(px|rpx)?$/.test(value)) continue
      if (grid) continue
      offenders.push(`${label}: ${rule.selector} → ${decl}`)
    }
  }
  return offenders
}

/** ⑧ WXSS 不支持的选择器：通配符 `*` / `:is()` / `:where()` / `:has()`（真机编译报错）。 */
function wxssUnsupportedSelectors(source: string, label: string): string[] {
  const offenders: string[] = []
  for (const rule of scssRules(source)) {
    if (rule.selector.includes('*')) {
      offenders.push(`${label}: 选择器含通配符 * → ${rule.selector}`)
    }
    for (const pseudo of [':is(', ':where(', ':has(']) {
      if (rule.selector.includes(pseudo)) {
        offenders.push(`${label}: 选择器用了 ${pseudo} → ${rule.selector}`)
      }
    }
  }
  return offenders
}

/** ⑦ 缺失价格回落 `0.00` 的扫描（涉钱面：缺失 ≠ 0）。 */
function missingPriceFallbacks(source: string, label: string): string[] {
  const offenders: string[] = []
  if (/\|\|\s*['"]0\.00['"]/.test(source)) offenders.push(`${label}: 仍有 \`|| '0.00'\` 兜底`)
  if (/\?\?\s*0\s*\)\s*\*/.test(source)) offenders.push(`${label}: 仍有 \`(x ?? 0) * ...\` 乘法兜底`)
  if (/\([^)]*\?\?\s*0\s*\)\s*\*/.test(source)) offenders.push(`${label}: 仍有 \`(x ?? 0) * ...\` 乘法兜底`)
  return offenders
}

describe('bmini UI 审计守卫（issue #10115 / #10605）', () => {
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

  it('③ 页面 / 组件 / 全局样式不含 flex gap（WebView 83 不支持；grid gap 放行）', () => {
    const files = scopedScssFiles()
    // 反空跑：射程确实扫到了页面 + 组件 + 全局样式（不是只扫了两个文件）
    expect(files.length).toBeGreaterThanOrEqual(30)
    expect(files.some((f) => f.includes(`${path.sep}pages${path.sep}worker${path.sep}report${path.sep}`))).toBe(true)
    expect(files.some((f) => f.includes(`${path.sep}components${path.sep}cards${path.sep}`))).toBe(true)
    expect(files.some((f) => f.includes(`${path.sep}styles${path.sep}`))).toBe(true)
    const offenders = files.flatMap((file) =>
      flexGapOffenders(fs.readFileSync(file, 'utf8'), path.relative(ROOT, file)),
    )
    expect(offenders).toEqual([])
  })

  it('③ 判别力自证：flex gap / row-gap / column-gap 会被抓；grid gap 与注释中的 gap 不误报', () => {
    expect(flexGapOffenders('.a { display: flex; gap: 8px; }', 'a')).toHaveLength(1)
    expect(flexGapOffenders('.a { display: flex; flex-direction: column; row-gap: 8px; }', 'a')).toHaveLength(1)
    expect(flexGapOffenders('.a { display: inline-flex; column-gap: 8px; }', 'a')).toHaveLength(1)
    expect(flexGapOffenders('.a { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }', 'a')).toEqual([])
    expect(flexGapOffenders('// gap: 8px;\n.a { display: flex; /* gap: 8px; */ margin: 0; }', 'a')).toEqual([])
    expect(flexGapOffenders('.a { display: flex; gap: 0; }', 'a')).toEqual([])
  })

  it('⑧ WXSS 兼容：SCSS 选择器不得含通配符 * 或 :is/:where/:has（issue #10605 真机 blocker）', () => {
    const offenders = scopedScssFiles().flatMap((file) =>
      wxssUnsupportedSelectors(fs.readFileSync(file, 'utf8'), path.relative(ROOT, file)),
    )
    expect(offenders).toEqual([])
  })

  it('⑧ 判别力自证：* / :is / :has 会被抓；显式子类选择器不误报', () => {
    expect(wxssUnsupportedSelectors('.a { & > * + * { margin-top: 8px; } }', 'x')).toEqual([
      expect.stringContaining('通配符'),
    ])
    expect(wxssUnsupportedSelectors('* { margin: 0; }', 'x').join('\n')).toContain('通配符')
    expect(wxssUnsupportedSelectors('.a:has(.b) { margin: 0; }', 'x').join('\n')).toContain(':has(')
    expect(wxssUnsupportedSelectors('.a:is(.b) { margin: 0; }', 'x').join('\n')).toContain(':is(')
    expect(wxssUnsupportedSelectors('.a:where(.b) { margin: 0; }', 'x').join('\n')).toContain(':where(')
    // 注释里的 * 不算（scssRules 已剥注释）；显式子类 + 相邻兄弟选择器合法
    expect(
      wxssUnsupportedSelectors(
        '/* 旧写法 & > * + * 不要再用 */\n.a > .b + .b { margin-top: 8px; }',
        'x',
      ),
    ).toEqual([])
  })

  it('⑤ 机台页动作行按钮不得折行（issue #10153）：已报工 / 报返工 3 字同排', () => {
    const css = fs.readFileSync(path.join(ROOT, 'report-h5/src/styles.css'), 'utf8')
    const block = css.match(/\.wh5-machine__actions\s*>\s*\.wh5-machine__cta,\s*\.wh5-machine__actions\s*>\s*\.wh5-machine__back\s*\{([^}]*)\}/)
    expect(block?.[1] ?? '').toMatch(/white-space:\s*nowrap/)
    expect(block?.[1] ?? '').toMatch(/flex:\s*0\s+0\s+auto/)
  })

  it('⑥ 每个页面都有同目录 index.config.ts + 非空原生标题（issue #10605 M9）', () => {
    const pageFiles = walk(path.join(SRC, 'pages'), '.tsx')
      .filter((file) => path.basename(file) === 'index.tsx')
      .sort()
    expect(pageFiles.length).toBeGreaterThanOrEqual(28)
    const problems: string[] = []
    for (const file of pageFiles) {
      const dir = path.dirname(file)
      const config = path.join(dir, 'index.config.ts')
      const rel = path.relative(SRC, dir)
      if (!fs.existsSync(config)) {
        problems.push(`${rel}: 缺少 index.config.ts（原生导航标题会回落成全局「生意管家」）`)
        continue
      }
      const source = fs.readFileSync(config, 'utf8')
      if (!/definePageConfig\s*\(/.test(source)) problems.push(`${rel}: index.config.ts 未使用 definePageConfig`)
      if (!/navigationBarTitleText\s*:\s*['"][^'"]+['"]/.test(source)) {
        problems.push(`${rel}: index.config.ts 缺非空 navigationBarTitleText`)
      }
    }
    expect(problems).toEqual([])
    // 本次补齐的三个页面：标题逐字（与页面内标题 / 旧报告一致）
    const titles: Record<string, string> = {
      'worker/shipment-orders': '待出库单',
      'worker/stock': '库存修正',
      'worker/cut-batch': '本单裁剪',
    }
    for (const [rel, expected] of Object.entries(titles)) {
      const source = fs.readFileSync(path.join(SRC, 'pages', rel, 'index.config.ts'), 'utf8')
      expect(source).toContain(`navigationBarTitleText: '${expected}'`)
    }
  })

  it('⑦ 涉钱卡片不得把缺失价格印成 0.00（issue #10605 M26）', () => {
    const cards = [
      'components/cards/ProductCard.tsx',
      'components/cards/ProductFormList.tsx',
      'components/cards/OrderCard.tsx',
    ]
    const problems = cards.flatMap((rel) =>
      missingPriceFallbacks(fs.readFileSync(path.join(SRC, rel), 'utf8'), rel),
    )
    expect(problems).toEqual([])
    // 正面锚点：商品卡两处都走共享 priceText（缺失 → null → 未定价），不是本地 toFixed 兜底
    for (const rel of ['components/cards/ProductCard.tsx', 'components/cards/ProductFormList.tsx']) {
      const source = fs.readFileSync(path.join(SRC, rel), 'utf8')
      expect(source).toContain('priceText(')
      expect(source).toContain('未定价')
    }
    // 订单卡：明细金额走 itemAmount(...) 解析（缺失不渲染，不按 0 计算）
    expect(fs.readFileSync(path.join(SRC, 'components/cards/OrderCard.tsx'), 'utf8')).toContain('itemAmount(')
  })

  it('⑦ 判别力自证：坏形态会被抓、好形态不误报', () => {
    expect(missingPriceFallbacks("const price = data.price || '0.00'", 'x')).not.toEqual([])
    expect(missingPriceFallbacks('const a = item.amount ?? (item.unit_price ?? 0) * (item.quantity ?? 0)', 'x')).not.toEqual([])
    expect(
      missingPriceFallbacks('const price = priceText(data.price)\nif (price !== null) { ... } else { 未定价 }', 'x'),
    ).toEqual([])
  })
})
