'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle } from 'lucide-react'
import { playbookApi } from '@/lib/playbook-api'
import type { Playbook, PlaybookState, PlaybookStats } from '@/lib/playbook-api'
import { extractApiErrorMessage } from '@/lib/api-error'
import {
  Badge,
  Button,
  EmptyState,
  Modal,
  Pagination,
  SELECT_CONTROL,
  Table,
  RowActionLink,
} from '@/components/ui'
import type { TableColumn } from '@/components/ui'
import DateTimeCell from '@/components/common/DateTimeCell'
import ListLoadError from '@/components/common/ListLoadError'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 20

const STATE_META: Record<PlaybookState, { label: string; variant: 'default' | 'warning' | 'success' | 'error' }> = {
  draft: { label: '待审核', variant: 'warning' },
  active: { label: '已生效', variant: 'success' },
  retired: { label: '已退役', variant: 'error' },
}

const EMPTY_META: Record<PlaybookState, { title: string; description: string }> = {
  draft: {
    title: '还没有学到口径',
    description:
      '在生意管家里纠正它一次（例如「不对，我们按整卷算」），这里就会出现待审草稿；您点「通过」之后才会进入全企业对话规则。',
  },
  active: {
    title: '还没有生效的口径',
    description: '审核通过后的口径会出现在这里，对全企业（或指定岗位）的生意管家对话生效。',
  },
  retired: {
    title: '还没有退役的口径',
    description: '失效或被替换的口径会留在这里，便于回溯；退役后立即不再进入对话。',
  },
}

/** 结构化条件 → 商家能读懂的一句话（只处理当前唯一的 `user_text contains` 形态，其余原样展示）。 */
export function describeTrigger(raw?: string | null): string {
  if (!raw) return '—'
  try {
    const parsed = JSON.parse(raw) as { field?: string; op?: string; value?: unknown }
    if (
      parsed?.field === 'user_text' &&
      parsed?.op === 'contains' &&
      typeof parsed.value === 'string' &&
      parsed.value
    ) {
      return `顾客提到「${parsed.value}」时`
    }
  } catch {
    // 非 JSON / 历史形态：原样给开发者可读的条件文本，不要猜
  }
  return raw
}

function isConflictError(err: unknown): boolean {
  return (err as { response?: { status?: number } })?.response?.status === 409
}

