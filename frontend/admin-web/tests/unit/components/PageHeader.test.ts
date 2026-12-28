// @vitest-environment jsdom
// case_ids: UI-107, UI-185, UI-203
/**
 * `PageHeader` 原语判据（issue #7007 / #10726）。
 *
 * ## 为什么这个文件存在（两重理由，都要写清楚）
 *
 * ① **实例判据**：本原语是「页面标题层级」这条病根的唯一修法 —— 改前全仓 **26 处手写 `h1`**
 *    且**全部**写 `text-xl`（h2 档）⇒ 页面标题与页内区块标题**同档**，层级读不出来。
 * ② **CI QA Growth Gate**：新增的组件源码必须有同名测试（精确路径
 *    `tests/unit/components/PageHeader.test.ts`）⇒ 没有这个文件，PR 直接红。
 *
 * ## 2026-12-28（issue #10726）行为
 *
 * 页面级操作移出 `PageHeader`：它只渲染 `sr-only` 语义标题/副标题，**没有 actions prop**。
 * 红证：把 `actions` 加回来并渲染成右对齐行 ⇒ 「没有视觉动作行」与「源码不含 actions」当场红。
 *
 * ⚠️ 文件名是 `.test.ts`（Growth Gate 按精确路径查存在性，只认 `.ts`）⇒ 本文件**不能用 JSX**，
 * 一律 `React.createElement`。仓内先例：`tests/unit/pages/after-sales-detail.test.tsx`。
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import PageHeader from '@/components/ui/PageHeader'

const ADMIN_WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

describe('PageHeader —— 页面头共享原语（issue #7007 / #10726）', () => {
  it('标题渲染成 <h1> 且是 TYPE_SCALE 的 h1 档（text-2xl）—— 本包的主判据', () => {
    render(h(PageHeader, { title: '商品管理' }))
    // 红证：① 改回 `text-xl` ⇒ 红（页面标题与区块标题同档，正是被修的病灶）；
    //       ② 把 `<h1>` 换成 `<div>` ⇒ 红（读屏器大纲里就没有这一页了）。
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.textContent).toBe('商品管理')
    expect(heading.className).toContain('text-2xl')
    expect(heading.className).toContain('font-semibold')
    expect(heading.className).toContain('text-neutral-900')
    // 反向：h1 档**不得**退化成 h2 档的字号（这条是「改对」而不是「改宽」的证据）
    expect(heading.className).not.toContain('text-xl')
  })

  it('整仓不许再出现 font-bold 的页头 —— 字重只有 semibold 一支', () => {
    // 改前有两种字重：`font-bold`（分类页）vs `font-semibold`（其余 25 处）⇒ 同一层级的标题
    // 字重不同。原语只有一支。红证：给 h1 加 `font-bold` ⇒ 红。
    render(h(PageHeader, { title: '分类管理' }))
    expect(screen.getByRole('heading', { level: 1 }).className).not.toContain('font-bold')
  })

  it('副标题是可选的：传了才渲染，且不与标题同级', () => {
    const { unmount } = render(h(PageHeader, { title: '客户管理', subtitle: '管理客户信息、标签和互动记录' }))
    const sub = screen.getByText('管理客户信息、标签和互动记录')
    expect(sub.tagName).toBe('P')
    // 副标题是 `text-sm` + `text-neutral-500`：比标题弱两档（字号 + 明度），层级才读得出来
    expect(sub.className).toContain('text-sm')
    expect(sub.className).toContain('text-neutral-500')
    unmount()

    // 不传 ⇒ 不留空 `p`（红证：去掉 `subtitle &&` 的条件 ⇒ 这里会摸到一个空 <p>）
    const { container } = render(h(PageHeader, { title: '客户管理' }))
    expect(container.querySelectorAll('p')).toHaveLength(0)
  })

  it('整块只保留 sr-only 语义标题 —— 不再渲染任何视觉动作行', () => {
    // 2026-12-20 用户裁定：页面标题块浪费空间，移除视觉标题（顶栏面包屑已显示页面名）。
    // 2026-12-28 用户裁定（issue #10726）：操作行同样浪费空间，actions prop 已删除。
    // 红证：把标题容器改回可见（去掉 sr-only）或加回任何视觉 div ⇒ 这里当场红。
    const { container } = render(h(PageHeader, { title: '发货单', subtitle: '管理发货单' }))
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('sr-only')
    expect(root.querySelector('h1')?.textContent).toBe('发货单')
    expect(root.querySelector('p')?.textContent).toBe('管理发货单')
    expect(container.querySelectorAll('div')).toHaveLength(1)
    expect(container.querySelector('button')).toBeNull()
  })

  it('源码不含 actions prop（issue #10726：按钮独占一行的入口已删除）', () => {
    const source = fs.readFileSync(path.join(ADMIN_WEB_ROOT, 'src/components/ui/PageHeader.tsx'), 'utf8')
    // 红证：把 `actions` 加回 interface / 解构 / JSX ⇒ 红
    expect(source).not.toMatch(/\bactions\b/)
  })

  it('原语不吃权限码：`canWrite` 类门留在调用方（结构上没有回显权限码的入口）', () => {
    // 与 `AccessDenied` 同族口径：原语**结构上**就不接受权限码 —— 它只渲染 title/subtitle。
    // 红证：若有人给 PageHeader 加一个 `permission` prop 并内部判权，本判据的「props 面」就变了；
    // 这里用「只传 title 时输出里不含任何权限码字样」做可执行的下界。
    const { container } = render(h(PageHeader, { title: '财务对账' }))
    const html = container.innerHTML
    for (const code of ['canWrite', 'order:list', 'employee:write', 'permission']) {
      expect(html).not.toContain(code)
    }
  })

  it('className 透传：调用方要加自己的外层修饰时不被迫退回手写 div', () => {
    const { container } = render(h(PageHeader, { title: '入库单', className: 'mb-2' }))
    expect((container.firstElementChild as HTMLElement).className).toContain('mb-2')
  })
})
