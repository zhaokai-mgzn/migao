/**
 * ProductForm 组件测试
 * 覆盖：#646 移除 in_warehouse — 按钮数量、labelMap 无仓库中
 * #4371：加工项与商品解耦 —— 表单不再有「是否支持加工」与加工项配置编辑区
 * case_ids: PR-008, PR-017, PR-042, PR-043, PR-044, OR-046, UI-055, UI-197, UI-198, UI-199, UI-200, UI-207, UI-209
 * #6662：存草稿并离开不得谎报已存（校验失败 ⇒ 弹窗保持打开 + 错误逐条可见）
 */
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import ProductForm from '@/components/products/ProductForm'

// Mock 子组件以减少依赖
vi.mock('@/components/products/ImageUploader', () => ({
  default: (props: any) => {
    const React = require('react')
    return React.createElement('div', { 'data-testid': 'image-uploader' }, 'ImageUploader')
  },
}))
vi.mock('@/components/products/SkuMatrix', () => ({
  default: (props: any) => {
    const React = require('react')
    return React.createElement(
      'div',
      {
        'data-testid': 'sku-matrix',
        'data-door-widths': JSON.stringify(props.value?.doorWidths ?? []),
        'data-sku-count': String((props.value?.skus ?? []).length),
      },
      'SkuMatrix'
    )
  },
}))
vi.mock('@/components/products/ProductAttributes', () => ({
  default: (props: any) => {
    const React = require('react')
    return React.createElement(
      'div',
      {
        'data-testid': 'product-attributes',
        'data-unit': props.value?.unit ?? '',
      },
      'ProductAttributes'
    )
  },
}))
vi.mock('@/components/products/RichTextEditor', () => ({
  default: (props: any) => {
    const React = require('react')
    return React.createElement('div', { 'data-testid': 'rich-text-editor' }, 'RichTextEditor')
  },
}))

// Mock API 调用
vi.mock('@/lib/api', () => ({
  categoryApi: {
    getCategories: vi.fn().mockResolvedValue({ data: { data: [] } }),
  },
  processingItemApi: {
    getProcessingItems: vi.fn().mockResolvedValue({ data: { data: { items: [] } } }),
  },
  // 建品页的 AI 生图入口在打开面板时会取一次等待上限（issue #7731）
  aiProductImageApi: { generate: vi.fn(), estimate: vi.fn(() => Promise.resolve(0)) },
}))

