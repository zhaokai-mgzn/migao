// case_ids: UI-208
/**
 * 类级元守卫（issue #10856）：fixed 浮层（弹窗遮罩 / 对话框）不得被父级 `space-y-*` / `space-x-*`
 * 的兄弟间距下推。
 *
 * 缺陷形态：页面根 `<div class="space-y-4">` 的子元素 Modal 外壳 `fixed inset-0` 不是第一个子元素
 * ⇒ `space-y-4 > :not([hidden]) ~ :not([hidden])` 给它加 `margin-top: 1rem` ⇒ 遮罩/对话框整体下推
 * （顶部 16px 无遮罩、对话框相对视口中心偏下 8px，用户读作「不居中」）。
 *
 * 两层：
 *   ① 实例层（Modal.test.tsx）：Modal 外壳带 `!m-0`；
 *   ② 类级层（本文件）：globals.css 有 `.fixed { margin: 0 !important; }` 兜底，
 *      其它手写 fixed 弹层（RemarkModal / FileUpload 等）也不会再被任意间距容器推走。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(__dirname, '../../src')
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf-8')

describe('fixed 浮层不受父级 spacing 容器影响（issue #10856）', () => {
  it('globals.css 兜底：.fixed 一律清掉 margin（拿掉本规则 ⇒ 本条红）', () => {
    const css = read('app/globals.css')
    // 允许空白/换行排版，钉语义：.fixed 规则体内有 margin: 0 !important
    expect(css).toMatch(/\.fixed\s*\{[^}]*margin:\s*0\s*!important;[^}]*\}/)
  })

  it('Modal 外壳自带 !m-0（页面根 space-y-* 的直接子元素也不会被下推）', () => {
    const src = read('components/ui/Modal.tsx')
    expect(src).toContain('fixed inset-0 z-50 !m-0')
  })
})

describe('Modal 按侧边栏右侧主内容区居中（issue #10873）', () => {
  it('layout 外壳暴露 data-sidebar-state（展开 / 收起两态）', () => {
    const src = read('app/(dashboard)/layout.tsx')
    expect(src).toContain("data-sidebar-state={collapsed ? 'collapsed' : 'expanded'}")
  })

  it('Modal 居中容器带 migao-modal-center 标记', () => {
    expect(read('components/ui/Modal.tsx')).toContain('migao-modal-center')
  })

  it('globals.css 按侧边栏状态在 xl+ 让出左侧宽度（15rem 展开 / 4rem 收起），且不写死 <xl', () => {
    const css = read('app/globals.css')
    expect(css).toMatch(/@media \(min-width: 1280px\)\s*\{[^}]*\[data-sidebar-state='expanded'\] \.migao-modal-center\s*\{[^}]*padding-left:\s*calc\(15rem \+ 1rem\)/)
    expect(css).toMatch(/\[data-sidebar-state='collapsed'\] \.migao-modal-center\s*\{[^}]*padding-left:\s*calc\(4rem \+ 1rem\)/)
    // 展开/收起宽度必须与 layout / Sidebar 的既有类同源（漂移即红）
    const layout = read('app/(dashboard)/layout.tsx')
    expect(layout).toContain("collapsed ? 'xl:ml-16' : 'xl:ml-60'")
    const sidebar = read('components/layout/Sidebar.tsx')
    expect(sidebar).toContain("collapsed ? 'xl:w-16' : 'xl:w-60'")
  })
})
