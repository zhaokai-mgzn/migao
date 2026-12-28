'use client'
import { useClientListPage } from '@/lib/list-page'
import Pagination from '@/components/ui/Pagination'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Search, Trash2 } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import Button from '@/components/ui/Button'
import Input from '@/components/ui/Input'
import Select from '@/components/ui/Select'
import EmptyState from '@/components/ui/EmptyState'
import TableSkeleton from '@/components/ui/TableSkeleton'
import ListLoadError from '@/components/common/ListLoadError'
import { memoryApi, type MemoryRow, type MemoryStats } from '@/lib/memory-api'
import { settingsApi } from '@/lib/api'
import { usePermission } from '@/lib/permission'

/**
 * AI 记忆（管理端，issue #9725 F2）。
 *
 * 为什么要有这一页：`user_memories` 从 #2815 起就在写，但管理端**没有任何出口** ——
 * 「AI 记住了顾客什么 / 记错了能不能删」只能由 DBA 跑 SQL 回答。本页把「按用户查看 + 删除」变成可操作的一屏。
 *
 * 口径：
 * - 只按 `userId` 精确查（不提供全租户导出）：记忆是个人画像，避免批量外泄；
 * - 读失败**不画成空态**（`ListLoadError`），「读不到」不能被读成「没有记忆」；
 * - 删除前二次确认；删除后从列表移除，失败则保留并报错（不假装删掉了）。
 */
const AGENT_OPTIONS = [
  { value: '', label: '全部维度' },
  { value: 'xiaobu', label: '智能客服（C 端）' },
  { value: 'mibao', label: '生意管家（B 端）' },
]

const TYPE_LABELS: Record<string, string> = {
  preference: '偏好',
  fact: '事实',
  feedback: '反馈',
  reference: '参考',
}

/** 记忆键 → 中文标签（R4/R11：代码标识符不得直接上屏；未收录一律显示「偏好项」）。 */
const KEY_LABELS: Record<string, string> = {
  curtain_style: '窗帘风格',
  curtain_color: '颜色偏好',
  shade_requirement: '遮光需求',
  window_size: '常用尺寸',
  curtain_length: '窗帘长度',
  budget_range: '预算区间',
  install_method: '安装方式',
  processing_style: '加工偏好',
  purchase_unit: '购买单位',
  repurchase_intent: '复购意向',
  fabric_preference: '面料偏好',
  room_type: '房间类型',
  frequent_function: '常用功能',
  preferred_workflow: '操作顺序',
  default_warehouse: '默认仓库',
  processing_preference: '加工偏好',
  shipping_preference: '发货偏好',
  report_preference: '报表偏好',
  staff_assignment_preference: '派工偏好',
  product_category_focus: '经营品类',
  notification_preference: '提醒偏好',
  work_schedule: '工作时间',
}

function keyLabel(key: string): string {
  return KEY_LABELS[key] ?? '偏好项'
}

function formatTime(value: string | null): string {
  if (!value) return '—'
  return value.replace('T', ' ').slice(0, 19)
}

