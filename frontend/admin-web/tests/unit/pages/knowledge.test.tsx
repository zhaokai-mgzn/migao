// case_ids: UI-057, UI-058, UI-160
// 本包（issue #6703）只复用既有用例号，不新开用例（改 .github/cases/** 归别的包）。
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
// case_ids: API-015, UI-033, UI-034, UI-035, UI-039

// Mock API — LLM WIKI 知识卡片页（issue #3051）：数据源必须来自 knowledgeApi.getCards（非硬编码）
vi.mock('@/lib/api', () => ({
  knowledgeApi: {
    getCards: vi.fn().mockResolvedValue({
      data: {
        success: true,
        data: { items: [{ id: 'entry_1', title: '雪尼尔面料会起球吗', category: 'faq', sourceType: 'manual', status: 'published', version: 2, answer: '雪尼尔织物起球概率较低……', updatedAt: '2026-09-08T10:30:00' }], total: 1, page: 1, size: 20 },
      },
    }),
    searchCards: vi.fn().mockResolvedValue({ data: { success: true, data: [] } }),
    createCard: vi.fn().mockResolvedValue({ data: { success: true, data: { id: 'entry_new', status: 'draft' } } }),
    updateCard: vi.fn().mockResolvedValue({ data: { success: true, data: { id: 'entry_1', status: 'published' } } }),
    deleteCard: vi.fn().mockResolvedValue({ data: { success: true } }),
    publishCard: vi.fn().mockResolvedValue({ data: { success: true, data: { id: 'entry_1', status: 'published' } } }),
    archiveCard: vi.fn().mockResolvedValue({ data: { success: true, data: { id: 'entry_1', status: 'archived' } } }),
    getCandidates: vi.fn().mockResolvedValue({ data: { success: true, data: { items: [{ id: 'c1', sourceType: 'conversation', suggestedTitle: '窗帘多久洗一次', suggestedAnswer: '建议每 3-6 个月清洗一次。', confidence: 0.9, status: 'pending', createdAt: '2026-09-08T10:00:00' }], total: 1 } } }),
    getPendingCount: vi.fn().mockResolvedValue({ data: { success: true, data: { pending: 1 } } }),
    adoptCandidate: vi.fn().mockResolvedValue({ data: { success: true, data: { id: 'card-1', status: 'published' } } }),
    rejectCandidate: vi.fn().mockResolvedValue({ data: { success: true } }),
    getTemplates: vi.fn().mockResolvedValue({ data: { success: true, data: [{ templateId: 'curtain', industry: 'curtain', name: '布艺窗帘行业模板', version: 1, entryCount: 26 }] } }),
    applyTemplate: vi.fn().mockResolvedValue({ data: { success: true, data: { templateId: 'curtain', created: 32, skipped: 0 } } }),
    distillDocument: vi.fn().mockResolvedValue({ data: { success: true, data: { candidates: 2, created: 2, skipped: 0 } } }),
  },
}))

// Mock dayjs
vi.mock('dayjs', () => ({
  default: (date?: any) => ({
    format: () => date || '2026-09-08 10:30',
  }),
}))

// 登录态（issue #6392）：本页的**写入口**（新建知识卡片 / 文档提炼 / 行内编辑·发布·归档·删除）按
// `knowledge:manage` 显隐 ⇒ 本文件全是「写流程」用例，必须以**持码**身份跑，否则按钮根本不渲染、
// 用例测的就不是它声称的行为。`@/store/auth` 必须按 **zustand 选择器**返回（整份 state mock 会让
// `useAuthStore(s => s.user)` 恒 undefined ⇒ `has()` 恒 false），范式同 list-write-button-permission.test.tsx。
/**
 * 某张知识卡片所在行的 DOM（2026-11-09 用户裁定：行内动作全部平铺，不再有 ⋯ 菜单）。
 *
 * 真实 `ui/Table` 的行是 `<tr>`；本文件的 Table 桩用 `div[data-testid=row-*]` ⇒ 两种都认。
 */
function rowOf(title: string): HTMLElement {
  const row = screen.getByText(title).closest('tr, [data-testid^="row-"]')
  if (!row) throw new Error(`找不到「${title}」所在行`)
  return row as HTMLElement
}

