'use client'

import { useCallback, useEffect, useState } from 'react'
import { HelpCircle, RefreshCw } from 'lucide-react'
import {
  FUNNEL_EMPTY,
  formatFunnelCount,
  formatFunnelRate,
  funnelGates,
  funnelReady,
  orderFunnelApi,
  resolveThresholds,
  type FunnelGate,
  type OrderFunnel,
} from '@/lib/order-funnel'
import { cn } from '@/lib/utils'

/** 固定 7 天：与工作台「近一周」口径一致；1/30 天切换等企业设置出来再加。 */
const FUNNEL_DAYS = 7

export interface OrderFunnelAiSummary {
  /** 「AI 接待占比」卡的标题（来自 `@/lib/dashboard-cards` 注册表）。 */
  title: string
  /** `aiSessionRate`；`null` = 读不到 ⇒ `—`，不是 0%。 */
  rate: number | null
  /** 活跃会话数；`null` = 读不到 ⇒ `—`。 */
  activeSessions: number | null
}

function gateValueText(gate: FunnelGate): string {
  const fmt = (v: number | null) =>
    v == null ? FUNNEL_EMPTY : gate.key === 'sessions' ? String(v) : formatFunnelRate(v)
  return `${fmt(gate.current)} / ${fmt(gate.target)}`
}

/**
 * AI 下单漏斗 + 开闸进度条（issue #9697，父单 #9682）。
 *
 * 数据源 = `GET /api/admin/agent/orders/funnel`（#9694）。门槛由企业「调整门槛」改（`system:manage`）；
 * 达标后可「开启 AI 自主下单」（#9702）：开启后 KF **语义升级不再转人工**（AI 先处理），
 * 超时/失败/空正文仍转，明确要人工 / 高风险词仍转（#9704）；`order_create` 下单行为不变。
 *
 * 四态（与工作台其它读数同纪律，issue #6701）：
 * ① 加载中 ⇒ 骨架；② 失败且无数据 ⇒ 「加载失败」+ 重试；
 * ③ 读到 0 ⇒ 显示 0（真 0 不是失败）；④ 比率/计数读不到（null）⇒ `—`，**绝不画 0**。
 */