describe('ProductForm (#1284 — 表单行对齐)', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined)

  it('issue #10659：商品表单改为 商品信息 / 图文介绍 两个板块，商品标题改名商品名称，去掉库存与发货方式', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)

    // 两个板块
    const info = screen.getByText('商品信息').closest('section') as HTMLElement
    const intro = screen.getByText('图文介绍').closest('section') as HTMLElement
    expect(info).toBeTruthy()
    expect(intro).toBeTruthy()
    expect(screen.queryByText('基础信息')).toBeNull()
    expect(screen.queryByText('销售信息')).toBeNull()
    expect(screen.queryByText('图文描述')).toBeNull()

    // 商品信息：分类 / 名称 / 属性 / 售卖方式 / SkuMatrix（mock）；
    // issue #10666：商品主图、卷长模块已从表单移除。
    for (const label of ['商品分类', '商品名称', '商品属性', '售卖方式']) {
      expect(within(info).getByText(label)).toBeTruthy()
    }
    expect(within(info).getByTestId('sku-matrix')).toBeTruthy()
    expect(within(info).getByTestId('pf-selling-methods')).toBeTruthy()
    expect(within(info).queryByTestId('pf-roll-length')).toBeNull()
    expect(screen.queryByText('商品标题')).toBeNull()
    for (const removed of ['商品主图', '1 卷 = 多少米（标称）', 'AI 生成商品图']) {
      expect(screen.queryByText(removed)).toBeNull()
    }
    expect(screen.queryByTestId('pf-roll-length')).toBeNull()
    expect(screen.queryByRole('button', { name: 'AI 生成商品图' })).toBeNull()

    // 图文介绍：商品描述 + 详情图
    expect(within(intro).getByText('商品描述')).toBeTruthy()
    expect(within(intro).getByText('详情图')).toBeTruthy()
    expect(within(intro).getByTestId('rich-text-editor')).toBeTruthy()
    expect(within(intro).getAllByTestId('image-uploader').length).toBeGreaterThanOrEqual(1)

    // 去掉库存与发货方式
    for (const removed of ['总库存', '拍下减库存', '退货回补库存', '发货方式']) {
      expect(screen.queryByText(removed)).toBeNull()
    }
  })

  it('issue #10767：商品描述下方不再显示 OSS 上传提示文案', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)
    expect(screen.queryByText(/支持插入图片与链接/)).toBeNull()
    expect(screen.queryByText(/插入的图片将上传到 OSS/)).toBeNull()
  })

  it('issue #10674：字段标签列左对齐；售卖方式说明句已移除', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)
    for (const label of ['商品分类', '商品名称', '商品属性', '售卖方式']) {
      const el = screen.getByText(label)
      expect(el.className).toContain('text-left')
      expect(el.className).not.toContain('text-right')
    }
    expect(screen.queryByText(/商品的基础属性（不是 SKU 组合项）/)).toBeNull()
    expect(screen.queryByText(/客户下单时可要求优先按整卷发货/)).toBeNull()
  })

  it('issue #10677：无必填星的标签预留星号位，文字与必填标签左对齐（不与 * 对齐）', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)
    const labelOf = (text: string) =>
      screen.getByText(text).closest('label') as HTMLElement
    const slotOf = (text: string) =>
      labelOf(text).querySelector('span') as HTMLElement

    for (const text of ['商品分类', '商品名称', '商品属性', '售卖方式', '商品描述', '详情图']) {
      const label = labelOf(text)
      expect(label.className).toContain('w-28')
      expect(label.className).toContain('text-left')
      // 必填 / 非必填共用同一固定宽度星号占位
      expect(slotOf(text).className).toContain('w-3')
    }
    expect(slotOf('商品分类').textContent).toBe('*')
    expect(slotOf('商品名称').textContent).toBe('*')
    expect(slotOf('商品属性').textContent).toBe('')
    expect(slotOf('商品描述').textContent).toBe('')
    expect(slotOf('详情图').textContent).toBe('')
  })

  it('issue #10772：新增商品默认选好两个规格尺寸 2.8米 / 3.2米（3.4米不再默认）', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)
    expect(screen.getByTestId('sku-matrix').getAttribute('data-door-widths')).toBe(
      '["2.8","3.2"]',
    )
  })

  it('issue #10677：编辑回填的规格尺寸覆盖默认两项', () => {
    render(
      <ProductForm
        onSubmit={mockOnSubmit}
        initialData={{ name: '存量商品', doorWidths: ['3.2'] } as never}
      />
    )
    expect(screen.getByTestId('sku-matrix').getAttribute('data-door-widths')).toBe('["3.2"]')
  })

  it('issue #10677：图片识别只带回颜色时，按默认规格尺寸补齐 SKU 行', async () => {
    render(
      <ProductForm
        onSubmit={mockOnSubmit}
        initialData={
          {
            name: '识别商品',
            colors: [{ id: '-1', colorName: '米白', remark: '', sortOrder: 0 }],
            skus: [],
          } as never
        }
      />
    )
    await waitFor(() =>
      expect(screen.getByTestId('sku-matrix').getAttribute('data-sku-count')).toBe('2'),
    )
  })

  it('提交时规格属性英文 key 转中文 key 落库（issue #3044）', async () => {
    // 表单内部用英文 key（weight/material/...），提交 payload 必须统一为中文 key
    // （克重/材质/...）与 ai-agent 建品风格一致，详情页天然中文展示。
    const submit = vi.fn().mockResolvedValue(undefined)
    render(
      <ProductForm
        onSubmit={submit}
        initialData={{
          name: '常青藤系列窗帘',
          specifications: {
            weight: '200-300g',
            material: '涤纶',
            function: '遮光',
            craft: '色织',
            style: '现代简约',
            pattern: '纯色',
          },
        } as any}
      />
    )

    // draft 状态仅校验名称；initialData 已提供名称
    const { fireEvent } = await import('@testing-library/react')
    fireEvent.click(screen.getByText('存草稿'))

    await new Promise((r) => setTimeout(r, 0))
    const payload = submit.mock.calls[0]?.[0]
    expect(payload.specifications).toEqual({
      克重: '200-300g',
      材质: '涤纶',
      功能: '遮光',
      工艺: '色织',
      风格: '现代简约',
      图案: '纯色',
    })
  })
})

