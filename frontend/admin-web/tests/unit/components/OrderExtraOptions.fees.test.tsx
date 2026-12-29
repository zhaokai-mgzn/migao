// case_ids: UI-224, UI-227
/**
 * 特殊加工费用明细（issue #10849）：
 * - 选中特殊加工后，在模块下方列出「所选项目 / 费用」输入框；
 * - 已配置费用显示配置价；未配置费用（customer_unit_price = null）显示 0；
 * - 手动修改并失焦 ⇒ 保存到生产设置（PUT /production/special-options/{key}）并通知页面重发取价。
 */
import { useState } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import OrderExtraOptions from '@/components/orders/OrderExtraOptions'

const h = vi.hoisted(() => ({
  updateOptionGroup: vi.fn(),
  applyGroup: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  groups: [
    {
      key: '加铅块',
      names: ['加铅块'],
      customer_unit_price: null,
      price_mixed: false,
      order_enabled: true,
      wash_label_print: false,
    },
    {
      key: '拼2次',
      names: ['拼2次-布', '拼2次-纱'],
      customer_unit_price: 12,
      unit: '米',
      price_mixed: false,
      order_enabled: true,
      wash_label_print: false,
    },
  ],
}))

vi.mock('@/lib/option-catalog', () => ({
  useOptionCatalog: () => ({ groups: h.groups, applyGroup: h.applyGroup }),
  orderOptionNames: (groups: { key: string }[]) => groups.map((g) => g.key),
  updateOptionGroup: (...a: unknown[]) => h.updateOptionGroup(...a),
}))
vi.mock('sonner', () => ({
  toast: Object.assign(h.toastSuccess, { success: h.toastSuccess, error: h.toastError }),
}))

function Harness({ initial, onSaved }: { initial: string[]; onSaved: () => void }) {
  const [value, setValue] = useState<string[]>(initial)
  return (
    <OrderExtraOptions value={value} onChange={setValue} onOptionPriceSaved={onSaved} />
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  h.updateOptionGroup.mockImplementation((key: string, patch: { customer_unit_price: number }) =>
    Promise.resolve({
      ...(h.groups.find((g) => g.key === key) ?? h.groups[0]),
      customer_unit_price: patch.customer_unit_price,
    })
  )
})

describe('OrderExtraOptions 特殊加工费用明细（issue #10849）', () => {
  it('未配置费用显示 0；已配置费用显示配置价；手动修改并失焦保存到生产设置并通知页面', async () => {
    const onSaved = vi.fn()
    render(<Harness initial={['加铅块']} onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: '拼2次' }))
    expect(screen.getByTestId('special-option-fees')).toBeInTheDocument()
    expect(screen.getByLabelText('加铅块 费用')).toHaveValue('0')
    expect(screen.getByLabelText('拼2次 费用')).toHaveValue('12')
    // issue #10871：费用单位取自目录（米）
    expect(screen.getByTestId('special-option-fee-row-拼2次')).toHaveTextContent('元/米')

    const input = screen.getByLabelText('加铅块 费用')
    fireEvent.change(input, { target: { value: '15' } })
    fireEvent.blur(input)
    await waitFor(() =>
      expect(h.updateOptionGroup).toHaveBeenCalledWith('加铅块', { customer_unit_price: 15 })
    )
    expect(h.applyGroup).toHaveBeenCalled()
    expect(h.toastSuccess).toHaveBeenCalledWith('已保存到「生产设置 → 特殊选项」')
    expect(onSaved).toHaveBeenCalled()
  })

  it('issue #10862：所选特殊加工费用行横向排列（同一 flex-wrap 容器，不再纵向堆叠）', () => {
    render(<Harness initial={['加铅块']} onSaved={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '拼2次' }))
    const rowA = screen.getByTestId('special-option-fee-row-加铅块')
    const rowB = screen.getByTestId('special-option-fee-row-拼2次')
    expect(rowA.parentElement).toBe(rowB.parentElement)
    expect(rowA.parentElement?.className).toContain('flex')
    expect(rowA.parentElement?.className).toContain('flex-wrap')
    expect(rowA.parentElement?.className).not.toContain('space-y')
  })

  it('未选择任何特殊加工 ⇒ 不渲染费用明细', () => {
    render(<Harness initial={[]} onSaved={() => {}} />)
    expect(screen.queryByTestId('special-option-fees')).toBeNull()
  })
})
