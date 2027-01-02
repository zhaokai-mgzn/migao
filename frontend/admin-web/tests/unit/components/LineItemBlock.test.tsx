// case_ids: MC-243, OR-089, UI-218, UI-220, UI-224, UI-227, UI-228, UI-229, UI-231, UI-232, UI-239
/**
 * `components/orders/order-create/LineItemBlock.tsx` —— 下单页切片的**部位行**
 * （issue #8725 第一档，1,804 行，是切片里最大的一块）。
 *
 * 单一职责：把一行帘子的**全部录入面与推导读数**渲染出来，并把改动交回页面。
 * 本文件不复制任何算料口径（那在 `lib/order-create/calc.ts` 有单一真值源与自己的判据），
 * 只钉「它是不是真的把这几块渲染出来了、回调是不是真的交回去了」——
 * 也就是切片最容易切坏的两种形态：**搬漏一块** / **回调接错一根线**。
 */
import { describe, it, expect, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { LineItemBlock } from '@/components/orders/order-create/LineItemBlock'
import { createEmptyLineItem } from '@/lib/order-create/calc'

/** 一行空白帘子的全套 props（缺省全是不抛错的替身，用例只覆盖自己那一根线） */
type BlockProps = ComponentProps<typeof LineItemBlock>

function props(overrides: Partial<BlockProps> = {}): BlockProps {
  const line = createEmptyLineItem('g1')
  return {
    line,
    errors: {},
    errorFocus: { key: '', tick: 0 },
    processingLoading: false,
    onChangeQty: vi.fn(),
    onRestoreFormula: vi.fn(),
    onChangePrice: vi.fn(),
    onToggleProcessing: vi.fn(),
    onChangeCraft: vi.fn(),
    onAutoFeatureDecision: vi.fn(),
    onEdgeMetersChange: vi.fn(),
    onEdgeUnitPriceChange: vi.fn(),
    feeRow: null,
    calcConfig: null,
    onChangePlanOverrides: vi.fn(),
    onDerivedOptionDecision: vi.fn(),
    onProcessingFeeOverrideChange: vi.fn(),
    onChangeProcessingFeeManualRows: vi.fn(),
    onChangeExtraMaterial: vi.fn(),
    onRecommendedDecision: vi.fn(),
    onChangeRemark: vi.fn(),
    onChangeInstallRoom: vi.fn(),
    ...overrides,
  }
}

describe('LineItemBlock — 部位行', () => {
  it('两块录入面都在场：① 用料与规格、② 加工项（切片前是同一个组件的两步）', () => {
    render(<LineItemBlock {...props()} />)
    // issue #10840：步骤去掉展开/收起 ⇒ 标题是静态文本，不再是折叠按钮，正文常驻
    // issue #10849：拆为 用料 / 制作工艺 / 加工项 三个模块
    expect(screen.getByTestId('wizard-step-1')).toHaveTextContent('用料')
    expect(screen.getByTestId('wizard-step-2')).toHaveTextContent('制作工艺')
    expect(screen.getByTestId('wizard-step-3')).toHaveTextContent('加工项')
    expect(screen.queryByRole('button', { name: /^用料/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^加工项/ })).toBeNull()
  })

  it('用料与规格里只剩「用料米数」可编辑录入面；费用小计已移除（issue #10940）', () => {
    render(<LineItemBlock {...props()} />)
    const meters = screen.getByText('用料米数').closest('div')!.querySelector('input')!
    expect(meters.readOnly).toBe(false)
    expect(meters.value).toBe('1')
    const row = screen.getByTestId('spec-input-row')
    expect(within(row).queryByText('费用小计')).toBeNull()
    expect(within(row).queryByLabelText('费用小计')).toBeNull()
  })

  it('算料配置读失败 ⇒ **具名**提示（不是静默按缺省口径假装已加载）', () => {
    const { container } = render(<LineItemBlock {...props({ calcConfig: null })} />)
    expect(container.textContent).toContain('算料配置未加载')
    expect(container.textContent).toContain('本次按缺省口径试算')
  })

  it('改米数把**数值**交回页面（切片最容易接错的一根线）', () => {
    const onChangeQty = vi.fn()
    render(<LineItemBlock {...props({ onChangeQty })} />)
    const meters = screen.getByText('用料米数').closest('div')!.querySelector('input')!
    fireEvent.change(meters, { target: { value: '13.8' } })
    expect(onChangeQty).toHaveBeenCalledWith(13.8)
  })

  it('行级错误按 `line_<id>_<field>` 具名渲染（不是一处通用提示）', () => {
    const p = props()
    const { getByText } = render(
      <LineItemBlock {...p} errors={{ [`line_${p.line.id}_quantity`]: '米数必须大于 0' }} />
    )
    expect(getByText('米数必须大于 0')).toBeInTheDocument()
  })

  it('额外用料可改、总用料只读；回调只交额外值（issue #10510）', () => {
    const onChangeExtraMaterial = vi.fn()
    const onChangeBaseMaterial = vi.fn()
    const line = createEmptyLineItem('g1')
    line.quantity = 14.35
    line.height = 2.5
    line.craft = { ...line.craft, openCount: 2, specialOptions: ['新式绑带'] }
    line.extraMaterialOverrides = { joinBand: 0.6 }
    line.calc = {
      fabric_meters: 14.35,
      plan: {
        meters: 14.35,
        join_band_strips: 1,
        join_band_pieces: 5,
        join_band_extra_m: 0.6,
        join_band_auto_extra_m: 0.75,
        join_band_base_m: 13.35,
        door_width: 2.8,
      },
      tieback: {
        style: '新式绑带',
        pieces: 2,
        extraMeters: 0.4,
        baseMeters: 13.35,
        materialMode: '加料',
        threshold: 2.4,
        autoExtraMeters: 0.4,
        extraOverridden: false,
      },
    } as never

    render(<LineItemBlock {...props({ line, onChangeExtraMaterial, onChangeBaseMaterial })} />)

    expect(screen.getByLabelText('主布用料（米）')).toHaveProperty('readOnly', false)
    expect(screen.getByLabelText('总用料')).toHaveProperty('readOnly', true)
    expect(screen.getByTestId('material-total')).toHaveValue('14.35')
    expect(screen.getByTestId('meters-derived-hint')).toHaveTextContent(
      '总用料 = 主布 13.35 米 + 加工 1 米'
    )

    fireEvent.change(screen.getByLabelText('主布用料（米）'), {
      target: { value: '14' },
    })
    expect(onChangeBaseMaterial).toHaveBeenCalledWith(14)

    fireEvent.change(screen.getByLabelText('接高布带另加用料（米）'), {
      target: { value: '0.5' },
    })
    expect(onChangeExtraMaterial).toHaveBeenCalledWith('joinBand', 0.5)

    fireEvent.change(screen.getByLabelText('新式绑带额外用料（米）'), {
      target: { value: '0.2' },
    })
    expect(onChangeExtraMaterial).toHaveBeenCalledWith('option:新式绑带', 0.2)

    fireEvent.click(screen.getByRole('button', { name: /恢复系统值（0.75 米）/ }))
    expect(onChangeExtraMaterial).toHaveBeenCalledWith('joinBand', null)
  })

  it('issue #10940：用料行 flex 布局，用料米数拉满剩余行宽；费用小计已移除，绑带额外用料复合框保持完整内容', () => {
    const line = createEmptyLineItem('g1')
    line.quantity = 18.6
    line.height = 2.5
    line.craft = { ...line.craft, openCount: 2, specialOptions: ['新式绑带'] }
    line.calc = {
      fabric_meters: 18.6,
      plan: { meters: 18.6 },
      tieback: {
        style: '新式绑带',
        pieces: 2,
        extraMeters: 0.4,
        baseMeters: 18.2,
        materialMode: '加料',
        threshold: 2.4,
        autoExtraMeters: 0.4,
        extraOverridden: false,
      },
    } as never

    render(
      <LineItemBlock
        {...props({ line, specPicker: <div data-testid="fake-spec-picker">规格选择器</div> })}
      />
    )
    const row = screen.getByTestId('spec-input-row')
    expect(row.className).toContain('flex')
    expect(row.className).toContain('sm:flex-row')
    expect(row.className).not.toContain('grid')
    const pickerWrap = screen.getByTestId('fake-spec-picker').parentElement
    expect(pickerWrap?.className).toContain('sm:shrink-0')
    const metersLabel = screen.getByText('用料米数')
    expect(metersLabel.closest('div')?.className).toContain('sm:flex-1')
    expect(screen.queryByLabelText('费用小计')).toBeNull()
    const composite = screen.getByTestId('material-composite')
    expect(composite).toHaveTextContent('主布')
    expect(composite).toHaveTextContent('加工')
    expect(composite).toHaveTextContent('总')
    expect(screen.getByLabelText('新式绑带额外用料（米）')).toHaveValue('0.4')
  })

  it('issue #10862：制作工艺标题到分割线 / 分割线到字段的间距与用料模块一致', () => {
    render(<LineItemBlock {...props()} />)
    const step1 = screen.getByTestId('wizard-step-1')
    const step2 = screen.getByTestId('wizard-step-2')
    const step1Body = step1.querySelector(':scope > div:last-child > .border-t')
    const step2Body = step2.querySelector(':scope > div:last-child > .border-t')
    expect(step1Body?.className).toContain('pt-4')
    expect(step2Body?.className).toContain('pt-4')
    expect(step2Body?.className).not.toContain('mt-4')
    expect(step2Body?.className).not.toContain('mt-')
    expect(step2.querySelector('#craft-plan-fields')?.className ?? '').not.toContain('mt-3')
  })

  it('额外用料未命中（自动 0 且未手改）不常驻；手改成 0 后出现并保持可恢复（issue #10510）', () => {
    const line = createEmptyLineItem('g1')
    line.quantity = 13.3
    line.height = 2.1
    line.craft = { ...line.craft, openCount: 2, specialOptions: ['新式绑带'] }
    line.calc = {
      fabric_meters: 13.3,
      tieback: {
        style: '新式绑带',
        pieces: 2,
        extraMeters: 0,
        baseMeters: 13.3,
        materialMode: '余料',
        threshold: 2.4,
        autoExtraMeters: 0,
        extraOverridden: false,
      },
    } as never

    const { rerender } = render(<LineItemBlock {...props({ line })} />)
    expect(screen.queryByTestId('extra-material-panel')).toBeNull()
    expect(screen.queryByLabelText('新式绑带额外用料（米）')).toBeNull()
    expect(screen.getByLabelText('用料米数')).toHaveProperty('readOnly', false)

    const overridden = {
      ...line,
      extraMaterialOverrides: { tieback: 0 },
      calc: {
        fabric_meters: 13.3,
        tieback: {
          ...(line.calc as any).tieback,
          extraOverridden: true,
        },
      },
    } as never
    rerender(<LineItemBlock {...props({ line: overridden })} />)
    expect(screen.getByTestId('extra-material-panel')).toBeInTheDocument()
    expect(screen.getByLabelText('新式绑带额外用料（米）')).toHaveValue('0')
    expect(screen.getByLabelText('总用料')).toHaveProperty('readOnly', true)
    expect(screen.getByLabelText('主布用料（米）')).toHaveProperty('readOnly', false)
  })

  it('「系统识别」收进弹窗；开合由页面控制（入口已移到净尺寸窗高后，不在本组件内）', () => {
    const onInferenceOpenChange = vi.fn()
    const { rerender } = render(
      <LineItemBlock
        {...props({ inferenceOpen: true, onInferenceOpenChange })}
      />
    )
    // 入口已迁出本组件（在组级「净尺寸」窗高后）
    expect(screen.queryByTestId('order-inference-entry')).toBeNull()
    // 默认不再常驻页面内（弹窗内才渲染）
    expect(screen.queryByTestId('auto-detected-features')).toBeInTheDocument()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByTestId('auto-detected-features')).toBeInTheDocument()
    expect(
      within(dialog).getByText(/系统识别（按窗宽窗高与门幅推算，不可手选；可采纳 \/ 不采纳）/)
    ).toBeInTheDocument()
    // issue #10866：红框处「推导出的工序项 / 拼接人工档」整块不再渲染
    expect(within(dialog).queryByTestId('craft-plan-derived-options')).toBeNull()
    expect(within(dialog).queryByText(/推导出的工序项/)).toBeNull()
    expect(within(dialog).queryByText(/系统未推导出接高 \/ 拼接/)).toBeNull()
    expect(within(dialog).queryByRole('radiogroup', { name: '拼接（人工加）' })).toBeNull()

    // 关闭按钮 ⇒ 通知页面收起
    fireEvent.click(screen.getByTestId('modal-close'))
    expect(onInferenceOpenChange).toHaveBeenCalledWith(false)
    rerender(<LineItemBlock {...props({ inferenceOpen: false, onInferenceOpenChange })} />)
    expect(screen.queryByTestId('auto-detected-features')).toBeNull()
    // 遮罩关闭 / Esc 关闭同样回调
    rerender(<LineItemBlock {...props({ inferenceOpen: true, onInferenceOpenChange })} />)
    fireEvent.click(screen.getByTestId('modal-mask'))
    expect(onInferenceOpenChange).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onInferenceOpenChange).toHaveBeenCalledTimes(3)
    expect(onInferenceOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('加工费组合里系统推导出的加工项也支持删除（× ⇒ 不采纳系统推算）', () => {
    const onAutoFeatureDecision = vi.fn()
    const onToggleProcessing = vi.fn()
    const line = {
      ...createEmptyLineItem('g1'),
      manualAutoFeatures: ['超高'],
    } as never
    render(
      <LineItemBlock
        {...props({
          line,
          feeRow: {
            processingFeeDetail: {
              items: ['超高'],
              composition: '超高',
              unit_price: 5,
              fee_source: 'matched',
            },
          } as never,
          onAutoFeatureDecision,
          onToggleProcessing,
        })}
      />
    )
    // issue #10894：删除按钮位于加工项名称最右侧顶部（absolute top-0 right-0）
    const removeBtn = screen.getByTestId('fee-combination-remove-超高')
    expect(removeBtn.className).toContain('absolute')
    expect(removeBtn.className).toContain('-top-1')
    expect(removeBtn.className).toContain('-right-1')
    fireEvent.click(removeBtn)
    expect(onAutoFeatureDecision).toHaveBeenCalledWith('超高', 'reject')
    expect(onToggleProcessing).not.toHaveBeenCalled()
  })

  it('接高布带不满足几何条件 ⇒ 显眼提示 + 二次确认「仍要计入」（issue #10896）', () => {
    const onConfirmJoinBandForce = vi.fn()
    const line = {
      ...createEmptyLineItem('g1'),
      processingItems: [{ id: 'pi-join-band', name: '接高布带', unit: '片' }],
      selectedProcessing: { 'pi-join-band': { selected: true, qty: 3 } },
      calc: {
        fabric_meters: 5.8,
        base_meters: 5.8,
        pleat_count: 22,
        per_fold: 0.25,
        fullness: 2,
        formula_text: '',
        calc_extras: [
          {
            key: '接高布带',
            label: '接高布带',
            type: 'join_band',
            pieces: 0,
            extra_meters: 0,
            feasible: false,
            reason: '不满足接高布带条件：净窗高 2.6 − 门幅 2.8 = -0.2 米',
          },
        ],
      },
    } as never
    render(<LineItemBlock {...props({ line, onConfirmJoinBandForce })} />)
    const alert = screen.getByTestId('join-band-blocked-alert')
    expect(alert).toHaveTextContent('不满足算料条件')
    expect(alert).toHaveTextContent('不满足接高布带条件')
    fireEvent.click(screen.getByTestId('join-band-force-open'))
    expect(screen.getByRole('dialog')).toHaveTextContent('确认计入接高布带额外用料')
    fireEvent.click(screen.getByTestId('join-band-force-confirm'))
    expect(onConfirmJoinBandForce).toHaveBeenCalledTimes(1)
  })

  it('issue #10898：特殊选项费用行自动抓取取价明细信息（名称/单价/单位/数量/小计）', () => {
    const base = createEmptyLineItem('g1')
    const line = {
      ...base,
      craft: { ...base.craft, specialOptions: ['加铅块'] },
    } as never
    render(
      <LineItemBlock
        {...props({
          line,
          feeRow: {
            processingFee: 30,
            processingFeeDetail: {
              special_options: [
                {
                  name: '加铅块',
                  unit_price: 15,
                  sets: 1,
                  amount: 30,
                  priced: true,
                  billing: 'per_set',
                  unit: '开',
                  quantity: 2,
                  mixed_color_included: false,
                },
              ],
            },
          } as never,
        })}
      />
    )
    expect(screen.getByLabelText('加铅块 名称')).toHaveValue('加铅块')
    expect(screen.getByLabelText('加铅块 费用')).toHaveValue('15')
    expect(screen.getByLabelText('加铅块 单位')).toHaveValue('开')
    expect(screen.getByLabelText('加铅块 数量')).toHaveValue('2')
    expect(screen.getByTestId('special-option-fee-amount-加铅块')).toHaveTextContent('30')
  })
})
