// case_ids: UI-191
/**
 * 去掉全站「右滑退出当前页面」（issue #10577）。
 *
 * 该交互不是自研手势，而是浏览器把**横向 overscroll** 当成历史导航（Mac 触控板两指右滑 /
 * 触摸设备横滑）。根滚动容器设 `overscroll-behavior-x: none` 才能覆盖所有页面；
 * 本守卫防它被删掉/改回可触发历史导航、也防改成全局 `touch-action: none` 破坏表格横向滚动。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const CSS = read('src/app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '')
const LAYOUT = read('src/app/layout.tsx')

describe('全站禁用右滑退出（issue #10577）', () => {
  it('根滚动容器 html/body 设置 overscroll-behavior-x: none', () => {
    const rule = CSS.match(/(?:^|\n)\s*html\s*,\s*\n?\s*body\s*\{([^}]*)\}/)
    expect(rule, '找不到 html, body 根规则').toBeTruthy()
    expect(rule![1]).toMatch(/overscroll-behavior-x\s*:\s*none/)
    expect(CSS).not.toMatch(/overscroll-behavior-x\s*:\s*(auto|contain)/)
  })

  it('根布局引入 globals.css，确保所有页面都生效', () => {
    expect(LAYOUT).toMatch(/import\s+['"]\.\/globals\.css['"]/)
  })

  it('只收横向 overscroll，不用 touch-action: none 一刀切掉横向滚动', () => {
    expect(CSS).not.toMatch(/touch-action\s*:\s*none/)
  })
})
