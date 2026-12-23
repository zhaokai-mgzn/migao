'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import Button from '@/components/ui/Button'
import Input from '@/components/ui/Input'
import Select from '@/components/ui/Select'
import Pagination from '@/components/ui/Pagination'
import EmptyState from '@/components/ui/EmptyState'
import TableSkeleton from '@/components/ui/TableSkeleton'
import ListLoadError from '@/components/common/ListLoadError'
import { auditApi } from '@/lib/audit-api'
import { displayEnum } from '@/lib/enum-display'
import type { AuditLogEntry } from '@/types'

/**
 * 操作日志（issue #9631 / 安全基线 P1-3）。
 *
 * 为什么要有这一页：审计从 #9591 起就在写 `audit_logs`，但从没有任何**给人看**的出口 ——
 * 「谁在什么时候改了什么」只能由 DBA 跑 SQL 回答，等于没有。本页把这份表变成可查询的一屏。
 *
 * 口径：
 * - 登录 / 登录失败 / 登出 / 各业务写操作**都在这里**（`action` 筛选可分别看）；
 * - 时间范围按**自然日**选，边界取本机时区 `+08:00`（本页只服务国内商家，见 product 口径）；
 * - 读失败**不画成空态**（`ListLoadError`），否则「读不到」会被读成「没有可疑操作」——
 *   这在安全面上是**最危险**的一种假绿。
 */
const ACTION_OPTIONS = [
  { value: '', label: '全部动作' },
  { value: 'login', label: '登录' },
  { value: 'login_failed', label: '登录失败' },
  { value: 'logout', label: '登出' },
  { value: 'create', label: '新建' },
  { value: 'update', label: '修改' },
  { value: 'delete', label: '删除' },
  { value: 'confirm_payment', label: '确认收款' },
  { value: 'refund', label: '退款' },
  { value: 'cancel', label: '取消' },
]

const ACTION_LABELS: Record<string, string> = {
  login: '登录',
  login_failed: '登录失败',
  logout: '登出',
  create: '新建',
  update: '修改',
  delete: '删除',
  confirm_payment: '确认收款',
  refund: '退款',
  cancel: '取消',
}

/** 资源类型 → 中文（未收录的原样展示，不隐藏）。 */
const RESOURCE_LABELS: Record<string, string> = {
  auth: '登录态',
  order: '订单',
  employee: '员工',
  worker: '工人',
  customer: '客户',
  pricing: '价格',
  finance: '财务',
  settings: '设置',
  file: '文件',
  product: '商品',
}

interface DraftFilters {
  action: string
  resourceType: string
  userId: string
  start: string
  end: string
  /** 只看失败（issue #9639）：把「越权尝试 / 被拦下的导出 / 爆破」从成功记录里挑出来 */
  failedOnly: boolean
}

const EMPTY_DRAFT: DraftFilters = {
  action: '',
  resourceType: '',
  userId: '',
  start: '',
  end: '',
  failedOnly: false,
}

const PAGE_SIZE = 20

