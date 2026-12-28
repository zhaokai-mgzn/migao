'use client'
import { formatBusinessLocale } from '@/lib/timezone'
import { LIST_PAGE_SIZE } from '@/lib/list-page'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import Button from '@/components/ui/Button'
import Input from '@/components/ui/Input'
import Select from '@/components/ui/Select'
import Pagination from '@/components/ui/Pagination'
import EmptyState from '@/components/ui/EmptyState'
import TableSkeleton from '@/components/ui/TableSkeleton'
import ListLoadError from '@/components/common/ListLoadError'
import { auditApi } from '@/lib/audit-api'
import {
  AUDIT_RESOURCE_OPTIONS,
  auditActionLabel,
  auditActorName,
  auditDetailText,
} from '@/lib/audit-text'
import type { AuditLogEntry } from '@/types'

/**
 * 操作日志（issue #9631 / 安全基线 P1-3；业务化改版 = issue #10561）。
 *
 * 2026-12-26 用户裁定：
 * - 从「企业基础设置」摘出，作为一级菜单「组织管理」下的二级菜单；
 * - 列表字段固定为：时间 / 操作人 / 动作 / 结果 / 操作详情 / IP；
 * - 操作详情必须是业务员工看得懂的完整描述（谁 对 哪个菜单 的 哪个功能模块 做了什么动作），
 *   不出现机器枚举、Controller 方法名或 JSON 片段。
 *
 * 口径：
 * - 登录 / 登录失败 / 登出 / 各业务写操作都在这里（`action` 筛选可分别看）；
 * - 时间范围按自然日选，边界取本机时区 `+08:00`；
 * - 读失败不画成空态（`ListLoadError`），否则「读不到」会被读成「没有可疑操作」。
 */
const ACTION_OPTIONS = [
  { value: '', label: '全部动作' },
  { value: 'login', label: '登录' },
  { value: 'login_failed', label: '登录失败' },
  { value: 'logout', label: '退出登录' },
  { value: 'create', label: '新建' },
  { value: 'update', label: '修改' },
  { value: 'delete', label: '删除' },
  { value: 'confirm_payment', label: '确认收款' },
  { value: 'refund', label: '退款' },
  { value: 'cancel', label: '取消' },
]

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
  const formatted = formatBusinessLocale(value, { hour12: false })
  return formatted === '—' ? value : formatted
}

/**
 * 操作结果（安全基线 P1-3 补强）：**成功与失败在安全上是两回事**。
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

function OutcomeBadge({ item }: { item: AuditLogEntry }) {
  const outcome = outcomeOf(item)
  if (outcome === 'unknown') return <span className="text-neutral-400">—</span>
  const failed = outcome === 'failed'
  return (
    <span
      className={`rounded px-2 py-0.5 text-xs whitespace-nowrap ${
        failed ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
      }`}
    >
      {failed ? '失败' : '成功'}
    </span>
  )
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
    <div className="space-y-4 p-6" data-testid="audit-logs-page">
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
            累计操作记录 <strong className="text-neutral-900">{summary.total}</strong> 条
          </span>
          <span>
            其中未成功 <strong className="text-neutral-900">{summary.failed}</strong> 条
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
        <PageHeader
          title="操作日志"
          subtitle="谁对哪个菜单、哪个功能做了什么，一看就懂；登录、退出和各项业务改动都会留痕。"
        />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
          <Select
            label="动作"
            options={ACTION_OPTIONS}
            value={draft.action}
            onChange={(e) => setDraft({ ...draft, action: e.target.value })}
          />
          <Select
            label="功能模块"
            options={AUDIT_RESOURCE_OPTIONS}
            value={draft.resourceType}
            onChange={(e) => setDraft({ ...draft, resourceType: e.target.value })}
          />
          <Input
            label="操作人账号"
            placeholder="输入操作人账号"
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
            只看未成功
          </label>
          <Button onClick={applyFilters}>查询</Button>
          <Button variant="ghost" onClick={resetFilters}>
            重置
          </Button>
          <div className="ml-auto">
            <Button
              variant="secondary"
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() => void load()}
              disabled={loading}
            >
              刷新
            </Button>
          </div>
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
            <TableSkeleton rows={8} columns={6} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="inbox"
              title="暂无操作记录"
              description="当前筛选条件下没有记录。登录、退出与各项业务改动都会实时留痕。"
              testId="audit-logs-empty"
            />
          ) : (
            <div className="overflow-x-auto">
            <table className="list-table min-w-full text-sm">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr className="bg-neutral-50 text-left text-neutral-600">
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">时间</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作人</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">动作</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">结果</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作详情</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">IP</th>
                </tr></thead>
              
              <tbody className="divide-y divide-neutral-100">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-600">
                      {formatTime(item.createdAt)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-900">
                      {auditActorName(item)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">
                        {auditActionLabel(item)}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <OutcomeBadge item={item} />
                    </td>
                    <td
                      className="px-4 py-3 min-w-[320px] whitespace-normal text-neutral-700"
                      data-testid={`audit-detail-${item.id}`}
                    >
                      {auditDetailText(item)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-500">
                      {item.ipAddress || '—'}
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