describe('ProductForm (#646 — 移除 in_warehouse)', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined)

  it('底部操作栏只有 2 个按钮：存草稿 + 提交并上架', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)

    // 应该有「存草稿」按钮
    expect(screen.getByText('存草稿')).toBeTruthy()

    // 应该有「提交并上架」按钮
    expect(screen.getByText('提交并上架')).toBeTruthy()

    // 不应有「提交并放入仓库」按钮
    expect(screen.queryByText('提交并放入仓库')).toBeNull()
    expect(screen.queryByText('仓库中')).toBeNull()
  })

  it('编辑场景仍显示 2 按钮（不出现仓库按钮）', () => {
    render(
      <ProductForm
        initialData={{ name: '测试商品', status: 'draft' } as any}
        onSubmit={mockOnSubmit}
      />
    )

    expect(screen.getByText('存草稿')).toBeTruthy()
    expect(screen.getByText('提交并上架')).toBeTruthy()
    expect(screen.queryByText('提交并放入仓库')).toBeNull()
  })

  it('自定义 submitText 生效', () => {
    render(<ProductForm onSubmit={mockOnSubmit} submitText="保存并上架" />)

    expect(screen.getByText('保存并上架')).toBeTruthy()
  })

  it('页面标题显示"新增商品"（非编辑模式）', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)

    expect(screen.getByText('新增商品')).toBeTruthy()
  })

  it('编辑模式页面标题显示"编辑商品"', () => {
    render(
      <ProductForm
        initialData={{ name: '测试' } as any}
        onSubmit={mockOnSubmit}
      />
    )

    expect(screen.getByText('编辑商品')).toBeTruthy()
  })
})

describe('ProductForm (#1403 — 管理分类入口)', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined)

  it('「商品分类」选择框旁应存在「管理分类」按钮', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)

    // 分类选择器的 label 存在
    const categoryLabels = screen.getAllByText('商品分类')
    expect(categoryLabels.length).toBeGreaterThanOrEqual(1)

    // 「管理分类」按钮应存在于选择框旁
    expect(screen.getByText('管理分类')).toBeTruthy()
  })

  it('点击「管理分类」按钮应打开分类管理弹窗', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    const ue = userEvent.setup()
    render(<ProductForm onSubmit={mockOnSubmit} />)

    const btn = screen.getByText('管理分类')
    await ue.click(btn)

    // 弹窗标题「分类管理」应出现
    expect(screen.getByText('添加分类')).toBeTruthy()
  })
})

// ========== #2908: 校验失败提示可见性 ==========

describe('ProductForm (#2908 — 校验失败提示可见性)', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined)

  it('提交校验失败时顶部出现错误汇总横幅（必填数量 + 查看第一处问题）', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    const ue = userEvent.setup()
    // jsdom 未实现 scrollIntoView，validate() 滚动到首错会触发
    Element.prototype.scrollIntoView = vi.fn()

    render(<ProductForm onSubmit={mockOnSubmit} />)

    await ue.click(screen.getByText('提交并上架'))

    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('表单校验未通过')
    expect(alert.textContent).toMatch(/\d+ 处必填/)
    // 空表单必填项：名称/货号/分类/颜色/售卖方式 = 5 处（商品主图已移除；
    // 规格尺寸已按 issue #10772 默认选中 2.8 / 3.2、计价单位按 issue #10757 默认选中米 ⇒ 不再计入缺失）
    expect(alert.textContent).toContain('5 处必填')
    // 提供「查看第一处问题」按钮
    expect(screen.getByText('查看第一处问题')).toBeTruthy()
    // 校验失败不调提交
    expect(mockOnSubmit).not.toHaveBeenCalled()
  })

  it('修复一处错误后重新提交，汇总数量减少', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    const ue = userEvent.setup()
    Element.prototype.scrollIntoView = vi.fn()

    render(<ProductForm onSubmit={mockOnSubmit} />)

    await ue.click(screen.getByText('提交并上架'))
    expect(screen.getByRole('alert').textContent).toContain('5 处必填')

    // 填写商品名称后重提交 → 4 处
    await ue.type(screen.getByPlaceholderText('最多可输入50汉字（100字符）'), '测试商品')
    await ue.click(screen.getByText('提交并上架'))
    expect(screen.getByRole('alert').textContent).toContain('4 处必填')
  })

  it('issue #10757：新增商品默认计价单位选中「米」；编辑按商品原值回填（可修改）', () => {
    const { unmount } = render(<ProductForm onSubmit={mockOnSubmit} />)
    expect(screen.getByTestId('product-attributes').getAttribute('data-unit')).toBe('米')
    unmount()

    render(
      <ProductForm
        onSubmit={mockOnSubmit}
        initialData={{ name: '存量商品', unit: '卷' } as never}
      />
    )
    expect(screen.getByTestId('product-attributes').getAttribute('data-unit')).toBe('卷')
  })
})