const authMock = vi.hoisted(() => ({
  state: {
    user: { id: '1', username: 'tester', name: '测试账号', permissions: ['*'] as string[], roles: [] as string[] },
  },
}))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) =>
    typeof selector === 'function' ? selector(authMock.state) : authMock.state,
}))

// Mock sonner
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

// Mock UI components（Table 用 data 而非 dataSource）
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    // issue #7007：**先摊开真原语，再覆盖**（`...actual` 在前 ⇒ 显式 mock 仍然赢）。
    // 此前这里是**整模块** mock 且不合并真值，只列被替身的几个原语 ⇒ 页面一旦用上
    // **当时不存在的原语**（本轮加了 PageHeader / PageCard / SearchPanel）就报
    // `No "PageHeader" export is defined on the "@/components/ui" mock` ——
    // 报错离病灶很远（本轮 144 条红的根因，与页面改动对错无关）。
    // 摊开真值后，新增原语不必再逐个补 mock。口径与同目录
    // `production-remnants-paging.test.tsx` 既有写法同源。
    ...actual,
  Table: ({ dataSource, columns, loading, highlightRowKey }: any) => (
    <div data-testid="table">
      {loading && <div data-testid="table-loading">加载中...</div>}
      {dataSource?.map((record: any) => (
        <div key={record.id} data-testid={`row-${record.id}`} data-highlight={highlightRowKey === record.id ? 'true' : undefined}>
          {columns?.map((col: any) => (
            <span key={col.key} data-testid={`cell-${record.id}-${col.key}`}>
              {col.render ? col.render(record) : record[col.key]}
            </span>
          ))}
        </div>
      ))}
    </div>
  ),
  Pagination: () => <div data-testid="pagination">Pagination</div>,
  Modal: ({ open, title, children }: any) =>
    open ? (
      <div data-testid="modal" role="dialog">
        <h2>{title}</h2>
        {children}
      </div>
    ) : null,
  Button: ({ children, onClick, ...props }: any) => (
    <button onClick={onClick} {...props}>{children}</button>
  ),
  Badge: ({ children, color }: any) => (
    <span data-testid="badge" data-color={color}>{children}</span>
  ),
  SearchBar: ({ fields, onSearch, onReset }: any) => (
    <div data-testid="search-bar">
      {fields?.map((f: any) => (
        <input key={f.key} aria-label={f.placeholder} placeholder={f.placeholder} data-testid={`field-${f.key}`} />
      ))}
      <button onClick={() => onSearch({ keyword: '起球' })} data-testid="search-btn">搜索</button>
      <button onClick={onReset} data-testid="reset-btn">重置</button>
    </div>
  ),
  }
})

// Mock DateTimeCell
vi.mock('@/components/common/DateTimeCell', () => ({
  default: ({ value }: any) => <span data-testid="datetime">{value}</span>,
}))

vi.mock('@/lib/knowledge-gap-api', () => ({
  knowledgeGapApi: {
    list: vi.fn().mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 'g1', queryText: '雪尼尔会起球吗', category: 'faq', hitCount: 6, status: 'open' }],
      },
    }),
    ignore: vi.fn().mockResolvedValue({ data: { success: true } }),
  },
}))

import KnowledgePage from '@/app/(dashboard)/knowledge/page'

