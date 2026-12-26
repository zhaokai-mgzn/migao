// case_ids: OR-084, PR-079
// @vitest-environment jsdom
/**
 * 订单域共享日期输入 `DateField`（issue #10563 F16）。
 *
 * 口径：
 * - **展示固定 `YYYY-MM-DD`**（原生 `input[type=date]` 的展示随浏览器 locale，中文/英文
 *   环境一个显示 `2027/01/01`、一个显示 `01/01/2027` ⇒ 与订单时间「2026-12-25 13:28」对不上）；
 * - 内部值仍是 ISO `YYYY-MM-DD`（与 `requiredDeliveryDate` 契约同形），空串 = 未指定；
 * - 可键盘操作、可清空（清空 ⇒ `onChange('')`）；非法输入**不向下游传值**，失焦后回到最近一次合法值；
 * - 可访问名来自外部 `<label htmlFor>`（或 `aria-label`）。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import DateField, { isValidIsoDate } from '@/components/orders/DateField'

function Harness({
  value,
  onChange,
  id = 'delivery',
  min,
}: {
  value: string
  onChange: (v: string) => void
  id?: string
  min?: string
}) {
  return (
    <>
      <label htmlFor={id}>交付日期</label>
      <DateField id={id} value={value} onChange={onChange} min={min} />
    </>
  )
}

describe('DateField（#10563 F16）', () => {
  it('展示固定 YYYY-MM-DD（不是 locale 形态），内部值仍是 ISO 串', () => {
    const onChange = vi.fn()
    render(<Harness value="2027-01-01" onChange={onChange} />)

    const input = screen.getByLabelText('交付日期') as HTMLInputElement
    expect(input.value).toBe('2027-01-01')
    // 文本输入框：展示不交给浏览器 locale 决定
    expect(input.type).toBe('text')
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('空值可渲染：显示为空、不编造日期', () => {
    render(<Harness value="" onChange={vi.fn()} />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement
    expect(input.value).toBe('')
  })

  it('合法输入 ⇒ onChange 收到精确 ISO 值；清空 ⇒ onChange("")（可清空）', () => {
    const onChange = vi.fn()
    render(<Harness value="2027-01-01" onChange={onChange} />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement

    fireEvent.change(input, { target: { value: '2027-02-03' } })
    expect(onChange).toHaveBeenLastCalledWith('2027-02-03')

    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(input.value).toBe('')
  })

  it('非法输入不向下游传值、标 aria-invalid；失焦后显示回到最近一次合法值', () => {
    const onChange = vi.fn()
    render(<Harness value="2027-01-01" onChange={onChange} />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement

    for (const bad of ['abc', '2027/01/01', '2027-13-01', '2027-02-30', '2027-1-1']) {
      fireEvent.change(input, { target: { value: bad } })
      expect(input.value).toBe(bad)
      expect(input).toHaveAttribute('aria-invalid', 'true')
    }
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.blur(input)
    expect(input.value).toBe('2027-01-01')
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('键盘：Escape 撤销当前非法草稿、回到合法值', () => {
    const onChange = vi.fn()
    render(<Harness value="2027-01-01" onChange={onChange} />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement

    fireEvent.change(input, { target: { value: '2027-0' } })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.value).toBe('2027-01-01')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('value 由外部更新（服务端值 / 保存后重置）时显示同步', () => {
    const { rerender } = render(<Harness value="" onChange={vi.fn()} />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement
    expect(input.value).toBe('')

    rerender(<Harness value="2026-09-30" onChange={vi.fn()} />)
    expect(input.value).toBe('2026-09-30')

    rerender(<Harness value="" onChange={vi.fn()} />)
    expect(input.value).toBe('')
  })

  it('可访问名：外部 label 关联 id；也支持 aria-label', () => {
    render(
      <>
        <label htmlFor="order-required-delivery-date">交付日期</label>
        <DateField id="order-required-delivery-date" value="" onChange={vi.fn()} />
        <DateField aria-label="到货日期" value="" onChange={vi.fn()} />
      </>,
    )
    expect(screen.getByLabelText('交付日期')).toBeInTheDocument()
    expect(screen.getByLabelText('到货日期')).toBeInTheDocument()
  })

  it('min：早于下限的日期不落值并标错，等于/晚于下限可落值；清空仍允许（issue #10594）', () => {
    const onChange = vi.fn()
    render(<Harness value="" onChange={onChange} min="2026-06-15" />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement

    fireEvent.change(input, { target: { value: '2026-06-14' } })
    expect(onChange).not.toHaveBeenCalled()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.getAttribute('title')).toBe('日期不能早于 2026-06-15')

    fireEvent.change(input, { target: { value: '2026-06-15' } })
    expect(onChange).toHaveBeenLastCalledWith('2026-06-15')
    expect(input).not.toHaveAttribute('aria-invalid')

    fireEvent.change(input, { target: { value: '2027-01-01' } })
    expect(onChange).toHaveBeenLastCalledWith('2027-01-01')

    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith('')
  })

  it('F9（issue #10602）：placeholder 文字显式用 neutral-600（缺省会落默认 neutral-400，白底 2.54:1）', () => {
    render(<Harness value="" onChange={vi.fn()} />)
    const input = screen.getByLabelText('交付日期')
    expect(input.className).toContain('placeholder:text-neutral-600')
    expect(input.className).not.toContain('placeholder:text-neutral-400')
  })

  it('isValidIsoDate：只认真实存在的日历日期（YYYY-MM-DD）', () => {
    expect(isValidIsoDate('2026-12-31')).toBe(true)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2026-02-29')).toBe(false)
    expect(isValidIsoDate('2026-2-3')).toBe(false)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('')).toBe(false)
  })
})
