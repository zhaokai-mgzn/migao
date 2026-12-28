'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { knowledgeGapApi } from '@/lib/knowledge-gap-api'
import type { KnowledgeGap } from '@/lib/knowledge-gap-api'
import { extractApiErrorMessage } from '@/lib/api-error'
import { Button, EmptyState, Modal, Table, RowActionLink } from '@/components/ui'
import type { TableColumn } from '@/components/ui'
import DateTimeCell from '@/components/common/DateTimeCell'
import ListLoadError from '@/components/common/ListLoadError'

/**
 * 知识缺口清单（issue #9523）：C 端「问过但没答上」的输入面。
 *
 * 顾客/同事问过、`knowledge_search` 未命中的问题按被问次数倒序；商家据此补知识卡片。
 * 三态互斥（同 #6703）：有数据 / 真空态 / 读失败，各自有明确出口。
 */
export default function KnowledgeGapPanel({
  canWrite,
  onCreateCard,
}: {
  canWrite: boolean
  /** 缺口 → 预填知识卡（issue #9526）；不传则不显示该动作 */
  onCreateCard?: (gap: KnowledgeGap) => void
}) {
  const [gaps, setGaps] = useState<KnowledgeGap[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [ignoreTarget, setIgnoreTarget] = useState<KnowledgeGap | null>(null)
  const [ignoring, setIgnoring] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await knowledgeGapApi.list({ days: 30, limit: 50 })
      setGaps(res.data?.data ?? [])
    } catch {
      setGaps([])
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const confirmIgnore = async () => {
    if (!ignoreTarget) return
    setIgnoring(true)
    try {
      await knowledgeGapApi.ignore(ignoreTarget.id)
      toast.success('已忽略；记录保留，不再出现在清单里')
      setIgnoreTarget(null)
      await load()
    } catch (err) {
      toast.error(extractApiErrorMessage(err, '忽略失败，请刷新后重试'))
    } finally {
      setIgnoring(false)
    }
  }

  const columns: TableColumn<KnowledgeGap>[] = [
    {
      key: 'queryText',
      title: '被问到的问题',
      wrap: true,
      render: (gap) => <span className="text-sm">{gap.queryText}</span>,
    },
    {
      key: 'category',
      title: '分类提示',
      width: '100px',
      render: (gap) => <span className="text-xs text-neutral-500">{gap.category || '—'}</span>,
    },
    {
      key: 'hitCount',
      title: '被问次数',
      width: '90px',
      render: (gap) => <span className="font-medium">{gap.hitCount}</span>,
    },
    {
      key: 'lastSeenAt',
      title: '最近一次',
      width: '150px',
      render: (gap) => <DateTimeCell value={gap.lastSeenAt} />,
    },
    {
      key: 'actions',
      title: '操作',
      width: '90px',
      render: (gap) =>
        canWrite ? (
          <div className="flex flex-col items-start gap-1 whitespace-nowrap" data-testid={`knowledge-gap-actions-${gap.id}`}>
            {onCreateCard && (
              <RowActionLink
                size="sm"
                onClick={() => onCreateCard(gap)}
                data-testid={`gap-create-card-${gap.id}`}
              >
                补知识卡
              </RowActionLink>
            )}
            <RowActionLink
              size="sm"
              onClick={() => setIgnoreTarget(gap)}
              data-testid={`gap-ignore-${gap.id}`}
            >
              忽略
            </RowActionLink>
          </div>
        ) : (
          <span className="text-xs text-neutral-400">仅查看</span>
        ),
    },
  ]

  return (
    <div className="p-5 space-y-4">
      <div>
        <p className="text-sm text-neutral-600">
          顾客/同事问过、但知识库<strong>没答上</strong>的问题，按被问次数倒序；建议补成知识卡片（下次就能命中）。
        </p>
        <p className="text-xs text-neutral-500 mt-1">
          数据来自智能客服的检索未命中记录；含手机号/邮箱/身份证的问题不会出现在这里。
        </p>
      </div>

      {loadError && (
        <ListLoadError
          testId="knowledge-gap-load-error"
          message="知识缺口加载失败 —— 没读到数据，下面的「暂无」不可信。请检查网络后重试。"
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {!loadError && !loading && gaps.length === 0 ? (
        <EmptyState
          icon="search"
          testId="knowledge-gap-empty"
          title="还没有知识缺口"
          description="顾客问到知识库没收录的问题时，这里会出现；也可以主动补充常见问题，减少顾客等待。"
        />
      ) : (
        <Table
          columns={columns}
          dataSource={gaps}
          loading={loading}
          rowKey="id"
          emptyText={loadError ? '知识缺口没读到 —— 见上方失败提示' : '暂无知识缺口'}
        />
      )}

      <Modal
        open={!!ignoreTarget}
        onClose={() => setIgnoreTarget(null)}
        title="忽略这条知识缺口"
        footer={null}
      >
        <p className="text-sm">
          确认忽略「{ignoreTarget?.queryText}」？忽略后不再出现在清单里，记录仍保留可追溯；
          如果它其实是真需求，建议先补一张知识卡片。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setIgnoreTarget(null)}>
            取消
          </Button>
          <Button
            variant="danger"
            onClick={() => void confirmIgnore()}
            disabled={ignoring}
            data-testid="knowledge-gap-confirm-ignore"
          >
            {ignoring ? '忽略中…' : '忽略'}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
