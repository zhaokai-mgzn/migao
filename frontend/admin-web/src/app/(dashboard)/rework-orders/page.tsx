'use client'
import { formatBusinessDateTime } from '@/lib/timezone'
import { useClientListPage } from '@/lib/list-page'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button, EmptyState, Input, Modal, PageCard, PageHeader, Pagination, RowActionLink, TableSkeleton } from '@/components/ui'
import { SELECT_CONTROL_FIELD } from '@/components/ui/Select'
import { displayEnum } from '@/lib/enum-display'
import ListLoadError from '@/components/common/ListLoadError'
import { loadErrorMessage } from '@/lib/api-error'
import { reworkOrderApi } from '@/lib/api'
import { usePermission } from '@/lib/permission'
import type { ReworkOrder, ReworkSource, ReworkStatus } from '@/types/rework'

/**
 * 返工单 `/rework-orders`（issue #7377，P1-5 质量闭环的商家面）。
 *
 * ## 它是什么
 *
 * 一张返工单挂在**售后单**上：售后判定要返工 ⇒ 开单 → 开工 → 完工；
 * 完工时**服务端**回写售后状态（售后单当前是「处理中」才推进到「已解决」）。
 * 同一张售后单不许同时有两张未完结的返工单，已闭环/已驳回的售后单也不许再开 ——
 * 这两条都是**服务端**拒的，本页把它的原话显示出来，不吞成「操作失败」。
 *
 * 返工单有两种来源（issue #7860）：售后开单（`after_sales`）与**车间工人报返工**（`worker`）。
 * 后者没有售后单，带的是工序 / 返工数量 / 报工人 —— 这三列对售后行是「—」，不是 0；
 * 「报工人」与「建单人」合成一列「发起人」，同一件事不开两列。
 * 两种来源的**动作完全一致**（`status='draft'` 起，可开工 / 完工 / 取消），本页不做来源分支。
 *
 * ## 🔴 钱在哪：本页**没有金额**
 *
 * 返工的成本 = **返工报工**（`work_type='rework'`）的计件金额，由报表中心的「质量成本」汇总；
 * 返工单本身不产生金额。所以这里宁可空着也不写 ¥0.00 —— 写了会让商家以为「建了单就在算钱」。
 *
 * ## 权限
 *
 * 读 `after_sales:view`（菜单节点码 ＝ 路由守卫码 ＝ 本页第一屏读端点码），写 `order:refund`
 * —— 与售后工单同域复用既有码，零授权 delta（新造 `rework:*` 今天没人持有，页面会对所有人不可见）。
 *
 * ## 边界（照实登记）
 *
 * - 不在这里改售后单（售后状态机归售后工单页；本页只触发「完工回写」）；
 * - 不做返工工时/成本录入（成本口径 = 计件报工，另一条动线）；
 * - 没有「删除」：开错了就取消（`cancelled` 留痕，不物理删）。
 */

const STATUS_LABEL: Record<ReworkStatus, string> = {
  draft: '待开工',
  in_progress: '返工中',
  done: '已完成',
  cancelled: '已取消',
}

const STATUS_BADGE: Record<ReworkStatus, string> = {
  draft: 'bg-neutral-100 text-neutral-600',
  in_progress: 'bg-amber-50 text-amber-700',
  done: 'bg-emerald-50 text-emerald-700',
  cancelled: 'bg-neutral-100 text-neutral-400',
}

const STATUS_ORDER: ReworkStatus[] = ['draft', 'in_progress', 'done', 'cancelled']

/** 来源的显示名：服务端标识 ⇒ 人话（未知值由 `displayEnum` 兜底，不回显标识）。 */
const SOURCE_LABEL: Record<ReworkSource, string> = {
  after_sales: '售后',
  worker: '车间返工',
}

/** 时间按系统配置的业务时区展示（不依赖浏览器时区）。 */
function fmt(value: string | null | undefined): string {
  return formatBusinessDateTime(value) || '—'
}

/** 未完结 = 还在路上（待开工 / 返工中）；页面计数与「已闭环但还在做」这条验收口径同源。 */
export function isOpen(row: ReworkOrder): boolean {
  return row.status === 'draft' || row.status === 'in_progress'
}

