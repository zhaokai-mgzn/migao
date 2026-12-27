// case_ids: OR-084, PR-079, UI-194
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
import { describe, it, expect, vi, afterEach } from 'vitest'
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

describe('DateField 日期选择器（issue #10635）', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function openPicker(value = '', min?: string) {
    const onChange = vi.fn()
    render(<Harness value={value} onChange={onChange} min={min} />)
    const input = screen.getByLabelText('交付日期') as HTMLInputElement
    fireEvent.click(input)
    return { input, onChange }
  }

  function freezeToday(year = 2026, month = 12, day = 27) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(year, month - 1, day, 10, 0, 0))
  }

  it('点开日期选择器默认定位到当天年月，今天有标记', () => {
    freezeToday(2026, 12, 27)
    openPicker('2027-03-05')

    expect(screen.getByRole('dialog', { name: '选择日期' })).toBeInTheDocument()
    expect((screen.getByLabelText('年份') as HTMLSelectElement).value).toBe('2026')
    expect((screen.getByLabelText('月份') as HTMLSelectElement).value).toBe('12')
    const today = screen.getByTestId('date-picker-day-2026-12-27')
    expect(today).toHaveAttribute('data-today', 'true')
    expect(screen.getByText('今天')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '清空' })).toBeInTheDocument()
  })

  it('可修改年份 / 月份并重新选择日期（年月日都可改）', () => {
    freezeToday(2026, 12, 27)
    const { onChange } = openPicker('2026-12-31')

    fireEvent.change(screen.getByLabelText('年份'), { target: { value: '2027' } })
    fireEvent.change(screen.getByLabelText('月份'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('date-picker-day-2027-02-03'))

    expect(onChange).toHaveBeenLastCalledWith('2027-02-03')
    expect(screen.queryByRole('dialog', { name: '选择日期' })).not.toBeInTheDocument()
  })

  it('「今天」选择当天、「清空」清为未指定', () => {
    freezeToday(2026, 12, 27)
    const { input, onChange } = openPicker('2027-03-05')
    fireEvent.click(screen.getByTestId('date-picker-today'))
    expect(onChange).toHaveBeenLastCalledWith('2026-12-27')

    fireEvent.click(input)
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(onChange).toHaveBeenLastCalledWith('')
  })

  it('min 下限：早于下限的日期不可选，当下限当天可选', () => {
    freezeToday(2026, 12, 27)
    const { onChange } = openPicker('', '2026-12-15')

    const tooEarly = screen.getByTestId('date-picker-day-2026-12-14') as HTMLButtonElement
    expect(tooEarly).toBeDisabled()
    fireEvent.click(tooEarly)
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('date-picker-day-2026-12-15'))
    expect(onChange).toHaveBeenLastCalledWith('2026-12-15')
  })

  it('日历图标按钮可打开日期选择器；Escape 关闭', () => {
    freezeToday(2026, 12, 27)
    render(<Harness value="2026-12-31" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '打开日期选择器' }))
    expect(screen.getByRole('dialog', { name: '选择日期' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog', { name: '选择日期' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '选择日期' })).not.toBeInTheDocument()
  })
})