describe('KnowledgePage（LLM WIKI 知识卡片管理）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should render page title and description', async () => {
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '知识库' })).toBeInTheDocument()
    })
    expect(screen.getByText(/管理 AI 客服的知识卡片/)).toBeInTheDocument()
  })

  it('筛选条：三个下拉有最小宽度、行距 gap-3（issue #7217）', async () => {
    render(<KnowledgePage />);
    const row = await screen.findByTestId('knowledge-filter-row');
    expect(row.className).toContain('gap-3');
    const selects = row.querySelectorAll('select');
    expect(selects).toHaveLength(3);
    selects.forEach((s) => expect(s.className).toContain('min-w-[9rem]'));
  });

  it('should display entries from API in table (no hardcode)', async () => {
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    const api = (await import('@/lib/api')).knowledgeApi as any
    expect(api.getCards).toHaveBeenCalled()
  })

  it('should open create modal and save new entry as draft', async () => {
    const user = userEvent.setup()
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('新建知识卡片')).toBeInTheDocument()
    })

    await user.click(screen.getByText('新建知识卡片'))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    await user.type(screen.getByPlaceholderText('如：雪尼尔面料会起球吗'), '窗帘多久洗一次')
    await user.type(screen.getByPlaceholderText('AI 客服将基于此内容回答'), '建议每 3-6 个月清洗一次。')
    await user.click(screen.getByText('保存'))

    const api = (await import('@/lib/api')).knowledgeApi as any
    await waitFor(() => {
      expect(api.createCard).toHaveBeenCalledWith(expect.objectContaining({ title: '窗帘多久洗一次' }))
    })
  })


  it('知识缺口 → 一键补卡：预填问题、保存后移除缺口（issue #9526）', async () => {
    const user = userEvent.setup()
    render(<KnowledgePage />)

    await user.click(await screen.findByRole('button', { name: '知识缺口' }))
    await user.click(await screen.findByTestId('gap-create-card-g1'))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect((screen.getByPlaceholderText('如：雪尼尔面料会起球吗') as HTMLInputElement).value).toBe('雪尼尔会起球吗')

    await user.type(screen.getByPlaceholderText('AI 客服将基于此内容回答'), '建议每 3-6 个月清洗一次')
    await user.click((await screen.findAllByText('保存'))[0])

    const cardApi = (await import('@/lib/api')).knowledgeApi as any
    const gapApi = (await import('@/lib/knowledge-gap-api')).knowledgeGapApi as any
    await waitFor(() => {
      expect(cardApi.createCard).toHaveBeenCalledWith(
        expect.objectContaining({ title: '雪尼尔会起球吗', question: '雪尼尔会起球吗' }),
      )
    })
    await waitFor(() => expect(gapApi.ignore).toHaveBeenCalledWith('g1'))
  })

  it('补卡保存失败：缺口不得被移除（issue #9526）', async () => {
    const user = userEvent.setup()
    const cardApi = (await import('@/lib/api')).knowledgeApi as any
    const gapApi = (await import('@/lib/knowledge-gap-api')).knowledgeGapApi as any
    cardApi.createCard.mockRejectedValueOnce(new Error('save failed'))

    render(<KnowledgePage />)
    await user.click(await screen.findByRole('button', { name: '知识缺口' }))
    await user.click(await screen.findByTestId('gap-create-card-g1'))
    await user.type(screen.getByPlaceholderText('AI 客服将基于此内容回答'), '建议每 3-6 个月清洗一次')
    await user.click((await screen.findAllByText('保存'))[0])

    await waitFor(() => expect(cardApi.createCard).toHaveBeenCalled())
    expect(gapApi.ignore).not.toHaveBeenCalled()
  })

  it('should publish draft entry via publish button', async () => {
    const api = (await import('@/lib/api')).knowledgeApi as any
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'entry_2', title: '退换货政策', category: 'aftersale', sourceType: 'manual', status: 'draft', version: 1, answer: '……', updatedAt: '2026-09-08T09:00:00' }], total: 1, page: 1, size: 20 } },
    })
    const user = userEvent.setup()
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('退换货政策')).toBeInTheDocument()
    })
    // 2026-11-09 用户裁定：行动作平铺 ⇒ 直接点行内的「发布」
    await user.click(within(rowOf('退换货政策')).getByRole('button', { name: '发布' }))
    await waitFor(() => {
      expect(api.publishCard).toHaveBeenCalledWith('entry_2')
    })
  })

  it('should show pending candidates queue and adopt', async () => {
    const user = userEvent.setup()
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('待确认')).toBeInTheDocument()
    })
    await user.click(screen.getByText('待确认'))
    await waitFor(() => {
      expect(screen.getByText('窗帘多久洗一次')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(screen.getByText('待确认 (1)')).toBeInTheDocument()
    })
    await user.click(screen.getByText('采纳'))
    const api = (await import('@/lib/api')).knowledgeApi as any
    await waitFor(() => {
      expect(api.adoptCandidate).toHaveBeenCalledWith('c1')
    })
  })

  it('should list industry templates and apply', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('行业模板')).toBeInTheDocument()
    })
    await user.click(screen.getByText('行业模板'))
    await waitFor(() => {
      expect(screen.getByText('布艺窗帘行业模板')).toBeInTheDocument()
    })
    await user.click(screen.getByText('一键套用'))
    // 确认弹窗先行：未确认不得调用套用接口（#3080）
    await waitFor(() => {
      expect(screen.getByText('套用行业模板')).toBeInTheDocument()
    })
    expect(api.applyTemplate).not.toHaveBeenCalled()
    await user.click(screen.getByText('确定套用'))
    await waitFor(() => {
      expect(api.applyTemplate).toHaveBeenCalledWith('curtain')
    })
  })

  it('after applying template, should switch to cards tab, refresh list and allow editing the applied card (#3070)', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    render(<KnowledgePage />)
    // 等初始列表加载完成后再队列「套用后刷新」的返回
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'entry_t1', title: '窗帘尺寸测量标准', category: 'measure', sourceType: 'template', status: 'published', version: 1, answer: '…', updatedAt: '2026-09-09T10:00:00' }], total: 1, page: 1, size: 20 } },
    })
    await user.click(screen.getByText('行业模板'))
    await waitFor(() => {
      expect(screen.getByText('布艺窗帘行业模板')).toBeInTheDocument()
    })
    await user.click(screen.getByText('一键套用'))
    // 确认弹窗先行（#3080）
    await waitFor(() => {
      expect(screen.getByText('确定套用')).toBeInTheDocument()
    })
    await user.click(screen.getByText('确定套用'))
    await waitFor(() => {
      expect(api.applyTemplate).toHaveBeenCalledWith('curtain')
    })
    // 跳转「知识卡片」Tab + 刷新列表：套用出的卡片立即可见
    await waitFor(() => {
      expect(screen.getByText('窗帘尺寸测量标准')).toBeInTheDocument()
    })
    // 且可直接编辑（打开编辑弹窗并回填标题）
    await user.click(screen.getByText('编辑'))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText('编辑知识卡片')).toBeInTheDocument()
      expect(screen.getByDisplayValue('窗帘尺寸测量标准')).toBeInTheDocument()
    })
  })

  it('after adopting candidate, should switch to cards tab and show the published card (editable) (#3070)', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    render(<KnowledgePage />)
    // 等初始列表加载完成后再队列「采纳后刷新」的返回
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    // 采纳后刷新 getCards：返回已发布的采纳卡片
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'entry_adopted', title: '窗帘多久洗一次', category: 'faq', sourceType: 'conversation', status: 'published', version: 1, answer: '建议每 3-6 个月清洗一次。', updatedAt: '2026-09-09T10:00:00' }], total: 1, page: 1, size: 20 } },
    })
    await user.click(screen.getByText('待确认'))
    await waitFor(() => {
      expect(screen.getByText('窗帘多久洗一次')).toBeInTheDocument()
    })
    await user.click(screen.getByText('采纳'))
    await waitFor(() => {
      expect(api.adoptCandidate).toHaveBeenCalledWith('c1')
    })
    // 跳转「知识卡片」Tab：采纳结果立即可见且可编辑
    await waitFor(() => {
      expect(screen.getByText('窗帘多久洗一次')).toBeInTheDocument()
    })
    await user.click(screen.getByText('编辑'))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByDisplayValue('窗帘多久洗一次')).toBeInTheDocument()
    })
  })

  it('adopting candidate shows location toast and highlights the new card row (结果可见, #3080)', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    // 采纳后刷新 getCards：返回采纳接口返回的同一张卡（id=card-1，用于高亮锚定）
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'card-1', title: '窗帘多久洗一次', category: 'faq', sourceType: 'conversation', status: 'published', version: 1, answer: '建议每 3-6 个月清洗一次。', updatedAt: '2026-09-09T10:00:00' }], total: 1, page: 1, size: 20 } },
    })
    await user.click(screen.getByText('待确认'))
    await waitFor(() => {
      expect(screen.getByText('采纳')).toBeInTheDocument()
    })
    await user.click(screen.getByText('采纳'))
    // 去向 toast：文案包含跳转去向（做了什么 + 去哪了）
    const { toast } = await import('sonner')
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('跳转知识卡片列表'))
    })
    // 成果物可见：新卡渲染在「知识卡片」列表
    await waitFor(() => {
      expect(screen.getByTestId('row-card-1')).toBeInTheDocument()
    })
    // 新卡行高亮定位（怎么找回来）
    expect(screen.getByTestId('row-card-1')).toHaveAttribute('data-highlight', 'true')
  })

  it('applying template gates behind confirm dialog, then locates via 来源=模板 filter (#3080)', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    // 套用后刷新：仅返回来源=模板的卡
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'entry_t1', title: '窗帘尺寸测量标准', category: 'measure', sourceType: 'template', status: 'published', version: 1, answer: '…', updatedAt: '2026-09-09T10:00:00' }], total: 1, page: 1, size: 20 } },
    })
    await user.click(screen.getByText('行业模板'))
    await waitFor(() => {
      expect(screen.getByText('布艺窗帘行业模板')).toBeInTheDocument()
    })
    await user.click(screen.getByText('一键套用'))
    // 确认弹窗先行，未确认不得调接口
    await waitFor(() => {
      expect(screen.getByText('套用行业模板')).toBeInTheDocument()
    })
    expect(api.applyTemplate).not.toHaveBeenCalled()
    await user.click(screen.getByText('确定套用'))
    await waitFor(() => {
      expect(api.applyTemplate).toHaveBeenCalledWith('curtain')
    })
    // 去向 toast：指明跳转 + 来源筛选
    const { toast } = await import('sonner')
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('来源=模板'))
    })
    // 跳转后按来源=模板定位：getCards 带 sourceType=template
    await waitFor(() => {
      expect(api.getCards).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'template' }))
    })
    // 成果物可见：模板卡渲染在列表
    await waitFor(() => {
      expect(screen.getByText('窗帘尺寸测量标准')).toBeInTheDocument()
    })
  })

  it('source filter only lists active sources: 模板/会话提炼/文档提炼/人工, no 派生/配置 (#3083/#3085)', async () => {
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    const srcSelect = screen.getByLabelText('来源筛选') as HTMLSelectElement
    const options = Array.from(srcSelect.options).map((o) => o.textContent ?? '')
    // 商品派生（#3083）与加工项派生（#3085）能力均已移除，来源筛选只保留活跃来源
    expect(options).toEqual(['全部来源', '模板', '会话提炼', '文档提炼', '人工'])
    expect(options).not.toContain('加工项派生')
    expect(options).not.toContain('商品派生')
    expect(options).not.toContain('配置')
  })

  it('should republish archived card via 重新发布 button, result visible as published (#3108)', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    // 初始列表：一条已归档卡片
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'entry_archived', title: '过季窗帘知识', category: 'faq', sourceType: 'manual', status: 'archived', version: 3, answer: '……', updatedAt: '2026-09-08T09:00:00' }], total: 1, page: 1, size: 20 } },
    })
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('过季窗帘知识')).toBeInTheDocument()
    })
    // 已归档卡片：「重新发布」平铺在行内（归档非终点，#3108 语义不变）
    expect(within(rowOf('过季窗帘知识')).getByRole('button', { name: '编辑' })).toBeInTheDocument()
    expect(within(rowOf('过季窗帘知识')).getByRole('button', { name: '重新发布' })).toBeInTheDocument()
    // 重新发布后列表刷新：返回已发布状态 → 操作区出现「归档」（结果可见）
    api.getCards.mockResolvedValueOnce({
      data: { success: true, data: { items: [{ id: 'entry_archived', title: '过季窗帘知识', category: 'faq', sourceType: 'manual', status: 'published', version: 3, answer: '……', updatedAt: '2026-09-08T09:00:00' }], total: 1, page: 1, size: 20 } },
    })
    await user.click(within(rowOf('过季窗帘知识')).getByRole('button', { name: '重新发布' }))
    await waitFor(() => {
      expect(api.publishCard).toHaveBeenCalledWith('entry_archived')
    })
    // 重新发布后列表刷新：已发布 ⇒ 行内动作变成「归档」（结果可见，不是只看 toast）
    await waitFor(() => {
      expect(within(rowOf('过季窗帘知识')).getByRole('button', { name: '归档' })).toBeInTheDocument()
    })
    expect(within(rowOf('过季窗帘知识')).queryByRole('button', { name: '重新发布' })).toBeNull()
  })

  it('should open read-only detail via 查看 button (view without edit, #3108)', async () => {
    const user = userEvent.setup()
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    // 2026-11-09 用户裁定：行动作平铺 ⇒「查看」直接在行内
    await user.click(within(rowOf('雪尼尔面料会起球吗')).getByRole('button', { name: '查看' }))
    // 只读详情弹窗：完整内容可见（标题 + 标准回答全文）
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText('知识卡片详情')).toBeInTheDocument()
      expect(screen.getByText('雪尼尔织物起球概率较低……')).toBeInTheDocument()
    })
    // 只读视图：无「保存」操作（区别于编辑弹窗）
    expect(screen.queryByText('保存')).not.toBeInTheDocument()
  })

  it('2026-11-09 用户裁定：操作列按钮逐条平铺 —— 4 个动作同屏、没有「⋯」', async () => {
    render(<KnowledgePage />)
    await waitFor(() => {
      expect(screen.getByText('雪尼尔面料会起球吗')).toBeInTheDocument()
    })
    const row = rowOf('雪尼尔面料会起球吗')

    // 4 个动作直接同屏（改前收在 ⋯ 菜单里：编辑 + ⋯）
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual([
      '编辑',
      '查看',
      '归档',
      '删除',
    ])

    // 旧形态的机器读数归零：无触发器 / 菜单 / 菜单项
    expect(within(row).queryByRole('button', { name: '更多操作' })).toBeNull()
    expect(within(row).queryByRole('menu')).toBeNull()
    expect(within(row).queryByRole('menuitem')).toBeNull()
  })
})

