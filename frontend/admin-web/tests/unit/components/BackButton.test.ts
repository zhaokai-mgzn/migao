// @vitest-environment jsdom
// case_ids: UI-204
/**
 * `BackButton` 原语判据（issue #10756）。
 *
 * 返回控件统一收口到这里：尺寸 / 图标 / 边框 / hover / focus 一套；页面只决定落点与点击行为。
 * 红证：把 href 渲染成 button、或去掉 aria-label ⇒ 下面「链接」「无障碍名称」断言当场红。
 *
 * ⚠️ 文件名是 `.test.ts`（Growth Gate 精确路径）⇒ 不用 JSX，一律 React.createElement。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { createElement as h } from 'react'
import BackButton from '@/components/ui/BackButton'

describe('BackButton —— 返回按钮原语（issue #10756）', () => {
  it('默认是图标按钮，名称为「返回」，点击触发回调', () => {
    const onClick = vi.fn()
    render(h(BackButton, { onClick }))
    const button = screen.getByRole('button', { name: '返回' })
    const icon = button.querySelector('[data-testid="icon-arrow-left"]')
    expect(icon?.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('传 href 时渲染为链接，落点、无障碍名称与既有 data-testid 都保留', () => {
    render(h(BackButton, { href: '/settings', label: '返回企业设置', testId: 'settings-back' }))
    const link = screen.getByRole('link', { name: '返回企业设置' })
    expect(link.getAttribute('href')).toBe('/settings')
    expect(link.getAttribute('data-testid')).toBe('settings-back')
    expect(screen.queryByRole('button', { name: '返回企业设置' })).toBeNull()
  })

  it('label 可以表达具体落点（客户 / 商品 / 工单列表）', () => {
    render(h(BackButton, { label: '返回客户列表', onClick: vi.fn() }))
    expect(screen.getByRole('button', { name: '返回客户列表' })).toBeInTheDocument()
  })

  it('className 透传并与基类共存', () => {
    const { container } = render(h(BackButton, { onClick: vi.fn(), className: 'ml-2' }))
    const button = container.firstElementChild as HTMLElement
    expect(button.className).toContain('ml-2')
    expect(button.className).toContain('h-8')
    expect(button.className).toContain('w-8')
  })
})