export default function OrderFunnelCard({ aiSummary }: { aiSummary?: OrderFunnelAiSummary }) {
  const [data, setData] = useState<OrderFunnel | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [toggling, setToggling] = useState(false)
  const [gateError, setGateError] = useState<string | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [form, setForm] = useState({ sessions: '', aiOrderRate: '', aiPaidRate: '' })

  const load = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      const response = await orderFunnelApi.get(FUNNEL_DAYS)
      const payload = response.data
      if (payload?.success && payload.data) {
        setData(payload.data)
      } else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const gates = funnelGates(data)
  const ready = funnelReady(data)
  const thresholds = resolveThresholds(data)
  const sessions = data?.sessions ?? null

  const startEdit = () => {
    const t = resolveThresholds(data)
    setForm({
      sessions: String(t.sessions),
      aiOrderRate: (t.aiOrderRate * 100).toString(),
      aiPaidRate: (t.aiPaidRate * 100).toString(),
    })
    setEditError(null)
    setEditing(true)
  }

  /** 百分数输入 → 0..1 小数；非法值先在本层拦（服务端仍会 422 兜底）。 */
  const saveGates = async () => {
    const sessions = Number(form.sessions)
    const orderPct = Number(form.aiOrderRate)
    const paidPct = Number(form.aiPaidRate)
    if (!Number.isInteger(sessions) || sessions < 1) {
      setEditError('样本量需为 ≥1 的整数')
      return
    }
    if (!Number.isFinite(orderPct) || orderPct < 0 || orderPct > 100) {
      setEditError('建单率需在 0–100 之间')
      return
    }
    if (!Number.isFinite(paidPct) || paidPct < 0 || paidPct > 100) {
      setEditError('支付率需在 0–100 之间')
      return
    }
    setSaving(true)
    setEditError(null)
    try {
      const response = await orderFunnelApi.updateGates({
        sessions,
        // 百分比 → 0..1，保留 4 位小数
        aiOrderRate: Math.round(orderPct * 100) / 10_000,
        aiPaidRate: Math.round(paidPct * 100) / 10_000,
      })
      const payload = response.data
      if (payload?.success && payload.data) {
        setData((prev) => (prev ? { ...prev, thresholds: payload.data } : prev))
        setEditing(false)
      } else {
        setEditError(payload?.error?.message ?? '保存失败')
      }
    } catch {
      setEditError('保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  /** 开闸 / 关闸（issue #9702）：未达标时服务端 422，文案带差在哪，原样显示。 */
  const toggleEnabled = async (next: boolean) => {
    setToggling(true)
    setGateError(null)
    try {
      const response = await orderFunnelApi.updateEnabled(next)
      const payload = response.data
      if (payload?.success && payload.data) {
        setData((prev) => (prev ? { ...prev, thresholds: payload.data } : prev))
      } else {
        setGateError(payload?.error?.message ?? '操作失败')
      }
    } catch (error) {
      const message = (error as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setGateError(typeof message === 'string' && message ? message : '操作失败，请稍后重试')
    } finally {
      setToggling(false)
    }
  }

  const funnelRows = [
    { key: 'sessions', label: '进线会话', count: sessions, rate: null as number | null },
    { key: 'aiOrders', label: 'AI 建单', count: data?.aiOrders ?? null, rate: data?.aiOrderRate ?? null },
    { key: 'aiPaid', label: 'AI 支付', count: data?.aiPaidOrders ?? null, rate: data?.aiPaidRate ?? null },
  ]

  return (
    <section
      data-testid="order-funnel-card"
      className="h-full rounded-xl border border-primary-200/70 bg-white p-4 shadow-card"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-neutral-800">AI 接待与转化</h3>
            {aiSummary && (
              <span
                data-testid="dashboard-card-ai-service-rate"
                className="inline-flex flex-wrap items-center gap-x-1.5 rounded-full bg-accent-50 px-2.5 py-1 text-xs leading-none text-accent-700"
              >
                <span>{aiSummary.title}</span>
                <b className="text-xs font-semibold text-accent-700">
                  {aiSummary.rate == null ? FUNNEL_EMPTY : `${aiSummary.rate}%`}
                </b>
                <span className="text-accent-600/70">
                  活跃会话 {aiSummary.activeSessions == null ? FUNNEL_EMPTY : aiSummary.activeSessions}
                </span>
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-neutral-500">
            近 {FUNNEL_DAYS} 天 · 会话 → 建单 → 支付；开闸门槛：{thresholds.sessions} 会话 /{' '}
            {formatFunnelRate(thresholds.aiOrderRate)} 建单 / {formatFunnelRate(thresholds.aiPaidRate)} 支付
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          aria-label="刷新 AI 下单漏斗"
          className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-50 hover:text-neutral-600"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
        </button>
      </div>

      {failed && !data ? (
        <div data-testid="order-funnel-error" className="rounded-lg bg-neutral-50 px-3 py-6 text-center">
          <p className="text-xs text-neutral-500">漏斗数据加载失败</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-2 text-xs font-medium text-primary-600 hover:text-primary-700"
          >
            重新加载
          </button>
        </div>
      ) : !data ? (
        <div data-testid="order-funnel-skeleton" className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-neutral-200" />
          ))}
        </div>
      ) : (
        <>
          {/* 漏斗三段：条宽 = 该段 / 会话数（会话段 = 100%） */}
          <div className="space-y-2">
            {funnelRows.map((row) => {
              const width =
                sessions != null && sessions > 0 && row.count != null
                  ? Math.max(0, Math.min(100, (row.count / sessions) * 100))
                  : 0
              return (
                <div key={row.key} data-testid={`funnel-row-${row.key}`}>
                  <div className="mb-1 flex items-baseline justify-between text-xs">
                    <span className="text-neutral-600">{row.label}</span>
                    <span className="font-medium text-neutral-800">
                      {formatFunnelCount(row.count)}
                      {row.rate !== null && (
                        <span className="ml-1.5 font-normal text-neutral-400">
                          {formatFunnelRate(row.rate)}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-neutral-100">
                    <div
                      className="h-full rounded-full bg-primary-500"
                      style={{ width: `${width}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-500">
            <span>
              人工介入{' '}
              <span className="font-medium text-neutral-800">{formatFunnelCount(data.humanSessions)}</span>
            </span>
            <span>
              未归因订单{' '}
              <span className="font-medium text-neutral-800">{formatFunnelCount(data.unattributedOrders)}</span>
            </span>
          </div>

          {/* 开闸进度：三条默认门槛 */}
          <div className="mt-3 border-t border-neutral-100 pt-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <span className="text-xs font-medium text-neutral-700">AI 自动下单条件</span>
                <button
                  type="button"
                  onClick={() => setHelpOpen((v) => !v)}
                  aria-expanded={helpOpen}
                  aria-controls="funnel-help"
                  aria-label="查看 AI 自动下单条件说明"
                  data-testid="funnel-help-toggle"
                  className="rounded-full p-0.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-600"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={startEdit}
                  data-testid="funnel-edit-gates"
                  className="text-xs font-medium text-primary-600 hover:text-primary-700"
                >
                  调整门槛
                </button>
                {thresholds.enabled ? (
                  <span
                    data-testid="funnel-enabled"
                    className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700"
                  >
                    已开启
                  </span>
                ) : (
                  <span
                    data-testid="funnel-ready"
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-medium',
                      ready ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700',
                    )}
                  >
                    {ready ? '条件已满足' : '未达标'}
                  </span>
                )}
                {thresholds.enabled ? (
                  <button
                    type="button"
                    onClick={() => void toggleEnabled(false)}
                    disabled={toggling}
                    data-testid="funnel-disable"
                    className="text-xs font-medium text-neutral-500 hover:text-neutral-700 disabled:opacity-60"
                  >
                    关闭
                  </button>
                ) : ready ? (
                  <button
                    type="button"
                    onClick={() => void toggleEnabled(true)}
                    disabled={toggling}
                    data-testid="funnel-enable"
                    className="rounded bg-primary-600 px-2 py-0.5 text-xs font-medium text-white disabled:opacity-60"
                  >
                    开启 AI 自主下单
                  </button>
                ) : null}
              </div>
            </div>

            {helpOpen && (
              <div
                id="funnel-help"
                data-testid="funnel-help"
                className="mb-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-neutral-600"
              >
                <p className="font-medium text-neutral-700">开启后，AI 可以先接待客户，并直接帮客户下单。</p>
                <p className="mt-1">
                  三项都满足才建议开启：① 近 7 天有足够多的客户来咨询（当前门槛 {thresholds.sessions} 个会话）；
                  ② AI 能把咨询转成订单（建单率 ≥ {formatFunnelRate(thresholds.aiOrderRate)}）；
                  ③ 这些订单能收到钱（支付率 ≥ {formatFunnelRate(thresholds.aiPaidRate)}）。
                </p>
                <p className="mt-1">
                  没满足时先别开，避免 AI 接了单却成不了；开启后遇到明确要人工、高风险、超时或失败，仍会转人工，下单规则不变。
                </p>
              </div>
            )}

            {gateError && (
              <p data-testid="funnel-gate-error" className="mb-2 text-xs text-red-600">
                {gateError}
              </p>
            )}

            {editing && (
              <div data-testid="funnel-gates-form" className="mb-3 rounded-lg bg-neutral-50 p-3">
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-xs text-neutral-500">
                    会话数
                    <input
                      value={form.sessions}
                      onChange={(e) => setForm({ ...form, sessions: e.target.value })}
                      inputMode="numeric"
                      data-testid="gate-input-sessions"
                      className="mt-1 w-full rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-800"
                    />
                  </label>
                  <label className="text-xs text-neutral-500">
                    建单率 %
                    <input
                      value={form.aiOrderRate}
                      onChange={(e) => setForm({ ...form, aiOrderRate: e.target.value })}
                      inputMode="decimal"
                      data-testid="gate-input-aiOrderRate"
                      className="mt-1 w-full rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-800"
                    />
                  </label>
                  <label className="text-xs text-neutral-500">
                    支付率 %
                    <input
                      value={form.aiPaidRate}
                      onChange={(e) => setForm({ ...form, aiPaidRate: e.target.value })}
                      inputMode="decimal"
                      data-testid="gate-input-aiPaidRate"
                      className="mt-1 w-full rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-800"
                    />
                  </label>
                </div>
                {editError && (
                  <p data-testid="funnel-gates-error" className="mt-2 text-xs text-red-600">
                    {editError}
                  </p>
                )}
                <div className="mt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveGates()}
                    disabled={saving}
                    data-testid="funnel-gates-save"
                    className="rounded bg-primary-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
                  >
                    {saving ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {gates.map((gate) => (
                <div key={gate.key} data-testid={`funnel-gate-${gate.key}`}>
                  <div className="mb-1 flex items-baseline justify-between text-xs">
                    <span className="text-neutral-500">{gate.label}</span>
                    <span className={gate.met ? 'text-emerald-600' : 'text-amber-600'}>
                      {gateValueText(gate)}
                    </span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-neutral-100">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        gate.met ? 'bg-emerald-500' : 'bg-amber-400',
                      )}
                      style={{ width: `${(gate.progress ?? 0) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
