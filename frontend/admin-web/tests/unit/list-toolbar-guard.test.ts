// case_ids: UI-203
/**
 * 类级元守卫（issue #10726）：**页面级操作不许再独占一行**。
 *
 * 2026-12-28 用户截图反馈：「大量页面都把按钮放在顶层了，这样特别占用空间」。
 * 根因 = `PageHeader` 在标题隐藏后仍把 `actions` 渲染成独立的右对齐行。本守卫锁三件事：
 *
 * ① `PageHeader` 不再接受/渲染 `actions`（源码与全部调用方静态扫描）；
 * ② 所有 `ListToolbar` 调用都传了 `leading`（同行的 Tab / 筛选摘要 / 条数），从结构上杜绝
 *    「只有按钮」的行；
 * ③ `PageHeader` / `ListToolbar` 的 JSX 开标签按**花括号深度**截取（标签内部的 `actions` / `leading`
 *    不能借用邻居的 —— 否则 2000 字符窗口会被后面的 ListToolbar 假满足）。
 *
 * 判红形态：给 PageHeader 加回 actions、或写 `<ListToolbar actions={...} />` 不传 leading ⇒ 红。
 * 未固化项：不判手写裸 `<div>` 行里单独放按钮（非原语，不在本守卫射程）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ADMIN_WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 取从 `start` 开始的 JSX 开标签（到花括号深度 0 的 `>` 为止），字符串里的引号不算结构。 */
export function jsxOpenTag(source: string, start: number): string {
  let depth = 0
  let quote: string | null = null
  for (let i = start; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === '\\') {
        i += 1
        continue
      }
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c
      continue
    }
    if (c === '{') depth += 1
    else if (c === '}') depth = Math.max(0, depth - 1)
    else if (c === '>' && depth === 0) return source.slice(start, i + 1)
  }
  return source.slice(start)
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

function files(): string[] {
  return walk(path.join(ADMIN_WEB_ROOT, 'src'))
}

describe('类级守卫：按钮不许独占一行（issue #10726）', () => {
  it('① PageHeader 源码不含 actions prop / 视觉动作行', () => {
    const source = fs.readFileSync(path.join(ADMIN_WEB_ROOT, 'src/components/ui/PageHeader.tsx'), 'utf8')
    expect(source).not.toMatch(/\bactions\b/)
    expect(source).not.toContain('justify-end')
  })

  it('② 全仓没有 PageHeader 的 actions 用法', () => {
    const hits: string[] = []
    for (const file of files()) {
      const source = fs.readFileSync(file, 'utf8')
      for (const m of source.matchAll(/<PageHeader\b/g)) {
        const tag = jsxOpenTag(source, (m.index ?? 0) + 1)
        if (/\bactions\s*=/.test(tag)) {
          hits.push(path.relative(ADMIN_WEB_ROOT, file))
          break
        }
      }
    }
    expect(hits, `这些文件仍把操作传给 PageHeader（改走 ListToolbar / SearchPanel actions）：\n${hits.join('\n')}`).toEqual([])
  })

  it('③ 每个 ListToolbar 调用都传 leading（同行必须有内容）', () => {
    const hits: string[] = []
    for (const file of files()) {
      const source = fs.readFileSync(file, 'utf8')
      for (const m of source.matchAll(/<ListToolbar\b/g)) {
        const tag = jsxOpenTag(source, (m.index ?? 0) + 1)
        if (!/\bleading\s*=/.test(tag)) {
          hits.push(`${path.relative(ADMIN_WEB_ROOT, file)} @${source.slice(0, m.index).split('\n').length}`)
        }
      }
    }
    expect(hits, `ListToolbar 缺 leading（按钮会独占一行）：\n${hits.join('\n')}`).toEqual([])
  })

  it('④ 原语存在且被页面实际使用（判据非空转）', () => {
    const source = files().map((f) => fs.readFileSync(f, 'utf8')).join('\n')
    expect(source).toContain('<ListToolbar')
    expect(source).toContain('<PageHeader')
  })
})
