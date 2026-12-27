'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import Badge from '@/components/ui/Badge'
import { cn, formatFullDateTime } from '@/lib/utils'
import {
  FUNNEL_EMPTY,
  orderSessionApi,
  sessionEventLabel,
  sessionStageLabel,
  shortSessionId,
  type OrderSessionStage,
} from '@/lib/order-funnel'

/** 与漏斗卡同一时间窗（近一周），条数固定 —— 常驻面只留一行摘要。 */
const SESSION_DAYS = 7
const SESSION_LIMIT = 8

function stageVariant(stage: OrderSessionStage['stage']): 'success' | 'danger' | 'info' | 'warning' | 'default' {
  switch (stage) {
    case 'paid':
      return 'success'
    case 'cancelled':
      return 'danger'
    case 'created':
      return 'info'
    case 'human':
      return 'warning'
    default:
      return 'default'
  }
}

/**
 * 最近会话阶段（issue #9712，父单 #9682）：消费 V230 显式事件，把 `cancelled` 与
 * 「最新事件」摆到界面上。
 *
 * 数据源 = `GET /api/admin/agent/orders/funnel/sessions`（issue #9708 的读面）：阶段由服务端
 * 推导（`paid > cancelled > created > human > ai_replied > arrived`），本组件**不重算**。
 *
 * 常驻面克制（产品原则 P1）：默认**折叠**，只渲染一行摘要（条数 + 已取消数 + 展开入口）；
 * 逐条 DOM 在折叠态**不渲染**（不是 CSS 隐藏）。展开后 `max-h + overflow-y-auto`，不随条数长高。
 *
 * 三态与漏斗卡同纪律：读取中 ⇒ 摘要写「读取中…」；失败 ⇒ 具名错误 + 重试，**绝不画成空态**；
 * 真为空 ⇒ 「近 7 天没有会话」。
 */
export default function OrderSessionStageTable() {
  const [rows, setRows] = useState<OrderSessionStage[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      const response = await orderSessionApi.list(SESSION_DAYS, SESSION_LIMIT)
      const payload = response.data
      if (payload?.success && Array.isArray(payload.data)) {
        setRows(payload.data)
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

  const cancelledCount = rows?.filter((row) => row.stage === 'cancelled').length ?? 0
  const canExpand = !!rows && rows.length > 0

  let summary: string
  if (failed && !rows) {
    summary = '读取失败'
  } else if (loading && !rows) {
    summary = `近 ${SESSION_DAYS} 天 · 读取中…`
  } else if (rows && rows.length === 0) {
    summary = `近 ${SESSION_DAYS} 天没有会话`
  } else {
    summary = `近 ${SESSION_DAYS} 天 · 最近 ${rows?.length ?? 0} 个会话`
    if (cancelledCount > 0) {
      summary += ` · 已取消 ${cancelledCount}`
    }
  }

  return (
    <section
      data-testid="order-session-stage"
      className="mt-4 rounded-xl border border-neutral-200 bg-white p-4 shadow-card"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-neutral-800">最近会话阶段</h3>
          <p data-testid="order-session-stage-summary" className="mt-0.5 text-xs text-neutral-600">
            {summary}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {failed && (
            <button
              type="button"
              data-testid="order-session-stage-retry"
              onClick={() => void load()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary-600 hover:bg-neutral-50 hover:text-primary-700"
            >
              <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
              重试
            </button>
          )}
          {canExpand && (
            <button
              type="button"
              data-testid="order-session-stage-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary-600 hover:bg-neutral-50 hover:text-primary-700"
            >
              {expanded ? '收起' : '查看明细'}
              <ChevronDown className={cn('h-3 w-3 transition-transform', expanded && 'rotate-180')} />
            </button>
          )}
        </div>
      </div>

      {failed && (
        <p data-testid="order-session-stage-error" role="alert" className="mt-2 text-xs text-red-600">
          会话阶段读取失败 —— 不是「没有会话」，读数当前不可信
        </p>
      )}

      {/* 折叠态**不渲染**表行：不是 CSS 隐藏（常驻面克制 P1 的机器读数） */}
      {expanded && canExpand && (
        <div
          data-testid="order-session-stage-list"
          className="mt-3 max-h-64 overflow-y-auto overflow-x-auto"
        >
          <table className="list-table w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-100 text-neutral-600">
                <th className="whitespace-nowrap py-1.5 pr-3 font-normal">会话</th>
                <th className="whitespace-nowrap py-1.5 pr-3 font-normal">阶段</th>
                <th className="whitespace-nowrap py-1.5 pr-3 font-normal">最新事件</th>
                <th className="whitespace-nowrap py-1.5 pr-3 font-normal">订单号</th>
                <th className="whitespace-nowrap py-1.5 font-normal">最近时间</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.sessionId}
                  data-testid={`session-stage-row-${row.sessionId}`}
                  className="border-b border-neutral-50 last:border-0"
                >
                  <td className="py-1.5 pr-3 text-neutral-600" title={row.sessionId}>
                    {shortSessionId(row.sessionId)}
                  </td>
                  <td className="py-1.5 pr-3">
                    <Badge variant={stageVariant(row.stage)}>{sessionStageLabel(row.stage)}</Badge>
                  </td>
                  <td className="py-1.5 pr-3">
                    {row.latestEventStage ? (
                      <span
                        className={cn(
                          row.latestEventStage === 'cancelled' ? 'text-red-600' : 'text-neutral-700',
                        )}
                      >
                        {sessionEventLabel(row.latestEventStage)}
                      </span>
                    ) : (
                      <span className="text-neutral-600">{FUNNEL_EMPTY}</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 text-neutral-600">
                    {row.orderNo ?? <span className="text-neutral-600">{FUNNEL_EMPTY}</span>}
                  </td>
                  <td className="py-1.5 text-neutral-600">
                    {formatFullDateTime(row.latestEventAt ?? row.lastAiAt ?? row.lastUserAt ?? row.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