/**
 * issue #8062：空态台账最后 9 条收口 —— `/knowledge` 的模板读面与候选真空。
 *
 * 判据要能单独变红：
 * ① 模板读失败 ⇒ **常驻**失败面（`knowledge-templates-load-error` + 重试），
 *    **不得**同时印「暂无可用模板」（那就是把「没读到」画成「平台没模板」）；
 * ② 候选**真的为空** ⇒ 空态说清「怎么才会有」（含「文档提炼」这个动作入口）。
 *
 * 红证（改回缺陷形态 ⇒ 当场红）：
 * ① 把 `loadTemplates` 的 `setTemplatesError(true)` 删掉（回到只 toast）⇒ 本判据第一段红；
 * ② 把候选空态改回裸 `<p>暂无待确认候选</p>`（去掉 `knowledge-candidates-empty` 与后半句）⇒ 第二段红。
 */
describe('KnowledgePage —— 空态与失败态分离（issue #8062）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('① 行业模板读失败 ⇒ 常驻失败面 + 重试真重发；绝不印「暂无可用模板」', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    api.getTemplates.mockRejectedValueOnce(new Error('boom'))

    render(<KnowledgePage />)
    await user.click(await screen.findByText('行业模板'))

    const failure = await screen.findByTestId('knowledge-templates-load-error')
    expect(failure.textContent).toMatch(/行业模板加载失败/)
    // 失败与空态**互斥**：失败时不得出现空态那一支
    expect(screen.queryByTestId('knowledge-templates-empty')).toBeNull()
    expect(screen.queryByText('暂无可用模板')).toBeNull()

    // 重试**真重发**（不是只把失败文案抹掉）：这一次读到空列表 ⇒ 变成「真为空」的空态
    api.getTemplates.mockResolvedValueOnce({ data: { success: true, data: [] } })
    await user.click(screen.getByTestId('knowledge-templates-load-error-retry'))

    expect(await screen.findByTestId('knowledge-templates-empty')).toBeInTheDocument()
    expect(api.getTemplates).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('knowledge-templates-load-error')).toBeNull()
  })

  it('② 待确认候选真的为空 ⇒ 空态说清「怎么才会有」（含「文档提炼」入口）', async () => {
    const user = userEvent.setup()
    const api = (await import('@/lib/api')).knowledgeApi as any
    api.getCandidates.mockResolvedValueOnce({ data: { success: true, data: { items: [], total: 0 } } })

    render(<KnowledgePage />)
    await user.click(await screen.findByText('待确认'))

    const empty = await screen.findByTestId('knowledge-candidates-empty')
    expect(empty.textContent).toMatch(/文档提炼/)
    // 空态与失败态互斥（失败面在 `!candidatesError` 那一支之外）
    expect(screen.queryByTestId('knowledge-candidates-load-error')).toBeNull()
  })
})
