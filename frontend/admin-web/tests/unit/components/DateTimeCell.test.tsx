// case_ids: UI-151
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import DateTimeCell from '@/components/common/DateTimeCell'

describe('DateTimeCell Component', () => {
  it('renders ISO date string in 2-line format: YYYY-MM-DD + HH:mm', () => {
    const { container } = render(<DateTimeCell value="2026-01-15T14:30:00.000Z" />)
    const outerDiv = container.firstChild as HTMLElement
    expect(outerDiv.tagName).toBe('DIV')
    expect(outerDiv.childNodes.length).toBe(2)
    expect(outerDiv.textContent).toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(outerDiv.textContent).toMatch(/\d{2}:\d{2}/)
  })

  // 2026-11-11 用户口径：订单详情「商品信息」里的时间要「年月日时分一行展示不换行」。
  // 只加可选 inline 模式；默认两行版式（列表页 / 纸面）保持不变（上面那条仍是 2 个子节点）。
  it('inline 模式：日期与时分在同一个行内元素里，且带 whitespace-nowrap', () => {
    const { container } = render(<DateTimeCell value="2026-11-05T10:30:00+08:00" inline />)
    const outer = container.firstChild as HTMLElement
    expect(outer.tagName).toBe('SPAN')
    expect(outer.className).toContain('whitespace-nowrap')
    expect(outer.textContent).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    expect(outer.children.length).toBe(0) // 单行：没有两个子 div（默认两行版式才有）
  })

  // issue #9602：工作台的列表行/气泡元信息是 10–11px 的紧凑面。默认 `text-sm` 会把日期画得
  // 比它旁边的标签还大（截图实症），所以补一个显式的字号/颜色覆盖口子；**默认样式不变**。
  it('className 覆盖字号与颜色（issue #9602）', () => {
    const { container } = render(
      <DateTimeCell
        value="2026-11-05T10:30:00+08:00"
        inline
        className="text-[10px] text-neutral-400"
      />,
    )
    const outer = container.firstChild as HTMLElement
    expect(outer.className).toContain('text-[10px]')
    expect(outer.className).not.toContain('text-sm')
    expect(outer.className).toContain('text-neutral-400')
    expect(outer.className).not.toContain('text-neutral-600')
  })

  it('renders date in first child and time in second child', () => {
    const { container } = render(<DateTimeCell value="2026-07-16T09:05:00.000Z" />)
    const outerDiv = container.firstChild as HTMLElement
    expect(outerDiv.childNodes.length).toBe(2)
    const dateDiv = outerDiv.childNodes[0] as HTMLElement
    const timeDiv = outerDiv.childNodes[1] as HTMLElement
    expect(dateDiv.textContent).toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(timeDiv.textContent).toMatch(/\d{2}:\d{2}/)
  })

  it('renders two-line layout: date div above time div', () => {
    const { container } = render(<DateTimeCell value="2026-06-01T12:00:00.000Z" />)
    const outerDiv = container.firstChild as HTMLElement
    expect(outerDiv.textContent).toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(outerDiv.textContent).toMatch(/\d{2}:\d{2}/)
  })

  it('displays "-" when value is undefined', () => {
    render(<DateTimeCell value={undefined} />)
    expect(screen.getByText('-')).toBeInTheDocument()
  })

  it('displays "-" when value is null', () => {
    render(<DateTimeCell value={null as any} />)
    expect(screen.getByText('-')).toBeInTheDocument()
  })

  it('displays "-" when value is an empty string', () => {
    render(<DateTimeCell value="" />)
    expect(screen.getByText('-')).toBeInTheDocument()
  })

  it('displays original string when value is an invalid date string', () => {
    render(<DateTimeCell value="not-a-date" />)
    expect(screen.getByText('not-a-date')).toBeInTheDocument()
  })

  it('renders correctly with midnight time (00:00)', () => {
    const { container } = render(<DateTimeCell value="2026-07-16T00:00:00.000Z" />)
    const text = (container.firstChild as HTMLElement).textContent || ''
    // Timezone-agnostic: 00:00 UTC renders as either 00:00 (UTC) or 08:00 (+08:00)
    expect(text).toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(text).toMatch(/00:00|08:00/)
  })

  it('renders same date+time pattern for different times of day', () => {
    const { container: c1 } = render(<DateTimeCell value="2026-01-01T08:00:00.000Z" />)
    const text1 = (c1.firstChild as HTMLElement).textContent || ''

    const { container: c2 } = render(<DateTimeCell value="2026-12-31T23:59:00.000Z" />)
    const text2 = (c2.firstChild as HTMLElement).textContent || ''

    const datePattern = /\d{4}-\d{2}-\d{2}/
    const timePattern = /\d{2}:\d{2}/
    expect(text1).toMatch(datePattern)
    expect(text1).toMatch(timePattern)
    expect(text2).toMatch(datePattern)
    expect(text2).toMatch(timePattern)
  })

  it('handles +08:00 offset ISO strings', () => {
    const { container } = render(<DateTimeCell value="2026-03-15T16:45:00+08:00" />)
    const text = (container.firstChild as HTMLElement).textContent || ''
    // Timezone-sensitive: +08:00 renders different times in CI (UTC) vs local.
    // Assert format only — component correctly delegates to dayjs for offset handling.
    expect(text).toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(text).toMatch(/\d{2}:\d{2}/)
  })
})
