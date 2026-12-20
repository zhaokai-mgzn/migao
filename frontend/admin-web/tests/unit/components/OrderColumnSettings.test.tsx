// case_ids: UI-186
/**
 * 「显示列」设置组件单测（issue #10303）：入口 / 弹窗 / 显隐 / 拖动 / 上下移 / 恢复默认。
 *
 * 页面集成（真 OrdersPage + 真 OrderTable + localStorage）见
 * `tests/unit/pages/orders-column-settings.test.tsx`；本文件只测组件自身契约（受控 props）。
 */
import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import OrderColumnSettings from '@/components/orders/OrderColumnSettings'
import {
  DEFAULT_ORDER_COLUMN_PREFS,
  normalizeOrderColumnPrefs,
  visibleOrderColumnKeys,
  type OrderColumnPrefs,
} from '@/components/orders/order-columns'

function Harness({ onChange }: { onChange?: (next: OrderColumnPrefs) => void }) {
  const [prefs, setPrefs] = useState(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))
  return (
    <>
      <OrderColumnSettings
        prefs={prefs}
        onChange={(next) => {
          setPrefs(next)
          onChange?.(next)
        }}
      />
      <output data-testid="visible-order">{visibleOrderColumnKeys(prefs).join(',')}</output>
    </>
  )
}

describe('OrderColumnSettings（issue #10303）', () => {
  it('未打开时弹窗与 checkbox 不进 DOM；打开后列出 11 个可自定义列', () => {
    render(<Harness />)
    expect(screen.getByTestId('order-column-settings-trigger')).toHaveTextContent('显示列')
    expect(screen.queryByRole('dialog', { name: '显示列' })).not.toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)

    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    expect(screen.getByRole('dialog', { name: '显示列' })).toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(11)
    // 固定列不出现在可勾选清单里
    expect(screen.queryByTestId('order-column-toggle-orderNo')).not.toBeInTheDocument()
    expect(screen.queryByTestId('order-column-toggle-status')).not.toBeInTheDocument()
    expect(screen.queryByTestId('order-column-toggle-actions')).not.toBeInTheDocument()
  })

  it('勾选显隐：取消「制单人」⇒ onChange 收到 hidden=[creator]，可见列少一列', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.click(screen.getByTestId('order-column-toggle-creator'))

    expect(onChange).toHaveBeenCalled()
    const next = onChange.mock.calls[onChange.mock.calls.length - 1][0] as OrderColumnPrefs
    expect(next.hidden).toEqual(['creator'])
    expect(visibleOrderColumnKeys(next)).not.toContain('creator')
    expect(screen.getByTestId('visible-order').textContent).not.toContain('creator')
    // 固定列仍在
    expect(visibleOrderColumnKeys(next).slice(0, 2)).toEqual(['orderNo', 'status'])
    expect(visibleOrderColumnKeys(next).at(-1)).toBe('actions')
  })

  it('拖动排序：收货人信息拖到加急之后 ⇒ 可见顺序变为 状态 → 加急 → 收货人信息', () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.dragStart(screen.getByTestId('order-column-drag-customer'))
    fireEvent.dragOver(screen.getByTestId('order-column-item-urgent'))
    fireEvent.drop(screen.getByTestId('order-column-item-urgent'))
    fireEvent.dragEnd(screen.getByTestId('order-column-drag-customer'))

    const visible = (screen.getByTestId('visible-order').textContent ?? '').split(',')
    expect(visible.slice(0, 4)).toEqual(['orderNo', 'status', 'urgent', 'customer'])
  })

  it('上移 / 下移按钮（键盘可达）：首项上移禁用、末项下移禁用；下移生效', () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    expect(screen.getByTestId('order-column-up-customer')).toBeDisabled()
    expect(screen.getByTestId('order-column-down-remark')).toBeDisabled()

    fireEvent.click(screen.getByTestId('order-column-down-customer'))
    const visible = (screen.getByTestId('visible-order').textContent ?? '').split(',')
    expect(visible.slice(0, 4)).toEqual(['orderNo', 'status', 'urgent', 'customer'])
    // 交换后：原来第二项（收货人）现在可以上移；被挤到首位的加急不再能上移
    expect(screen.getByTestId('order-column-up-customer')).not.toBeDisabled()
    expect(screen.getByTestId('order-column-up-urgent')).toBeDisabled()
  })

  it('恢复默认：显隐与顺序都回到默认（14 列 / 收货人第 3 列）', () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId('order-column-settings-trigger'))
    fireEvent.click(screen.getByTestId('order-column-toggle-creator'))
    fireEvent.click(screen.getByTestId('order-column-down-customer'))
    expect(screen.getByTestId('visible-order').textContent?.split(',')).toHaveLength(13)

    fireEvent.click(screen.getByTestId('order-column-reset'))
    const visible = (screen.getByTestId('visible-order').textContent ?? '').split(',')
    expect(visible).toHaveLength(14)
    expect(visible.slice(0, 3)).toEqual(['orderNo', 'status', 'customer'])
    expect(visible).toEqual(DEFAULT_ORDER_COLUMN_PREFS.order)
  })
})
