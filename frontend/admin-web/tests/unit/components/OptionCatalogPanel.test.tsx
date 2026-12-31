// case_ids: UI-054, OR-087
/**
 * 生产设置 →「特殊选项」域面板（issue #10393）：
 * 列表（语义名合并）、对客价改价（空 = 未定价）、下单可选 / 专属水洗唛开关即时保存。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import OptionCatalogPanel from '@/components/settings/OptionCatalogPanel'
import { optionCatalogApi, type SpecialOptionGroup } from '@/lib/api-option-catalog'
import { clearOptionCatalogCache } from '@/lib/option-catalog'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: Record<string, unknown>) => (
    <a href={href as string} {...props}>
      {children as never}
    </a>
  ),
}))

vi.mock('@/lib/permission', () => ({
  usePermission: () => ({ has: () => true, permissions: [], isAdmin: false }),
}))

const GROUPS: SpecialOptionGroup[] = [
  {
    key: '余料带回',
    names: ['余料带回-布', '余料带回-纱'],
    customer_unit_price: 4,
    price_mixed: false,
    order_enabled: true,
    wash_label_print: true,
  },
  {
    key: '加花边',
    names: ['加花边'],
    customer_unit_price: null,
    price_mixed: false,
    order_enabled: true,
    wash_label_print: false,
  },
  {
    key: '多价项',
    names: ['多价项'],
    customer_unit_price: null,
    price_mixed: true,
    order_enabled: false,
    wash_label_print: false,
  },
]

function mockList(groups: SpecialOptionGroup[] = GROUPS) {
  vi.mocked(optionCatalogApi.list).mockResolvedValue({
    data: { success: true, data: groups },
  } as never)
}

describe('特殊选项配置面板（issue #10393）', () => {
  beforeEach(() => {
    clearOptionCatalogCache()
    vi.mocked(optionCatalogApi.list).mockReset()
    vi.mocked(optionCatalogApi.update).mockReset()
    vi.mocked(optionCatalogApi.create).mockReset()
    vi.mocked(optionCatalogApi.remove).mockReset()
    mockList()
  })

  it('列出语义名 / 对客价 / 两个开关（说明文案已移除，issue #10805）', async () => {
    render(<OptionCatalogPanel />)
    const row = await screen.findByTestId('option-catalog-row-余料带回')
    expect(row).toHaveTextContent('余料带回')
    expect(screen.getByTestId('option-catalog-price-余料带回')).toHaveTextContent('¥4.00')
    expect(screen.getByTestId('option-catalog-price-加花边')).toHaveTextContent('未定价')
    expect(screen.getByTestId('option-catalog-price-多价项')).toHaveTextContent('多个价格')
    // 开关按钮 + 当前状态文案（列标题不是布尔定义，不能只留裸开关）
    const orderToggle = screen.getByTestId('option-catalog-order-toggle-余料带回')
    expect(orderToggle).toHaveAttribute('role', 'switch')
    expect(orderToggle).toHaveAttribute('aria-checked', 'true')
    expect(orderToggle).toHaveTextContent('可选')
    expect(screen.getByTestId('option-catalog-order-toggle-多价项')).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(screen.getByTestId('option-catalog-order-toggle-多价项')).toHaveTextContent('已隐藏')
    const washToggle = screen.getByTestId('option-catalog-wash-label-toggle-余料带回')
    expect(washToggle).toHaveAttribute('role', 'switch')
    expect(washToggle).toHaveAttribute('aria-checked', 'true')
    expect(washToggle).toHaveTextContent('打印')
    expect(screen.getByTestId('option-catalog-wash-label-toggle-加花边')).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(screen.getByTestId('option-catalog-wash-label-toggle-加花边')).toHaveTextContent('不打印')
    // issue #10805：页面说明文案全部移除（含说明里的「工序单价」链接）
    expect(screen.queryAllByText(/每套额外打印一张专属水洗唛/)).toHaveLength(0)
    expect(screen.queryAllByText(/布帘 \/ 纱帘自动跟随/)).toHaveLength(0)
    expect(screen.queryAllByText(/按开数自动带加工费/)).toHaveLength(0)
    expect(screen.queryAllByText(/客户下单时能加选的选项/)).toHaveLength(0)
    expect(screen.queryByRole('link', { name: '工序单价' })).toBeNull()
  })

  it('切换「下单可选」即时 PUT 整组并就地更新状态', async () => {
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...GROUPS[0], order_enabled: false } },
    } as never)
    render(<OptionCatalogPanel />)
    const toggle = await screen.findByTestId('option-catalog-order-toggle-余料带回')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('余料带回', { order_enabled: false }),
    )
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
  })

  it('切换「专属水洗唛」即时 PUT 对应字段', async () => {
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...GROUPS[1], wash_label_print: true } },
    } as never)
    render(<OptionCatalogPanel />)
    const toggle = await screen.findByTestId('option-catalog-wash-label-toggle-加花边')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('加花边', { wash_label_print: true }),
    )
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
  })

  it('改价：空 = 未定价（null）；非法格式本地拦下不发请求', async () => {
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...GROUPS[1], customer_unit_price: 6.5 } },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-price-edit-加花边'))
    const input = screen.getByTestId('option-catalog-price-input-加花边')
    fireEvent.change(input, { target: { value: '6.555' } })
    fireEvent.click(screen.getByTestId('option-catalog-price-save-加花边'))
    expect(screen.getByTestId('option-catalog-price-reason-加花边')).toHaveTextContent('最多两位小数')
    expect(optionCatalogApi.update).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '6.5' } })
    fireEvent.click(screen.getByTestId('option-catalog-price-save-加花边'))
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('加花边', { customer_unit_price: 6.5 }),
    )

    fireEvent.click(screen.getByTestId('option-catalog-price-edit-加花边'))
    fireEvent.change(screen.getByTestId('option-catalog-price-input-加花边'), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByTestId('option-catalog-price-save-加花边'))
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('加花边', { customer_unit_price: null }),
    )
  })

  it('已定价 / 多价行可一键「设为未定价」（PUT null）；未定价行不显示该动作', async () => {
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...GROUPS[0], customer_unit_price: null } },
    } as never)
    render(<OptionCatalogPanel />)
    expect(await screen.findByTestId('option-catalog-price-unset-多价项')).toBeInTheDocument()
    expect(screen.queryByTestId('option-catalog-price-unset-加花边')).toBeNull()
    fireEvent.click(screen.getByTestId('option-catalog-price-unset-余料带回'))
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('余料带回', { customer_unit_price: null }),
    )
    await waitFor(() =>
      expect(screen.getByTestId('option-catalog-price-余料带回')).toHaveTextContent('未定价'),
    )
    expect(screen.queryByTestId('option-catalog-price-unset-余料带回')).toBeNull()
  })

  it('读面失败显示错误与重试（不把读不到说成没有配置）', async () => {
    vi.mocked(optionCatalogApi.list).mockRejectedValueOnce(new Error('boom'))
    render(<OptionCatalogPanel />)
    expect(await screen.findByTestId('option-catalog-error')).toHaveTextContent('读取失败')
    // 重试后恢复
    mockList()
    fireEvent.click(screen.getByTestId('option-catalog-retry'))
    expect(await screen.findByTestId('option-catalog-row-余料带回')).toBeInTheDocument()
  })

  it('新增：空名 / 非法价本地拦下；填名称与单价后 POST 并追加到列表', async () => {
    vi.mocked(optionCatalogApi.create).mockResolvedValue({
      data: {
        success: true,
        data: {
          key: '免熨',
          names: ['免熨'],
          customer_unit_price: 6.5,
          price_mixed: false,
          order_enabled: true,
          wash_label_print: false,
        },
      },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-new'))
    fireEvent.click(screen.getByTestId('option-catalog-create-submit'))
    expect(screen.getByTestId('option-catalog-create-reason')).toHaveTextContent('选项名称')
    expect(optionCatalogApi.create).not.toHaveBeenCalled()

    fireEvent.change(screen.getByTestId('option-catalog-create-name'), { target: { value: '免熨' } })
    fireEvent.change(screen.getByTestId('option-catalog-create-price'), { target: { value: '6.555' } })
    fireEvent.click(screen.getByTestId('option-catalog-create-submit'))
    expect(screen.getByTestId('option-catalog-create-reason')).toHaveTextContent('最多两位小数')
    expect(optionCatalogApi.create).not.toHaveBeenCalled()

    fireEvent.change(screen.getByTestId('option-catalog-create-price'), { target: { value: '6.5' } })
    fireEvent.click(screen.getByTestId('option-catalog-create-submit'))
    await waitFor(() =>
      expect(optionCatalogApi.create).toHaveBeenCalledWith({ name: '免熨', customer_unit_price: 6.5 }),
    )
    expect(await screen.findByTestId('option-catalog-row-免熨')).toBeInTheDocument()
    expect(screen.getByTestId('option-catalog-price-免熨')).toHaveTextContent('¥6.50')
    expect(optionCatalogApi.list).toHaveBeenCalledTimes(1)
  })

  it('新增：单价留空提交 null（未定价，不是 0 元）', async () => {
    vi.mocked(optionCatalogApi.create).mockResolvedValue({
      data: {
        success: true,
        data: {
          key: '免熨',
          names: ['免熨'],
          customer_unit_price: null,
          price_mixed: false,
          order_enabled: true,
          wash_label_print: false,
        },
      },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-new'))
    fireEvent.change(screen.getByTestId('option-catalog-create-name'), { target: { value: '免熨' } })
    fireEvent.click(screen.getByTestId('option-catalog-create-submit'))
    await waitFor(() =>
      expect(optionCatalogApi.create).toHaveBeenCalledWith({ name: '免熨', customer_unit_price: null }),
    )
    expect(await screen.findByTestId('option-catalog-price-免熨')).toHaveTextContent('未定价')
  })

  it('额外算料弹窗：读取通用规则并只 PUT calc_rule 新值（V281）', async () => {
    const autoGroup: SpecialOptionGroup = {
      key: '新式绑带',
      names: ['新式绑带'],
      customer_unit_price: 10,
      price_mixed: false,
      order_enabled: true,
      wash_label_print: true,
      exclusive_group: '绑带',
      auto_fee_enabled: true,
      auto_fee_unit_price: 10,
      auto_fee_count_mode: 'per_open',
      auto_material_per_piece: 0.2,
      auto_material_min_height: 2.4,
      calc_rule: {
        type: 'extra_material',
        params: {
          condition: { field: 'height', op: '>=', value: 2.4 },
          basis: 'open_count',
          meters_per_unit: 0.2,
        },
      },
      fee_rule: {
        mode: 'manual_row',
        enabled: true,
        count_basis: 'open_count',
        unit: '套',
        price: 10,
      },
    }
    mockList([autoGroup])
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...autoGroup } },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-auto-新式绑带'))
    expect(screen.getByTestId('addon-calc-enabled')).toBeChecked()
    expect(screen.getByTestId('addon-threshold')).toHaveValue('2.4')
    expect(screen.getByTestId('addon-meters')).toHaveValue('0.2')
    fireEvent.change(screen.getByTestId('addon-meters'), { target: { value: '0.25' } })
    fireEvent.click(screen.getByTestId('option-catalog-auto-save'))
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('新式绑带', {
        calc_rule: {
          type: 'extra_material',
          params: {
            condition: { field: 'height', op: '>=', value: 2.4 },
            basis: 'open_count',
            meters_per_unit: 0.25,
          },
        },
      }),
    )
  })

  it('非绑带选项旧 auto_material_* 不当作算料规则；勾选后按通用额外算料保存（V281）', async () => {
    const logoGroup: SpecialOptionGroup = {
      key: '加logo条',
      names: ['加logo条'],
      customer_unit_price: 5,
      price_mixed: false,
      order_enabled: true,
      wash_label_print: false,
      auto_fee_enabled: false,
      auto_fee_unit_price: null,
      auto_fee_count_mode: 'per_set',
      auto_material_per_piece: 0.2,
      auto_material_min_height: 2.4,
    }
    mockList([logoGroup])
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...logoGroup } },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-auto-加logo条'))
    expect(screen.getByTestId('addon-calc-enabled')).not.toBeChecked()
    expect(screen.queryByTestId('addon-threshold')).toBeNull()
    fireEvent.click(screen.getByTestId('addon-calc-enabled'))
    fireEvent.change(screen.getByTestId('addon-threshold'), { target: { value: '2.6' } })
    fireEvent.change(screen.getByTestId('addon-meters'), { target: { value: '0.1' } })
    fireEvent.click(screen.getByTestId('option-catalog-auto-save'))
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('加logo条', {
        calc_rule: {
          type: 'extra_material',
          params: {
            condition: { field: 'height', op: '>=', value: 2.6 },
            basis: 'open_count',
            meters_per_unit: 0.1,
          },
        },
      }),
    )
  })

  it('删除：确认框确认后 DELETE 并从列表移除；取消不删', async () => {
    vi.mocked(optionCatalogApi.remove).mockResolvedValue({
      data: { success: true, data: { key: '加花边', deleted: true } },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-delete-加花边'))
    expect(screen.getByTestId('option-catalog-delete-modal')).toHaveTextContent('加花边')
    fireEvent.click(screen.getByTestId('option-catalog-delete-cancel'))
    expect(screen.queryByTestId('option-catalog-delete-modal')).toBeNull()
    expect(optionCatalogApi.remove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('option-catalog-delete-加花边'))
    fireEvent.click(screen.getByTestId('option-catalog-delete-confirm'))
    await waitFor(() => expect(optionCatalogApi.remove).toHaveBeenCalledWith('加花边'))
    await waitFor(() => expect(screen.queryByTestId('option-catalog-row-加花边')).toBeNull())
  })

  it('#10871 单位：列表价格带单位（¥4.00/米）；改价时可切单位一并 PUT', async () => {
    mockList([
      {
        ...GROUPS[0],
        unit: '米',
      },
      GROUPS[1],
      GROUPS[2],
    ])
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: { ...GROUPS[0], unit: '开' } },
    } as never)
    render(<OptionCatalogPanel />)
    expect(await screen.findByTestId('option-catalog-price-余料带回')).toHaveTextContent('¥4.00/米')

    fireEvent.click(screen.getByTestId('option-catalog-price-edit-余料带回'))
    fireEvent.change(screen.getByTestId('option-catalog-price-unit-余料带回'), {
      target: { value: '开' },
    })
    fireEvent.click(screen.getByTestId('option-catalog-price-save-余料带回'))
    await waitFor(() =>
      expect(optionCatalogApi.update).toHaveBeenCalledWith('余料带回', {
        customer_unit_price: 4,
        unit: '开',
      }),
    )
  })

  it('#10871 新增：可选用计价单位（默认套不带键；选开则随 POST 提交）', async () => {
    vi.mocked(optionCatalogApi.create).mockResolvedValue({
      data: {
        success: true,
        data: {
          key: '免熨',
          names: ['免熨'],
          customer_unit_price: 6.5,
          unit: '开',
          price_mixed: false,
          order_enabled: true,
          wash_label_print: false,
        },
      },
    } as never)
    render(<OptionCatalogPanel />)
    fireEvent.click(await screen.findByTestId('option-catalog-new'))
    expect(screen.getByTestId('option-catalog-create-unit')).toHaveValue('套')
    fireEvent.change(screen.getByTestId('option-catalog-create-name'), { target: { value: '免熨' } })
    fireEvent.change(screen.getByTestId('option-catalog-create-price'), { target: { value: '6.5' } })
    fireEvent.change(screen.getByTestId('option-catalog-create-unit'), { target: { value: '开' } })
    fireEvent.click(screen.getByTestId('option-catalog-create-submit'))
    await waitFor(() =>
      expect(optionCatalogApi.create).toHaveBeenCalledWith({
        name: '免熨',
        customer_unit_price: 6.5,
        unit: '开',
      }),
    )
  })

  it('工具栏按钮走共享 Button：刷新 secondary 在左、新增 primary 在最右（issue #10876）', async () => {
    render(<OptionCatalogPanel />)
    const refresh = await screen.findByTestId('option-catalog-refresh')
    const create = screen.getByTestId('option-catalog-new')

    // 同一动作层级同一形态：都来自共享 Button（sm = h-8 / text-sm / rounded-lg）
    for (const el of [refresh, create]) {
      expect(el.className).toContain('rounded-lg')
      expect(el.className).toContain('h-8')
      expect(el.className).toContain('text-sm')
    }
    expect(create.className).toContain('bg-primary-600')
    expect(create.className).toContain('text-white')
    expect(refresh.className).toContain('bg-white')
    expect(refresh.className).toContain('border-neutral-300')

    // 次操作在左、主操作在最右
    expect(
      refresh.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    // 图标走 icon slot（图标在文字前、带统一间距）
    expect(create.querySelector('[data-testid^="icon-"]')?.getAttribute('data-testid')).toBe('icon-plus')
    expect(refresh.querySelector('[data-testid^="icon-"]')?.getAttribute('data-testid')).toBe('icon-refresh-cw')
  })

  it('整体版式对齐「加工项」页签：卡片 + 头部条数 + 列表表头（issue #10876）', async () => {
    render(<OptionCatalogPanel />)
    await screen.findByTestId('option-catalog-table')
    expect(screen.getByTestId('option-catalog-panel').className).toContain('rounded-lg')
    expect(screen.getByTestId('option-catalog-panel').className).toContain('border-neutral-200')
    expect(screen.getByTestId('option-catalog-panel').className).toContain('bg-white')
    expect(screen.getByTestId('option-catalog-total')).toHaveTextContent('3 项')
    const head = screen.getByTestId('option-catalog-table').querySelector('thead tr')
    expect(head?.className).toContain('bg-neutral-50/60')
    expect(head?.querySelector('th')?.className).toContain('text-sm')
    expect(head?.querySelector('th')?.className).toContain('font-semibold')
  })

  it('行内控件：两个开关为开关式按钮，配置 / 改价 / 删除仍为文字链（issue #10960 / #10970）', async () => {
    render(<OptionCatalogPanel />)
    const orderToggle = await screen.findByTestId('option-catalog-order-toggle-余料带回')
    const washToggle = screen.getByTestId('option-catalog-wash-label-toggle-余料带回')
    const priceEdit = screen.getByTestId('option-catalog-price-edit-余料带回')
    const autoConfig = screen.getByTestId('option-catalog-auto-余料带回')
    const del = screen.getByTestId('option-catalog-delete-余料带回')
    // issue #10970：开关用与员工列表「状态」列同款的胶囊滑块按钮，旁挂当前状态文案
    for (const el of [orderToggle, washToggle]) {
      expect(el).toHaveAttribute('role', 'switch')
      expect(el.className).toContain('inline-flex')
      expect(el.querySelector('span[aria-hidden="true"]')?.getAttribute('aria-hidden')).toBe('true')
    }
    // 配置 / 改价 / 删除仍与「加工项」行内动作同一形态：text-sm 文字链 + hover 下划线
    for (const el of [priceEdit, autoConfig, del]) {
      expect(el.className).toContain('text-sm')
      expect(el.className).toContain('hover:underline')
      expect(el.className).not.toContain('rounded-full')
      expect(el.className).not.toContain('border')
      expect(el.className).not.toContain('text-xs')
    }
    // 开关状态旁挂文案（列标题不是布尔定义，不能只留裸开关）
    const row = screen.getByTestId('option-catalog-row-余料带回')
    expect(row).toHaveTextContent('可选')
    expect(row).toHaveTextContent('打印')
  })
})
