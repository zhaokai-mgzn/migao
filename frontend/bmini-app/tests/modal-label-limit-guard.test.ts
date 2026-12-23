// case_ids: BM-056
/**
 * 类级元守卫（issue #10257）：bmini 里所有 Taro `showModal` 的按钮文案都要在
 * Taro H5 / 微信的限长内 —— 超限时 `showModal` 会直接 reject，调用方点按钮「没反应」。
 *
 * 现场（2026-12-20 用户反馈手持标签机库存修正「点击提交没有反应」）：
 * `Taro.showModal({ cancelText: '再检查一下' })` = 5 个汉字；`@tarojs/taro-h5` 的准入公式
 * `cancelText.replace(/[\u0391-\uFFE5]/g, 'aa').length > 8` ⇒ `handle.fail` reject Promise
 * ⇒ 页面 `await Taro.showModal(...)` 抛错 → 静默不提交、零反馈。
 *
 * 判据（双向）：
 * ① 扫 src 下全部 .ts / .tsx 文件里每处 showModal 选项对象的 confirmText / cancelText 字面量，
 *    按 Taro H5 同款公式（汉字计 2、上限 8）校验；超限 / 非字面量 / 一处都扫不到 ⇒ 红。
 * ② 射程非空（防止「0 命中 = 通过」的空跑绿）。
 */
import fs from 'fs'
import path from 'path'

const SRC_DIR = path.resolve(__dirname, '..', 'src')

function walkSource(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkSource(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

/** 去掉行注释与块注释（字符串内原样保留；字符串里的双斜杠不是注释） */
function stripComments(code: string): string {
  let out = ''
  let i = 0
  while (i < code.length) {
    const ch = code[i]
    const next = code[i + 1]
    if (ch === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      out += ch
      i++
      while (i < code.length) {
        const c = code[i]
        out += c
        if (c === '\\') {
          i++
          if (i < code.length) {
            out += code[i]
            i++
          }
          continue
        }
        i++
        if (c === quote) break
      }
      continue
    }
    out += ch
    i++
  }
  return out
}

/** 取每处 `showModal(` 的选项对象字面量内部文本（按花括号配对，字符串内括号不计） */
function showModalOptions(code: string): string[] {
  const objects: string[] = []
  let from = 0
  while (true) {
    const idx = code.indexOf('showModal(', from)
    if (idx === -1) break
    const rest = code.slice(idx + 'showModal('.length)
    if (!/^\s*\{/.test(rest)) {
      from = idx + 'showModal('.length
      continue
    }
    const open = code.indexOf('{', idx)
    let depth = 0
    let quote: string | null = null
    let escaped = false
    let end = -1
    for (let i = open; i < code.length; i++) {
      const ch = code[i]
      if (quote) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === quote) quote = null
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end === -1) break
    objects.push(code.slice(open + 1, end))
    from = end + 1
  }
  return objects
}

/** 与 @tarojs/taro-h5 showModal 的准入公式同源：汉字区间按 2 个宽度计 */
function taroLabelWidth(label: string): number {
  return label.replace(/[\u0391-\uFFE5]/g, 'aa').length
}

const KEY_RE = /\b(confirmText|cancelText)\s*:/g
const LITERAL_RE = /\b(confirmText|cancelText)\s*:\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)/g

const callSites = walkSource(SRC_DIR)
  .map((full) => ({ file: path.relative(path.resolve(SRC_DIR, '..'), full).split(path.sep).join('/'), code: stripComments(fs.readFileSync(full, 'utf8')) }))
  .map(({ file, code }) => ({ file, objects: showModalOptions(code) }))
  .filter(({ objects }) => objects.length > 0)

describe('类级守卫：Taro showModal 按钮文案限长（issue #10257）', () => {
  it('射程非空：至少扫到一处 showModal 的选项对象（防止空跑绿）', () => {
    expect(callSites.length).toBeGreaterThan(0)
  })

  it('confirmText / cancelText 必须是字面量，且按 Taro H5 口径不超长', () => {
    const violations: string[] = []
    let checked = 0
    for (const { file, objects } of callSites) {
      for (const object of objects) {
        const keyCount = [...object.matchAll(KEY_RE)].length
        const literals = [...object.matchAll(LITERAL_RE)]
        if (keyCount !== literals.length) {
          violations.push(`${file}: confirmText / cancelText 必须写成字符串字面量（否则守卫盲区）`)
        }
        for (const match of literals) {
          checked++
          const key = match[1]
          const label = match[2] ?? match[3] ?? match[4] ?? ''
          const width = taroLabelWidth(label)
          if (width > 8) {
            violations.push(`${file}: ${key}=「${label}」按 Taro H5 口径宽 ${width} > 8（超限会 reject ⇒ 点击无反应）`)
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
    expect(violations).toEqual([])
  })
})