export default function PlaybookPanel({ canWrite }: { canWrite: boolean }) {
  const [stateFilter, setStateFilter] = useState<PlaybookState>('draft')
  const [items, setItems] = useState<Playbook[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [actingId, setActingId] = useState('')
  const [stats, setStats] = useState<PlaybookStats | null>(null)
  const [statsError, setStatsError] = useState(false)
  const [retireTarget, setRetireTarget] = useState<Playbook | null>(null)
  const [conflictTarget, setConflictTarget] = useState<{ card: Playbook; sibling: Playbook } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await playbookApi.list({ state: stateFilter, page, size: PAGE_SIZE })
      const payload = res.data?.data
      setItems(payload?.items ?? [])
      setTotal(payload?.total ?? 0)
    } catch {
      // 读面失败 ≠ 空态（同 knowledge 页 #6703）：清空列表并让失败提示承担解释
      setItems([])
      setTotal(0)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [stateFilter, page])

  const loadStats = useCallback(async () => {
    try {
      const res = await playbookApi.stats(30)
      setStats(res.data?.data ?? null)
      setStatsError(false)
    } catch {
      // 统计读失败 ≠ 全部为 0（issue #9521）：清空读数并让「没读到」承担解释
      setStats(null)
      setStatsError(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadStats()
  }, [loadStats])

  const refresh = useCallback(async () => {
    await Promise.all([load(), loadStats()])
  }, [load, loadStats])

  const findActiveSibling = async (card: Playbook): Promise<Playbook | null> => {
    try {
      const res = await playbookApi.list({ state: 'active', page: 1, size: 100 })
      const rows = res.data?.data?.items ?? []
      return (
        rows.find(
          (row) =>
            (card.conflictKey && row.conflictKey === card.conflictKey) ||
            row.triggerJson === card.triggerJson,
        ) ?? null
      )
    } catch {
      return null
    }
  }

  const activate = async (card: Playbook, supersedes?: string) => {
    setActingId(card.id)
    try {
      await playbookApi.activate(card.id, supersedes)
      toast.success(supersedes ? '已替换旧口径，新口径立即生效' : '已通过，下一次对话即生效')
      setConflictTarget(null)
      await refresh()
    } catch (err) {
      if (!supersedes && card.conflictKey && isConflictError(err)) {
        const sibling = await findActiveSibling(card)
        if (sibling) {
          setConflictTarget({ card, sibling })
          return
        }
      }
      toast.error(extractApiErrorMessage(err, '审核失败，请刷新列表后重试'))
    } finally {
      setActingId('')
    }
  }

  const confirmRetire = async () => {
    if (!retireTarget) return
    const target = retireTarget
    setActingId(target.id)
    try {
      await playbookApi.retire(target.id)
      toast.success('已退役，这条口径立即不再进入对话')
      setRetireTarget(null)
      await refresh()
    } catch (err) {
      toast.error(extractApiErrorMessage(err, '退役失败，请刷新列表后重试'))
    } finally {
      setActingId('')
    }
  }

  const columns: TableColumn<Playbook>[] = [
    {
      key: 'trigger',
      title: '触发条件',
      wrap: true,
      render: (card) => (
        <div className="min-w-[180px]">
          <div className="flex items-center gap-2">
            <span>{describeTrigger(card.triggerJson)}</span>
            {card.conflictKey && (
              <Badge variant="error">
                <span title="同一触发条件下还有别的说法，替换前请先核对">冲突</span>
              </Badge>
            )}
          </div>
          <div className="text-xs text-neutral-500 mt-0.5">
            适用范围：{card.scope === 'role' ? `岗位 · ${card.scopeRole || '未指名'}` : '全企业'}
          </div>
        </div>
      ),
    },
    {
      key: 'correctText',
      title: '口径（AI 该怎么做）',
      wrap: true,
      render: (card) => <span className="text-sm">{card.correctText}</span>,
    },
    {
      key: 'source',
      title: '来源',
      width: '140px',
      render: (card) =>
        card.sourceSessionId ? (
          <span
            className="text-xs text-neutral-500"
            title={card.sourceSessionId}
          >
            来自会话{card.sourceTurn ? ` · 第 ${card.sourceTurn} 轮` : ''}
          </span>
        ) : (
          <span className="text-xs text-neutral-400">人工创建</span>
        ),
    },
    {
      key: 'hits',
      title: '命中',
      width: '70px',
      render: (card) => (card.state === 'active' ? String(card.hits ?? 0) : '—'),
    },
    {
      key: 'createdAt',
      title: '学到时间',
      width: '150px',
      render: (card) => <DateTimeCell value={card.createdAt} />,
    },
    {
      key: 'actions',
      title: '操作',
      width: '150px',
      render: (card) => {
        if (!canWrite) return <span className="text-xs text-neutral-400">仅查看</span>
        if (card.state === 'draft') {
          return (
            <RowActionLink
              size="sm"
              onClick={() => void activate(card)}
              disabled={actingId === card.id}
              data-testid={`playbook-activate-${card.id}`}
            >
              {actingId === card.id ? '处理中…' : '通过'}
            </RowActionLink>
          )
        }
        if (card.state === 'active') {
          return (
            <RowActionLink
              size="sm"
              onClick={() => setRetireTarget(card)}
              disabled={actingId === card.id}
              data-testid={`playbook-retire-${card.id}`}
            >
              退役
            </RowActionLink>
          )
        }
        return <span className="text-xs text-neutral-400">已退役</span>
      },
    },
  ]

  const emptyMeta = EMPTY_META[stateFilter]

  return (
    <div className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-neutral-600">
            商家在生意管家里纠正过一次，这里就会出现一条待审口径；<strong>只有点「通过」后才会进入对话规则</strong>。
          </p>
          <p className="text-xs text-neutral-500 mt-1">
            触发条件与口径都来自您的原话；含手机号、地址、报价的句子不会被收录。
          </p>
        </div>
        <select
          aria-label="口径状态"
          className={cn(SELECT_CONTROL, 'min-w-[8rem]')}
          value={stateFilter}
          onChange={(e) => {
            setStateFilter(e.target.value as PlaybookState)
            setPage(1)
          }}
        >
          <option value="draft">待审核</option>
          <option value="active">已生效</option>
          <option value="retired">已退役</option>
        </select>
      </div>

      {/* 学习面基线（issue #9521）：只读摘要；失败不得画成 0 / 0% */}
      <div
        data-testid="playbook-stats"
        className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700"
      >
        {statsError ? (
          <span className="text-neutral-500">统计没读到 —— 下面的审核列表不受影响，可稍后重试。</span>
        ) : stats ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>近 {stats.days} 天：学到 {stats.created} 条</span>
            <span>
              采纳 {stats.activated} 条（
              {stats.adoptionRate == null ? '—' : `${Math.round(stats.adoptionRate * 100)}%`}）
            </span>
            <span>生效中 {stats.active} 条</span>
            <span>命中 {stats.hits} 次</span>
            <span>
              待审 {stats.draft} 条
              {stats.oldestDraftDays != null ? `（最久 ${stats.oldestDraftDays} 天）` : ''}
            </span>
            {stats.conflicts > 0 && <span className="text-amber-700">冲突 {stats.conflicts} 组</span>}
          </div>
        ) : (
          <span className="text-neutral-400">统计加载中…</span>
        )}
      </div>

      {loadError && (
        <ListLoadError
          testId="playbook-load-error"
          message="口径列表加载失败 —— 没读到数据，下面的「暂无」不可信。请检查网络后重试。"
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {!loadError && !loading && items.length === 0 ? (
        <EmptyState
          icon="inbox"
          testId="playbook-empty"
          title={emptyMeta.title}
          description={emptyMeta.description}
        />
      ) : (
        <Table
          columns={columns}
          dataSource={items}
          loading={loading}
          rowKey="id"
          emptyText={loadError ? '口径没读到 —— 见上方失败提示' : emptyMeta.title}
        />
      )}

      <Pagination
        current={page}
        pageSize={PAGE_SIZE}
        total={total}
        totalReliable={!loadError}
        onChange={(next) => setPage(next)}
      />

      {/* 冲突替换：同一触发条件下已有生效卡（服务端 409 语义 = 不能出现两条互相矛盾的口径） */}
      <Modal
        open={!!conflictTarget}
        onClose={() => setConflictTarget(null)}
        title="同一口径已有生效卡"
        footer={null}
      >
        {conflictTarget && (
          <div className="space-y-3 text-sm">
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                这条触发条件下已生效的是「{conflictTarget.sibling.correctText}」。
                如果继续，新口径会<strong>替换</strong>它（旧卡立即退役），而不是并存。
              </span>
            </div>
            <p className="text-neutral-600">
              新口径：{conflictTarget.card.correctText}
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" onClick={() => setConflictTarget(null)}>
                取消
              </Button>
              <Button
                onClick={() => void activate(conflictTarget.card, conflictTarget.sibling.id)}
                disabled={actingId === conflictTarget.card.id}
                data-testid="playbook-confirm-replace"
              >
                {actingId === conflictTarget.card.id ? '替换中…' : '替换并生效'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* 退役确认 */}
      <Modal
        open={!!retireTarget}
        onClose={() => setRetireTarget(null)}
        title="退役口径"
        footer={null}
      >
        <p className="text-sm">
          确认退役「{retireTarget?.correctText}」？退役后这条口径<strong>立即</strong>不再进入对话；历史记录仍保留。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setRetireTarget(null)}>
            取消
          </Button>
          <Button
            variant="danger"
            onClick={() => void confirmRetire()}
            disabled={!!actingId}
            data-testid="playbook-confirm-retire"
          >
            {actingId ? '退役中…' : '退役'}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
