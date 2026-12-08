// case_ids: BM-071
/**
 * 顾客图片气泡的**盒高口径**（issue #9768，多模态验收实测缺陷）
 *
 * ## 治的形态（2026-12-08 实测读数，390×844，真浏览器）
 *
 * `<Image mode="widthFix">` 在 Taro H5 里渲染成 `<taro-image-core>`，其默认样式是
 * `width: 320px; height: 240px`（**固定盒**）。改前只给了 `width/max-width`：
 *
 * | 对象 | 实测 |
 * |---|---|
 * | `taro-image-core` | **187.2 × 240** |
 * | 内层 `<img>` | 187.2 × **117** |
 * | 气泡 `.msg__bubble` | 208 × **286** |
 *
 * ⇒ 图片下方**空出 123px 纯白**，时间戳被推到空白底部（截图 `01-full.png` 肉眼可见）。
 * 这类缺陷 **L1 断言全绿**（图确实渲染出 `data:image/png`），只有读图看得见 —— 正是 §15.7 要抓的那一类。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 断言 | 怎么让它红 |
 * |---|---|---|
 * | 1 | `.msg__image` 显式 `height: auto` | 删掉 ⇒ 回到 240px 固定盒 ⇒ 红 |
 * | 2 | `.msg__image` 是块级（`display: block`） | 去掉 ⇒ 行内基线缝隙 ⇒ 红 |
 * | 3 | 内层 `img` 也被钉成块级 + 100% 宽 | 只改外层 ⇒ 图与盒不同步 ⇒ 红 |
 * | 4 | 气泡容器仍不写死高度（高度由内容决定） | 给 `.msg__image-wrap` 写 height ⇒ 红 |
 */
import fs from 'fs'
import path from 'path'

const SCSS = path.resolve(__dirname, '../src/pages/sessions/detail/index.scss')

/** 剔除注释后的 SCSS **代码**（注释里也会出现 `height:` 之类的字样，不能当实现读） */
function scssCode(file: string): string {
  return fs
    .readFileSync(file, 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

/** 取 `.cls { … }` 整块（按花括号配平） */
function block(code: string, cls: string): string {
  const m = new RegExp(`\\.${cls}\\s*\\{`).exec(code)
  if (!m) return ''
  let depth = 0
  for (let i = m.index + m[0].length - 1; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1
    else if (code[i] === '}') {
      depth -= 1
      if (depth === 0) return code.slice(m.index, i + 1)
    }
  }
  return ''
}

describe('顾客图片气泡（issue #9768：Taro `<Image>` 默认 240px 固定盒）', () => {
  const code = scssCode(SCSS)

  it('🔴 `.msg__image` 显式 height: auto（不写 ⇒ 240px 空盒，图片下方白 123px）', () => {
    const b = block(code, 'msg__image')
    expect(b).not.toBe('')
    expect(b).toMatch(/height:\s*auto\s*;/)
    // 反例守卫：绝不能出现固定高度（`height: 240px` / `min-height`）
    expect(b).not.toMatch(/height:\s*\d+px/)
  })

  it('`.msg__image` 是块级（行内元素会多出基线缝隙）', () => {
    expect(block(code, 'msg__image')).toMatch(/display:\s*block\s*;/)
  })

  it('内层 taro-image-core / img 同步钉成块级 + 100% 宽', () => {
    expect(code).toMatch(/\.msg__image\s+taro-image-core[\s\S]{0,200}height:\s*auto/)
    expect(code).toMatch(/\.msg__image\s+img[\s\S]{0,200}width:\s*100%/)
  })

  it('气泡容器高度由内容决定（不许写死/兜底高度）', () => {
    const wrap = block(code, 'msg__image-wrap')
    expect(wrap).not.toBe('')
    expect(wrap).not.toMatch(/(min-)?height:/)
  })
})
