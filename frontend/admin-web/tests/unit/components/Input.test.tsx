// case_ids: UI-122, UI-131, UI-037
// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import Input from '@/components/ui/Input'

describe('Input Component', () => {
  it('renders input element', () => {
    render(<Input placeholder="Enter name" />)
    expect(screen.getByPlaceholderText('Enter name')).toBeInTheDocument()
  })

  it('renders with value', () => {
    render(<Input value="Hello" readOnly />)
    expect(screen.getByDisplayValue('Hello')).toBeInTheDocument()
  })

  it('calls onChange when typing', () => {
    const onChange = vi.fn()
    render(<Input placeholder="Type here" onChange={onChange} />)
    fireEvent.change(screen.getByPlaceholderText('Type here'), { target: { value: 'new value' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('renders label', () => {
    render(<Input label="Name" />)
    expect(screen.getByText('Name')).toBeInTheDocument()
  })

  it('shows required asterisk when required', () => {
    render(<Input label="Name" required />)
    expect(screen.getByText('*')).toBeInTheDocument()
  })

  it('renders error message', () => {
    render(<Input label="Email" error="Invalid email" />)
    expect(screen.getByText('Invalid email')).toBeInTheDocument()
  })

  it('applies error border styles when error exists', () => {
    render(<Input error="Required" />)
    const input = screen.getByRole('textbox')
    expect(input.className).toContain('border-red-500')
  })

  it('renders disabled state', () => {
    render(<Input disabled />)
    expect(screen.getByRole('textbox')).toBeDisabled()
  })

  it('renders placeholder text', () => {
    render(<Input placeholder="Search..." />)
    expect(screen.getByPlaceholderText('Search...')).toBeInTheDocument()
  })

  it('merges className', () => {
    render(<Input className="extra-class" />)
    const input = screen.getByRole('textbox')
    expect(input.className).toContain('extra-class')
  })

  it('passes through HTML input attributes', () => {
    render(<Input type="email" maxLength={50} data-testid="email-input" />)
    const input = screen.getByTestId('email-input')
    expect(input).toHaveAttribute('type', 'email')
    expect(input).toHaveAttribute('maxLength', '50')
  })

  // ── F8（issue #10564）：label ⇄ 控件 ⇄ 错误 的程序化关联 ──

  it('F8：label 通过 htmlFor 绑定到 input（可访问名就是标签文字）', () => {
    render(<Input label="姓名" />)
    const input = screen.getByLabelText('姓名')
    expect(input.tagName).toBe('INPUT')
    expect(input.id.length).toBeGreaterThan(0)
    expect(screen.getByText('姓名').getAttribute('for')).toBe(input.id)
  })

  it('F8：两个未传 id 的 Input 各自生成不同 id（useId，不撞车）', () => {
    render(
      <div>
        <Input label="账号" />
        <Input label="密码" />
      </div>
    )
    const a = screen.getByLabelText('账号')
    const b = screen.getByLabelText('密码')
    expect(a.id.length).toBeGreaterThan(0)
    expect(b.id.length).toBeGreaterThan(0)
    expect(a.id).not.toBe(b.id)
  })

  it('F8：错误通过 aria-invalid / aria-describedby 关联到控件', () => {
    render(<Input label="邮箱" error="邮箱格式不正确" />)
    const input = screen.getByLabelText('邮箱')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    const describedBy = input.getAttribute('aria-describedby')
    expect(describedBy && describedBy.length > 0).toBe(true)
    expect(screen.getByText('邮箱格式不正确').getAttribute('id')).toBe(describedBy)
  })

  it('F8：外部 id 保留；无错误时不标 invalid、aria-describedby 还原为调用方传入值', () => {
    const { rerender } = render(
      <Input id="email-field" label="邮箱" error="邮箱格式不正确" aria-describedby="email-hint" />
    )
    const withError = screen.getByLabelText('邮箱')
    expect(withError).toHaveAttribute('id', 'email-field')
    expect(screen.getByText('邮箱').getAttribute('for')).toBe('email-field')
    expect(withError.getAttribute('aria-describedby')).toBe('email-hint email-field-error')

    rerender(<Input id="email-field" label="邮箱" aria-describedby="email-hint" />)
    const withoutError = screen.getByLabelText('邮箱')
    expect(withoutError).not.toHaveAttribute('aria-invalid')
    expect(withoutError.getAttribute('aria-describedby')).toBe('email-hint')
  })

  it('F9：placeholder 文字用 neutral-600（白底 ≥4.5:1），不再是 neutral-400', () => {
    render(<Input placeholder="请输入姓名" />)
    const tokens = (screen.getByPlaceholderText('请输入姓名').getAttribute('class') ?? '').split(/\s+/)
    expect(tokens).toContain('placeholder:text-neutral-600')
    expect(tokens).not.toContain('placeholder:text-neutral-400')
  })

  it('F8：必填星号是装饰（aria-hidden），required 语义仍由控件自身承担', () => {
    render(<Input label="姓名" required />)
    // 必填星号虽 aria-hidden，testing-library 的 label 文本仍含 `*` ⇒ 用正则
    const input = screen.getByLabelText(/姓名/)
    expect(input).toHaveAttribute('required')
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true')
  })
})
