// case_ids: OR-009, UI-038, OR-087
/**
 * 下单页特殊选项读取租户目录（issue #10393）：
 * `order_enabled=false` 的项不渲染；自定义选项渲染；读面未返回时回落到内置词表。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import OrderExtraOptions from '@/components/orders/OrderExtraOptions'
import { optionCatalogApi, type SpecialOptionGroup } from '@/lib/api-option-catalog'
import { clearOptionCatalogCache } from '@/lib/option-catalog'
import { specialOptionDisplayOptions } from '@/lib/order-craft-fields'

function group(key: string, names: string[], orderEnabled = true): SpecialOptionGroup {
  return {
    key,
    names,
    customer_unit_price: null,
    price_mixed: false,
    order_enabled: orderEnabled,
    wash_label_print: false,
  }
}

describe('OrderExtraOptions：租户特殊选项目录（issue #10393）', () => {
  beforeEach(() => {
    clearOptionCatalogCache()
    vi.mocked(optionCatalogApi.list).mockReset()
  })

  it('只渲染 order_enabled 的语义项 + 自定义选项，顺序沿用内置顺序、自定义排后', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: {
        success: true,
        data: [
          group('加铅块', ['加铅块'], true),
          group('绑带', ['布绑带', '纱绑带'], false),
          group('余料带回', ['余料带回-布', '余料带回-纱'], true),
          group('客户自定义', ['客户自定义'], true),
        ],
      },
    } as never)
    render(<OrderExtraOptions value={[]} onChange={() => {}} />)

    await waitFor(() => expect(screen.queryByRole('button', { name: '绑带' })).toBeNull())
    expect(screen.getByRole('button', { name: '余料带回' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '加铅块' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '客户自定义' })).toBeInTheDocument()
  })

  it('V280：带通用算料/收费规则的自定义特殊选项仍出现在下单选择器，选中即按原名落库', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            ...group('加花边', ['加花边']),
            calc_rule: {
              type: 'extra_material',
              params: {
                condition: { field: 'height', op: '>=', value: 2.4 },
                basis: 'open_count',
                meters_per_unit: 0.2,
              },
            },
            fee_rule: { mode: 'manual_row', enabled: true, count_basis: 'open_count', unit: '套', price: 5 },
          },
        ],
      },
    } as never)
    const onChange = vi.fn()
    render(<OrderExtraOptions value={[]} onChange={onChange} />)
    const button = await screen.findByRole('button', { name: '加花边' })
    fireEvent.click(button)
    expect(onChange).toHaveBeenLastCalledWith(['加花边'])
  })

  it('读面失败 ⇒ 回落到内置 17 个语义项（不让一次配置读面失败掏空下单页）', async () => {
    vi.mocked(optionCatalogApi.list).mockRejectedValueOnce(new Error('boom'))
    render(<OrderExtraOptions value={[]} onChange={() => {}} />)
    await waitFor(() => expect(vi.mocked(optionCatalogApi.list)).toHaveBeenCalled())
    const buttons = screen.getAllByRole('button').map((button) => button.textContent)
    expect(buttons).toEqual(specialOptionDisplayOptions())
  })

  it('同组绑带互斥：选中新式后点老式，只保留老式（issue #10507）', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: {
        success: true,
        data: [
          { ...group('新式绑带', ['新式绑带']), exclusive_group: '绑带' },
          { ...group('老式绑带', ['老式绑带']), exclusive_group: '绑带' },
        ],
      },
    } as never)
    const onChange = vi.fn()
    const { rerender } = render(<OrderExtraOptions value={[]} onChange={onChange} />)
    await waitFor(() => expect(screen.getByRole('button', { name: '新式绑带' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '新式绑带' }))
    expect(onChange).toHaveBeenLastCalledWith(['新式绑带'])
    rerender(<OrderExtraOptions value={['新式绑带']} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '老式绑带' }))
    expect(onChange).toHaveBeenLastCalledWith(['老式绑带'])
  })

  it('既有布/纱族 key=绑带 与 新式绑带 同组互斥（issue #10532）', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: {
        success: true,
        data: [
          { ...group('绑带', ['布绑带', '纱绑带']), exclusive_group: '绑带' },
          { ...group('新式绑带', ['新式绑带']), exclusive_group: '绑带' },
        ],
      },
    } as never)
    const onChange = vi.fn()
    const { rerender } = render(<OrderExtraOptions value={[]} onChange={onChange} />)
    await waitFor(() => expect(screen.getByRole('button', { name: '绑带' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '绑带' }))
    expect(onChange).toHaveBeenLastCalledWith(['布绑带'])
    rerender(<OrderExtraOptions value={['布绑带']} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '新式绑带' }))
    expect(onChange).toHaveBeenLastCalledWith(['新式绑带'])
  })

  it('存量已选但后来被隐藏的选项仍显示为已选（可取消，不静默留在订单里）', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: { success: true, data: [group('绑带', ['布绑带', '纱绑带'], false)] },
    } as never)
    const onChange = vi.fn()
    render(<OrderExtraOptions value={['布绑带']} onChange={onChange} />)
    // 等目录落地（内置的加花边不再出现）
    await waitFor(() => expect(screen.queryByRole('button', { name: '加花边' })).toBeNull())
    const button = screen.getByRole('button', { name: '绑带' })
    expect(button).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button)
    expect(onChange).toHaveBeenCalledWith([])
  })
})
