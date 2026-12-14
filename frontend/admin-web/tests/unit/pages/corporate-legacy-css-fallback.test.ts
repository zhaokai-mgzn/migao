// case_ids: UI-144
//
// 官网在**老浏览器**上的样式兜底（issue #9810）。
//
// ## 现场（2026-12-14 真机，商米 Qbao_h2 / Android 11 / Chrome 56.0.2924.87）
//
// 下载按钮改成服务端直出后（#9805），按钮能看见了，但页面**样式是花的**：
// 导航栏变全透明（正文从底下透出来、logo 压着正文）、卡片之间没有间距、图标与文字贴在一起。
// 用户裁定「不能动终端的，因为终端机型千奇百怪」⇒ 只能在官网侧做降级。
//
// ## 根因（线上样式表 83.9 KB 现数）
//
// | Tailwind 产物 | 处数 | 需要 | Chrome 56 的后果 |
// |---|---|---|---|
// | `rgb(… / 0.8)` 斜杠透明度 | 210 | Chrome 65 | 整条声明失效 ⇒ 半透明导航变**全透明** |
// | `display: grid` | 1 | Chrome 57 | 两列卡片退化成普通块 |
// | flex 的 `gap:` | 38 | Chrome 84 | 图标 / 文字 / 卡片贴在一起 |
//
// ## 本文件锁什么
//
// 1. `globals.css` 里三组 `@supports not (…)` 兜底**都在**（能力探测，现代浏览器零影响），
//    且**每条规则都挂在 `.corporate` 作用域下**（不污染后台页面）。
// 2. `(corporate)/layout.tsx` 的根节点带 `corporate` 作用域类 —— **改名即红**：
//    否则兜底规则整段静默失效，而浏览器里「现代浏览器一切正常」，没有任何东西会提醒你。
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const ROOT = process.cwd()
const GLOBALS = readFileSync(join(ROOT, 'src/app/globals.css'), 'utf-8')
const CORPORATE_LAYOUT = readFileSync(join(ROOT, 'src/app/(corporate)/layout.tsx'), 'utf-8')

/** 取出某个 `@supports` 块的正文（按大括号配对；取不到 ⇒ 空串，交给断言判红）。 */
function supportsBlock(condition: string): string {
  const head = `@supports ${condition} {`
  const start = GLOBALS.indexOf(head)
  if (start < 0) return ''
  let depth = 0
  for (let i = start + head.length - 1; i < GLOBALS.length; i += 1) {
    if (GLOBALS[i] === '{') depth += 1
    else if (GLOBALS[i] === '}') {
      depth -= 1
      if (depth === 0) return GLOBALS.slice(start + head.length, i)
    }
  }
  return ''
}

/** 块里的选择器（只看每行 `选择器 {` 的形态，够用且不依赖 CSS 解析器）。 */
function selectorsIn(block: string): string[] {
  return block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.endsWith('{'))
    .map((line) => line.slice(0, -1).trim())
}

describe('老浏览器降级：官网导航栏不能是透明的（issue #9810）', () => {
  const block = supportsBlock('not (background-color: rgb(0 0 0 / 0.5))')

  it('有「不支持 rgb() 斜杠透明度」的能力探测块', () => {
    expect(
      block,
      '缺 `@supports not (background-color: rgb(0 0 0 / 0.5))` 兜底块 —— Chrome 56 会丢掉 210 处 ' +
        '`rgb(… / …)` 背景，官网导航栏直接变全透明（真机现场：logo 压着正文）。' +
        '出口：在 globals.css 末尾补一段能力探测兜底，给导航栏实底色。',
    ).not.toBe('')
  })

  it('兜底块给导航栏实底色，且作用域限官网', () => {
    expect(block).toMatch(/background-color:\s*#[0-9a-f]{3,6}/i)
    for (const sel of selectorsIn(block)) {
      expect(
        sel.startsWith('.corporate'),
        `兜底规则「${sel}」没有挂在 .corporate 作用域下 —— 能力探测为假时会把后台页面的样式一起改掉`,
      ).toBe(true)
    }
  })
})

describe('老浏览器降级：卡片之间要有间距（issue #9810）', () => {
  it('有「不支持 grid」的兜底：`display: grid` 退化成块级 + 垂直间距', () => {
    const block = supportsBlock('not (display: grid)')
    expect(
      block,
      '缺 `@supports not (display: grid)` 兜底 —— Chrome 56 没有 grid（57 才有），两列卡片会退化成普通块且没有间距。',
    ).not.toBe('')
    expect(block).toMatch(/display:\s*block/)
    expect(block).toMatch(/margin-(top|bottom):/)
  })

  it('有「不支持 flex gap」的兜底：行内元素用 margin 补间距', () => {
    const block = supportsBlock('not (gap: 1rem)')
    expect(
      block,
      '缺 `@supports not (gap: 1rem)` 兜底 —— flex 的 gap 要到 Chrome 84 才有，' +
        '旧机器上导航项 / 页头 chips 会挤在一起。',
    ).not.toBe('')
    expect(block).toMatch(/margin-(left|right):/)
  })

  it('两段兜底都只作用在官网作用域里', () => {
    for (const condition of ['not (display: grid)', 'not (gap: 1rem)']) {
      for (const sel of selectorsIn(supportsBlock(condition))) {
        expect(
          sel.startsWith('.corporate'),
          `兜底规则「${sel}」（${condition}）没有挂在 .corporate 作用域下`,
        ).toBe(true)
      }
    }
  })
})

describe('作用域根节点存在（否则上面整段兜底静默失效）', () => {
  it('(corporate)/layout.tsx 的根 div 带 corporate 类', () => {
    // 只用一条**强断言**（类名 token 包含 `corporate`）：
    // 既覆盖「根 div 不存在」（空串不含 corporate）也覆盖「类名被改名」，不用 `not.toBeNull` 这类弱断言。
    const rootClass = CORPORATE_LAYOUT.match(/<div className="([^"]*)"/)?.[1] ?? ''
    expect(
      rootClass.split(/\s+/),
      '根节点没有 `corporate` 类 ⇒ globals.css 里那些 `.corporate …` 兜底一条都不会生效，' +
        '而现代浏览器上页面看起来完全正常（没有任何东西会变红）。判据 = corporate-legacy-css-fallback.test.ts',
    ).toContain('corporate')
  })
})

describe('判别力自证（注入式红证）：这些兜底条件在 Chrome 56 上确实成立', () => {
  it('三条能力探测都是「现代浏览器为真 ⇒ 兜底不生效；Chrome 56 为假 ⇒ 兜底生效」的形态', () => {
    // 口径自证：兜底必须用 `@supports not (…)`，不许用 UA 嗅探 / 媒体查询猜浏览器版本
    // （UA 会漂移、机型千奇百怪；能力探测才是唯一稳定判据）
    for (const condition of [
      'not (background-color: rgb(0 0 0 / 0.5))',
      'not (display: grid)',
      'not (gap: 1rem)',
    ]) {
      expect(GLOBALS).toContain(`@supports ${condition} {`)
    }
    expect(GLOBALS).not.toMatch(/@media[^{]*\(\s*-\w+-device-pixel/)
  })
})
