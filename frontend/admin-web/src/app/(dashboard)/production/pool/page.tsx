'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, Layers, RefreshCw, XCircle, Zap } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { extractApiErrorMessage, toastRequestError } from '@/lib/api-error'
import { poolBoardApi } from '@/lib/api'
import { Badge, Button, Card, PageHeader, SELECT_CONTROL, RowActionLink } from '@/components/ui'
import { cn } from '@/lib/utils'
import {
  batchCandidateOrderIds,
  batchGroups,
  buildPoolRequest,
  formatDeliveryDaysLeft,
  formatMeters,
  formatRequiredDeliveryDate,
  formatWaitHours,
  isStockSatisfiable,
  mustSurfaceDispatchError,
  previewSummaryRows,
  singleDispatchLines,
  singleDispatchLinesOfOrder,
  singleDispatchOrders,
  stockBlockedOrderIds,
  type SingleDispatchOrder,
} from '@/lib/pool-board'
import { isUrgentFlag, urgentBadgeText } from '@/lib/order-urgency'
import type { PoolBoard, PoolDispatchResult, PoolPreview, ProcessorOption } from '@/types'

/** 池化的等待阈值（小时）—— 传给服务端，服务端回显在 `maxWaitHours` */
const MAX_WAIT_HOURS = 24

/**
 * 批量派单 `/production/pool`（issue #5177；命名与去内部隐喻见 #5576）—— 消费 #5169 已交付的三个端点：
 *
 * ```
 * GET  /api/admin/production/pool            读面（含加急插队区 + 物料分组）
 * POST /api/admin/production/pool/preview    成批预览（服务端算米数）
 * POST /api/admin/production/pool/dispatch   派单
 * ```
 *
 * ## 🔴 排序：服务端唯一口径，本页**一处都不重排**
 *
 * 服务端排序键 = 到货日升序（`null` 最后）→ `waitHours` 降序 → `waitingSince` 升序 → `orderId` 升序。
 * 「加急优先」**不是**用渲染位置表达的（issue #7943：主操作 = 成批合并置顶，「加急 / 外发」区在其后）——
 * 它落在**两份服务端有序数组**上：`groups`（成批候选）与 `urgentLines` + `outsourcedLines`
 * （逐单立即派，拼接序见 `singleDispatchLines`）。
 * 前端**不得**再加一个 `.sort()`（那是第二份会漂的口径，`migao-dev-flow` §15 点名的 bug 类）。
 *
 * ## 🔴 米数：全部原样渲染服务端值（**五个都是服务端聚合**）
 *
 * `formulaMeters` / `pooledPlannedMeters` / `savedMeters` / `perOrderPlannedMeters` /
 * `poolingGainMeters` 一个都不在浏览器里重算 —— 要求是「口径必须与落账逐值相等」。
 * ⚠️ `perOrderPlannedMeters` 是**一个数**（**逐单派**的应领**合计**，对照读数），
 * **不是** orderId → 米数 的映射 ⇒ 预览区**没有**逐单明细表（预览 API 不下发逐单明细）。
 *
 * ## 加急插队 = 同一个端点 + 单订单 + `pooled:false`（一个动作）
 *
 * 加急单**不进池**（不是成批候选）⇒ 混进 `pooled:true` 的批会被整批拒绝（422，不静默少派），
 * 该拒绝文案必须**看得见**（本页把它渲染在红色错误条里，不只靠一次 toast）。
 */