export default function MemoriesPage() {
  const { has } = usePermission()
  const canManage = has('system:manage')

  const [userId, setUserId] = useState('')
  const [agentType, setAgentType] = useState('')
  const [rows, setRows] = useState<MemoryRow[]>([])
  // issue #10561：列表统一每页 20 条（客户端分页；超出一页翻页查看）。
  const { page: listPage, setPage: setListPage, pageItems: pagedRows, total: rowsTotal, pageSize } = useClientListPage(rows)
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [deletingId, setDeletingId] = useState('')
  const [memoryEnabled, setMemoryEnabled] = useState(true)
  const [savingSwitch, setSavingSwitch] = useState(false)
  const [switchError, setSwitchError] = useState('')
  // F4 读数（issue #9725）：租户级聚合；读不到时显式说「暂不可用」，不画 0
  const [stats, setStats] = useState<MemoryStats | { unavailable: true } | null>(null)

  useEffect(() => {
    if (!canManage) return
    memoryApi
      .stats()
      .then((res) => setStats(res.data?.data ?? null))
      .catch(() => setStats({ unavailable: true }))
  }, [canManage])

  useEffect(() => {
    if (!canManage) return
    settingsApi
      .getAiConfig()
      .then((res) => {
        const value = res.data?.data?.memoryEnabled
        if (typeof value === 'boolean') setMemoryEnabled(value)
      })
      .catch(() => {
        // 读不到开关就按默认开展示：开关是治理面附加项，不阻塞本页主功能
      })
  }, [canManage])

  const toggleMemory = async (next: boolean) => {
    setSavingSwitch(true)
    setSwitchError('')
    try {
      await settingsApi.updateAiConfig({ memoryEnabled: next })
      setMemoryEnabled(next)
    } catch {
      setSwitchError('记忆开关保存失败，请稍后重试')
    } finally {
      setSavingSwitch(false)
    }
  }

  const load = useCallback(async () => {
    const target = userId.trim()
    if (!target) return
    setLoading(true)
    setError('')
    try {
      const res = await memoryApi.list(target, agentType || undefined)
      setRows(res.data?.data ?? [])
      setSearched(true)
    } catch {
      // 读失败不清空列表、不置空态：那会把「读不到」画成「没有记忆」
      setError('AI 记忆读取失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [userId, agentType])

  const remove = async (row: MemoryRow) => {
    if (!window.confirm(`确定删除这条记忆吗？\n${row.key}：${row.value}`)) return
    setDeletingId(row.id)
    setError('')
    try {
      await memoryApi.remove(row.id)
      setRows((prev) => prev.filter((item) => item.id !== row.id))
    } catch {
      setError('删除失败，记忆仍保留；请稍后重试')
    } finally {
      setDeletingId('')
    }
  }

  if (!canManage) {
    return (
      <div className="space-y-4 p-6" data-testid="memories-page">
        <EmptyState
          title="仅管理员可用"
          description="AI 记忆是顾客或员工的个人画像，只有管理员可以查看与删除。"
          icon="inbox"
          testId="memories-forbidden"
        />
      </div>
    )
  }

  return (
    <div className="space-y-4 p-6" data-testid="memories-page">
      <Link
        href="/settings"
        className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
      >
        <ArrowLeft className="h-4 w-4" />
        返回企业设置
      </Link>

      <PageHeader
        title="AI 记忆"
        subtitle="AI 记住的顾客/员工偏好。按用户精确查询，确认记错或不该记的可删除；删除会写操作日志。"
      />

      {stats && 'unavailable' in stats && (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
          data-testid="memories-readout-unavailable"
        >
          AI 记忆读数暂不可用（不影响下方查询与删除）
        </div>
      )}

      {stats && !('unavailable' in stats) && (
        <div
          className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600"
          data-testid="memories-readout"
        >
          <span>
            本企业累计记忆 <strong className="text-neutral-900">{stats.total}</strong> 条
          </span>
          {stats.byAgentType.map((row) => (
            <span key={row.agentType}>
              {row.agentType === 'mibao' ? '生意管家' : '智能客服'} <strong className="text-neutral-900">{row.count}</strong> 条
            </span>
          ))}
          <span className="text-xs text-neutral-500">只统计本企业；不含个人记忆内容</span>
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <label className="flex items-start gap-3 text-sm text-neutral-700">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-neutral-300"
            checked={memoryEnabled}
            disabled={savingSwitch}
            onChange={(e) => void toggleMemory(e.target.checked)}
            data-testid="memory-switch"
          />
          <span>
            <span className="font-medium text-neutral-800">启用 AI 长期记忆</span>
            <span className="mt-1 block text-xs text-neutral-500">
              关闭后 AI 不再写入新记忆、也不注入已有记忆；已有记忆仍可在这里查看和删除。
            </span>
          </span>
        </label>
        {switchError && (
          <p className="mt-2 text-xs text-red-600" data-testid="memory-switch-error">
            {switchError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <Input
            label="用户 ID"
            placeholder="C 端填顾客微信标识；B 端填员工账号"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            data-testid="memories-user-id"
          />
          <Select
            label="维度"
            options={AGENT_OPTIONS}
            value={agentType}
            onChange={(e) => setAgentType(e.target.value)}
            data-testid="memories-agent-type"
          />
          <div className="flex items-end gap-2">
            <Button
              onClick={() => void load()}
              disabled={loading || !userId.trim()}
              icon={<Search className="h-4 w-4" />}
              data-testid="memories-search"
            >
              查询
            </Button>
          </div>
        </div>
        {!userId.trim() && (
          <p className="mt-2 text-xs text-neutral-500">先填用户 ID 再查询；不提供全租户导出。</p>
        )}
      </div>

      {error && (
        <ListLoadError
          testId="memories-load-error"
          message={error}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {loading && (
        <div data-testid="memories-loading">
          <TableSkeleton rows={5} columns={6} />
        </div>
      )}

      {!loading && searched && !error && rows.length === 0 && (
        <EmptyState
          title="该用户没有 AI 记忆"
          description="没有抽取到词表内的稳定偏好，或记忆已被删除。"
          icon="search"
          testId="memories-empty"
        />
      )}

      {!loading && rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="list-table w-full text-sm">
            <thead className="bg-neutral-50 text-neutral-600">
              <tr className="bg-neutral-50 text-left text-neutral-600">
                <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">维度</th>
                <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">类型</th>
                <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">记忆</th>
                <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">重要度</th>
                <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">更新时间</th>
                <th className="sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作</th>
              </tr></thead>
            
            <tbody>
              {pagedRows.map((row) => (
                <tr key={row.id} className="border-t border-neutral-100" data-testid={`memory-row-${row.id}`}>
                  <td className="px-4 py-3 text-neutral-600">
                    {row.agentType === 'mibao' ? '生意管家' : '智能客服'}
                  </td>
                  <td className="px-4 py-3 text-neutral-600">{TYPE_LABELS[row.type] ?? '其他'}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-neutral-800">{keyLabel(row.key)}</div>
                    <div className="text-neutral-600">{row.value}</div>
                  </td>
                  <td className="px-4 py-3 text-neutral-600">{row.importance ?? '—'}</td>
                  <td className="px-4 py-3 text-neutral-500">{formatTime(row.updatedAt)}</td>
                  <td className="sticky right-0 border-l border-neutral-100 bg-white px-4 py-3 text-left">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="text-red-600"
                      disabled={deletingId === row.id}
                      onClick={() => void remove(row)}
                      data-testid={`memory-delete-${row.id}`}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      删除
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && rowsTotal > 0 && (
        <Pagination
          current={listPage}
          pageSize={pageSize}
          total={rowsTotal}
          onChange={setListPage}
        />
      )}
    </div>
  )
}
