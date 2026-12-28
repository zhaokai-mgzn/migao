// case_ids: UI-202
/**
 * 批量填写目标 —— 按商品色号的多选下拉（issue #10707）。
 *
 * 判据：含「全部颜色」选项；可勾选多个色号；选中后按钮文案完整显示（不截断）；
 * 点「全部颜色」全选 / 再点清空；点击外部关闭下拉。
 */
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import ColorMultiSelect from '@/components/products/BatchColorMultiSelect'
import type { ProductColor } from '@/types'

const colors: ProductColor[] = [
  { id: '-1', colorName: '红色', remark: '', sortOrder: 0 },
  { id: '-2', colorName: '蓝色', remark: '', sortOrder: 1 },
  { id: '-3', colorName: '超长色号名称一二三四五六七八九十', remark: '', sortOrder: 2 },
]

describe('BatchColorMultiSelect (#10707)', () => {
  it('含「全部颜色」选项，可多选色号并完整显示已选文案（不截断）', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <ColorMultiSelect colors={colors} selectedIds={[]} onChange={onChange} />
    )
    const trigger = screen.getByRole('button', { name: '批量填写目标' })
    expect(trigger.textContent).toBe('请选择')

    fireEvent.click(trigger)
    expect(screen.getByRole('checkbox', { name: '全部颜色' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: '红色' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: '蓝色' })).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: '红色' }))
    expect(onChange).toHaveBeenLastCalledWith(['-1'])

    rerender(<ColorMultiSelect colors={colors} selectedIds={['-1', '-2']} onChange={onChange} />)
    expect(trigger.textContent).toBe('红色、蓝色')
    expect(trigger.className).not.toContain('truncate')

    // 长色号完整显示（不截断）
    rerender(
      <ColorMultiSelect colors={colors} selectedIds={['-3']} onChange={onChange} />
    )
    expect(trigger.textContent).toBe('超长色号名称一二三四五六七八九十')
    expect(trigger.className).not.toContain('truncate')
  })

  it('选择「全部颜色」⇒ 返回所有色号 id，文案显示「全部颜色」；再点一次清空', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <ColorMultiSelect colors={colors} selectedIds={[]} onChange={onChange} />
    )
    const trigger = screen.getByRole('button', { name: '批量填写目标' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('checkbox', { name: '全部颜色' }))
    expect(onChange).toHaveBeenLastCalledWith(['-1', '-2', '-3'])

    rerender(
      <ColorMultiSelect colors={colors} selectedIds={['-1', '-2', '-3']} onChange={onChange} />
    )
    expect(trigger.textContent).toBe('全部颜色')

    fireEvent.click(screen.getByRole('checkbox', { name: '全部颜色' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('点击外部关闭下拉', () => {
    render(<ColorMultiSelect colors={colors} selectedIds={[]} onChange={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: '批量填写目标' })
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: '选择批量填写目标' })).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog', { name: '选择批量填写目标' })).toBeNull()
  })
})
