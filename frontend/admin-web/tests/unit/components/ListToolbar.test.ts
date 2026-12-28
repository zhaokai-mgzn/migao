// @vitest-environment jsdom
// case_ids: UI-203
/**
 * `ListToolbar` 原语判据（issue #10726）。
 *
 * 硬约束：操作必须与同一行的内容（`leading`）一起出现 —— 左侧只有内容的行永远不单独押着按钮。
 *
 * 红证：
 * - 放行 `leading` 为空、只渲染 actions ⇒ 「无 leading 时整行不渲染」当场红；
 * - 把 `leading`/`actions` 拆到两行（`flex-col` / 上下两个 div）⇒ 「同一行」断言红；
 * - 去掉 `flex-1` 以外的 flex 行容器 / actions 右对齐容器 ⇒ 类名 token 断言红。
 *
 * ⚠️ 文件名是 `.test.ts`（Growth Gate 精确路径）⇒ 不用 JSX，一律 `React.createElement`。
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import ListToolbar from '@/components/ui/ListToolbar'

describe('ListToolbar —— 列表操作条原语（issue #10726）', () => {
  it('leading 与 actions 渲染在同一个 flex 行容器里，actions 在右', () => {
    const { container } = render(
      h(ListToolbar, {
        leading: h('span', { 'data-testid': 'leading' }, '员工 / 工人档案'),
        actions: h('button', { type: 'button' }, '新增员工'),
      }),
    )
    const row = container.firstElementChild as HTMLElement
    expect(row.className).toContain('flex')
    expect(row.className).toContain('items-center')
    expect(row.className).toContain('justify-between')
    expect(row.children).toHaveLength(2)
    expect(row.children[0].textContent).toContain('员工 / 工人档案')
    expect(row.children[1].textContent).toContain('新增员工')
    expect(screen.getByRole('button', { name: '新增员工' })).toBeTruthy()
  })

  it('缺少 leading 时整行不渲染（不许只剩按钮独占一行）', () => {
    // 红证：把 `if (!leading) return null` 去掉 ⇒ 这里会摸到按钮/空行 ⇒ 红。
    const { container } = render(
      h(ListToolbar, {
        leading: null,
        actions: h('button', { type: 'button' }, '新增员工'),
      }),
    )
    expect(container.firstElementChild).toBeNull()
    expect(screen.queryByRole('button', { name: '新增员工' })).toBeNull()
  })

  it('leading 为空字符串同样不渲染（空内容不是同行内容）', () => {
    const { container } = render(
      h(ListToolbar, {
        leading: '',
        actions: h('button', { type: 'button' }, '刷新'),
      }),
    )
    expect(container.firstElementChild).toBeNull()
  })

  it('没有 actions 时只渲染 leading 行', () => {
    const { container } = render(
      h(ListToolbar, { leading: h('span', null, '共 3 条') }),
    )
    const row = container.firstElementChild as HTMLElement
    expect(row.children).toHaveLength(1)
    expect(row.textContent).toContain('共 3 条')
  })

  it('className 透传并与基类共存', () => {
    const { container } = render(
      h(ListToolbar, { leading: h('span', null, '共 1 条'), className: 'border-b border-neutral-200' }),
    )
    expect((container.firstElementChild as HTMLElement).className).toContain('border-b')
  })
})
