// case_ids: UI-131
// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import Select from '@/components/ui/Select'

const defaultOptions = [
  { value: '1', label: 'Option 1' },
  { value: '2', label: 'Option 2' },
  { value: '3', label: 'Option 3' },
]

describe('Select Component', () => {
  it('renders all options', () => {
    render(<Select options={defaultOptions} />)
    expect(screen.getByText('Option 1')).toBeInTheDocument()
    expect(screen.getByText('Option 2')).toBeInTheDocument()
    expect(screen.getByText('Option 3')).toBeInTheDocument()
  })

  it('renders label', () => {
    render(<Select label="Category" options={defaultOptions} />)
    expect(screen.getByText('Category')).toBeInTheDocument()
  })

  it('renders placeholder option', () => {
    render(<Select placeholder="Please select" options={defaultOptions} />)
    expect(screen.getByText('Please select')).toBeInTheDocument()
  })

  it('shows required asterisk when required', () => {
    render(<Select label="Category" options={defaultOptions} required />)
    expect(screen.getByText('*')).toBeInTheDocument()
  })

  it('does not show asterisk when not required', () => {
    render(<Select label="Category" options={defaultOptions} />)
    expect(screen.queryByText('*')).not.toBeInTheDocument()
  })

  it('calls onChange when option selected', () => {
    const onChange = vi.fn()
    render(<Select options={defaultOptions} onChange={onChange} />)
    const select = screen.getByRole('combobox')
    fireEvent.change(select, { target: { value: '2' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('renders error message', () => {
    render(<Select options={defaultOptions} error="This field is required" />)
    expect(screen.getByText('This field is required')).toBeInTheDocument()
  })

  it('applies error border styles when error exists', () => {
    render(<Select options={defaultOptions} error="Error" />)
    const select = screen.getByRole('combobox')
    expect(select.className).toContain('border-red-500')
  })

  it('renders disabled state', () => {
    render(<Select options={defaultOptions} disabled />)
    expect(screen.getByRole('combobox')).toBeDisabled()
  })

  it('箭尖来自共享铬的单一份图形（issue #7397：不再叠 ChevronDown 图标）', () => {
    render(<Select options={defaultOptions} />)
    // 箭尖 = `globals.css` 的 `.select-chevron`（内联 SVG 背景）—— 由 `SELECT_CONTROL_FIELD` 带进来。
    // 旧写法在控件上再叠一个 `ChevronDown`（两套箭头）正是「下拉看着别扭」的成因之一。
    expect(screen.getByRole('combobox').className).toContain('select-chevron')
    expect(screen.queryByTestId('icon-chevron-down')).not.toBeInTheDocument()
  })

  // ── F8（issue #10564）：label ⇄ 控件 ⇄ 错误 的程序化关联 ──

  it('F8：label 通过 htmlFor 绑定到 select（可访问名就是标签文字）', () => {
    render(<Select label="类型" options={defaultOptions} />)
    const select = screen.getByLabelText('类型')
    expect(select.tagName).toBe('SELECT')
    expect(select.id.length).toBeGreaterThan(0)
    expect(screen.getByText('类型').getAttribute('for')).toBe(select.id)
  })

  it('F8：错误通过 aria-invalid / aria-describedby 关联到 select', () => {
    render(<Select label="类型" options={defaultOptions} error="请选择类型" />)
    const select = screen.getByLabelText('类型')
    expect(select).toHaveAttribute('aria-invalid', 'true')
    const describedBy = select.getAttribute('aria-describedby')
    expect(describedBy && describedBy.length > 0).toBe(true)
    expect(screen.getByText('请选择类型').getAttribute('id')).toBe(describedBy)
  })

  it('F8：外部 id 保留、aria-describedby 合并；无错误时不标 invalid', () => {
    const { rerender } = render(
      <Select id="kind-field" label="类型" options={defaultOptions} error="请选择类型" aria-describedby="kind-hint" />
    )
    const withError = screen.getByLabelText('类型')
    expect(withError).toHaveAttribute('id', 'kind-field')
    expect(screen.getByText('类型').getAttribute('for')).toBe('kind-field')
    expect(withError.getAttribute('aria-describedby')).toBe('kind-hint kind-field-error')

    rerender(<Select id="kind-field" label="类型" options={defaultOptions} aria-describedby="kind-hint" />)
    const withoutError = screen.getByLabelText('类型')
    expect(withoutError).not.toHaveAttribute('aria-invalid')
    expect(withoutError.getAttribute('aria-describedby')).toBe('kind-hint')
  })

  it('F8：必填星号是装饰（aria-hidden），required 语义仍由控件自身承担', () => {
    render(<Select label="类型" options={defaultOptions} required />)
    // 必填星号虽 aria-hidden，testing-library 的 label 文本仍含 `*` ⇒ 用正则
    const select = screen.getByLabelText(/类型/)
    expect(select).toHaveAttribute('required')
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true')
  })
})
