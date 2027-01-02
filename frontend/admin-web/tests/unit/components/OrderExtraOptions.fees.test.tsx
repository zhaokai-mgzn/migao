// case_ids: UI-224, UI-227, UI-232, UI-233
/**
 * 特殊加工费用明细（issue #10849）：
 * - 选中特殊加工后，在模块下方列出「所选项目 / 费用」输入框；
 * - 已配置费用显示配置价；未配置费用（customer_unit_price = null）或单价为 0 仍罗列（issue #11089）；
 * - 手动修改并失焦 ⇒ 保存到生产设置（PUT /production/special-options/{key}）并通知页面重发取价。
 */
import { useState } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import OrderExtraOptions from '@/components/orders/OrderExtraOptions'
import type { SpecialOptionFee } from '@/lib/order-fee-display'
import type { SpecialOptionOverride } from '@/lib/order-create/types'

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
    {
      key: '加花边',
      names: ['加花边'],
      customer_unit_price: 8,
      unit: '套',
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

function Harness({
  initial,
  onSaved,
  feeOptions,
}: {
  initial: string[]
  onSaved: () => void
  feeOptions?: SpecialOptionFee[]
}) {
  const [value, setValue] = useState<string[]>(initial)
  return (
    <OrderExtraOptions
      value={value}
      onChange={setValue}
      onOptionPriceSaved={onSaved}
      feeOptions={feeOptions}
    />
  )
}

const FEE_OPTIONS: SpecialOptionFee[] = [
  {
    name: '加铅块',
    unit_price: null,
    sets: 1,
    amount: 0,
    priced: false,
    billing: 'unpriced',
    unit: '套',
    quantity: 1,
    mixedColorIncluded: false,
  },
  {
    name: '拼2次',
    unit_price: 12,
    sets: 0,
    amount: 24,
    priced: true,
    billing: 'per_meter',
    unit: '米',
    quantity: 2,
    mixedColorIncluded: false,
  },
  {
    name: '加花边',
    unit_price: 8,
    sets: 1,
    amount: 8,
    priced: true,
    billing: 'per_set',
    unit: '套',
    quantity: 1,
    mixedColorIncluded: false,
  },
]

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
  it('未定价仍罗列（按 0 展示）；已配置费用显示配置价并可就地改价保存', async () => {
    const onSaved = vi.fn()
    render(<Harness initial={['加铅块']} onSaved={onSaved} feeOptions={FEE_OPTIONS} />)
    expect(screen.getByRole('button', { name: '加铅块' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('special-option-fees')).toBeInTheDocument()
    expect(screen.getByTestId('special-option-fee-row-加铅块')).toBeInTheDocument()
    expect(screen.getByLabelText('加铅块 费用')).toHaveValue('0')
    fireEvent.click(screen.getByRole('button', { name: '拼2次' }))
    expect(screen.getByTestId('special-option-fees')).toBeInTheDocument()
    expect(screen.getByTestId('special-option-fee-row-加铅块')).toBeInTheDocument()
    expect(screen.getByLabelText('拼2次 费用')).toHaveValue('12')
    // issue #10898：自动抓取所选项目信息填入对应输入框（名称/单价/单位/数量/小计）
    expect(screen.getByLabelText('拼2次 名称')).toHaveValue('拼2次')
    expect(screen.getByLabelText('拼2次 单位')).toHaveValue('米')
    expect(screen.getByLabelText('拼2次 数量')).toHaveValue('2')
    expect(screen.getByTestId('special-option-fee-amount-拼2次')).toHaveTextContent('24')

    const input = screen.getByLabelText('拼2次 费用')
    fireEvent.change(input, { target: { value: '15' } })
    fireEvent.blur(input)
    await waitFor(() =>
      expect(h.updateOptionGroup).toHaveBeenCalledWith('拼2次', { customer_unit_price: 15 })
    )
    expect(h.applyGroup).toHaveBeenCalled()
    expect(h.toastSuccess).toHaveBeenCalledWith('已保存到「生产设置 → 特殊选项」')
    expect(onSaved).toHaveBeenCalled()
  })

  it('issue #11089：目录单价为 0 也罗列（按 0 展示）', () => {
    const zeroPriced: SpecialOptionFee[] = [
      {
        ...FEE_OPTIONS[0],
        unit_price: 0,
        priced: true,
        billing: 'per_set',
        unit: '套',
        quantity: 0,
      },
    ]
    render(<Harness initial={['加铅块']} onSaved={() => {}} feeOptions={zeroPriced} />)
    expect(screen.getByRole('button', { name: '加铅块' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('special-option-fees')).toBeInTheDocument()
    expect(screen.getByTestId('special-option-fee-row-加铅块')).toBeInTheDocument()
    expect(screen.getByLabelText('加铅块 费用')).toHaveValue('0')
  })

  it('issue #10898：展示样式与自定义费用一致（同款表头 + 网格列，逐行对齐）', () => {
    render(<Harness initial={['拼2次']} onSaved={() => {}} feeOptions={FEE_OPTIONS} />)
    fireEvent.click(screen.getByRole('button', { name: '加花边' }))
    const fees = screen.getByTestId('special-option-fees')
    for (const heading of ['特殊加工名称', '单价(元)', '单位', '数量', '小计']) {
      expect(fees).toHaveTextContent(heading)
    }
    const rowA = screen.getByTestId('special-option-fee-row-拼2次')
    const rowB = screen.getByTestId('special-option-fee-row-加花边')
    expect(rowA.parentElement).toBe(rowB.parentElement)
    expect(rowA.className).toContain('grid-cols-[minmax(0,1fr)_84px_56px_80px_84px_24px]')
    expect(rowB.className).toContain('grid-cols-[minmax(0,1fr)_84px_56px_80px_84px_24px]')
    expect(rowA.parentElement?.className).toContain('space-y-1.5')
  })

  it('issue #10898：行尾删除按钮移除对应特殊选项（取消勾选）', () => {
    render(<Harness initial={['加铅块']} onSaved={() => {}} feeOptions={FEE_OPTIONS} />)
    fireEvent.click(screen.getByRole('button', { name: '拼2次' }))
    fireEvent.click(screen.getByTestId('special-option-fee-remove-拼2次'))
    expect(screen.queryByTestId('special-option-fee-row-拼2次')).toBeNull()
    expect(screen.getByRole('button', { name: '拼2次' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('未选择任何特殊加工 ⇒ 不渲染费用明细', () => {
    render(<Harness initial={[]} onSaved={() => {}} />)
    expect(screen.queryByTestId('special-option-fees')).toBeNull()
  })

  it('issue #10908：单位 / 数量可修改（非只读），失焦提交本单覆盖并重算小计', async () => {
    const onOverrides = vi.fn()
    function OverrideHarness() {
      const [overrides, setOverrides] = useState<Record<string, SpecialOptionOverride>>({})
      return (
        <OrderExtraOptions
          value={['拼2次']}
          onChange={() => {}}
          feeOptions={FEE_OPTIONS}
          overrides={overrides}
          onChangeOverrides={(next) => {
            setOverrides(next)
            onOverrides(next)
          }}
        />
      )
    }
    render(<OverrideHarness />)
    const unit = screen.getByLabelText('拼2次 单位') as HTMLInputElement
    const quantity = screen.getByLabelText('拼2次 数量') as HTMLInputElement
    expect(unit).not.toHaveAttribute('readonly')
    expect(quantity).not.toHaveAttribute('readonly')
    fireEvent.change(unit, { target: { value: '套' } })
    fireEvent.blur(unit)
    expect(unit).toHaveValue('套')
    fireEvent.change(quantity, { target: { value: '3' } })
    fireEvent.blur(quantity)
    expect(onOverrides).toHaveBeenLastCalledWith({ 拼2次: { unit: '套', quantity: 3 } })
    expect(screen.getByTestId('special-option-fee-amount-拼2次')).toHaveTextContent('36')
    // 非法数量 ⇒ 提示且不落覆盖
    fireEvent.change(quantity, { target: { value: '0' } })
    fireEvent.blur(quantity)
    expect(h.toastError).toHaveBeenCalledWith('特殊加工数量须大于 0')
  })
})