export default function ProductionPoolPage() {
  const [board, setBoard] = useState<PoolBoard | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [preview, setPreview] = useState<PoolPreview | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [results, setResults] = useState<PoolDispatchResult[] | null>(null)
  /**
   * 外发承接方 + 回厂日（issue #7723）：**整批一个**（粒度 = 整单外发）。
   *
   * 留空 = 本厂自做（请求体不带这两个键，与改造前逐字相同）。加工厂档案复用供应商
   * （`type = processor`），下拉走派单同码的 `GET /production/pool/processors`。
   */
  const [processors, setProcessors] = useState<ProcessorOption[]>([])
  /**
   * 「承接方」档案**拉过一次**（issue #7955）—— 引导链接只在**确认确实没有加工厂**之后才摆：
   * 请求在飞的那几十毫秒里先闪一句「还没有加工厂？」就是**说假话**（有的租户其实有档案）。
   */
  const [processorsLoaded, setProcessorsLoaded] = useState(false)
  const [processorId, setProcessorId] = useState('')
  const [returnDate, setReturnDate] = useState('')
  const consignee = { processorSupplierId: processorId || null, expectedDeliveryDate: returnDate || null }
  const [dispatchError, setDispatchError] = useState('')
  const [dispatching, setDispatching] = useState(false)
  /** 正在单派的订单 id（按钮级 loading，避免连点重复派单） */
  const [singlePending, setSinglePending] = useState<string | null>(null)
  /**
   * 超时未派**逐单明细**是否展开。
   *
   * 🔴 默认**折叠**：告警常驻面只占**一行摘要**（旧形态是每单一行红字的常驻大红块 ——
   * 10 单就吃掉整屏，把真正要操作的「可合并的待派订单」挤出首屏）。折叠态下明细
   * **不渲染**（不是 CSS 隐藏）⇒「不占屏」是可断言的机器读数。
   */
  const [showOverdueDetail, setShowOverdueDetail] = useState(false)

  /**
   * 勾选中的**池行**（`orderId` + `itemId`）。
   *
   * 🔴 派单请求体必须**逐行带指派**（issue #6408）：空指派 ⇒ 服务端 `buildDesignations`
   * 直接返回空 ⇒ 池级排料求解器一次都不跑 ⇒ 不落扣料行、「预计节省」恒 0.00。
   * 取值口径复用成批候选的**唯一入口** `batchGroups`（不在这里另写一份 `groups` 遍历）。
   */
  const selectedLines = useMemo(
    () => batchGroups(board).flatMap((g) => g.lines).filter((l) => selectedIds.includes(l.orderId)),
    [board, selectedIds],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await poolBoardApi.getBoard({ maxWaitHours: MAX_WAIT_HOURS })
      setBoard(res.data?.data ?? null)
    } catch (e) {
      toastRequestError(e, '加载批量派单失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // 承接方下拉：拉不到不阻塞派单（留空 = 本厂自做），只在控制台留痕
  useEffect(() => {
    void (async () => {
      try {
        const res = await poolBoardApi.processors()
        setProcessors(res.data?.data ?? [])
      } catch (e) {
        console.error(e)
      } finally {
        setProcessorsLoaded(true)
      }
    })()
  }, [])

  // 勾选订单 ⇒ 调 /preview（预览是「这批派下去会领多少料」的唯一真值来源）
  useEffect(() => {
    if (selectedLines.length === 0) {
      setPreview(null)
      setPreviewError('')
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await poolBoardApi.preview(buildPoolRequest(selectedLines, true, consignee))
        if (cancelled) return
        setPreview(res.data?.data ?? null)
        setPreviewError('')
      } catch (e) {
        if (cancelled) return
        setPreview(null)
        setPreviewError(dispatchErrorText(e, '合并预览失败'))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [selectedLines])

  const toggleOrder = (orderId: string) => {
    setSelectedIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    )
  }

  const reloadAfterDispatch = async () => {
    setSelectedIds([])
    setPreview(null)
    await load()
  }

  /**
   * **整单**立即派单（`pooled:false`）—— 一个订单一个动作，不批（issue #7974）。
   *
   * 🔴 入参是**订单级视图**（{@link SingleDispatchOrder}）而不是一行：改前表格按套渲染、
   * 每套一个按钮，看起来像「逐套派」而实际派整单 ⇒ 展示与动作的粒度与语义不一致。
   *
   * 🔴 issue #7968：派单是**订单级动作**（服务端一单一加工单）⇒ 批次指派也必须**整单逐行**：
   * 取该订单在逐单派表里的全部行，而不是只带某一行 —— 只带一行 ⇒ 其余成品帘
   * 在加工单快照里没有 `batchNo`、也不落批次台账（整单派出、只有一套领料）。
   */
  const dispatchSingle = async (order: SingleDispatchOrder) => {
    const lines = singleDispatchLinesOfOrder(board, order.orderId)
    // 看板可能已被刷新 / 该单已不在表里 ⇒ 退回该订单级视图里的行（不让请求退化成空指派 = #6408 的缺陷形态）
    const designated: { orderId: string; itemId: string }[] =
      lines.length > 0 ? lines : order.lines
    setSinglePending(order.orderId)
    setDispatchError('')
    try {
      const res = await poolBoardApi.dispatch(buildPoolRequest(designated, false, consignee))
      const rows = res.data?.data ?? []
      setResults(rows)
      const done = rows.find((r) => r.success)
      if (done) {
        // **结果可见**：toast 里带加工单号（不是只说一句「成功」）
        toast.success(`整单派单成功：${done.processingOrderNo ?? '-'}`)
        await reloadAfterDispatch()
      } else {
        toast.error(rows[0]?.message || '整单派单失败')
      }
    } catch (e) {
      const text = dispatchErrorText(e, '整单派单失败')
      setDispatchError(text)
      setResults(null)
      toastRequestError(e, text)
    } finally {
      setSinglePending(null)
    }
  }

  /** 一键成批派单（`pooled:true`）—— 加急单混进来会被**整批拒绝**（422） */
  const dispatchBatch = async () => {
    if (selectedIds.length === 0) return
    setDispatching(true)
    setDispatchError('')
    try {
      const res = await poolBoardApi.dispatch(buildPoolRequest(selectedLines, true, consignee))
      const rows = res.data?.data ?? []
      setResults(rows)
      const okCount = rows.filter((r) => r.success).length
      if (okCount > 0) {
        toast.success(`合并派单完成：${okCount} 单`)
        await reloadAfterDispatch()
      } else {
        toast.error('合并派单失败')
      }
    } catch (e) {
      // 加急单混进池化批 ⇒ 422 VALIDATION_ERROR（整批拒绝）—— 文案必须看得见
      const text = dispatchErrorText(e, '合并派单失败')
      setDispatchError(text)
      setResults(null)
      toastRequestError(e, text)
    } finally {
      setDispatching(false)
    }
  }

/** 加急 / 外发 = **同一件事**（不进池、逐单立即派）⇒ 一张表、一条取值口径（issue #7943） */
  const singleOrders = singleDispatchOrders(board)
  const groups = batchGroups(board)
  const warnings = board?.warnings ?? []

  /**
   * 缺料的订单（issue #7091）—— 勾选与「全选」都按**订单**粒度判（见 `stockBlockedOrderIds`）。
   * 数据集约定：一张单可能横跨两个料组（布 + 纱），只要有一行缺料，整单派出去必被服务端拒绝。
   */
  const stockBlocked = stockBlockedOrderIds(board)

  /**
   * **成批候选**的全部订单 id —— 「全选」的唯一取值口径（走 `batchCandidateOrderIds`，
   * 不在这里另写一份 `groups` 遍历）。
   *
   * 🔴 加急单在 `urgentLines`（插队区），**不是**成批候选 ⇒ 全选**勾不到**它；
   * 缺料行（`stockSatisfiable === false`）按订单粒度剔除 —— 全选不得勾出一批注定被拒的派单
   * （issue #7091；否则「全选 14 单 → 一键合并派单」必失败这个现场会原样复发）。
   */
  const candidateIds = batchCandidateOrderIds(board)
  const allSelected = candidateIds.length > 0 && candidateIds.every((id) => selectedIds.includes(id))

  /** 全选 / 取消全选（跨**全部料组**的成批候选并集） */
  const toggleAll = () => setSelectedIds(allSelected ? [] : candidateIds)

  /** 超时未派告警：`overdueCount > 0` 且服务端给了逐单文案 */
  const hasOverdue = (board?.overdueCount ?? 0) > 0 && warnings.length > 0
  const maxWaitHours = board?.maxWaitHours ?? MAX_WAIT_HOURS
  /** 最久的等待时长（展示用聚合：只取服务端 `waitHours` 的最大值，不重算业务口径） */
  const longestWaitHours = warnings.reduce((max, w) => Math.max(max, w.waitHours), 0)

  /**
   * 订单 id → 单号（**纯展示映射**，只做「键 → 单号」，不重算任何业务数）。
   *
   * <p>🔴 必须**跨看板刷新累积**，不能每次渲染从当前看板派生：派单成功后那一单就**离开看板**了
   * （它已有加工单 ⇒ 不再进池），而派单**结果行**恰恰要显示「你刚派走的是哪一单」——
   * 从当前看板派生 ⇒ 那几行的单号正好查不到、回落成订单 id（实测被
   * `production-pool-urgent.test.tsx` 抓到：结果行渲染成 `u1`）。累积后刷新不会抹掉历史。</p>
   *
   * <p>🔴 issue #7943：累积源含**逐单立即派的全部行**（`singleDispatchLines` = 加急 + 外发）——
   * 改前只累积 `urgentLines`，外发单派完同样离开看板 ⇒ 它的结果行退化成订单 id。</p>
   */
  const [orderNoById, setOrderNoById] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!board) return
    const lines = [...singleDispatchLines(board), ...(board.groups ?? []).flatMap((g) => g.lines ?? [])]
    setOrderNoById((prev) => {
      const next = { ...prev }
      let changed = false
      for (const l of lines) {
        if (next[l.orderId] !== l.orderNo) {
          next[l.orderId] = l.orderNo
          changed = true
        }
      }
      // 无变化 ⇒ 返回同一引用，避免无谓重渲染（本 effect 依赖 board，刷新频繁）
      return changed ? next : prev
    })
  }, [board])

  return (
    <div className="space-y-4 p-6">
      {/* 页头 + 状态条（issue #10726：刷新并入状态条行，不再独占一行） */}
      <div className="shrink-0">
        <PageHeader
          title={
            <span className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-primary-600" />
              批量派单
            </span>
          }
          subtitle={<>待派订单按料（商品 × 颜色 × 门幅）合并 —— 同料合并领料，减少接头损耗；<strong>加急 / 外发单不参与合并，立即单独派单</strong></>}
        />

        {/*
          顶部状态条：最长等待 / 待派订单 / 加工明细 / 加急 / 超时未派。

          #6588：原「合并派单开关 未开启」徽标已删 —— 那是**只读**的服务端缺省值
          （`ProductionPoolViews.Pool.poolingEnabled`），既不可点、也没有出口，摆成「开关」只会引来
          「在哪开启？」（用户 2026-10-09 逐字提问）。**合并是页面上的动作**：勾选订单 → 一键合并派单。
          ⚠️ 接口字段 `poolingEnabled` 契约未动（只不再上屏）。
        */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-white border border-neutral-200 rounded-lg p-3 text-sm">
          <span data-testid="pool-status-max-wait" className="text-neutral-600">
            最长等待 <span className="font-mono text-neutral-900">{board?.maxWaitHours ?? MAX_WAIT_HOURS}</span> 小时
          </span>
          <span data-testid="pool-status-order-count" className="text-neutral-600">
            待派订单 <span className="font-mono text-neutral-900">{board?.orderCount ?? 0}</span> 单
          </span>
          <span data-testid="pool-status-line-count" className="text-neutral-600">
            加工明细 <span className="font-mono text-neutral-900">{board?.lineCount ?? 0}</span> 行
          </span>
          <span data-testid="pool-status-urgent-count" className="text-neutral-600">
            加急订单 <span className="font-mono text-neutral-900">{board?.urgentCount ?? 0}</span> 单
          </span>
          <span
            data-testid="pool-status-overdue-count"
            className={cn('font-medium', (board?.overdueCount ?? 0) > 0 ? 'text-red-600' : 'text-neutral-600')}
          >
            超时未派 <span className="font-mono">{board?.overdueCount ?? 0}</span> 单
          </span>
          <div className="ml-auto">
            <Button variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="w-4 h-4 mr-1.5" />
              刷新
            </Button>
          </div>
        </div>
      </div>

      {/*
        超时未派告警 —— **一行摘要常驻 + 逐单明细按需展开**。

        旧形态是「每单一行红字」的常驻大红块：10 单就吃掉整屏，且服务端文案自带单号与
        等待时长（与摘要重复）⇒ 把真正要操作的「可合并的待派订单」挤出首屏。
        现在常驻面只有一行（条数 + 阈值 + 最久等待，数字全部来自服务端），
        逐单明细折叠时**不渲染**、展开时高度封顶 + 内部滚动 —— 页面高度不随超时单数增长。
      */}
      {hasOverdue && (
        <div data-testid="pool-warnings" className="rounded-lg border border-amber-200 bg-amber-50/60">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
            <span className="text-sm text-neutral-800">
              <span className="font-medium">{warnings.length}</span> 单已超过最长等待 <span className="font-mono">{maxWaitHours}</span> 小时
            </span>
            <span className="text-xs text-neutral-500">最久已等 {formatWaitHours(longestWaitHours)}</span>
            <button
              type="button"
              onClick={() => setShowOverdueDetail((v) => !v)}
              aria-expanded={showOverdueDetail}
              data-testid="pool-warnings-toggle"
              className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs text-neutral-600 transition-colors hover:bg-amber-100 hover:text-neutral-900 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
            >
              {showOverdueDetail ? '收起明细' : '查看明细'}
              <ChevronDown
                className={cn('w-3.5 h-3.5 transition-transform', showOverdueDetail && 'rotate-180')}
              />
            </button>
          </div>

          {showOverdueDetail && (
            <div className="border-t border-amber-200/60 bg-white/50 max-h-56 overflow-y-auto overflow-x-auto">
              <table className="list-table w-full text-xs">
                <thead className="bg-neutral-50 text-neutral-600">
                  <tr className="bg-neutral-50 text-left text-neutral-600">
                    <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap w-44">单号</th>
                    <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap w-32">已等待</th>
                    <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">建议</th>
                  </tr></thead>
                
                <tbody>
                  {warnings.map((w) => (
                    <tr
                      key={w.orderId}
                      data-testid={`pool-warning-${w.orderId}`}
                      className="border-t border-neutral-100 text-neutral-600"
                    >
                      <td className="px-3 py-1.5 font-mono text-neutral-900">{w.orderNo}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-amber-700 whitespace-nowrap">
                        {formatWaitHours(w.waitHours)}
                      </td>
                      <td className="px-3 py-1.5 text-neutral-500">{w.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 全量请求失败（403 / 422 等）的文案（不只靠 toast） */}
      {mustSurfaceDispatchError(dispatchError) && (
        <div
          data-testid="pool-dispatch-error"
          className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700"
        >
          派单被拒绝：{dispatchError}
        </div>
      )}

      {loading && !board ? (
        <div className="bg-white border border-neutral-200 rounded-lg px-4 py-16 text-center text-neutral-400">
          加载中…
        </div>
      ) : (
        <>
          {/*
            ── 成批区 ─────────────────────────────────────────────────────────────
            按 `groups` 渲染物料分组（服务端已排好序）；组内 `lines` 同样按接口顺序。
          */}
          <Card>
            <div className="p-5" data-testid="pool-groups-section">
              <div
                data-testid="pool-groups-header"
                className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <Layers className="w-4 h-4 shrink-0 text-primary-600" />
                  <h2 className="text-sm font-medium text-neutral-900">可合并的待派订单（按料分组）</h2>
                  <span className="min-w-0 text-xs text-neutral-500">
                    {groups.length} 个料组 / 已选 {selectedIds.length} 单 —— 本批派给：
                    {processors.find((p) => p.id === processorId)?.name ?? '本厂自做'}（在下方「加急 / 外发」区选择）
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    onClick={toggleAll}
                    disabled={candidateIds.length === 0}
                    data-testid="pool-select-all"
                  >
                    {allSelected ? '取消全选' : candidateIds.length > 0 ? `全选 ${candidateIds.length} 单` : '全选'}
                  </Button>
                  <Button
                    onClick={() => void dispatchBatch()}
                    disabled={selectedIds.length === 0}
                    loading={dispatching}
                    data-testid="pool-dispatch-batch"
                  >
                    一键合并派单
                  </Button>
                </div>
              </div>

              {groups.length === 0 ? (
                <div className="px-4 py-10 text-center text-neutral-400 text-sm">当前没有可合并的待派订单</div>
              ) : (
                <div className="space-y-4">
                  {groups.map((group, gi) => (
                    <div
                      key={group.materialKey}
                      data-testid={`pool-group-${gi}`}
                      className="border border-neutral-200 rounded-lg overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-neutral-50 px-4 py-2 text-sm">
                        {/*
                          🔴 issue #6523：标题渲染**展示名**（服务端下发的 `materialLabel` = 商品名 × 颜色/门幅）。
                          `materialKey`（`productId|skuCode`，productId 是 UUID）是机器键 —— 它继续承载
                          React `key` 与分组判据，**不上屏**：原样渲染就是把这个内部标识摆给商家看
                          （真机实测 2026-10-08：「可合并的待派订单（按料分组）」的组标题成了
                          `a61daac33e1a49974577d3ca81c4500b|SD07演示-2.8-8141273`）。
                          `data-testid`（`pool-group-<i>`）保持不变。
                        */}
                        <span className="min-w-0 font-medium text-neutral-800">{group.materialLabel}</span>
                        <span className="whitespace-nowrap text-neutral-500">
                          {group.orderCount} 单 / 需求 <span className="font-mono">{formatMeters(group.requiredMeters)}</span> 米
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        {/* 390 下 7 列不能靠 w-full 硬挤：表格保持最小宽度，在卡片内横向滚动
                            （issue #10399）；页面级 scrollWidth 仍不变。 */}
                        <table className="list-table w-full min-w-[900px] text-sm">
                          <thead className="bg-neutral-50 text-neutral-600">
                            <tr className="bg-neutral-50 text-left text-neutral-600">
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap w-10" />
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">单号</th>
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">物料（商品 × 颜色 × 门幅）</th>
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">需求米数</th>
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">等待时长</th>
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">加急标记</th>
                              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">交付日期</th>
                            </tr></thead>
                          
                          <tbody>
                            {/* ⚠️ 顺序 = 接口给的数组顺序，不重排 */}
                            {group.lines.map((line) => (
                              <tr
                                key={`${line.orderId}-${line.itemId}`}
                                data-testid={`pool-line-${line.orderId}`}
                                className={cn(
                                  'border-t border-neutral-100',
                                  selectedIds.includes(line.orderId) ? 'bg-primary-50/40' : 'hover:bg-neutral-50'
                                )}
                              >
                                <td className="px-3 py-2">
                                  {/*
                                    issue #7091：缺料行**禁用勾选**。提示做成**行内标记**（不是顶部横幅）
                                    —— 它跟着行数增长，常驻面不得随条数长高（§31 P1）；
                                    文案只说事实与该做什么（§31 P4），不念同屏已有的列（§31 P2）。
                                  */}
                                  <input
                                    type="checkbox"
                                    aria-label={`选择订单 ${line.orderNo}`}
                                    checked={selectedIds.includes(line.orderId)}
                                    disabled={stockBlocked.has(line.orderId)}
                                    onChange={() => toggleOrder(line.orderId)}
                                    className="w-4 h-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-40"
                                  />
                                </td>
                                <td className="px-3 py-2 font-mono text-neutral-900 whitespace-nowrap">{line.orderNo}</td>
                                <td className="px-3 py-2 text-neutral-700">
                                  {line.productName}
                                  <span className="text-neutral-400 ml-1.5">{line.skuCode || '-'}</span>
                                  {!isStockSatisfiable(line) && (
                                    <span
                                      data-testid={`pool-line-stock-hint-${line.orderId}`}
                                      className="block text-xs text-amber-600"
                                    >
                                      库存不足，先入库
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right font-mono text-neutral-900">
                                  {formatMeters(line.requiredMeters)}
                                </td>
                                <td className="px-3 py-2 text-right text-neutral-600">
                                  {formatWaitHours(line.waitHours)}
                                </td>
                                <td className="px-3 py-2">
                                  {isUrgentFlag(line) ? <Badge variant="warning">{urgentBadgeText(line)}</Badge> : (
                                    <span className="text-xs text-neutral-400">{urgentBadgeText(line)}</span>
                                  )}
                                </td>
                                <td
                                  className={cn(
                                    'px-3 py-2 whitespace-nowrap',
                                    line.overdue ? 'text-red-600' : 'text-neutral-600'
                                  )}
                                >
                                  {formatRequiredDeliveryDate(line.requiredDeliveryDate)}
                                  {line.requiredDeliveryDate && (
                                    <span className="text-xs text-neutral-400 ml-1.5">
                                      {formatDeliveryDaysLeft(line.deliveryDaysLeft)}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* 成批预览（勾选后自动调 /preview）：**服务端算**，前端只渲染 */}
              {selectedIds.length > 0 && (
                <div
                  data-testid="pool-preview"
                  className="mt-4 border border-primary-200 bg-primary-50/40 rounded-lg p-4"
                >
                  {previewError ? (
                    <p className="text-sm text-red-600" data-testid="pool-preview-error">
                      合并预览失败：{previewError}
                    </p>
                  ) : !preview ? (
                    <p className="text-sm text-neutral-400">正在预览…</p>
                  ) : (
                    <>
                      <div className="text-sm font-medium text-neutral-900 mb-2">
                        成批预览（{preview.orderCount} 单 · 指派规则 {preview.assignmentRule}）
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {previewSummaryRows(preview).map((row) => (
                          <div key={row.label} className="bg-white rounded border border-neutral-200 p-2.5">
                            <div className="text-xs text-neutral-500">{row.label}</div>
                            <div className="font-mono text-neutral-900 mt-0.5">{row.value} 米</div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </Card>

          {/*
            ── 加急 / 外发区（issue #7943：两张卡合并成**一张表**）────────────────────────
            两件事同属「**不参与合并、逐单立即派**」：加急 = 立刻单派；外发 = 立刻单派，
            但**必须先选承接方**（未选时该行按钮不可用，服务端也会 422）。
            改前是两张几乎同列的卡（两个标题 + 两个空态 + 各一张表 + 一个「先在上方选承接方」
            却指不到实处的提示）—— 同一件事摆了两遍，还把主操作（成批合并）挤到页尾。
            现在：**成批区置顶**（主操作），本区在其后、**一张表**。

            🔴 行 = **订单**（issue #7974）：一张多套订单只有**一行、一个按钮**，
            行内列出该单全部套的物料与米数（`singleDispatchOrders` 归并）。
            行序 = 订单的**首次出现序**（加急段在前、外发段在后 —— 即 `singleDispatchLines` 的拼接序）；
            两段各自已是服务端 `POOL_LINE_ORDER` 排好的 ⇒ 前端**不重排**（同 §排序口径）。
          */}
          <Card>
            <div className="p-5" data-testid="pool-urgent-section">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Zap className="w-4 h-4 shrink-0 text-amber-600" />
                <h2 className="text-sm font-medium text-neutral-900">加急 / 外发订单（不参与合并，整单立即派）</h2>
                <span className="text-xs text-neutral-500">
                  加急 {board?.urgentCount ?? 0} 单 · 外发 {board?.outsourcedCount ?? 0} 单 —— 不参与合并，一张订单一派；
                  外发单先选承接方，再点「立即派单」
                </span>
              </div>
              {/*
                承接方 + 回厂日（issue #7723）：**派单的属性**，不是作业单的属性 —— 单派与成批派共用
                同一组值（不新增第二份状态）。留空 = 本厂自做（请求体不带这两个键）。
              */}
              <div
                data-testid="pool-consignee"
                className="mb-3 flex flex-wrap items-end gap-4 rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-sm text-neutral-600 whitespace-nowrap">承接方</label>
                  <select
                    aria-label="承接方"
                    value={processorId}
                    onChange={(e) => setProcessorId(e.target.value)}
                    className={cn(SELECT_CONTROL, 'min-w-[160px]')}
                  >
                    <option value="">本厂自做</option>
                    {processors.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  {/*
                    issue #7955（用户 2026-10-27 现场提问「这里的承接方需要在哪添加」）：
                    下拉里只有「本厂自做」= **死路** —— 加工厂档案在「供应商」页（类型选「加工厂（外发作业）」），
                    只在**确认没有加工厂档案**时给这条入口；有档案时不摆无用引导。
                  */}
                  {processorsLoaded && processors.length === 0 && (
                    <Link
                      href="/suppliers"
                      data-testid="pool-processor-empty-link"
                      className="text-xs text-primary-600 hover:underline whitespace-nowrap"
                    >
                      还没有加工厂？去供应商新建 →
                    </Link>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-sm text-neutral-600 whitespace-nowrap">回厂日</label>
                  <input
                    type="date"
                    aria-label="回厂日"
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="h-9 rounded border border-neutral-300 bg-white px-3 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                  />
                </div>
                <span className="text-xs text-neutral-500">
                  发给外部加工厂时填写，再点该单「立即派单」；留空 = 本厂自做（加工厂档案在「供应商」里把类型设为加工厂）
                </span>
              </div>
              {singleOrders.length === 0 ? (
                <div className="px-4 py-8 text-center text-neutral-400 text-sm">当前没有加急或外发待派订单</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="list-table w-full text-sm" data-testid="pool-urgent-table">
                    <thead className="bg-neutral-50 text-neutral-600">
                      <tr className="bg-neutral-50 text-left text-neutral-600">
                        <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">单号</th>
                        <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
                          成品帘（套数 / 物料 / 米数）
                        </th>
                        <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">等待时长</th>
                        <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">标记</th>
                        <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">交付日期</th>
                        {/* 右缘冻结（issue #6717）：宽表里「操作」列不得落到默认视口外 */}
                        <th className="sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作</th>
                      </tr></thead>
                    
                    <tbody>
                      {/* ⚠️ 行 = **订单**（不是订单套）；顺序 = `singleDispatchOrders` 的订单序（服务端首次出现序），不重排 */}
                      {singleOrders.map((order) => (
                        <tr
                          key={order.orderId}
                          data-testid={
                            order.isOutsourced
                              ? `pool-outsourced-line-${order.orderId}`
                              : `pool-line-${order.orderId}`
                          }
                          className="border-t border-neutral-100 hover:bg-neutral-50"
                        >
                          <td className="px-4 py-2.5 font-mono text-neutral-900 align-top">
                            {order.orderNo}
                          </td>
                          <td
                            className="px-4 py-2.5 text-neutral-700"
                            data-testid={`pool-order-sets-${order.orderId}`}
                          >
                            <div className="text-xs text-neutral-500 mb-1">
                              {order.lines.length} 套成品帘
                            </div>
                            <ul className="space-y-0.5">
                              {order.lines.map((line) => (
                                <li
                                  key={line.itemId}
                                  data-testid={`pool-order-set-${order.orderId}-${line.itemId}`}
                                  className="flex flex-wrap items-baseline gap-x-2"
                                >
                                  <span className="text-neutral-700">{line.productName}</span>
                                  <span className="text-neutral-400 text-xs">{line.skuCode || '-'}</span>
                                  <span className="font-mono text-neutral-900">
                                    {formatMeters(line.requiredMeters)} 米
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td className="px-4 py-2.5 text-right text-neutral-600">
                            {formatWaitHours(order.waitHours)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="inline-flex items-center gap-1">
                              {order.isOutsourced && <Badge variant="info">外发</Badge>}
                              {order.isUrgent ? (
                                <Badge variant="warning">{urgentBadgeText(order)}</Badge>
                              ) : order.isOutsourced ? null : (
                                <span className="text-xs text-neutral-400">{urgentBadgeText(order)}</span>
                              )}
                            </span>
                          </td>
                          <td
                            className={cn(
                              'px-4 py-2.5 whitespace-nowrap',
                              order.overdue ? 'text-red-600' : 'text-neutral-600'
                            )}
                          >
                            {formatRequiredDeliveryDate(order.requiredDeliveryDate)}
                            {order.requiredDeliveryDate && (
                              <span className="text-xs text-neutral-400 ml-1.5">
                                {formatDeliveryDaysLeft(order.deliveryDaysLeft)}
                              </span>
                            )}
                          </td>
                          <td className="sticky right-0 z-10 border-l border-neutral-100 bg-white px-4 py-2.5 text-left align-top">
                            <RowActionLink
                              size="sm"
                              disabled={(order.isOutsourced && !processorId) || singlePending === order.orderId}
                              onClick={() => void dispatchSingle(order)}
                              data-testid={
                                order.isOutsourced
                                  ? `pool-outsourced-dispatch-${order.orderId}`
                                  : `pool-dispatch-single-${order.orderId}`
                              }
                            >
                              {singlePending === order.orderId ? '派单中…' : '立即派单'}
                            </RowActionLink>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        </>
      )}

      {/* 派单逐单结果 —— **结果可见**：成功显示加工单号，失败显示 message */}
      {results && results.length > 0 && (
        <Card>
          <div className="p-5" data-testid="pool-dispatch-results">
            <h2 className="text-sm font-medium text-neutral-900 mb-3">派单结果</h2>
            <div className="space-y-2">
              {results.map((r) => (
                <div
                  key={r.orderRef}
                  data-testid={`pool-result-${r.orderRef}`}
                  className={cn(
                    'flex items-start gap-2 text-sm rounded border px-3 py-2',
                    r.success
                      ? 'bg-green-50 border-green-200 text-green-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  )}
                >
                  {r.success ? (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  )}
                  <span>
                    <span className="font-mono font-medium">
                      {orderNoById[r.orderRef] ?? r.orderRef}
                    </span>
                    {r.success ? (
                      <>
                        {' 已派单，加工单号 '}
                        <span className="font-mono font-medium">{r.processingOrderNo ?? '-'}</span>
                      </>
                    ) : (
                      <>
                        {' 派单失败：'}
                        {r.message || '未知原因'}
                        {r.suggestion ? <span className="text-neutral-500">（{r.suggestion}）</span> : null}
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}

/**
 * 请求级失败的文案（拦截器已把服务端 message 装进 Error；这里再兜一层）。
 *
 * 🔴 与 `src/lib/pool-board.ts` 的 `mustSurfaceDispatchError` 是**同一格的另一半**：
 * 本函数负责「拿到文案」，那个函数负责「非空就必须上屏」。两者都不得被静默吞掉
 * （「整批显式拒绝，不静默少派」—— PR-080 判据 3）。
 *
 * 🔴 **2026-10-17 收口**（用户逐字「这个错误提示非常低级，用户完全看不懂，得把报错原因用
 * 业务文案写清楚，而不是技术语言」）：改前这里是 `e.message` —— 而 axios 错误的 `.message`
 * 是**传输层读数**（`Request failed with status code 422`），服务端的业务原因躺在
 * `error.response.data.error.message` 里、却被这一行丢掉 ⇒ 页面上只剩技术语言。
 * 现在走共享原语 `extractApiErrorMessage`：服务端文案优先，**传输层原文一律不上屏**，
 * 没有服务端文案时落到业务话术 `fallback`。
 */
function dispatchErrorText(e: unknown, fallback: string): string {
  return extractApiErrorMessage(e, fallback)
}