/** 日期（`YYYY-MM-DD`）→ 带 +08:00 的 ISO 边界；空 ⇒ undefined（不带该筛选）。 */
function dayBoundary(value: string, endOfDay: boolean): string | undefined {
  if (!value) return undefined
  return endOfDay ? `${value}T23:59:59+08:00` : `${value}T00:00:00+08:00`
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

/**
 * 操作结果（安全基线 P1-3 补强）：**成功与失败在安全上是两回事**。
 *
 * - 一次 `confirm_payment` 成功 = 正常业务；
 * - 一次它**失败** + `export` 被 429 拦下 + 十次 `login_failed` = 攻击或误操作的信号。
 *
 * 数据来源：切面写的 `details.success` / `details.error`（#9599）；
 * `login_failed` 由 AuthAuditLogger 写入、不带 success 字段，按动作语义判为失败；
 * 手写审计（入库标签 / 剧本 / 订单）没有该字段 ⇒ 显示「—」，**不猜**。
 */
type Outcome = 'success' | 'failed' | 'unknown'

function outcomeOf(item: AuditLogEntry): Outcome {
  if (item.action === 'login_failed') return 'failed'
  if (item.action === 'login' || item.action === 'logout') return 'success'
  const details = item.actionDetails
  if (details && typeof details === 'object' && 'success' in details) {
    return (details as { success?: unknown }).success === false ? 'failed' : 'success'
  }
  return 'unknown'
}

/** 失败原因（悬停可见）：`details.reason`（人工审计）或 `details.error`（切面）。 */
function failureReason(item: AuditLogEntry): string {
  const details = item.actionDetails
  if (!details || typeof details !== 'object') return ''
  const record = details as Record<string, unknown>
  const reason = record.reason ?? record.error
  return typeof reason === 'string' ? reason : ''
}

function OutcomeBadge({ item }: { item: AuditLogEntry }) {
  const outcome = outcomeOf(item)
  if (outcome === 'unknown') return <span className="text-neutral-400">—</span>
  const failed = outcome === 'failed'
  return (
    <span
      className={`rounded px-2 py-0.5 text-xs ${
        failed ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
      }`}
      title={failed ? failureReason(item) || undefined : undefined}
    >
      {failed ? '失败' : '成功'}
    </span>
  )
}

/** 详情摘要：只给一行，不把整份 JSON 铺在表格里（点开的完整内容不在本版范围）。 */
function summarize(details: unknown): string {
  if (details == null) return '—'
  const text = typeof details === 'string' ? details : JSON.stringify(details)
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
}

export default function AuditLogsPage() {
  const [draft, setDraft] = useState<DraftFilters>(EMPTY_DRAFT)
  const [applied, setApplied] = useState<DraftFilters>(EMPTY_DRAFT)
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<AuditLogEntry[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // F4 读数（issue #9723）：租户级累计 / 失败数 —— 只做两个 size=1 的聚合查询，不新增后端端点
  const [summary, setSummary] = useState<
    { total: number; failed: number } | { unavailable: true } | null
  >(null)

  const query = useMemo(
    () => ({
      page,
      size: PAGE_SIZE,
      action: applied.action || undefined,
      resourceType: applied.resourceType.trim() || undefined,
      userId: applied.userId.trim() || undefined,
      start: dayBoundary(applied.start, false),
      end: dayBoundary(applied.end, true),
      failedOnly: applied.failedOnly || undefined,
    }),
    [applied, page],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await auditApi.getAuditLogs(query)
      const data = res.data?.data
      setItems(data?.items ?? [])
      setTotal(data?.total ?? 0)
    } catch {
      // 🔴 读失败**不**清空列表、也**不**把 total 置 0：那会把「读不到」画成「没有记录」
      setError('操作日志读取失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    const loadSummary = async () => {
      try {
        const [all, failed] = await Promise.all([
          auditApi.getAuditLogs({ page: 1, size: 1 }),
          auditApi.getAuditLogs({ page: 1, size: 1, failedOnly: true }),
        ])
        if (!cancelled) {
          setSummary({
            total: all.data?.data?.total ?? 0,
            failed: failed.data?.data?.total ?? 0,
          })
        }
      } catch {
        // 读数失败**不吞掉**（read-failure 守卫）：如实显示「读数暂不可用」，
        // 也绝不把「读不到」画成 0 —— 0 会被读成「没有失败动作」。
        if (!cancelled) setSummary({ unavailable: true })
      }
    }
    void loadSummary()
    return () => {
      cancelled = true
    }
  }, [])

  const applyFilters = () => {
    setPage(1)
    setApplied(draft)
  }

  const resetFilters = () => {
    setDraft(EMPTY_DRAFT)
    setApplied(EMPTY_DRAFT)
    setPage(1)
  }

  return (
    <div className="space-y-6 p-6" data-testid="audit-logs-page">
      <Link
        href="/settings"
        className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
      >
        <ArrowLeft className="h-4 w-4" />
        返回企业设置
      </Link>

      <PageHeader
        title="操作日志"
        subtitle="谁在什么时候改了什么：登录、登出与所有写操作都会留痕，可按动作、资源、操作人与日期筛选。"
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void load()}
            disabled={loading}
          >
            刷新
          </Button>
        }
      />

      {summary && 'unavailable' in summary && (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
          data-testid="audit-readout-unavailable"
        >
          审计读数暂不可用（不影响下方列表）
        </div>
      )}

      {summary && !('unavailable' in summary) && (
        <div
          className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600"
          data-testid="audit-readout"
        >
          <span>
            累计审计记录 <strong className="text-neutral-900">{summary.total}</strong> 条
          </span>
          <span>
            其中失败 <strong className="text-neutral-900">{summary.failed}</strong> 条
          </span>
          <span>
            失败率{' '}
            <strong className="text-neutral-900">
              {summary.total === 0 ? '—' : `${((summary.failed / summary.total) * 100).toFixed(1)}%`}
            </strong>
            {summary.total === 0 && <span className="ml-1 text-xs text-neutral-500">（暂无记录）</span>}
          </span>
          <span className="text-xs text-neutral-500">只统计本企业；不含筛选条件</span>
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
          <Select
            label="动作"
            options={ACTION_OPTIONS}
            value={draft.action}
            onChange={(e) => setDraft({ ...draft, action: e.target.value })}
          />
          <Input
            label="资源类型"
            placeholder="如 order / employee"
            value={draft.resourceType}
            onChange={(e) => setDraft({ ...draft, resourceType: e.target.value })}
          />
          <Input
            label="操作人 ID"
            placeholder="用户 ID"
            value={draft.userId}
            onChange={(e) => setDraft({ ...draft, userId: e.target.value })}
          />
          <Input
            label="开始日期"
            type="date"
            value={draft.start}
            onChange={(e) => setDraft({ ...draft, start: e.target.value })}
          />
          <Input
            label="结束日期"
            type="date"
            value={draft.end}
            onChange={(e) => setDraft({ ...draft, end: e.target.value })}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-neutral-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-neutral-300"
              checked={draft.failedOnly}
              onChange={(e) => setDraft({ ...draft, failedOnly: e.target.checked })}
            />
            只看失败
          </label>
          <Button onClick={applyFilters}>查询</Button>
          <Button variant="ghost" onClick={resetFilters}>
            重置
          </Button>
        </div>
      </div>

      {error ? (
        <ListLoadError
          testId="audit-logs-load-error"
          message={error}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          {loading && items.length === 0 ? (
            <TableSkeleton rows={8} columns={8} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="inbox"
              title="暂无操作记录"
              description="当前筛选条件下没有审计记录。登录、登出与写操作都会实时留痕。"
              testId="audit-logs-empty"
            />
          ) : (
            // 表格自己再套一层 overflow-x-auto：与本仓 `list-table-nowrap-guard` 的
            // 「逃逸口必须紧邻 <table>」口径一致（守卫只在 table 前 300 字符内找逃逸口）
            <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">时间</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">操作人</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">动作</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">结果</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">资源</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">资源 ID</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">IP</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">详情</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-neutral-50">
                    <td className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {formatTime(item.createdAt)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {item.userName || item.userId || '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">
                        {displayEnum(ACTION_LABELS, item.action)}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <OutcomeBadge item={item} />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {displayEnum(RESOURCE_LABELS, item.resourceType)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-neutral-500">
                      {item.resourceId || '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-neutral-500">
                      {item.ipAddress || '—'}
                    </td>
                    <td className="max-w-[280px] truncate px-3 py-2 text-neutral-500" title={summarize(item.actionDetails)}>
                      {summarize(item.actionDetails)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}

      {!error && (
        <Pagination
          current={page}
          pageSize={PAGE_SIZE}
          total={total}
          onChange={setPage}
          showTotal
        />
      )}
    </div>
  )
}
