'use client'
import { LIST_PAGE_SIZE } from '@/lib/list-page'

import { useEffect, useState, useCallback } from 'react'
import { Plus, Pencil, Trash2, Send, Archive, Eye, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { knowledgeApi } from '@/lib/api'
import { knowledgeGapApi } from '@/lib/knowledge-gap-api'
import type { KnowledgeGap } from '@/lib/knowledge-gap-api'
import { extractApiErrorMessage } from '@/lib/api-error'
import { Table, Pagination, Modal, Button, Badge, SearchBar, PageHeader, ListToolbar, SELECT_CONTROL, RowActionLink, EmptyState } from '@/components/ui'
import type { TableColumn } from '@/components/ui'
import type { KnowledgeCard, KnowledgeCardStatus, KnowledgeCandidate, KnowledgeTemplateInfo } from '@/types'
import DateTimeCell from '@/components/common/DateTimeCell'
import ListLoadError from '@/components/common/ListLoadError'
import { cn } from '@/lib/utils'
import { usePermission } from '@/lib/permission'
import PlaybookPanel from './PlaybookPanel'
import KnowledgeGapPanel from './KnowledgeGapPanel'

// 知识卡片状态 → 徽标（三端一致契约：draft/pending_review/published/archived）
const STATUS_META: Record<KnowledgeCardStatus, { label: string; variant: 'default' | 'warning' | 'success' | 'error' }> = {
  draft: { label: '草稿', variant: 'default' },
  pending_review: { label: '待审核', variant: 'warning' },
  published: { label: '已发布', variant: 'success' },
  archived: { label: '已归档', variant: 'error' },
}

// 知识卡片来源 → 徽标（template/conversation/document/manual）
// 来源定义遵循「一眼看懂」原则：商品派生（#3083）/加工项派生（#3085）能力已移除
// 且存量数据已清理（#3087），product/config 不再出现在类型与渲染中；
// 计价/价格问题走 processing_item_query/product_detail 工具实时查询。
const SOURCE_META: Record<string, { label: string; variant: 'default' | 'info' | 'warning' | 'success' }> = {
  template: { label: '模板', variant: 'info' },
  conversation: { label: '会话提炼', variant: 'warning' },
  document: { label: '文档提炼', variant: 'info' },
  manual: { label: '人工', variant: 'success' },
}

// 来源筛选选项 = 活跃来源（派生能力已移除且数据已清理，#3087）
const SOURCE_FILTER_OPTIONS = Object.entries(SOURCE_META)

const CATEGORY_OPTIONS = [
  { value: 'faq', label: 'FAQ' },
  { value: 'product', label: '商品' },
  { value: 'measure', label: '测量' },
  { value: 'aftersale', label: '售后' },
  { value: 'config', label: '店铺配置' },
]

export default function KnowledgePage() {
  // issue #6392（2026-10-06 岗位×页面验收发现）：本页**写面**一律要 `knowledge:manage`，
  // 而页面守卫取的是**读**码 `knowledge:view`（`(dashboard)/layout.tsx` 的 ROUTE_PERMISSION_MAP）
  // ⇒ 无写码的岗位（客服/运营）从前**看得见**「新建知识卡片」（点了填完表单、提交才 403 = 白点一下）。
  // 范式同 `(dashboard)/orders/page.tsx`（#5983）：`canWrite = hasPermission('<域>:manage')`。
  const { has: hasPermission } = usePermission()
  const canWrite = hasPermission('knowledge:manage')

  const [entries, setEntries] = useState<KnowledgeCard[]>([])
  const [loading, setLoading] = useState(false)
  const [total, setTotal] = useState(0)
  /** 卡片列表读面失败标记（issue #6703）：读失败时计数行不得照旧印 0 */
  const [entriesError, setEntriesError] = useState(false)
  /** 待确认队列读面失败标记（issue #6703）：读失败时不得说「暂无待确认候选」 */
  const [candidatesError, setCandidatesError] = useState(false)
  /**
   * 行业模板读面失败标记（issue #8062）：
   * 修前 `loadTemplates` 的 catch 只 `toast.error`（≈4s 后消失），`templates` 留在 `[]`
   * ⇒ 页签里照旧印「暂无可用模板」= 把「没读到」画成「平台没有模板」。
   */
  const [templatesError, setTemplatesError] = useState(false)
  const [current, setCurrent] = useState(1)
  const pageSize = LIST_PAGE_SIZE
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')
  // 写操作（采纳/套用）后强制刷新列表的触发器：state 无变化时 effect 不会重跑，
  // 用 tick 确保「筛选重置 + 重新拉取」只走一次请求路径（#3080 防双请求/闭包旧值）
  const [refreshTick, setRefreshTick] = useState(0)

  // 编辑模态框
  const [editorOpen, setEditorOpen] = useState(false)
  // 从「知识缺口」一键补卡：记住来源缺口 id，创建成功后移除该缺口（issue #9526）
  const [gapSourceId, setGapSourceId] = useState<number | string | null>(null)
  const [gapsRefreshKey, setGapsRefreshKey] = useState(0)
  const [editing, setEditing] = useState<KnowledgeCard | null>(null)
  const [form, setForm] = useState({ title: '', category: 'faq', question: '', answer: '', keywords: '' })
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<KnowledgeCard | null>(null)
  // 只读查看（#3108）：与「编辑」分离，看内容不动数据
  const [viewTarget, setViewTarget] = useState<KnowledgeCard | null>(null)

  // ===== 待确认队列 / 行业模板 / 提炼（LLM WIKI P3/P5/P6）=====
  const [activeTab, setActiveTab] = useState<'cards' | 'candidates' | 'templates' | 'playbooks' | 'gaps'>('cards')
  // issue #9784：支持 `/knowledge?tab=playbooks` 直达「口径」—— 设置页「AI 客服」域的
  // 「口径学习读数」入口指向这里（读数面板 = PlaybookPanel 的 stats 条）。
  // 不用 `useSearchParams`（静态预渲染要求 Suspense 包裹，代价大）⇒ 客户端首帧读一次 URL 即可。
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab')
    if (tab === 'playbooks') setActiveTab('playbooks')
  }, [])
  const [candidates, setCandidates] = useState<KnowledgeCandidate[]>([])
  const [candidatesTotal, setCandidatesTotal] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [templates, setTemplates] = useState<KnowledgeTemplateInfo[]>([])
  const [distilling, setDistilling] = useState(false)
  const [docModalOpen, setDocModalOpen] = useState(false)
  const [docForm, setDocForm] = useState({ title: '', content: '' })
  const [applying, setApplying] = useState('')
  // 采纳后新卡高亮定位（#3080）：adopt 接口返回新卡 id，落地「知识卡片」列表后短暂高亮该行
  const [highlightCardId, setHighlightCardId] = useState<string | null>(null)
  // 一键套用前置确认弹窗（批量创建并直接发布，防误触，#3080）
  const [confirmTemplate, setConfirmTemplate] = useState<KnowledgeTemplateInfo | null>(null)

  // 高亮 4s 后自动消退
  useEffect(() => {
    if (!highlightCardId) return
    const t = setTimeout(() => setHighlightCardId(null), 4000)
    return () => clearTimeout(t)
  }, [highlightCardId])

  const loadEntries = useCallback(async () => {
    setLoading(true)
    try {
      const res = await knowledgeApi.getCards({
        page: current,
        size: pageSize,
        keyword: keyword || undefined,
        category: category || undefined,
        status: statusFilter || undefined,
        sourceType: sourceFilter || undefined,
      })
      setEntries(res.data?.data?.items ?? [])
      setTotal(res.data?.data?.total ?? 0)
      setEntriesError(false)
    } catch {
      setEntriesError(true)
      toast.error('加载知识卡片失败')
    } finally {
      setLoading(false)
    }
  }, [current, pageSize, keyword, category, statusFilter, sourceFilter])

  useEffect(() => {
    loadEntries()
  }, [loadEntries, refreshTick])

  const openCreate = () => {
    setEditing(null)
    setGapSourceId(null)
    setForm({ title: '', category: 'faq', question: '', answer: '', keywords: '' })
    setFormErrors({})
    setEditorOpen(true)
  }

  const openEdit = (entry: KnowledgeCard) => {
    setEditing(entry)
    setGapSourceId(null)
    setForm({
      title: entry.title,
      category: entry.category ?? 'faq',
      question: entry.question ?? '',
      answer: entry.answer,
      keywords: entry.keywords ?? '',
    })
    setFormErrors({})
    setEditorOpen(true)
  }

  /** 缺口 → 知识卡：预填问题原文，答案留给商家（issue #9526）。 */
  const openCardFromGap = (gap: KnowledgeGap) => {
    setEditing(null)
    setGapSourceId(gap.id)
    setForm({
      title: gap.queryText,
      category: gap.category || 'faq',
      question: gap.queryText,
      answer: '',
      keywords: '',
    })
    setFormErrors({})
    setEditorOpen(true)
  }

  const saveEntry = async () => {
    const errors: Record<string, string> = {}
    if (!form.title.trim()) errors.title = '标题不能为空'
    if (!form.answer.trim()) errors.answer = '标准回答不能为空'
    setFormErrors(errors)
    if (Object.keys(errors).length > 0) return

    setSaving(true)
    try {
      const payload = {
        title: form.title.trim(),
        category: form.category,
        question: form.question.trim() || undefined,
        answer: form.answer,
        keywords: form.keywords.trim() || undefined,
      }
      if (editing) {
        await knowledgeApi.updateCard(editing.id, payload)
        toast.success('知识卡片已更新')
      } else {
        await knowledgeApi.createCard(payload)
        if (gapSourceId != null) {
          // 缺口 → 卡：创建成功即移除该缺口（不删除，留行可追溯）；失败不回滚卡片，只提示手动忽略
          try {
            await knowledgeGapApi.ignore(gapSourceId)
            toast.success('知识卡片已创建（草稿），该知识缺口已移除')
          } catch {
            toast.error('知识卡片已创建（草稿），但缺口移除失败 —— 可在清单里手动忽略')
          }
          setGapSourceId(null)
          setGapsRefreshKey((key) => key + 1)
        } else {
          toast.success('知识卡片已创建（草稿）')
        }
      }
      setEditorOpen(false)
      loadEntries()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const publishCard = async (entry: KnowledgeCard) => {
    try {
      await knowledgeApi.publishCard(entry.id)
      // 归档卡重新发布（#3108）：文案区分，避免商家以为只是普通发布
      toast.success(entry.status === 'archived' ? '知识卡片已重新发布' : '知识卡片已发布')
      loadEntries()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '发布失败'))
    }
  }

  const archiveCard = async (entry: KnowledgeCard) => {
    try {
      await knowledgeApi.archiveCard(entry.id)
      toast.success('知识卡片已归档')
      loadEntries()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '归档失败'))
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    try {
      await knowledgeApi.deleteCard(deleteTarget.id)
      toast.success('知识卡片已删除')
      setDeleteTarget(null)
      loadEntries()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '删除失败'))
    }
  }

  const loadCandidates = useCallback(async () => {
    try {
      const [list, count] = await Promise.all([
        knowledgeApi.getCandidates({ status: 'pending', page: 1, size: 20 }),
        knowledgeApi.getPendingCount(),
      ])
      setCandidates(list.data?.data?.items ?? [])
      setCandidatesTotal(list.data?.data?.total ?? 0)
      setPendingCount(count.data?.data?.pending ?? 0)
      setCandidatesError(false)
    } catch {
      setCandidatesError(true)
      toast.error('加载待确认队列失败')
    }
  }, [])

  // loadTemplates 必须在下面那个 effect **之前**声明（否则是「声明前使用」）：
  // 用 useCallback 固定引用，effect 依赖才既完整又不会每次渲染都重跑。
  const loadTemplates = useCallback(async () => {
    try {
      const res = await knowledgeApi.getTemplates()
      setTemplates(res.data?.data ?? [])
      setTemplatesError(false)
    } catch {
      // 失败必须留**常驻**读数（toast ≈4s 就没了），否则模板页签会印「暂无可用模板」（issue #8062）
      setTemplatesError(true)
      toast.error('加载行业模板失败')
    }
  }, [])

  useEffect(() => {
    if (activeTab === 'candidates') loadCandidates()
    if (activeTab === 'templates') loadTemplates()
  }, [activeTab, loadCandidates, loadTemplates])

  const adoptCandidate = async (candidate: KnowledgeCandidate) => {
    try {
      const res = await knowledgeApi.adoptCandidate(candidate.id)
      // 去向提示（#3080）：做了什么 + 去哪了 + 怎么找回来
      toast.success(`已采纳「${candidate.suggestedTitle}」→ 已发布，跳转知识卡片列表顶部（可直接编辑）`)
      // 跳转「知识卡片」Tab 并刷新列表，让采纳结果立即可见可编辑（#3070）
      setActiveTab('cards')
      setKeyword('')
      setCategory('')
      setStatusFilter('')
      setSourceFilter('')
      setCurrent(1)
      // 高亮定位新采纳的卡片（adopt 返回新卡 id，#3080）
      setHighlightCardId(res.data?.data?.id ?? null)
      // 统一走 effect 刷新（state 批处理 + tick），避免闭包旧筛选值的双请求
      setRefreshTick((t) => t + 1)
      loadCandidates()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '采纳失败'))
    }
  }

  const rejectCandidate = async (candidate: KnowledgeCandidate) => {
    try {
      await knowledgeApi.rejectCandidate(candidate.id, '商家拒绝')
      toast.success('已拒绝')
      loadCandidates()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '拒绝失败'))
    }
  }

  // 一键套用：先弹确认（批量创建并直接发布，防误触，#3080），确认后再调接口
  const askApplyTemplate = (t: KnowledgeTemplateInfo) => {
    setConfirmTemplate(t)
  }

  const confirmApplyTemplate = async (templateId: string) => {
    setApplying(templateId)
    try {
      const res = await knowledgeApi.applyTemplate(templateId)
      // 去向提示（#3080）：做了什么 + 去哪了 + 怎么找回来（批量无逐卡 id，用来源筛选定位）
      toast.success(`已套用「${confirmTemplate?.name ?? ''}」：新增 ${res.data?.data?.created ?? 0} 条、跳过 ${res.data?.data?.skipped ?? 0} 条 → 已跳转知识卡片列表并筛选「来源=模板」`)
      // 跳转「知识卡片」Tab 并重置筛选刷新列表，套用出的卡片立即可见可编辑（#3070）
      setActiveTab('cards')
      setKeyword('')
      setCategory('')
      setStatusFilter('')
      setCurrent(1)
      // 自动按「来源=模板」筛选：用户看到的即套用出的批量成果（#3080）
      setSourceFilter('template')
      setHighlightCardId(null)
      setConfirmTemplate(null)
      // 统一走 effect 刷新（state 批处理 + tick），避免闭包旧筛选值的双请求
      setRefreshTick((t) => t + 1)
      loadTemplates()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '套用失败'))
    } finally {
      setApplying('')
    }
  }

  const submitDocumentDistill = async () => {
    if (docForm.content.trim().length < 50) {
      toast.error('文档内容过短（至少 50 字）')
      return
    }
    setDistilling(true)
    try {
      const res = await knowledgeApi.distillDocument({
        title: docForm.title.trim() || undefined,
        content: docForm.content,
      })
      toast.success(`文档提炼完成：候选 ${res.data?.data?.candidates ?? 0} 条（新增 ${res.data?.data?.created ?? 0}）`)
      setDocModalOpen(false)
      setDocForm({ title: '', content: '' })
      loadCandidates()
    } catch (e) {
      toast.error(extractApiErrorMessage(e, '文档提炼失败'))
    } finally {
      setDistilling(false)
    }
  }

  /**
   * 行内动作（2026-11-09 用户裁定：**逐条平铺**，不再收进「⋯」）。
   *
   * 用户逐字：「检查一下生意管家的其他所有列表页，操作列按钮逐条平铺、不再收进「⋯」」。
   * 主行动 = **编辑**（知识卡片最常用的一步），其余动作（查看 / 发布·归档·重新发布 / 删除）
   * 逐条以共享原语 `RowActionLink` 同屏展示。
   *
   * 🔴 条件与回调**逐条保持改前**（issue #6392 的写码口径不变：行内写操作同码 `knowledge:manage`；
   * 「归档非终点」#3108 的重新发布分支照旧）。删除仍是 `setDeleteTarget` ⇒ 页面既有的确认弹框照旧。
   */
  const secondaryActionsFor = (entry: KnowledgeCard) => [
    { key: 'view', label: '查看', onClick: () => setViewTarget(entry) },
    entry.status === 'archived'
      ? { key: 'republish', label: '重新发布', onClick: () => publishCard(entry) }
      : entry.status === 'published'
        ? { key: 'archive', label: '归档', onClick: () => archiveCard(entry) }
        : { key: 'publish', label: '发布', onClick: () => publishCard(entry) },
    { key: 'delete', label: '删除', onClick: () => setDeleteTarget(entry), danger: true },
  ]

  const columns: TableColumn<KnowledgeCard>[] = [
    {
      key: 'title',
      title: '知识卡片标题',
      // 长文本列（标题 / 常见问法）显式允许折行；其余列由 Table 原语默认 nowrap（issue #7217）
      wrap: true,
      render: (entry) => (
        <div
          className="min-w-[220px] max-w-[520px]"
          title={entry.question ? `${entry.title} · 常见问法：${entry.question}` : entry.title}
        >
          <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
            <span className="truncate font-medium">{entry.title}</span>
            {entry.question && (
              <span className="truncate text-xs text-muted-foreground">常见问法：{entry.question}</span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      title: '分类',
      width: '90px',
      render: (entry) => CATEGORY_OPTIONS.find((c) => c.value === entry.category)?.label ?? entry.category ?? '-',
    },
    {
      key: 'sourceType',
      title: '来源',
      width: '100px',
      render: (entry) => {
        const meta = SOURCE_META[entry.sourceType]
        return meta ? <Badge variant={meta.variant}>{meta.label}</Badge> : <span>-</span>
      },
    },
    {
      key: 'status',
      title: '状态',
      width: '90px',
      render: (entry) => {
        const meta = STATUS_META[entry.status as KnowledgeCardStatus]
        return meta ? <Badge variant={meta.variant}>{meta.label}</Badge> : <span>{entry.status}</span>
      },
    },
    {
      key: 'version',
      title: '版本',
      width: '60px',
      render: (entry) => `v${entry.version}`,
    },
    {
      key: 'updatedAt',
      title: '更新时间',
      width: '150px',
      render: (entry) => <DateTimeCell value={entry.updatedAt} inline />,
    },
    {
      key: 'actions',
      title: '操作',
      render: (entry) => (
        <div
          className="flex flex-col items-start gap-1 whitespace-nowrap"
          data-testid={`knowledge-actions-${entry.id}`}
        >
          {/* issue #6392：行内写操作同码（`knowledge:manage`）—— 无码岗位只剩「查看」 */}
          {canWrite ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                icon={<Pencil className="h-4 w-4" />}
                onClick={() => openEdit(entry)}
              >
                编辑
              </Button>
              {secondaryActionsFor(entry).map((item) => (
                <RowActionLink
                  key={item.key}
                  size="sm"
                  tone={item.danger ? 'danger' : 'primary'}
                  onClick={item.onClick}
                >
                  {item.label}
                </RowActionLink>
              ))}
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              icon={<Eye className="h-4 w-4" />}
              onClick={() => setViewTarget(entry)}
            >
              查看
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4 p-6">
      {/* Tab + 内容卡片（与订单/客户页同构：border 卡片内 Tab 栏 + 内容）。
          issue #10726：页面级操作并入 Tab 行，不再独占一行。 */}
      <div className="flex flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-card">
        <PageHeader
          title="知识库"
          subtitle={<>管理 AI 客服的知识卡片 —— <strong>发布后优先用于回答顾客问题</strong></>}
        />
        {/* Tab 栏 */}
        <ListToolbar
          className="shrink-0 border-b border-neutral-200 px-5 pt-3"
          leading={(
            <div className="flex items-center gap-6 overflow-x-auto">
              {([
                { key: 'cards', label: '知识卡片' },
                { key: 'candidates', label: pendingCount > 0 ? `待确认 (${pendingCount})` : '待确认' },
                { key: 'templates', label: '行业模板' },
                { key: 'playbooks', label: '口径' },
                { key: 'gaps', label: '知识缺口' },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  data-testid={`knowledge-tab-${tab.key}`}
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    'relative pb-3 text-sm whitespace-nowrap transition-colors',
                    activeTab === tab.key ? 'text-primary-600 font-medium' : 'text-neutral-600 hover:text-neutral-900'
                  )}
                >
                  {tab.label}
                  {activeTab === tab.key && (
                    <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-primary-600 rounded-full" />
                  )}
                </button>
              ))}
            </div>
          )}
          actions={canWrite && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setDocModalOpen(true)}>文档提炼</Button>
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" /> 新建知识卡片
              </Button>
            </>
          )}
        />

        {activeTab === 'cards' && (
          <div className="flex flex-col gap-3 overflow-hidden p-3">
            <div className="shrink-0">
              <SearchBar
                className="p-2"
                fields={[
                  { key: 'keyword', label: '关键词', type: 'input', placeholder: '搜索标题 / 关键词 / 常见问法 / 回答内容' },
                ]}
                onSearch={(values) => { setKeyword(values.keyword ?? ''); setCurrent(1); loadEntries() }}
                onReset={() => { setKeyword(''); setCurrent(1); loadEntries() }}
              />
            </div>

            <div data-testid="knowledge-filter-row" className="flex shrink-0 flex-wrap items-center gap-3">
              <select
                className={cn(SELECT_CONTROL, 'min-w-[9rem]')}
                value={category}
                onChange={(e) => { setCategory(e.target.value); setCurrent(1) }}
              >
                <option value="">全部分类</option>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
              <select
                className={cn(SELECT_CONTROL, 'min-w-[9rem]')}
                value={sourceFilter}
                onChange={(e) => { setSourceFilter(e.target.value); setCurrent(1) }}
                aria-label="来源筛选"
              >
                <option value="">全部来源</option>
                {SOURCE_FILTER_OPTIONS.map(([value, meta]) => (
                  <option key={value} value={value}>{meta.label}</option>
                ))}
              </select>
              <select
                className={cn(SELECT_CONTROL, 'min-w-[9rem]')}
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setCurrent(1) }}
              >
                <option value="">全部状态</option>
                <option value="draft">草稿</option>
                <option value="pending_review">待审核</option>
                <option value="published">已发布</option>
                <option value="archived">已归档</option>
              </select>
            </div>

            {entriesError && (
              // 失败态 ≠ 空态（issue #6703）：说清「不是没有知识卡片，是没读到」+ 真重发出口
              <ListLoadError
                testId="knowledge-load-error"
                message="知识卡片加载失败 —— 没读到数据，下面的条数不可信。请检查网络后重试。"
                onRetry={() => void loadEntries()}
                retrying={loading}
              />
            )}

            <Table
              columns={columns}
              dataSource={entries}
              loading={loading}
              rowKey="id"
              emptyText={entriesError ? '知识卡片没读到 —— 见上方失败提示' : '暂无知识卡片，点击「新建知识卡片」或从行业模板一键套用'}
              highlightRowKey={highlightCardId}
              testId="knowledge-table-scroll"
            />

            <Pagination
              current={current}
              pageSize={pageSize}
              total={total}
              totalReliable={!entriesError}
              onChange={(page) => { setCurrent(page) }}
            />
          </div>
        )}

      {/* ===== 待确认队列（LLM WIKI P5）===== */}
      {activeTab === 'candidates' && (
        <div className="overflow-x-auto p-5 space-y-3">
          <p className="text-sm text-neutral-500">AI 从客服会话/文档中提炼的候选知识卡片，采纳后立即发布为知识卡片并跳转列表顶部（可直接编辑，AI 只产生候选，发布权在您）。人工客服会话结束后自动提炼（纯 AI 接待不提炼）</p>
          <div className="divide-y">
            {candidatesError && (
              // 失败态 ≠ 空态（issue #6703）：读不到时不说「暂无待确认候选」
              <ListLoadError
                testId="knowledge-candidates-load-error"
                message="待确认队列加载失败 —— 没读到数据，这里的「暂无」不可信。请检查网络后重试。"
                onRetry={() => void loadCandidates()}
              />
            )}
            {candidates.length === 0 && !candidatesError && (
              // 空态说清「为什么空 / 去哪做」（issue #8062）：失败态已由上面的 `ListLoadError` 承担，
              // 两支互斥 ⇒ 这一支只在**真的没有**候选时出现。
              <EmptyState
                icon="inbox"
                testId="knowledge-candidates-empty"
                title="暂无待确认候选"
                description="人工客服会话结束后会自动提炼知识；也可以点「文档提炼」，从上传的资料里提炼。"
              />
            )}
            {candidates.map((c) => (
              <div key={c.id} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{c.suggestedTitle}</span>
                    <Badge variant={c.sourceType === 'document' ? 'info' : 'warning'}>
                      {c.sourceType === 'document' ? '文档提炼' : '会话提炼'}
                    </Badge>
                    {c.confidence != null && (
                      <span className="text-xs text-neutral-500">置信度 {(Number(c.confidence) * 100).toFixed(0)}%</span>
                    )}
                  </div>
                  <p className="text-sm text-neutral-500 mt-1 line-clamp-2">{c.suggestedAnswer}</p>
                  {c.evidence && <p className="text-xs text-neutral-500/70 mt-1">依据：{c.evidence}</p>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button size="sm" onClick={() => adoptCandidate(c)}>采纳</Button>
                  <Button size="sm" variant="ghost" onClick={() => rejectCandidate(c)}>拒绝</Button>
                </div>
              </div>
            ))}
            {candidatesTotal > candidates.length && (
              <p className="pt-3 text-xs text-neutral-500">共 {candidatesTotal} 条待确认（仅展示最近 20 条）</p>
            )}
          </div>
        </div>
      )}

      {/* ===== 行业模板（LLM WIKI P3）===== */}
      {activeTab === 'templates' && (
        <div className="overflow-x-auto p-5 space-y-3">
          <p className="text-sm text-neutral-500">平台预置行业知识模板，一键套用自动获得该行业的预置知识卡片（可编辑）；套用后自动跳转「知识卡片」并筛选来源=模板，便于核对</p>
          <div className="divide-y">
            {templatesError && (
              // 失败态 ≠ 空态（issue #8062）：读不到模板时不说「暂无可用模板」+ 真重发出口
              <ListLoadError
                testId="knowledge-templates-load-error"
                message="行业模板加载失败 —— 没读到模板列表，这里的「暂无」不可信。请检查网络后重试。"
                onRetry={() => void loadTemplates()}
              />
            )}
            {templates.length === 0 && !templatesError && (
              <EmptyState
                icon="inbox"
                testId="knowledge-templates-empty"
                title="暂无可用模板"
                description="平台还没有为你的行业预置模板 —— 可以先「新建知识卡片」，或等模板上架后再一键套用。"
              />
            )}
            {templates.map((t) => (
              <div key={t.templateId} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{t.name}</span>
                    <Badge variant="info">v{t.version}</Badge>
                    <span className="text-xs text-neutral-500">{t.entryCount} 条预置知识卡片</span>
                  </div>
                  {t.description && <p className="text-sm text-neutral-500 mt-1">{t.description}</p>}
                </div>
                <Button size="sm" onClick={() => askApplyTemplate(t)} disabled={applying === t.templateId} title="将模板知识卡片复制到您的知识库并立即发布（已存在条目自动跳过）">
                  {applying === t.templateId ? '套用中…' : '一键套用'}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ===== 口径（B 端「纠正即口径」，issue #9517）===== */}
      {activeTab === 'playbooks' && (
        <div className="overflow-x-auto">
          <PlaybookPanel canWrite={canWrite} />
        </div>
      )}

      {/* ===== 知识缺口（C 端「问过但没答上」，issue #9523）===== */}
      {activeTab === 'gaps' && (
        <div className="overflow-x-auto">
          <KnowledgeGapPanel
            key={gapsRefreshKey}
            canWrite={canWrite}
            onCreateCard={openCardFromGap}
          />
        </div>
      )}
      </div>

      {/* 新建/编辑模态框 */}
      <Modal open={editorOpen} onClose={() => { setEditorOpen(false); setGapSourceId(null) }} title={editing ? '编辑知识卡片' : '新建知识卡片'} footer={null}>
        <div className="space-y-3">
          <div>
            <label className="text-sm font-medium">标题 <span className="text-red-500">*</span></label>
            <input
              className="mt-1 w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="如：雪尼尔面料会起球吗"
            />
            {formErrors.title && <p className="mt-1 text-xs text-red-500">{formErrors.title}</p>}
          </div>
          <div>
            <label className="text-sm font-medium">分类</label>
            <select
              className={cn(SELECT_CONTROL, 'mt-1', 'w-full')}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium">常见问法</label>
            <input
              className="mt-1 w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={form.question}
              onChange={(e) => setForm({ ...form, question: e.target.value })}
              placeholder="顾客可能的问法（用于检索命中）"
            />
          </div>
          <div>
            <label className="text-sm font-medium">标准回答 <span className="text-red-500">*</span></label>
            <textarea
              className="mt-1 w-full rounded border border-neutral-300 px-3 py-2 text-sm min-h-[120px] focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={form.answer}
              onChange={(e) => setForm({ ...form, answer: e.target.value })}
              placeholder="AI 客服将基于此内容回答"
            />
            {formErrors.answer && <p className="mt-1 text-xs text-red-500">{formErrors.answer}</p>}
          </div>
          <div>
            <label className="text-sm font-medium">关键词（逗号分隔）</label>
            <input
              className="mt-1 w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={form.keywords}
              onChange={(e) => setForm({ ...form, keywords: e.target.value })}
              placeholder="如：雪尼尔, 起球, 面料"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => { setEditorOpen(false); setGapSourceId(null) }}>取消</Button>
          <Button onClick={saveEntry} disabled={saving}>{saving ? '保存中…' : '保存'}</Button>
        </div>
      </Modal>

      {/* 只读查看（#3108）：看内容不动数据，与「编辑」分离 */}
      <Modal open={!!viewTarget} onClose={() => setViewTarget(null)} title="知识卡片详情" footer={null}>
        {viewTarget && (
          <div className="space-y-3">
            <div>
              <label className="text-sm font-medium">标题</label>
              <div className="mt-1 rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">{viewTarget.title}</div>
            </div>
            <div>
              <label className="text-sm font-medium">分类</label>
              <div className="mt-1 rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">
                {CATEGORY_OPTIONS.find((c) => c.value === viewTarget.category)?.label ?? viewTarget.category ?? '-'}
              </div>
            </div>
            {viewTarget.question && (
              <div>
                <label className="text-sm font-medium">常见问法</label>
                <div className="mt-1 rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">{viewTarget.question}</div>
              </div>
            )}
            <div>
              <label className="text-sm font-medium">标准回答</label>
              <div className="mt-1 rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm whitespace-pre-wrap">{viewTarget.answer}</div>
            </div>
            {viewTarget.keywords && (
              <div>
                <label className="text-sm font-medium">关键词</label>
                <div className="mt-1 rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">{viewTarget.keywords}</div>
              </div>
            )}
            <div className="flex items-center gap-3 pt-1 text-xs text-neutral-500">
              <span>来源：{SOURCE_META[viewTarget.sourceType]?.label ?? viewTarget.sourceType ?? '-'}</span>
              <span>状态：{STATUS_META[viewTarget.status as KnowledgeCardStatus]?.label ?? viewTarget.status}</span>
              <span>版本：v{viewTarget.version}</span>
              <span>更新时间：<DateTimeCell value={viewTarget.updatedAt} /></span>
            </div>
          </div>
        )}
      </Modal>

      {/* 删除确认 */}
      <Modal open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title="删除知识卡片" footer={null}>
        <p className="text-sm">确认删除「{deleteTarget?.title}」？删除后不可恢复。</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button variant="danger" onClick={confirmDelete}>删除</Button>
        </div>
      </Modal>

      {/* 一键套用确认（批量创建并立即发布，防误触，#3080） */}
      <Modal open={!!confirmTemplate} onClose={() => setConfirmTemplate(null)} title="套用行业模板" footer={null}>
        <p className="text-sm">
          将把「{confirmTemplate?.name}」的 {confirmTemplate?.entryCount ?? 0} 条预置知识卡片复制到您的知识库并<strong>立即发布</strong>；
          已存在的条目将自动跳过。套用后自动跳转「知识卡片」列表并筛选来源=模板，可直接核对与编辑。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirmTemplate(null)}>取消</Button>
          <Button onClick={() => confirmTemplate && confirmApplyTemplate(confirmTemplate.templateId)} disabled={applying === confirmTemplate?.templateId}>
            {applying === confirmTemplate?.templateId ? '套用中…' : '确定套用'}
          </Button>
        </div>
      </Modal>

      {/* 文档提炼（LLM WIKI P6） */}
      <Modal open={docModalOpen} onClose={() => setDocModalOpen(false)} title="文档提炼" footer={null}>
        <div className="space-y-3">
          <div>
            <label className="text-sm font-medium">文档标题</label>
            <input
              className="mt-1 w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={docForm.title}
              onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
              placeholder="如：面料手册 / 价格表说明"
            />
          </div>
          <div>
            <label className="text-sm font-medium">文档内容 <span className="text-red-500">*</span>（至少 50 字）</label>
            <textarea
              className="mt-1 w-full rounded border border-neutral-300 px-3 py-2 text-sm min-h-[160px] focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={docForm.content}
              onChange={(e) => setDocForm({ ...docForm, content: e.target.value })}
              placeholder="粘贴面料说明、产品资料、售后政策等文本内容，AI 将提炼为知识卡片候选"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDocModalOpen(false)}>取消</Button>
          <Button onClick={submitDocumentDistill} disabled={distilling}>{distilling ? '提炼中…' : '开始提炼'}</Button>
        </div>
      </Modal>
    </div>
  )
}
