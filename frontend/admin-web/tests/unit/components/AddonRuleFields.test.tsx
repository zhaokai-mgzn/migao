// case_ids: OR-087
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import AddonRuleFields, { summarizeAddonRules } from '@/components/settings/AddonRuleFields'

describe('额外算料编辑器（V281 简化：只勾选 + 对应参数）', () => {
  it('加工项：勾选后只显示每片布带高度并产出 join_band 规则；不显示收费配置', async () => {
    const onChange = vi.fn()
    render(<AddonRuleFields kind="processing" onChange={onChange} />)
    expect(screen.queryByTestId('addon-strip-height')).toBeNull()
    fireEvent.click(screen.getByTestId('addon-calc-enabled'))
    expect(screen.getByTestId('addon-strip-height')).toHaveValue('0.15')
    expect(screen.queryByTestId('addon-fee-mode')).toBeNull()
    expect(screen.getByTestId('addon-fee-note')).toHaveTextContent('加工项固定进「加工费组合」')
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        { type: 'join_band', params: { strip_height: 0.15 } },
      ),
    )
    fireEvent.click(screen.getByTestId('addon-calc-enabled'))
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null))
  })

  it('特殊选项：勾选后显示窗高门槛 / 每开用料并产出 extra_material 规则', async () => {
    const onChange = vi.fn()
    render(<AddonRuleFields kind="special" onChange={onChange} />)
    fireEvent.click(screen.getByTestId('addon-calc-enabled'))
    expect(screen.getByTestId('addon-threshold')).toHaveValue('2.4')
    expect(screen.getByTestId('addon-meters')).toHaveValue('0.2')
    fireEvent.change(screen.getByTestId('addon-threshold'), { target: { value: '2.8' } })
    fireEvent.change(screen.getByTestId('addon-meters'), { target: { value: '0.15' } })
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        type: 'extra_material',
        params: {
          condition: { field: 'height', op: '>=', value: 2.8 },
          basis: 'open_count',
          meters_per_unit: 0.15,
        },
      }),
    )
    expect(screen.getByTestId('addon-fee-note')).toHaveTextContent('对客价')
    expect(screen.getByTestId('addon-rule-preview')).toHaveTextContent('窗高 ≥ 2.8 米时')
  })

  it('特殊选项：计料单位可选「按套」，产出 basis=fixed_1 并回显预览', async () => {
    const onChange = vi.fn()
    render(
      <AddonRuleFields
        kind="special"
        calcRule={{
          type: 'extra_material',
          params: {
            condition: { field: 'height', op: '>=', value: 2.4 },
            basis: 'fixed_1',
            meters_per_unit: 0.5,
          },
        }}
        onChange={onChange}
      />,
    )
    expect(screen.getByTestId('addon-basis')).toHaveValue('fixed_1')
    expect(screen.getByTestId('addon-rule-preview')).toHaveTextContent('每套加 0.5 米')
    expect(summarizeAddonRules({ type: 'extra_material', params: {
      condition: { field: 'height', op: '>=', value: 2.4 }, basis: 'fixed_1', meters_per_unit: 0.5,
    } })).toBe('额外算料：窗高≥2.4m 每套+0.5m')
    fireEvent.change(screen.getByTestId('addon-basis'), { target: { value: 'open_count' } })
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        type: 'extra_material',
        params: {
          condition: { field: 'height', op: '>=', value: 2.4 },
          basis: 'open_count',
          meters_per_unit: 0.5,
        },
      }),
    )
  })

  it('已配置规则回显勾选态；汇总文案不再出现「接高布带」规则名', () => {
    render(
      <AddonRuleFields
        kind="processing"
        calcRule={{ type: 'join_band', params: { strip_height: 0.15 } }}
        onChange={() => {}}
      />,
    )
    expect(screen.getByTestId('addon-calc-enabled')).toBeChecked()
    expect(screen.getByTestId('addon-strip-height')).toHaveValue('0.15')
    expect(summarizeAddonRules({ type: 'join_band', params: { strip_height: 0.15 } })).toBe(
      '额外算料：每片布带 0.15m',
    )
  })
})
