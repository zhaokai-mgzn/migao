// case_ids: OR-087
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import AddonRuleFields from '@/components/settings/AddonRuleFields'

describe('通用附加项规则编辑器（V280）', () => {
  it('选「按片数加料」只显示每片用料并产出 panel 规则', async () => {
    const onChange = vi.fn()
    render(<AddonRuleFields onChange={onChange} />)
    fireEvent.change(screen.getByTestId('addon-calc-type'), { target: { value: 'join_band' } })
    expect(screen.getByTestId('addon-strip-height')).toHaveValue('0.15')
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        { type: 'join_band', params: { strip_height: 0.15 } },
        null,
      ),
    )
  })

  it('选「按开数加料」显示门槛/每只米数并产出 extra_material 规则', async () => {
    const onChange = vi.fn()
    render(<AddonRuleFields onChange={onChange} />)
    fireEvent.change(screen.getByTestId('addon-calc-type'), { target: { value: 'extra_material' } })
    fireEvent.change(screen.getByTestId('addon-threshold'), { target: { value: '2.4' } })
    fireEvent.change(screen.getByTestId('addon-meters'), { target: { value: '0.2' } })
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        {
          type: 'extra_material',
          params: {
            condition: { field: 'height', op: '>=', value: 2.4 },
            basis: 'open_count',
            meters_per_unit: 0.2,
          },
        },
        null,
      ),
    )
    expect(screen.getByTestId('addon-rule-preview')).toHaveTextContent('窗高 ≥ 2.4 米时')
  })

  it('选单独生成一条费用行 → fee_rule 按收费方式产出', async () => {
    const onChange = vi.fn()
    render(<AddonRuleFields onChange={onChange} />)
    fireEvent.change(screen.getByTestId('addon-fee-mode'), { target: { value: 'manual_row' } })
    fireEvent.change(screen.getByTestId('addon-fee-basis'), { target: { value: 'open_count' } })
    fireEvent.change(screen.getByTestId('addon-fee-price'), { target: { value: '10' } })
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(null, {
        mode: 'manual_row',
        enabled: true,
        count_basis: 'open_count',
        unit: '套',
        price: 10,
      }),
    )
  })

  it('算料规则展示通用分类（不把接高布带当规则类型），收费默认文案随配置对象变化', () => {
    const { rerender } = render(<AddonRuleFields kind="processing" onChange={() => {}} />)
    const calcOptions = Array.from(
      (screen.getByTestId('addon-calc-type') as HTMLSelectElement).options,
    ).map((option) => option.textContent ?? '')
    expect(calcOptions.join('|')).toContain('按片数加料（每片固定米数）')
    expect(calcOptions.join('|')).not.toContain('接高布带')
    expect(screen.getByTestId('addon-fee-mode')).toHaveTextContent('默认（进加工费组合）')
    expect(screen.getByTestId('addon-rule-independent-hint')).toHaveTextContent('算料和收费是两件独立的事')

    rerender(<AddonRuleFields kind="special" onChange={() => {}} />)
    expect(screen.getByTestId('addon-fee-mode')).toHaveTextContent('默认（按套对客价）')
  })
})
