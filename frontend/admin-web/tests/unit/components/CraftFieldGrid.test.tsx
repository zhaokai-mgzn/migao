// case_ids: OR-034, UI-149
// @vitest-environment jsdom
/**
 * CraftFieldGrid —— 商品明细与作业单区块共用的工艺规格多列网格（issue #10511）。
 *
 * 两处各写一份网格 ⇒ 一处改成多列、另一处仍是竖排（用户看到的同一件事实在两个区块里
 * 长得不一样）⇒ 共享组件是版式单一真值；本文件钉住它的多列结构、长字段跨行与空态。
 */
import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import CraftFieldGrid from '@/components/orders/CraftFieldGrid'

describe('CraftFieldGrid — 商品明细 / 作业单共用的工艺规格网格（issue #10511）', () => {
  it('渲染全部 label/value；长字段（算料公式 / 特殊选项）跨满行，普通字段不跨', () => {
    render(
      <CraftFieldGrid
        testId="craft-spec-grid"
        rows={[
          { label: '工艺', value: '韩褶' },
          { label: '算料公式', value: '1.9×2=3.8米' },
          { label: '特殊选项', value: '加铅线、双褶' },
        ]}
      />,
    )
    const grid = screen.getByTestId('craft-spec-grid')
    expect(within(grid).getByText('工艺规格')).toBeInTheDocument()
    expect(within(grid).getByText('韩褶')).toBeInTheDocument()
    expect(within(grid).getByText('1.9×2=3.8米')).toBeInTheDocument()
    expect(within(grid).getByText('加铅线、双褶')).toBeInTheDocument()
    expect(grid.querySelector('dl')?.className).toContain('auto-fill')
    expect(within(grid).getByText('算料公式').parentElement?.className).toContain('col-span-full')
    expect(within(grid).getByText('特殊选项').parentElement?.className).toContain('col-span-full')
    expect(within(grid).getByText('工艺').parentElement?.className).not.toContain('col-span-full')
  })

  it('rows 为空 ⇒ 整块不渲染（不印空标题）', () => {
    const { container } = render(<CraftFieldGrid rows={[]} testId="craft-spec-grid" />)
    expect(container.textContent).toBe('')
    expect(screen.queryByTestId('craft-spec-grid')).toBeNull()
  })
})