// ========== 售卖方式 / 1 卷米数 = 商品基础属性（PR-042 / PR-043）==========
//
// 用户裁定：「商品的售卖方式整卷/散件**不能作为 SKU 的组合项**，只能作为基础属性」；
// 「商品需要增加 1 卷=多少米，作为**商品货号的基础参数**」。
// ⇒ 两个控件都在**基础属性**区（`基础信息` section），提交时走请求体**顶层**。
describe('售卖方式与卷长：商品基础属性（PR-042 / PR-043）', () => {
  const mockOnSubmit = vi.fn().mockResolvedValue(undefined)

  /** 一个除「售卖方式 / 卷长」外全部合法的编辑态表单（提交校验可通过） */
  const validInitialData = {
    name: '遮光窗帘',
    skuCode: 'CUR-001',
    unit: '米',
    categoryId: 'cat-1',
    images: ['https://example.com/a.jpg'],
    colors: [{ id: '1', colorName: '红色', sortOrder: 0 }],
    sellingMethods: [] as ('bulk_cut' | 'full_roll')[],
    doorWidths: ['2.8'],
    skus: [
      {
        id: '1',
        colorId: '1',
        colorName: '红色',
        doorWidth: '2.8',
        price: 100,
        stock: 10,
        status: 'active' as const,
      },
    ],
    status: 'draft' as const,
  }

  it('PR-042: 售卖方式在「商品信息」区（不在 SKU 矩阵里）；卷长模块已移除（issue #10666）', () => {
    render(<ProductForm onSubmit={mockOnSubmit} />)

    const baseSection = screen.getByText('商品信息').closest('section') as HTMLElement
    expect(baseSection).toBeTruthy()
    expect(within(baseSection).getByTestId('pf-selling-methods')).toBeTruthy()
    expect(within(baseSection).getByText('售卖方式')).toBeTruthy()
    // 商品主图 / 卷长模块已按用户要求移除（表单不再展示上传与卷长控件）
    expect(within(baseSection).queryByTestId('pf-roll-length')).toBeNull()
    expect(within(baseSection).queryByText('1 卷 = 多少米（标称）')).toBeNull()
    expect(within(baseSection).queryByTestId('images')).toBeNull()
    // 售卖方式是多选（散剪 / 整卷），沿用既有标签
    expect(within(baseSection).getByText('散剪')).toBeTruthy()
    expect(within(baseSection).getByText('整卷')).toBeTruthy()
    // SKU 矩阵（本测试里被 mock）**不**承载售卖方式
    expect(within(screen.getByTestId('sku-matrix')).queryByText('售卖方式')).toBeNull()
  })

  it('PR-043: 提交 ⇒ 顶层带 sellingMethods，且 skus[] 不带 sellingMethod，rollLengthM 为 null', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    Element.prototype.scrollIntoView = vi.fn()
    render(<ProductForm initialData={validInitialData} onSubmit={onSubmit} />)

    // 勾「整卷」（商品级基础属性，多选）
    fireEvent.click(screen.getByLabelText('整卷'))
    fireEvent.click(screen.getByText('提交并上架'))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const [payload] = onSubmit.mock.calls[0]
    // ① 顶层字段（不是塞进 skus[]）；卷长控件已移除，未配置即 null
    expect(payload.sellingMethods).toEqual(['full_roll'])
    expect(payload.rollLengthM).toBeNull()
    // ② skus[] 里**没有** sellingMethod（SKU 组合只有 颜色 × 门幅）
    expect(payload.skus).toHaveLength(1)
    expect('sellingMethod' in payload.skus[0]).toBe(false)
  })

  it('issue #10666：隐藏的商品主图 / 卷长字段在编辑提交时原样保留，不因移除模块而丢数据', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    Element.prototype.scrollIntoView = vi.fn()
    render(
      <ProductForm
        initialData={{
          ...validInitialData,
          images: ['https://example.com/existing-main.jpg'],
          rollLengthM: 60,
        } as never}
        onSubmit={onSubmit}
      />,
    )
    fireEvent.click(screen.getByLabelText('整卷'))
    fireEvent.click(screen.getByText('提交并上架'))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const [payload] = onSubmit.mock.calls[0]
    expect(payload.images).toEqual(['https://example.com/existing-main.jpg'])
    expect(payload.rollLengthM).toBe(60)
  })

  it('PR-043: 售卖方式一项都没勾 ⇒ 校验拦下（沿用原规则，只是位置变了）', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    Element.prototype.scrollIntoView = vi.fn()
    render(<ProductForm initialData={validInitialData} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('提交并上架'))

    expect(await screen.findByText('请至少添加 1 种售卖方式')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

// ========== 「存草稿并离开」不得谎报已存 / 不得静默关弹窗（issue #6662 判据 ②）==========
//
// 缺陷形态：`handleSaveDraftAndLeave` 的 `finally { setShowLeaveModal(false) }` —— `validate()`
// 失败时是**早退 return、不抛异常** ⇒ `catch` 永不触发、`finally` 无条件关弹窗。
// 而弹窗恰恰只在「表单本来就不完整」时才出现 ⇒ 最常见路径上 100% 命中：
// **弹窗关了、草稿没存、人也没离开**，商家以为存上了。
// 判据：校验失败 ⇒ 弹窗**保持打开** + 错误**可见**、明确「未保存」，且一个请求都不发。
// 红证（注入式）：把 `finally` 里的 `setShowLeaveModal(false)` 加回去 ⇒ 本组判据红。
describe('ProductForm — 存草稿并离开：校验失败不得谎报已存（issue #6662 判据 ②）', () => {
  // ⚠️ 必须清 spy：同文件前面的用例（PR-043）已经真实走通过一次「存草稿」⇒
  // `toast.success('已存为草稿')` 的调用记录会跨用例累积，`not.toHaveBeenCalledWith` 会假红。
  beforeEach(async () => {
    vi.clearAllMocks()
    const { toast } = await import('sonner')
    vi.mocked(toast.success).mockClear()
  })

  /**
   * 脏表单 + 浏览器后退 ⇒ 触发「确认离开」弹窗。
   * ⚠️ 两个坑（本会话实测）：
   * ① 必须**先让 effect 挂上 `popstate` 监听**（dirty 的 effect 在 commit 之后才跑）；
   * ② dispatch 必须包在 `act()` 里（React 19 下裸 dispatch 的状态更新会被丢弃/告警）。
   */
  async function triggerLeaveModal() {
    const { act } = await import('@testing-library/react')
    Element.prototype.scrollIntoView = vi.fn()
    await new Promise((r) => setTimeout(r, 0))
    history.replaceState(null, '', '/products/new')
    history.pushState({ __leave_block: true }, '', '/products/new')
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))
    })
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
  }

  it('#6662 校验失败时点「存草稿」⇒ 弹窗仍在、错误可见、且绝不谎报已存', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<ProductForm onSubmit={onSubmit} />)

    // ⚠️ 只需「脏」**不需**填标题：draft 的校验规则**只要求标题** —— 真填了标题反而校验通过、
    // 弹窗就该正常关闭（那是负控那条）。缺陷现场是**本来就不完整**的表单：
    // 填一个与校验无关的字段（售卖方式勾选）把表单改脏即可。
    fireEvent.click(screen.getByLabelText('散剪'))
    await triggerLeaveModal()

    fireEvent.click(within(screen.getByRole('dialog')).getByText('存草稿'))
    await new Promise((r) => setTimeout(r, 0))
    // ① 弹窗不关（缺陷形态：finally 无条件关 ⇒ 这里红）
    expect(screen.getByRole('dialog')).toBeTruthy()
    // ② 错误逐条可见（指向行动）
    expect(screen.getByTestId('leave-save-errors').textContent).toContain('请输入商品名称')
    // ③ 不谎报已存、不调提交
    const { toast } = await import('sonner')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalledWith('已存为草稿')
  })

  it('#6662 校验通过时点「存草稿」⇒ 照常提交（负控：不能为了不谎报而卡死正常路径）', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<ProductForm onSubmit={onSubmit} />)

    // 填标题（draft 的唯一必填项）+ 改脏 ⇒ 校验通过
    fireEvent.change(screen.getByPlaceholderText('最多可输入50汉字（100字符）'), {
      target: { value: '遮光窗帘' },
    })
    await triggerLeaveModal()
    fireEvent.click(within(screen.getByRole('dialog')).getByText('存草稿'))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][1]).toBe('draft')
  })
})