/** 一张未完结单有哪些动作（按钮与判据共用一处，免得出现「有按钮但点不动」）。 */
export function actionsFor(status: ReworkStatus): ('start' | 'complete' | 'cancel')[] {
  if (status === 'draft') return ['start', 'cancel']
  if (status === 'in_progress') return ['complete', 'cancel']
  return []
}

export default function ReworkOrdersPage() {
  const { has } = usePermission()
  const canWrite = has('order:refund')
  const [rows, setRows] = useState<ReworkOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<ReworkStatus | ''>('')
  const [createOpen, setCreateOpen] = useState(false)
  const [formTicket, setFormTicket] = useState('')
  const [formReason, setFormReason] = useState('')
  const [formProcessing, setFormProcessing] = useState('')
  const [formError, setFormError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await reworkOrderApi.list()
      setRows((res.data?.data ?? []) as ReworkOrder[])
    } catch (error) {
      console.error('加载返工单失败:', error)
      setLoadError(loadErrorMessage(error, '返工单加载失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const counts = useMemo(() => {
    const base: Record<ReworkStatus, number> = { draft: 0, in_progress: 0, done: 0, cancelled: 0 }
    for (const row of rows) base[row.status] = (base[row.status] ?? 0) + 1
    return base
  }, [rows])

  const visible = useMemo(
    () => (statusFilter ? rows.filter((row) => row.status === statusFilter) : rows),
    [rows, statusFilter],
  )
  // issue #10561：列表统一每页 20 条（客户端分页；超出一页翻页查看）。
  const { page: listPage, setPage: setListPage, pageItems: pagedVisible, total: visibleTotal, pageSize } = useClientListPage(visible)

  async function submitCreate() {
    setFormError('')
    const ticket = formTicket.trim()
    if (!ticket) {
      setFormError('先填售后单号 —— 返工是挂在售后单上的')
      return
    }
    setBusy(true)
    try {
      await reworkOrderApi.create({
        afterSalesTicketId: ticket,
        reason: formReason.trim() || undefined,
        processingOrderId: formProcessing.trim() || undefined,
      })
      toast.success('返工单已开')
      setCreateOpen(false)
      setFormTicket('')
      setFormReason('')
      setFormProcessing('')
      await load()
    } catch (e) {
      // 🔴 「已闭环/已驳回的售后单不许开」「已有未完结返工单」是**服务端**判定 —— 原话上屏
      setFormError(loadErrorMessage(e, '开返工单'))
    } finally {
      setBusy(false)
    }
  }

  async function runAction(kind: 'start' | 'complete' | 'cancel', row: ReworkOrder) {
    setActionError('')
    setBusy(true)
    try {
      if (kind === 'start') await reworkOrderApi.start(row.id)
      else if (kind === 'complete') await reworkOrderApi.complete(row.id)
      else await reworkOrderApi.cancel(row.id)
      toast.success(
        kind === 'start' ? '已开工' : kind === 'complete' ? '返工已完成，售后状态已按规则回写' : '返工单已取消',
      )
      await load()
    } catch (e) {
      setActionError(loadErrorMessage(e, kind === 'start' ? '开工' : kind === 'complete' ? '完工' : '取消返工单'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="rework-orders-page" className="space-y-4 p-6">
      <PageCard className="flex flex-col overflow-hidden">
        <PageHeader
          title="返工单"
          subtitle="售后判定要返工的活在这里跟到完工：完工后售后状态才跟着推进，花的钱按返工报工计入质量成本。车间工人报返工的单也会出现在这里，同样能直接开工处理。"
        />
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-neutral-600" data-testid="rework-counts">
            未完结 {counts.draft + counts.in_progress} 张（待开工 {counts.draft} · 返工中 {counts.in_progress}）·
            已完成 {counts.done} 张 · 已取消 {counts.cancelled} 张
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              状态
              <select
                data-testid="rework-filter-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as ReworkStatus | '')}
                className={`w-36 ${SELECT_CONTROL_FIELD}`}
              >
                <option value="">全部</option>
                {STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>
                    {STATUS_LABEL[status]}
                  </option>
                ))}
              </select>
            </label>
            {canWrite && (
              <Button icon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)} data-testid="rework-create">
                开返工单
              </Button>
            )}
          </div>
        </div>

        <p className="mb-3 shrink-0 text-xs text-neutral-500">
          返工成本按「返工报工」的计件金额计入质量成本，本页不产生金额；
          <Link href="/dashboard" className="ml-1 text-primary-600 hover:underline">
            去经营报表看质量成本
          </Link>
        </p>

        {actionError && (
          <p className="mb-3 text-sm text-red-600" data-testid="rework-action-error">
            {actionError}
          </p>
        )}

        {loadError && (
          <ListLoadError
            testId="rework-orders-load-error"
            message={loadError}
            onRetry={() => void load()}
            retrying={loading}
          />
        )}

        {/* issue #8056：加载态 = 通用表格骨架（#8036 / #8048 已验收口径：页面级三元），与本表 14 列对齐；
            不再印裸「加载中…」+ 空白表体。
            🔴 闸门 = `loading && 列表为空`：开工 / 完工 / 取消 / 筛选都会触发刷新，刷新时已有读数 ⇒
            表格照旧在场（不换骨架、行内动作按钮与其焦点不被摘掉 —— #8048 直出 `loading` 踩过的回归）。 */}
        {loading && visible.length === 0 ? (
          <TableSkeleton rows={8} columns={14} />
        ) : loadError ? null : visible.length === 0 ? (
          <EmptyState
            testId="rework-orders-empty"
            icon="file"
            title={statusFilter ? '这个状态下没有返工单' : '还没有返工单'}
            description={
              canWrite
                ? '售后单判定要返工时，点右上角「开返工单」填上售后单号。'
                : '售后判定要返工后，返工单会出现在这里。'
            }
          />
        ) : (
          <div data-testid="rework-table-scroll" className="overflow-x-auto">
            <table className="list-table w-full text-sm" data-testid="rework-orders-table">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr className="bg-neutral-50 text-left text-neutral-600">
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">返工单号</th>
                  {/* 主信息（来源 / 状态 / 原因）前置：14 列宽表在常见 1440 视口下需横滚，
                      把关键列放在首屏，关联单号与件信息留在横滚区。 */}
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">来源</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">状态</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">原因</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">关联售后单</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">关联加工单</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">工序</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">套号（展示）</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">件（帘种）</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">数量</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">发起人</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">开工</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">完工</th>
                  <th className="sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作</th>
                </tr></thead>
              
              <tbody>
                {pagedVisible.map((row) => {
                  // 行内动作（2026-11-09 用户裁定）：主行动按状态派生，「取消」逐条平铺（不再进 ⋯ 菜单）。
                  // 权限判定（`canWrite`）与状态机（`actionsFor`）一字未改。
                  const acts = canWrite ? actionsFor(row.status) : []
                  return (
                  <tr key={row.id} data-testid={`rework-row-${row.id}`} className="border-b border-neutral-100">
                    {/* 数据格一律单行（issue #10788）：缺 nowrap 时中文会被压成逐字竖排；
                        长文本列用 max-w + truncate + title，完整内容靠悬浮看。 */}
                    <td className="py-2 whitespace-nowrap font-mono font-medium text-neutral-900">{row.reworkNo}</td>
                    <td className="py-2 whitespace-nowrap text-neutral-600" data-testid={`rework-source-${row.id}`}>
                      {displayEnum(SOURCE_LABEL, row.source)}
                    </td>
                    <td className="py-2 whitespace-nowrap">
                      <span
                        data-testid={`rework-status-${row.id}`}
                        className={`whitespace-nowrap text-xs px-2 py-0.5 rounded-full ${STATUS_BADGE[row.status] ?? 'bg-neutral-100 text-neutral-500'}`}
                      >
                        {displayEnum(STATUS_LABEL, row.status)}
                      </span>
                    </td>
                    <td className="max-w-[220px] py-2 text-neutral-600">
                      <div
                        className="truncate"
                        data-testid={`rework-reason-${row.id}`}
                        title={row.reason || undefined}
                      >
                        {row.reason || '—'}
                      </div>
                    </td>
                    <td className="max-w-[180px] py-2 text-neutral-600" data-testid={`rework-ticket-${row.id}`}>
                      <div
                        className="truncate font-mono"
                        title={row.afterSalesTicketNo || row.afterSalesTicketId || undefined}
                      >
                        {row.afterSalesTicketNo || row.afterSalesTicketId || '—'}
                      </div>
                    </td>
                    <td className="max-w-[180px] py-2 text-neutral-600" data-testid={`rework-processing-${row.id}`}>
                      <div
                        className="truncate font-mono"
                        title={row.processingOrderNo ?? row.processingOrderId ?? undefined}
                      >
                        {row.processingOrderNo ?? row.processingOrderId ?? '—'}
                      </div>
                    </td>
                    <td className="py-2 whitespace-nowrap text-neutral-600" data-testid={`rework-operation-${row.id}`}>
                      {row.operationName || '—'}
                    </td>
                    <td className="max-w-[200px] py-2 text-neutral-600" data-testid={`rework-set-${row.id}`}>
                      <div className="truncate font-mono" title={row.setNo || undefined}>
                        {row.setNo || '—'}
                      </div>
                    </td>
                    <td className="py-2 whitespace-nowrap text-neutral-600" data-testid={`rework-position-${row.id}`}>
                      {row.positionName || '—'}
                    </td>
                    <td
                      className="py-2 whitespace-nowrap text-neutral-600 tabular-nums"
                      data-testid={`rework-qty-${row.id}`}
                    >
                      {row.qty == null ? '—' : row.qty}
                    </td>
                    <td className="py-2 whitespace-nowrap text-neutral-600" data-testid={`rework-initiator-${row.id}`}>
                      {row.workerName || row.createdByName || '—'}
                    </td>
                    <td className="py-2 whitespace-nowrap text-neutral-600">{fmt(row.startedAt)}</td>
                    <td className="py-2 whitespace-nowrap text-neutral-600">{fmt(row.completedAt)}</td>
                    <td className="sticky right-0 z-10 border-l border-neutral-200 bg-white py-2 pl-2 pr-3 text-left whitespace-nowrap">
                      {acts.length === 0 ? (
                        <span className="text-xs text-neutral-400">{isOpen(row) ? '—' : '已闭环'}</span>
                      ) : (
                        <div
                          className="flex flex-col items-start justify-start gap-1 whitespace-nowrap"
                          data-testid={`rework-actions-${row.id}`}
                        >
                          {acts.includes('start') ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => void runAction('start', row)}
                              data-testid={`rework-start-${row.id}`}
                            >
                              开工
                            </Button>
                          ) : acts.includes('complete') ? (
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => void runAction('complete', row)}
                              data-testid={`rework-complete-${row.id}`}
                            >
                              完工
                            </Button>
                          ) : null}
                          {acts.includes('cancel') && (
                            <RowActionLink
                              size="sm"
                              tone="danger"
                              disabled={busy}
                              data-testid={`rework-cancel-${row.id}`}
                              onClick={() => void runAction('cancel', row)}
                            >
                              取消
                            </RowActionLink>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {visibleTotal > 0 && (
          <Pagination
            current={listPage}
            pageSize={pageSize}
            total={visibleTotal}
            onChange={setListPage}
          />
        )}
      </PageCard>

      {/* 开单：售后单号必填（返工挂在售后单上），加工单号可选（知道是哪张加工单就填） */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="开返工单"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button loading={busy} onClick={() => void submitCreate()} data-testid="rework-create-submit">
              开单
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-neutral-600">
            已闭环或已驳回的售后单不能再开返工；同一张售后单同时只能有一张未完结的返工单。
          </p>
          <Input
            label="售后单号"
            data-testid="rework-form-ticket"
            value={formTicket}
            onChange={(e) => setFormTicket(e.target.value)}
            placeholder="例如：SH-20261023-0001"
          />
          <Input
            label="返工原因"
            data-testid="rework-form-reason"
            value={formReason}
            onChange={(e) => setFormReason(e.target.value)}
            placeholder="例如：客户反馈帘头褶皱不齐"
          />
          <Input
            label="关联加工单号（可留空）"
            data-testid="rework-form-processing"
            value={formProcessing}
            onChange={(e) => setFormProcessing(e.target.value)}
            placeholder="例如：JG-20261023-0008"
          />
          {formError && (
            <p className="text-sm text-red-600" data-testid="rework-form-error">
              {formError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  )
}
