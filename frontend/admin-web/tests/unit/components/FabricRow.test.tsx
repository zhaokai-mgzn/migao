// case_ids: MC-243
/**
 * `components/orders/order-create/FabricRow.tsx` —— 下单页切片的**布料行**
 * （issue #8725 第一档；售卖方式联动见 issue #11055）。
 *
 * 判据是 issue #4493 的裁定：布料单**无加工** ⇒ 这一行里不许出现宽高 / 工艺规格 /
 * 加工项 / 加工费（那些控件对布料全是噪音，而且会让人以为布料也要算料）。
 * issue #11055：布料行按「售卖方式（散剪 / 整卷）」联动显示 —— 散剪只出 数量 + 单价；
 * 整卷出 卷数 + 每卷米数 + 数量（只读，自动 = 卷数 × 每卷米数）+ 单价。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FabricRow } from '@/components/orders/order-create/FabricRow'
import { createEmptyLineItem } from '@/lib/order-create/calc'

function renderRow(overrides: Partial<Parameters<typeof FabricRow>[0]> = {}) {
  const line = createEmptyLineItem('g1')
  line.saleForm = '布料'
  line.sellingMethod = 'bulk_cut'
  line.product = { sellingMethods: ['bulk_cut', 'full_roll'] } as any
  return render(
    <FabricRow
      line={line}
      errors={{}}
      onChangeQty={vi.fn()}
      onChangePrice={vi.fn()}
      onChangeSellingMethod={vi.fn()}
      onChangeRollCount={vi.fn()}
      onChangeRollLength={vi.fn()}
      {...overrides}
    />
  )
}

describe('FabricRow — 布料行', () => {
  it('散剪：只有 数量 / 单价 / 售卖方式（不显示卷数 / 每卷米数，也没有加工）', () => {
    const { container } = renderRow()
    expect(screen.getByRole('radiogroup', { name: '售卖方式' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '散剪' })).toBeChecked()
    expect(screen.getByText('数量')).toBeInTheDocument()
    expect(screen.getByText('单价 (¥/米)')).toBeInTheDocument()
    expect(screen.queryByText('卷数')).toBeNull()
    expect(screen.queryByText('每卷米数')).toBeNull()
    // 反向：布料行不许出现加工侧的**录入面**（「没有加工费」这句说明是有意的告知，不算噪音）
    for (const noise of ['用料米数', '窗宽 (米)', '窗高 (米)', '用料与规格', '加工项']) {
      expect(container.textContent).not.toContain(noise)
    }
    expect(container.textContent).toContain('布料按米计价：没有加工费，也不生成加工单')
  })

  it('整卷：显示 卷数 / 每卷米数 / 数量（只读）/ 单价', () => {
    const line = createEmptyLineItem('g1')
    line.saleForm = '布料'
    line.sellingMethod = 'full_roll'
    line.product = { sellingMethods: ['bulk_cut', 'full_roll'] } as any
    line.quantity = 100
    line.rollCount = 2
    line.rollLengthM = 50
    renderRow({ line })
    expect(screen.getByRole('radio', { name: '整卷' })).toBeChecked()
    expect(screen.getByText('卷数')).toBeInTheDocument()
    expect(screen.getByText('每卷米数')).toBeInTheDocument()
    expect(screen.getByLabelText('数量')).toHaveAttribute('readonly')
    expect(screen.getByLabelText('数量')).toHaveValue('100')
  })

  it('整卷：卷数 / 卷长的校验错误各自具名渲染（不是一处通用提示）', () => {
    const line = createEmptyLineItem('g1')
    line.saleForm = '布料'
    line.sellingMethod = 'full_roll'
    const { getByTestId } = renderRow({
      line,
      errors: {
        [`line_${line.id}_rollCount`]: '卷数必须是正整数',
        [`line_${line.id}_rollLengthM`]: '每卷米数必须大于 0',
      },
    })
    expect(getByTestId('roll-count-error').textContent).toBe('卷数必须是正整数')
    expect(getByTestId('roll-length-error').textContent).toBe('每卷米数必须大于 0')
  })

  it('售卖方式选项来自商品 sellingMethods（只支持整卷 ⇒ 不出现散剪）', () => {
    const line = createEmptyLineItem('g1')
    line.saleForm = '布料'
    line.sellingMethod = 'full_roll'
    line.product = { sellingMethods: ['full_roll'] } as any
    renderRow({ line })
    expect(screen.getByRole('radio', { name: '整卷' })).toBeChecked()
    expect(screen.queryByRole('radio', { name: '散剪' })).toBeNull()
  })
})
