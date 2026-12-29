/**
 * SkuMatrix 组件测试
 * 覆盖：#563 — 销售属性矩阵渲染、颜色管理、SKU 表格
 * case_ids: PR-010, PR-042, PR-043, PR-044, OR-046, UI-200, UI-201, UI-202, UI-209, UI-211
 */
import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { toast } from 'sonner'
import SkuMatrix from '@/components/products/SkuMatrix'
import type { ProductColor, ProductSku } from '@/types'

// issue #3621：门幅选项/匹配口径统一用例需要断言「拒绝重复门幅」的可见提示
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

// Mock @/lib/utils (cn + resolveImageUrl)
vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
  resolveImageUrl: (url: string) => url,
}))

const createDefaultValue = () => ({
  colors: [] as ProductColor[],
  doorWidths: [] as string[],
  skus: [] as ProductSku[],
})

describe('SkuMatrix (#563)', () => {
  it('不渲染「销售属性」总标题；商品色号 / 规格尺寸 / 商品价格三个字段行同层级展示', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(screen.queryByText('销售属性')).toBeNull()
    for (const label of ['商品色号', '规格尺寸', '商品价格']) {
      const labelEl = screen.getByText(label)
      expect(labelEl.tagName).toBe('LABEL')
      expect(labelEl.className).toContain('w-28')
      expect(labelEl.className).toContain('text-left')
      expect(labelEl.className).not.toContain('text-right')
      // 与 ProductForm.FieldRow 同为「左标签 + 右内容」字段行
      expect(labelEl.parentElement?.className).toContain('flex gap-4')
      // issue #10677：必填星号与无星字段共用固定宽度的星号占位 ⇒ 标签文字左边缘对齐
      const slot = labelEl.querySelector('span') as HTMLElement
      expect(slot.className).toContain('w-3')
    }
    expect(
      (screen.getByText('商品色号').querySelector('span') as HTMLElement).textContent
    ).toBe('*')
    expect(
      (screen.getByText('规格尺寸').querySelector('span') as HTMLElement).textContent
    ).toBe('')
    expect(
      (screen.getByText('商品价格').querySelector('span') as HTMLElement).textContent
    ).toBe('*')
  })

  it('空值状态下显示占位提示', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(
      screen.getByText('请先完善商品色号、规格尺寸')
    ).toBeTruthy()
  })

  it('渲染商品色号区块并显示"添加商品色号"按钮', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('商品色号')).toBeTruthy()
    expect(screen.getByText('添加商品色号')).toBeTruthy()
  })

  // 反向断言（PR-042）：售卖方式**不再是矩阵里的维度** —— 它已上移为商品级基础属性
  it('PR-042: 矩阵里**没有**售卖方式区块', () => {
    render(
      <SkuMatrix
        value={{
          ...createDefaultValue(),
          colors: [{ id: '-1', colorName: '红色', remark: '', sortOrder: 0 }],
          doorWidths: ['2.8'],
        }}
        onChange={vi.fn()}
      />
    )
    expect(screen.queryByText('售卖方式')).toBeNull()
    expect(screen.queryByText('按售卖方式')).toBeNull()
  })

  it('渲染规格尺寸区块', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('规格尺寸')).toBeTruthy()
  })

  it('issue #10677：默认三个规格尺寸 2.8米 / 3.2米 / 3.4米可删除、新增、重新选择', () => {
    const color: ProductColor = { id: '-1', colorName: '红色', remark: '', sortOrder: 0 }
    const onChange = vi.fn()
    const { rerender } = render(
      <SkuMatrix
        value={{
          ...createDefaultValue(),
          colors: [color],
          doorWidths: ['2.8', '3.2', '3.4'],
        }}
        onChange={onChange}
      />
    )
    const selects = screen.getAllByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement[]
    expect(selects.map((s) => s.value)).toEqual(['2.8', '3.2', '3.4'])
    expect(selects.map((s) => s.selectedOptions[0].textContent)).toEqual([
      '2.8米',
      '3.2米',
      '3.4米',
    ])
    // 三项都已选 ⇒ 新增按钮禁用
    expect((screen.getByTitle('添加') as HTMLButtonElement).disabled).toBe(true)

    // 删除 2.8米
    fireEvent.click(screen.getAllByTitle('删除')[1])
    expect(onChange).toHaveBeenCalledTimes(1)
    const afterDelete = onChange.mock.calls[0][0]
    expect(afterDelete.doorWidths).toEqual(['3.2', '3.4'])
    expect(
      afterDelete.skus.every((s: ProductSku) => s.doorWidth !== '2.8')
    ).toBe(true)

    // 删除后可新增空行，并从下拉重新选择 2.8米
    onChange.mockClear()
    rerender(
      <SkuMatrix
        value={{ ...afterDelete, colors: [color], skus: afterDelete.skus }}
        onChange={onChange}
      />
    )
    const addAfter = screen.getByTitle('添加') as HTMLButtonElement
    expect(addAfter.disabled).toBe(false)
    fireEvent.click(addAfter)
    expect(onChange).toHaveBeenCalledTimes(1)
    const afterAdd = onChange.mock.calls[0][0]
    expect(afterAdd.doorWidths).toEqual(['3.2', '3.4', ''])

    onChange.mockClear()
    rerender(
      <SkuMatrix
        value={{ ...afterAdd, colors: [color], skus: afterAdd.skus }}
        onChange={onChange}
      />
    )
    const selectsAfter = screen.getAllByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement[]
    fireEvent.change(selectsAfter[2], { target: { value: '2.8' } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].doorWidths).toEqual(['3.2', '3.4', '2.8'])
  })

  it('渲染商品价格表头', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('商品价格')).toBeTruthy()
  })

  it('渲染批量填写工具栏', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('批量填写')).toBeTruthy()
  })

  // ========== issue #10707：批量填写目标（按色号多选 / 加宽） ==========

  const batchColors: ProductColor[] = [
    { id: '-1', colorName: '红色', remark: '', sortOrder: 0 },
    { id: '-2', colorName: '蓝色', remark: '', sortOrder: 1 },
    { id: '-3', colorName: '绿色', remark: '', sortOrder: 2 },
  ]
  const batchSkus: ProductSku[] = batchColors.map((c, i) => ({
    id: `-10${i}`,
    colorId: c.id,
    colorName: c.colorName,
    doorWidth: '2.8',
    price: 100,
    stock: 0,
    status: 'active',
  }))

  it('issue #10707：按商品色号 ⇒ 目标为多选下拉（含「全部颜色」），可勾选多个色号批量填写', () => {
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={{ colors: batchColors, doorWidths: ['2.8'], skus: batchSkus }}
        onChange={onChange}
      />
    )
    fireEvent.change(screen.getByRole('combobox', { name: '批量填写范围' }), {
      target: { value: 'color' },
    })
    const trigger = screen.getByRole('button', { name: '批量填写目标' })
    fireEvent.click(trigger)

    // 下拉面板：全部颜色 + 每个色号
    expect(screen.getByRole('checkbox', { name: '全部颜色' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: '红色' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: '蓝色' })).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: '红色' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '蓝色' }))
    // 选中后文案完整显示（不截断）
    expect(trigger.textContent).toBe('红色、蓝色')
    expect(trigger.className).not.toContain('truncate')

    fireEvent.change(screen.getByPlaceholderText('价格'), { target: { value: '88' } })
    fireEvent.click(screen.getByRole('button', { name: '批量填写' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0]
    const priceOf = (name: string) =>
      next.skus.find((s: ProductSku) => s.colorName === name)?.price
    expect(priceOf('红色')).toBe(88)
    expect(priceOf('蓝色')).toBe(88)
    expect(priceOf('绿色')).toBe(100)
  })

  it('issue #10707：选择「全部颜色」⇒ 批量填写覆盖所有色号的 SKU', () => {
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={{ colors: batchColors, doorWidths: ['2.8'], skus: batchSkus }}
        onChange={onChange}
      />
    )
    fireEvent.change(screen.getByRole('combobox', { name: '批量填写范围' }), {
      target: { value: 'color' },
    })
    const trigger = screen.getByRole('button', { name: '批量填写目标' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('checkbox', { name: '全部颜色' }))
    expect(trigger.textContent).toBe('全部颜色')

    fireEvent.change(screen.getByPlaceholderText('价格'), { target: { value: '66' } })
    fireEvent.click(screen.getByRole('button', { name: '批量填写' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].skus.map((s: ProductSku) => s.price)).toEqual([66, 66, 66])
  })

  it('issue #10707：按规格尺寸的目标选择框加宽（w-64），选中后文案完整显示', () => {
    render(
      <SkuMatrix
        value={{ colors: batchColors, doorWidths: ['2.8', '3.2'], skus: batchSkus }}
        onChange={vi.fn()}
      />
    )
    fireEvent.change(screen.getByRole('combobox', { name: '批量填写范围' }), {
      target: { value: 'width' },
    })
    // 范围选择框同样加宽（按商品色号 / 按规格尺寸 完整显示）
    const scopeWrap = screen.getByTestId('batch-scope')
    expect(scopeWrap.className).toContain('w-40')
    const widthSelect = screen.getByRole('combobox', {
      name: '批量填写目标',
    }) as HTMLSelectElement
    fireEvent.change(widthSelect, { target: { value: '2.8' } })
    expect(widthSelect.selectedOptions[0].textContent).toBe('2.8米')
    const wrap = screen.getByTestId('batch-width-target')
    expect(wrap.className).toContain('w-64')
    expect(wrap.className).not.toContain('w-44')
  })

  it('issue #10677：不再提供商品色号预设颜色 / 主色色板 / 排序入口', () => {
    render(
      <SkuMatrix
        value={{
          ...createDefaultValue(),
          colors: [{ id: '-1', colorName: '红色', remark: '', sortOrder: 0 }],
        }}
        onChange={vi.fn()}
      />
    )
    expect(screen.queryByText(/预设颜色/)).toBeNull()
    expect(screen.queryByText('排序')).toBeNull()
    expect(screen.queryByText('完成排序')).toBeNull()
    expect(screen.queryByTitle('选择主色')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    // 预设色名不再作为可点的色板项出现在页面上
    expect(screen.queryByText('白色')).toBeNull()
    expect(screen.queryByText('米白')).toBeNull()
    // 色号行不再可拖拽排序
    expect(document.querySelector('[draggable="true"]')).toBeNull()
  })

  it('issue #10677：进入页面批量输入颜色的输入框默认展开（可收起/再展开）', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByPlaceholderText(/每行一个颜色名称/)).toBeTruthy()
    expect(screen.getByText('添加颜色')).toBeTruthy()
    expect(screen.getByText('▾ 收起批量输入')).toBeTruthy()
    fireEvent.click(screen.getByText('▾ 收起批量输入'))
    expect(screen.queryByPlaceholderText(/每行一个颜色名称/)).toBeNull()
    expect(screen.getByText('▸ 批量输入颜色')).toBeTruthy()
    fireEvent.click(screen.getByText('▸ 批量输入颜色'))
    expect(screen.getByPlaceholderText(/每行一个颜色名称/)).toBeTruthy()
  })

  it('issue #10757：色号网格与色号行顶部对齐（行内错误出现/消失不把输入框上下挤动）', () => {
    const colors: ProductColor[] = [
      { id: '-1', colorName: '', remark: '', sortOrder: 0 },
      { id: '-2', colorName: '红色', remark: '', sortOrder: 1 },
    ]
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors }}
        onChange={vi.fn()}
      />
    )
    const grid = screen
      .getAllByPlaceholderText('请输入商品色号')[0]
      .closest('.grid') as HTMLElement
    expect(grid).toBeTruthy()
    // 网格项不拉伸（否则一高一低的两个色号行里，短行内容会被垂直居中 ⇒ 输入框上下跳动）
    expect(grid.className).toContain('items-start')
    const rows = Array.from(grid.querySelectorAll(':scope > div')) as HTMLElement[]
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.className).toContain('items-start')
      expect(row.className).not.toContain('items-center')
    }
    // 行内错误仍在（空色号提示），只是不再把输入框上下挤动
    expect(screen.getByText('所填的值不能为空，请修改')).toBeTruthy()
  })

  it('issue #10704：色号上限说明在「收起批量输入」之后（收起态跟随「批量输入颜色」）', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    const hint = screen.getByText(/最多新增 200 个商品色号，每种商品色号最多可输入 30 字符/)
    const toggle = screen.getByText('▾ 收起批量输入')
    // 同一行：说明与切换按钮同容器，且说明在按钮之后
    expect(toggle.parentElement?.contains(hint)).toBe(true)
    expect(toggle.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(toggle)
    const collapsedToggle = screen.getByText('▸ 批量输入颜色')
    expect(collapsedToggle.parentElement?.contains(hint)).toBe(true)
    expect(
      collapsedToggle.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('issue #10704 / #10815：添加商品色号后行内错误另起一行，不挤压色号输入框（备注功能已删除）', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={onChange}
      />
    )
    fireEvent.click(screen.getByText('添加商品色号'))
    const nextValue = onChange.mock.calls[0][0]
    rerender(<SkuMatrix value={nextValue} onChange={vi.fn()} />)

    const nameInput = screen.getByPlaceholderText('请输入商品色号')
    // issue #10815：颜色备注功能已删除 —— 不再有备注输入框
    expect(screen.queryByPlaceholderText('备注(可选)')).toBeNull()
    // 行容器必须允许换行：否则 basis-full 的行内错误会把 flex-1 输入框压成 22px 宽
    const row = nameInput.closest('.flex-wrap') as HTMLElement
    expect(row).toBeTruthy()
    expect(row.className).toContain('flex-wrap')
    // 行内错误仍然显示（空色号立即提示）
    expect(screen.getByText('所填的值不能为空，请修改')).toBeTruthy()
  })

  it('issue #10815：颜色备注功能已删除（无备注输入；SKU 表不显示颜色备注；新建色号不带 remark）', () => {
    const onChange = vi.fn()
    const value = {
      ...createDefaultValue(),
      colors: [{ id: '-1', colorName: '红色', remark: '旧备注', sortOrder: 0 }] as ProductColor[],
      doorWidths: ['2.8米'],
    }
    render(<SkuMatrix value={value} onChange={onChange} />)
    expect(screen.queryByPlaceholderText('备注(可选)')).toBeNull()
    // 旧数据里的 remark 也不在 SKU 表上显示
    expect(screen.queryByText(/旧备注/)).toBeNull()

    fireEvent.click(screen.getByText('添加商品色号'))
    const next = onChange.mock.calls[0][0]
    const added = next.colors[next.colors.length - 1]
    expect(added.remark).toBeUndefined()
  })

  it('issue #10704：总数在批量填写提示这一行之后（不再放在工具栏上方）', () => {
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={vi.fn()}
      />
    )
    const hintP = screen.getByText(/提示：选择目标范围并填入价格/).closest('p') as HTMLElement
    const total = screen.getByText('总数: 0/600')
    const batchBtn = screen.getByText('批量填写')
    // 总数与提示同在一行（同一段落内、提示文字之后）
    expect(hintP.contains(total)).toBe(true)
    expect(hintP.textContent).toMatch(
      /提示：选择目标范围并填入价格.*多个规格请分批次填写。\s*总数: 0\/600$/
    )
    // 工具栏在提示行之前；旧位置（工具栏上方的独立总数块）不再存在
    expect(batchBtn.compareDocumentPosition(hintP) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(total.parentElement?.className).not.toContain('justify-end')
  })

  it('issue #10677：批量输入仍可按换行/逗号/顿号添加颜色', () => {
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={onChange}
      />
    )
    fireEvent.change(screen.getByPlaceholderText(/每行一个颜色名称/), {
      target: { value: '红色, 蓝色、米白\n灰色' },
    })
    fireEvent.click(screen.getByText('添加颜色'))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(
      onChange.mock.calls[0][0].colors.map((c: ProductColor) => c.colorName)
    ).toEqual(['红色', '蓝色', '米白', '灰色'])
  })

  it('点击添加商品色号触发 onChange 并增加颜色', () => {
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={onChange}
      />
    )
    fireEvent.click(screen.getByText('添加商品色号'))
    expect(onChange).toHaveBeenCalledTimes(1)
    const nextValue = onChange.mock.calls[0][0]
    expect(nextValue.colors).toHaveLength(1)
    expect(nextValue.colors[0].colorName).toBe('')
    // P0-1 回归：颜色临时 id 必须是纯整数（后端 ProductColorInput.id 为 Long，
    // 浮点字符串会导致商品创建 400「请求体格式错误或缺失」）
    expect(nextValue.colors[0].id).toMatch(/^-?\d+$/)
    expect(Number.isInteger(Number(nextValue.colors[0].id))).toBe(true)
  })

  it('有颜色数据时在颜色计数中显示数量', () => {
    const color: ProductColor = {
      id: '-1',
      colorName: '红色',
      remark: '',
      sortOrder: 0,
    }
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors: [color] }}
        onChange={vi.fn()}
      />
    )
    // 商品色号标题旁显示 (1)
    expect(screen.getByText('(1)')).toBeTruthy()
  })

  it('颜色名称不为空时不显示错误', () => {
    const color: ProductColor = {
      id: '-1',
      colorName: '蓝色',
      remark: '',
      sortOrder: 0,
    }
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors: [color] }}
        onChange={vi.fn()}
      />
    )
    // 有颜色名时输入框应有值
    const input = screen.getByDisplayValue('蓝色')
    expect(input).toBeTruthy()
  })

  it('issue #10677 / #10815：商品色号行保留名称 / 删除，不再渲染主色色块按钮与备注输入框', () => {
    const color: ProductColor = {
      id: '-1',
      colorName: '红色',
      remark: '备注',
      sortOrder: 0,
    }
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors: [color] }}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByDisplayValue('红色')).toBeTruthy()
    // issue #10815：颜色备注功能已删除
    expect(screen.queryByDisplayValue('备注')).toBeNull()
    expect(screen.queryByPlaceholderText('备注(可选)')).toBeNull()
    expect(screen.queryByTitle('选择主色')).toBeNull()
    expect(screen.getByTitle('删除')).toBeTruthy()
  })

  // ========== #1286: z-index / 层级修复 ==========

  it('#1286 L2-01: 颜色删除按钮保持 z-40 层级（相对定位）', () => {
    const color: ProductColor = {
      id: '-1',
      colorName: '黑色',
      remark: '',
      sortOrder: 0,
    }
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors: [color] }}
        onChange={vi.fn()}
      />
    )
    const deleteBtn = screen.getByTitle('删除')
    expect(deleteBtn.className).toContain('z-40')
    expect(deleteBtn.className).toContain('relative')
  })

  it('#1286 L2-01: 规格尺寸删除按钮也有 z-40', () => {
    const color: ProductColor = {
      id: '-1',
      colorName: '黑色',
      remark: '',
      sortOrder: 0,
    }
    render(
      <SkuMatrix
        value={{
          ...createDefaultValue(),
          colors: [color],
          doorWidths: ['2.8米'],
          skus: [{
            id: '-100',
            colorId: '-1',
            colorName: '黑色',
            doorWidth: '2.8米',
            price: 100,
            stock: 50,
            status: 'active',
          }],
        }}
        onChange={vi.fn()}
      />
    )
    const deleteBtns = screen.getAllByTitle('删除')
    // 颜色 + 规格尺寸 = 2 个删除按钮（售卖方式已不是矩阵维度）
    expect(deleteBtns).toHaveLength(2)
    deleteBtns.forEach((btn) => {
      expect(btn.className).toContain('z-40')
    })
  })

  it('#1286 L3-01: 添加颜色 → 立即删除 → 该行被移除', () => {
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={createDefaultValue()}
        onChange={onChange}
      />
    )
    fireEvent.click(screen.getByText('添加商品色号'))
    expect(onChange).toHaveBeenCalledTimes(1)
    const afterAdd = onChange.mock.calls[0][0]
    expect(afterAdd.colors).toHaveLength(1)

    onChange.mockClear()
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors: afterAdd.colors }}
        onChange={onChange}
      />
    )
    const deleteBtn = screen.getByTitle('删除')
    fireEvent.click(deleteBtn)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].colors).toHaveLength(0)
  })

  it('#1286 L3-02: 添加 3 行 → 删除中间行 → 其余行保留', () => {
    const colors: ProductColor[] = [
      { id: '-1', colorName: '黑色', remark: '', sortOrder: 0 },
      { id: '-2', colorName: '红色', remark: '', sortOrder: 1 },
      { id: '-3', colorName: '蓝色', remark: '', sortOrder: 2 },
    ]
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors }}
        onChange={onChange}
      />
    )
    const deleteBtns = screen.getAllByTitle('删除')
    expect(deleteBtns).toHaveLength(3)

    fireEvent.click(deleteBtns[1])
    expect(onChange).toHaveBeenCalledTimes(1)
    const afterDelete = onChange.mock.calls[0][0]
    expect(afterDelete.colors).toHaveLength(2)
    expect(afterDelete.colors[0].colorName).toBe('黑色')
    expect(afterDelete.colors[1].colorName).toBe('蓝色')
  })

  it('#1286 L3-04: 仅剩 1 行时删除按钮可见且可点击', () => {
    const colors: ProductColor[] = [
      { id: '-1', colorName: '黑色', remark: '', sortOrder: 0 },
    ]
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={{ ...createDefaultValue(), colors }}
        onChange={onChange}
      />
    )
    const deleteBtn = screen.getByTitle('删除')
    expect(deleteBtn).toBeTruthy()
    expect(deleteBtn.className).toContain('z-40')

    fireEvent.click(deleteBtn)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].colors).toHaveLength(0)
  })

  it('有完整 SKU 数据时渲染 SKU 表格', () => {
    const color: ProductColor = {
      id: '-1',
      colorName: '红色',
      remark: '',
      sortOrder: 0,
    }
    const sku: ProductSku = {
      id: '-100',
      colorId: '-1',
      colorName: '红色',
      doorWidth: '2.8米',
      price: 100,
      stock: 50,
      status: 'active',
    }
    render(
      <SkuMatrix
        value={{
          colors: [color],
          doorWidths: ['2.8米'],
          skus: [sku],
        }}
        onChange={vi.fn()}
      />
    )
    // SKU 表格应渲染（不再显示占位提示）
    expect(
      screen.queryByText('请先完善商品色号、规格尺寸')
    ).toBeNull()
    // 表格中显示颜色名称
    expect(screen.getByText('红色')).toBeTruthy()
  })

  // ========== ① 二维矩阵：2 颜色 × 2 门幅 = 4 行（PR-042） ==========
  //
  // 用户裁定：售卖方式不能作为 SKU 的组合项 ⇒ 矩阵只有「颜色 × 门幅」。
  // 红证形态：旧实现三维 ⇒ 2 × 2（售卖方式）× 2 = **8** 行；现在必须是 **4** 行，
  // 且表头里**没有**「售卖方式」列。
  it('PR-042: 2 颜色 × 2 门幅 ⇒ 4 行 SKU，且表格无「售卖方式」列', () => {
    const colors: ProductColor[] = [
      { id: '-1', colorName: '红色', remark: '', sortOrder: 0 },
      { id: '-2', colorName: '蓝色', remark: '', sortOrder: 1 },
    ]
    const { container } = render(
      <SkuMatrix
        value={{ colors, doorWidths: ['2.8', '3.2'], skus: [] }}
        onChange={vi.fn()}
      />
    )

    // ① 行数 = 2 × 2 = 4（**不是** 8）
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4)
    // 每行 1 个输入框（只有价格；库存不在商品表单录入，issue #7597）⇒ 4 × 1 = 4
    expect(container.querySelectorAll('td input[type="text"]')).toHaveLength(4)

    // ② 表头没有「售卖方式」列
    const headers = Array.from(
      container.querySelectorAll('thead th')
    ).map((th) => th.textContent || '')
    expect(headers.some((h) => h.includes('售卖方式'))).toBe(false)
    expect(headers.some((h) => h.includes('商品色号'))).toBe(true)
    expect(headers.some((h) => h.includes('规格尺寸'))).toBe(true)

    // ③ 单元格里也不出现任何售卖方式文案
    expect(within(container).queryByText('散剪')).toBeNull()
    expect(within(container).queryByText('整卷')).toBeNull()
  })

  // ========== #2908: 校验失败提示可见性 ==========

  const skuErrorValue = {
    colors: [
      { id: '-1', colorName: '红色', remark: '', sortOrder: 0 } as ProductColor,
    ],
    doorWidths: ['2.8米'],
    skus: [
      {
        id: '-100',
        colorId: '-1',
        colorName: '红色',
        doorWidth: '2.8米',
        price: 0,
        stock: 0,
        status: 'active',
      } as ProductSku,
    ],
  }
  const SKU_ERROR = '请完整填写所有 SKU 的价格'

  it('#2908 L2-01: errors.skus 存在时渲染醒目警示横幅（含未填写计数）', () => {
    render(
      <SkuMatrix
        value={skuErrorValue}
        onChange={vi.fn()}
        errors={{ skus: SKU_ERROR }}
      />
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain(SKU_ERROR)
    // 价格=0 未填写 → 计数 1 处
    expect(alert.textContent).toContain('1 处')
  })

  it('#2908 L2-02: 无校验错误时不渲染警示横幅', () => {
    render(<SkuMatrix value={skuErrorValue} onChange={vi.fn()} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('#2908 L2-03: 校验失败时高亮未填写的价格单元格，正常单元格不高亮', () => {
    const { container } = render(
      <SkuMatrix
        value={skuErrorValue}
        onChange={vi.fn()}
        errors={{ skus: SKU_ERROR }}
      />
    )
    const priceInput = container.querySelector(
      'td input[type="text"]'
    ) as HTMLInputElement
    expect(priceInput.className).toContain('border-red-400')
    // aria-invalid 标记
    expect(priceInput.getAttribute('aria-invalid')).toBe('true')
  })

  it('#2908 L2-04: 未触发校验（无 errors）时不因价格=0 标红', () => {
    const { container } = render(
      <SkuMatrix value={skuErrorValue} onChange={vi.fn()} />
    )
    const priceInput = container.querySelector(
      'td input[type="text"]'
    ) as HTMLInputElement
    expect(priceInput.className).not.toContain('border-red-400')
  })

  it('#2908 L2-05: SKU 行缺失（矩阵未重建）时价格单元格标红', () => {
    const { container } = render(
      <SkuMatrix
        value={{
          colors: [
            { id: '-1', colorName: '红色', remark: '', sortOrder: 0 },
          ] as ProductColor[],
          doorWidths: ['2.8米'],
          skus: [],
        }}
        onChange={vi.fn()}
        errors={{ skus: SKU_ERROR }}
      />
    )
    // 每行只剩价格一个输入框（库存列已移除，issue #7597）
    const inputs = container.querySelectorAll('td input[type="text"]')
    expect(inputs.length).toBe(1)
    inputs.forEach((i) =>
      expect((i as HTMLInputElement).className).toContain('border-red-400')
    )
  })
})

// ========== 门幅口径统一（issue #3621）==========
//
// 门幅下拉的 value 原为带单位写法（'2.8米'），而库内是裸数值（'2.8'），
// matchWidth 只容 legacy「门幅」前缀 → 同一物理门幅被判成两个组合 → 重复 SKU 行。
// 现改为「值/显示分离」（value=裸数值，label 带单位）+ 双侧归一化匹配。
// 断言口径按 migao-dev-flow §15.1：断言**用户可见的结果**（回显文案/单元格数值/界面未变），
// 不止断言 onChange 被调用。

describe('门幅口径统一 (#3621)', () => {
  const color3621: ProductColor = {
    id: '1',
    colorName: '红色',
    remark: '',
    sortOrder: 0,
  }

  /** 库内既有 SKU：doorWidth 是裸数值（种子/历史数据的真实写法） */
  const existingSku = (over: Partial<ProductSku> = {}): ProductSku => ({
    id: '100',
    colorId: '1',
    colorName: '红色',
    doorWidth: '2.8',
    price: 168,
    stock: 500,
    status: 'active',
    ...over,
  })

  it('#3621 L2-01: 存量商品回显 — 下拉值为裸数值、显示「2.8米」，每个门幅只有一个选项', () => {
    render(
      <SkuMatrix
        value={{
          colors: [color3621],
          doorWidths: ['2.8'],
          skus: [existingSku()],
        }}
        onChange={vi.fn()}
      />
    )

    const widthSelect = screen.getByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement

    // 值 = canonical 裸数值（与库内一致）→ 匹配不需要容错
    expect(widthSelect.value).toBe('2.8')
    // 显示 = 带单位（商家看到的文案不回退）
    expect(widthSelect.selectedOptions[0].textContent).toBe('2.8米')
    // 同一 Select 不出现同一门幅两种写法：每个物理门幅只有一个 entry
    expect(Array.from(widthSelect.options).map((o) => o.textContent)).toEqual([
      '请选择',
      '2.8米',
      '3.2米',
      '3.4米',
    ])
  })

  it('#3621 L2-02: 历史带单位写法（2.8米）回显也不产生第二种写法', () => {
    render(
      <SkuMatrix
        value={{
          colors: [color3621],
          // 存量表单里的历史写法（后端由 SKU 派生，两种写法都真实存在）
          doorWidths: ['2.8米'],
          skus: [existingSku({ doorWidth: '2.8米' })],
        }}
        onChange={vi.fn()}
      />
    )

    const widthSelect = screen.getByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement
    expect(widthSelect.value).toBe('2.8')
    expect(widthSelect.selectedOptions[0].textContent).toBe('2.8米')
    // 不追加第二个「2.8米」entry
    expect(
      Array.from(widthSelect.options).filter((o) => o.textContent === '2.8米')
    ).toHaveLength(1)
  })

  it('#3621 L2-03: 同一物理门幅不能再加第二个组合（拒绝 + 提示可见）', () => {
    const onChange = vi.fn()
    render(
      <SkuMatrix
        value={{
          colors: [color3621],
          doorWidths: ['2.8', '3.2'],
          skus: [
            existingSku(),
            existingSku({ id: '200', doorWidth: '3.2', price: 188, stock: 300 }),
          ],
        }}
        onChange={onChange}
      />
    )

    const widthSelects = screen.getAllByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement[]
    expect(widthSelects).toHaveLength(2)

    // 商家把第二行改成与第一行同一物理门幅（下拉里选「2.8米」= value 2.8）
    fireEvent.change(widthSelects[1], { target: { value: '2.8' } })

    // 结果：被拒绝并给可见提示，第二行界面**没有变化**（仍是 3.2米）
    expect(toast.warning).toHaveBeenCalledWith('当前规格尺寸已经添加过了哦')
    expect(onChange).not.toHaveBeenCalled()
    expect(widthSelects[1].value).toBe('3.2')
    expect(widthSelects[1].selectedOptions[0].textContent).toBe('3.2米')
  })

  it('#3621 L2-04: 新增不同门幅（3.4）落到 canonical 值，且矩阵新行可见', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <SkuMatrix
        value={{
          colors: [color3621],
          doorWidths: ['2.8', '3.2'],
          skus: [
            existingSku(),
            existingSku({ id: '200', doorWidth: '3.2' }),
          ],
        }}
        onChange={onChange}
      />
    )

    const widthSelects = screen.getAllByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement[]
    fireEvent.change(widthSelects[1], { target: { value: '3.4' } })

    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0]
    // 写入侧口径统一：落表单的是 canonical 裸数值（不是 '3.4米'）
    expect(next.doorWidths).toEqual(['2.8', '3.4'])
    // 新组合已重建出 SKU 行（成果物存在于提交数据里）
    expect(
      next.skus.some((s: ProductSku) => s.doorWidth === '3.4')
    ).toBe(true)

    // 结果可见：以新值重渲染后，下拉显示 3.4米，且矩阵里出现 3.4 价格输入框
    rerender(
      <SkuMatrix
        value={{ ...next, colors: [color3621] }}
        onChange={onChange}
      />
    )
    const afterSelects = screen.getAllByRole('combobox', {
      name: '规格尺寸',
    }) as HTMLSelectElement[]
    expect(afterSelects[1].selectedOptions[0].textContent).toBe('3.4米')
    const table = document.querySelector('table') as HTMLTableElement
    expect(within(table).getByText('3.4米')).toBeTruthy()
  })

  it('#3621 L2-05: 库内裸数值 2.8 + 表单 2.8米 → 矩阵单元格显示既有价格（库存列已移除，issue #7597）', () => {
    const { container } = render(
      <SkuMatrix
        value={{
          colors: [color3621],
          doorWidths: ['2.8米'],
          skus: [existingSku()],
        }}
        onChange={vi.fn()}
      />
    )

    // SKU 矩阵只剩价格一个输入框（库存不在商品表单录入 ⇒ 既有 stock 500 不再上屏）
    const inputs = container.querySelectorAll('td input[type="text"]')
    expect(inputs).toHaveLength(1)
    expect((inputs[0] as HTMLInputElement).value).toBe('168')
    // 门幅列显示带单位文案（canonical 值 2.8 → 显示 2.8米，视觉不回退）
    expect(within(document.querySelector('table') as HTMLTableElement).getByText('2.8米')).toBeTruthy()
  })
})
