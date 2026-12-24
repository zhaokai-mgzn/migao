'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Plus, Search, RotateCcw, Wallet, ArrowDownCircle, ArrowUpCircle, TrendingUp, Download } from 'lucide-react'
import { financeApi } from '@/lib/api'
import { toastRequestError } from '@/lib/api-error'
import { usePermission } from '@/lib/permission'
import { paymentMethodText } from '@/lib/payment-method'
import { Button, DecimalInput, Input, Select, Pagination, Modal, Badge, PageCard, PageHeader, TableSkeleton } from '@/components/ui'
import { useDecimalValidity } from '@/components/ui/DecimalInput'
import type {
  FinanceTransaction,
  FinanceTransactionType,
  FinancePaymentMethod,
  FinanceSummary,
  ReceivableReconciliationItem,
} from '@/types'
import ListLoadError from '@/components/common/ListLoadError'
import {
  FinanceTransactionTypeLabels,
  FinancePaymentMethodLabels,
  FinanceTransactionStatusLabels,
} from '@/types'
import { cn } from '@/lib/utils'
import DateTimeCell from '@/components/common/DateTimeCell'
import StatementReconciliationPanel from '@/components/finance/StatementReconciliationPanel'
import { money } from '@/lib/money'

// 🔴 issue #6669 第 7 条：格式规则**不再在这里维护** —— 收敛到 `@/lib/money`（与计件工资页共用一处真值）。
// 本包装只保留财务域的**缺失值口径**（`null` ⇒ `¥0.00`，见各表格调用点）。
const fmtMoney = (n?: number) => money(n ?? 0)

// 将 Date 格式化为 YYYY-MM-DD（与 <input type="date"> 及后端时间参数一致）
function formatDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// 「本期」默认时间范围：自然月 = 本月 1 号 ~ 今天。
// 打开页面即填充开始/结束日期并生效，「本期收入/本期退款」统计口径对用户可见。
function getCurrentPeriod(): { startDate: string; endDate: string } {
  const today = new Date()
  const firstDay = new Date(today.getFullYear(), today.getMonth(), 1)
  return { startDate: formatDate(firstDay), endDate: formatDate(today) }
}

const CURRENT_PERIOD = getCurrentPeriod()

// 后端订单状态 → 中文（避免与前端 OrderStatus 枚举混用）
const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: '待付款',
  confirmed: '待发货',
  producing: '生产中',
  shipped: '已发货',
  completed: '已完成',
  cancelled: '已取消',
}

type TabKey = 'transactions' | 'summary' | 'reconciliation' | 'statement'

const tabs: { key: TabKey; label: string }[] = [
  { key: 'transactions', label: '资金流水' },
  { key: 'summary', label: '收支汇总' },
  { key: 'reconciliation', label: '应收对账' },
  { key: 'statement', label: '账单流水' },
]

export default function FinancePage() {
  // ===== 时间范围（summary / 三个 tab 共用），默认本期 = 本月1号~今天 =====
  const [startDate, setStartDate] = useState(CURRENT_PERIOD.startDate)
  const [endDate, setEndDate] = useState(CURRENT_PERIOD.endDate)
  const [appliedRange, setAppliedRange] = useState<{ startDate: string; endDate: string }>({ ...CURRENT_PERIOD })

  // ===== 收支汇总 =====
  const [summary, setSummary] = useState<FinanceSummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)

  // ===== 当前 tab =====
  const [tab, setTab] = useState<TabKey>('transactions')

  // ===== 资金流水 =====
  const [txns, setTxns] = useState<FinanceTransaction[]>([])
  const [txnLoading, setTxnLoading] = useState(false)
  const [txnTotal, setTxnTotal] = useState(0)
  const [txnPage, setTxnPage] = useState(1)
  const [txnSize, setTxnSize] = useState(20)
  const [txnType, setTxnType] = useState<FinanceTransactionType | ''>('')
  const [txnMethod, setTxnMethod] = useState<FinancePaymentMethod | ''>('')
  const [txnKeyword, setTxnKeyword] = useState('')
  const [txnSearch, setTxnSearch] = useState<{ type: string; method: string; keyword: string }>({ type: '', method: '', keyword: '' })

  // ===== 应收对账 =====
  const [recs, setRecs] = useState<ReceivableReconciliationItem[]>([])
  const [recLoading, setRecLoading] = useState(false)
  const [recTotal, setRecTotal] = useState(0)
  /**
   * 读面失败标记（issue #6703）：三段读（汇总 / 流水 / 对账）各自的 `total` / 金额初值都是 0，
   * 读失败时若照旧印「¥0.00」/「共 0 条记录」，商家会读成「今天没进账 / 没有流水」。
   * 失败 ⇒ 常驻失败锚点 + **计数位印 `—`**（不印 0）。
   */
  const [summaryError, setSummaryError] = useState(false)
  const [txnError, setTxnError] = useState(false)
  const [recError, setRecError] = useState(false)
  const [recPage, setRecPage] = useState(1)
  const [recSize, setRecSize] = useState(20)
  const [recKeyword, setRecKeyword] = useState('')
  const [recCreator, setRecCreator] = useState('')
  const [recPaymentMethod, setRecPaymentMethod] = useState<FinancePaymentMethod | ''>('')
  const [recSearch, setRecSearch] = useState({ keyword: '', creator: '', paymentMethod: '' })
  const [onlyDiff, setOnlyDiff] = useState(false)
  // 对账后批量确认收款（#10465）：只允许勾选待付款单；选择随当前页 / 重新查询清空
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([])
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false)
  const [batchConfirming, setBatchConfirming] = useState(false)
  const [batchFailures, setBatchFailures] = useState<
    Array<{ orderId: string; orderNo?: string | null; reason: string }>
  >([])
  const [batchResultOpen, setBatchResultOpen] = useState(false)
  const [exportingRecs, setExportingRecs] = useState(false)

  // issue #5983（链内同修的第 4 页）：列表页**写按钮随权限显隐** —— 与员工页同范式
  //（`canWrite = hasPermission('employee:create')`）。页面守卫是**读**码 `finance:view`，
  // 而「登记收支」的提交要 `finance:create` ⇒ 无码时不渲染该按钮（不再"白点一下"）。
  const { has: hasPermission } = usePermission()
  const canWrite = hasPermission('finance:create')
  // 批量确认收款是财务写动作（finance:manage；finance 岗位默认持有）
  const canConfirmPayments = hasPermission('finance:manage')

  // ===== 登记收支弹窗 =====
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({
    type: 'income' as FinanceTransactionType,
    amount: '',
    paymentMethod: 'wechat' as FinancePaymentMethod,
    orderId: '',
    remark: '',
    occurredAt: '',
  })

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true)
    try {
      const hasRange = appliedRange.startDate || appliedRange.endDate
      const res = await financeApi.getSummary(hasRange ? appliedRange : undefined)
      setSummary(res.data?.data ?? null)
      setSummaryError(false)
    } catch {
      // 读不到 ⇒ 常驻失败面（issue #6703）：金额位会保持 0，不能只靠 ~4s 的 toast
      setSummaryError(true)
      toast.error('加载收支汇总失败')
    } finally {
      setSummaryLoading(false)
    }
  }, [appliedRange])

  const loadTxns = useCallback(async () => {
    setTxnLoading(true)
    try {
      const params: Record<string, unknown> = {
        page: txnPage,
        size: txnSize,
        startDate: appliedRange.startDate || undefined,
        endDate: appliedRange.endDate || undefined,
      }
      if (txnSearch.type) params.type = txnSearch.type
      if (txnSearch.method) params.paymentMethod = txnSearch.method
      if (txnSearch.keyword) params.keyword = txnSearch.keyword
      const res = await financeApi.getTransactions(params as never)
      setTxns(res.data?.data?.items ?? [])
      setTxnTotal(res.data?.data?.total ?? 0)
      setTxnError(false)
    } catch {
      setTxnError(true)
      toast.error('加载资金流水失败')
    } finally {
      setTxnLoading(false)
    }
  }, [txnPage, txnSize, txnSearch, appliedRange])

  const loadRecs = useCallback(async () => {
    setRecLoading(true)
    try {
      const res = await financeApi.getReconciliation({
        page: recPage,
        size: recSize,
        startDate: appliedRange.startDate || undefined,
        endDate: appliedRange.endDate || undefined,
        keyword: recSearch.keyword || undefined,
        creator: recSearch.creator || undefined,
        paymentMethod: recSearch.paymentMethod || undefined,
      })
      setRecs(res.data?.data?.items ?? [])
      setSelectedOrderIds([])
      setRecTotal(res.data?.data?.total ?? 0)
      setRecError(false)
    } catch {
      setRecError(true)
      toast.error('加载应收对账失败')
    } finally {
      setRecLoading(false)
    }
  }, [recPage, recSize, recSearch, appliedRange])

  useEffect(() => { loadSummary() }, [loadSummary])
  useEffect(() => { loadTxns() }, [loadTxns])
  useEffect(() => { loadRecs() }, [loadRecs])

  const applyRange = () => {
    setAppliedRange({ startDate, endDate })
    setTxnPage(1)
    setRecPage(1)
    setSelectedOrderIds([])
  }

  const resetRange = () => {
    // 重置 = 恢复默认视图（本期：本月1号~今天），保证「本期」口径与日期框始终一致
    setStartDate(CURRENT_PERIOD.startDate)
    setEndDate(CURRENT_PERIOD.endDate)
    setAppliedRange({ ...CURRENT_PERIOD })
    setTxnPage(1)
    setRecPage(1)
    setSelectedOrderIds([])
  }

  const handleTxnSearch = () => {
    setTxnPage(1)
    setTxnSearch({ type: txnType, method: txnMethod, keyword: txnKeyword })
  }

  const handleRecSearch = () => {
    setRecPage(1)
    setRecSearch({ keyword: recKeyword.trim(), creator: recCreator.trim(), paymentMethod: recPaymentMethod })
    setSelectedOrderIds([])
  }

  // 导出当前已生效筛选（点过查询后的条件；仅看异常不作用于导出）
  const handleExportRecs = async () => {
    const toastId = toast.loading('正在导出，请稍候...')
    setExportingRecs(true)
    try {
      const res = await financeApi.exportReconciliation({
        startDate: appliedRange.startDate || undefined,
        endDate: appliedRange.endDate || undefined,
        keyword: recSearch.keyword || undefined,
        creator: recSearch.creator || undefined,
        paymentMethod: recSearch.paymentMethod || undefined,
      })
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data as BlobPart])
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `订单对账_${appliedRange.startDate || '不限'}_${appliedRange.endDate || '不限'}.xlsx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
      toast.success('导出成功', { id: toastId })
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || '导出失败'
      toast.error(`导出失败：${msg}`, { id: toastId })
    } finally {
      setExportingRecs(false)
    }
  }

  const handleBatchConfirmPayments = async () => {
    if (selectedOrderIds.length === 0) return
    setBatchConfirming(true)
    try {
      const res = await financeApi.confirmReconciliationPayments(selectedOrderIds)
      const result = res.data?.data
      setBatchConfirmOpen(false)
      setSelectedOrderIds([])
      if (result && result.failedCount > 0) {
        setBatchFailures(result.failures ?? [])
        setBatchResultOpen(true)
        if (result.successCount > 0) {
          toast.success(`已确认收款 ${result.successCount} 张；${result.failedCount} 张失败`)
        }
      } else {
        toast.success(`已确认收款 ${result?.successCount ?? selectedOrderIds.length} 张订单`)
      }
      await loadRecs()
    } catch (err) {
      toastRequestError(err, '批量确认收款失败')
    } finally {
      setBatchConfirming(false)
    }
  }

  /** 金额格（涉钱）是否合法：`DecimalInput` 不回调非法值 ⇒ 提交必须一起禁用（否则提交的是上一个有效值） */
  const { track: trackValidity, hasInvalid } = useDecimalValidity()

  const handleCreate = async () => {
    const amount = Number(form.amount)
    if (!form.amount || Number.isNaN(amount) || amount <= 0) {
      toast.error('请输入正确的金额')
      return
    }
    setCreating(true)
    try {
      await financeApi.createTransaction({
        type: form.type,
        amount,
        paymentMethod: form.paymentMethod,
        orderId: form.orderId || undefined,
        remark: form.remark || undefined,
        occurredAt: form.occurredAt ? new Date(form.occurredAt).toISOString() : undefined,
      })
      toast.success('登记成功')
      setCreateOpen(false)
      setForm({ type: 'income', amount: '', paymentMethod: 'wechat', orderId: '', remark: '', occurredAt: '' })
      loadTxns()
      loadSummary()
    } catch {
      toast.error('登记失败')
    } finally {
      setCreating(false)
    }
  }

  // 差额语义（P2-1 修复）：difference = 应收 - 实收 + 已退（净应收口径）
  // - 0 → 已对平
  // - 已完成订单（实收=应收）差额>0 源于退款未核销 → 「应退」而非「少收」
  // - 其他 >0 → 实收不足 → 「少收」；<0 → 实收超出 → 「多收」
  const diffVariant = (r: { status: string; difference: number }) =>
    r.difference === 0 ? 'success' : (r.status === 'completed' && r.difference > 0) ? 'info' : r.difference > 0 ? 'warning' : 'error'
  const diffLabel = (r: { status: string; difference: number }) =>
    r.difference === 0 ? '已对平'
      : (r.status === 'completed' && r.difference > 0) ? '应退'
      : r.difference > 0 ? '少收' : '多收'

  const visibleRecs = onlyDiff ? recs.filter((r) => r.difference !== 0) : recs
  const pendingVisibleRecs = visibleRecs.filter((r) => r.status === 'pending')
  const allPendingSelected =
    pendingVisibleRecs.length > 0 && pendingVisibleRecs.every((r) => selectedOrderIds.includes(r.orderId))
  const selectedOrders = recs.filter((r) => selectedOrderIds.includes(r.orderId))
  const toggleAllPending = () => {
    setSelectedOrderIds(allPendingSelected ? [] : pendingVisibleRecs.map((r) => r.orderId))
  }
  const toggleOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId],
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden px-6 py-3">
      {/* 页面标题 */}
      <div className="shrink-0">
        <PageHeader
          className="shrink-0"
          title="财务对账"
          subtitle={<span className="hidden [@media(min-height:961px)]:inline">资金流水、收支汇总与应收对账</span>}
          actions={canWrite && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4 mr-1.5" />
              登记收支
            </Button>
          )}
        />
      </div>

      {/* 时间范围筛选（紧凑单行：不占标题行高度；aria-label 保留可访问名） */}
      <PageCard padded={false} className="shrink-0">
        <div className="flex flex-wrap items-center gap-3 p-2">
          <input
            aria-label="开始日期"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-9 w-[170px] rounded border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
          />
          <input
            aria-label="结束日期"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="h-9 w-[170px] rounded border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
          />
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={resetRange}>
              <RotateCcw className="w-4 h-4 mr-1" />
              重置
            </Button>
            <Button onClick={applyRange}>
              <Search className="w-4 h-4 mr-1" />
              查询
            </Button>
          </div>
        </div>
      </PageCard>

      {/* 汇总卡片 */}
      <PageCard padded={false} className="shrink-0">
        <div className="grid grid-cols-1 gap-2 p-1 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          title="本期收入"
          icon={<ArrowDownCircle className="w-5 h-5 text-green-600" />}
          value={summaryError ? undefined : summaryLoading ? null : summary?.totalIncome}
          hint={summaryError ? '笔数没读到' : `${summary?.incomeCount ?? 0} 笔`}
          accent="text-green-600"
        />
        <SummaryCard
          title="本期退款"
          icon={<ArrowUpCircle className="w-5 h-5 text-red-500" />}
          value={summaryError ? undefined : summaryLoading ? null : summary?.totalRefund}
          hint={summaryError ? '笔数没读到' : `${summary?.refundCount ?? 0} 笔`}
          accent="text-red-600"
        />
        <SummaryCard
          title="净收入"
          icon={<TrendingUp className="w-5 h-5 text-primary-600" />}
          value={summaryError ? undefined : summaryLoading ? null : summary?.netIncome}
          hint={summaryError ? '没读到' : '收入 - 退款'}
          accent="text-primary-600"
        />
        <SummaryCard
          title="待收款"
          icon={<Wallet className="w-5 h-5 text-amber-500" />}
          value={summaryError ? undefined : summaryLoading ? null : summary?.pendingReceivable}
          hint={summaryError ? '没读到' : '累计未收差额'}
          accent="text-amber-600"
        />
        </div>

        {summaryError && (
          // 失败态 ≠ 空态（issue #6703）：上面四张卡片的金额位此刻印 `—`，这里说清为什么 + 真重发出口
          // issue #8049：这条锚点**同屏承接「收支汇总」tab 的两张表**（同一次读面）—— 改前它只点名卡片，
          // 于是读失败时那两张表照样印「还没有收付款 / 没有收支」（把故障画成空）。
          <ListLoadError
            testId="finance-summary-load-error"
            message="收支汇总加载失败 —— 没读到数据，上面四张卡片与「收支汇总」两张表的读数都不可信。请检查网络后重试。"
            onRetry={() => void loadSummary()}
            retrying={summaryLoading}
          />
        )}
      </PageCard>

      {/* Tab 栏 + 内容卡片（与订单/知识库页同构） */}
      <PageCard padded={false} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-0 overflow-x-auto border-b border-neutral-200">
        {tabs.map((t) => (
          <button
            key={t.key}
            data-testid={`finance-tab-${t.key}`}
            onClick={() => setTab(t.key)}
            className={cn(
              'relative px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors',
              tab === t.key
                ? 'text-primary-600'
                : 'text-neutral-500 hover:text-neutral-700'
            )}
          >
            {t.label}
            {tab === t.key && (
              <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-primary-600 rounded-full" />
            )}
          </button>
        ))}
      </div>

      {/* ===== 资金流水 ===== */}
      {tab === 'transactions' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-neutral-100 p-4">
            <div className="min-w-[140px]">
              <Select
                label="收支类型"
                value={txnType}
                onChange={(e) => setTxnType(e.target.value as FinanceTransactionType | '')}
                options={[
                  { value: '', label: '全部' },
                  { value: 'income', label: '收款' },
                  { value: 'refund', label: '退款' },
                ]}
              />
            </div>
            <div className="min-w-[140px]">
              <Select
                label="支付方式"
                value={txnMethod}
                onChange={(e) => setTxnMethod(e.target.value as FinancePaymentMethod | '')}
                options={[
                  { value: '', label: '全部' },
                  ...Object.entries(FinancePaymentMethodLabels).map(([value, label]) => ({ value, label })),
                ]}
              />
            </div>
            <div className="min-w-[220px]">
              <Input
                label="关键词"
                placeholder="流水号 / 订单号"
                value={txnKeyword}
                onChange={(e) => setTxnKeyword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleTxnSearch()}
              />
            </div>
            <Button variant="secondary" onClick={handleTxnSearch}>查询</Button>
          </div>

          {txnError && (
            // 失败态 ≠ 空态（issue #6703）：说清「不是没有流水，是没读到」+ 真重发出口
            <div className="shrink-0 px-4 pt-4">
              <ListLoadError
                testId="finance-load-error"
                message="资金流水加载失败 —— 没读到数据，下面的条数不可信。请检查网络后重试。"
                onRetry={() => void loadTxns()}
                retrying={txnLoading}
              />
            </div>
          )}

          {/* issue #8056：加载态 = 通用表格骨架（#8036 / #8048 已验收口径：页面级三元），与本表 9 列对齐；
              不再在 tbody 里印裸「加载中…」+ 空白表体。
              🔴 闸门 = `loading && 列表为空`：查询 / 翻页 / 改每页条数都会触发刷新，刷新时已有读数 ⇒
              表格照旧在场（不换骨架、行内按钮与焦点不被摘掉 —— #8048 直出 `loading` 踩过的回归）。 */}
          {txnLoading && txns.length === 0 ? (
            <TableSkeleton rows={txnSize} columns={9} />
          ) : (
          <div data-testid="finance-transactions-scroll" className="min-h-0 flex-1 overflow-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/50">
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">流水号</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">类型</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">金额</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">支付方式</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">关联订单</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">状态</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">操作人</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">交易时间</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">备注</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {txns.length === 0 ? (
                  /* issue #8040：筛选下为空 / 真还没有流水分开说 —— 后者说清流水从哪来 */
                  <tr><td colSpan={9} className="px-4 py-12 text-center text-neutral-400">
                    {txnError
                      ? '流水没读到 —— 见上方失败提示'
                      : txnSearch.type || txnSearch.method || txnSearch.keyword
                        ? '这个时间范围里没有符合条件的流水 —— 换个类型、支付方式或关键词再查一次'
                        : '这个时间范围里还没有资金流水 —— 收款、退款、费用支出都会记在这里'}
                  </td></tr>
                ) : (
                  txns.map((t) => (
                    <tr key={t.id} className="hover:bg-neutral-50/50 transition-colors">
                      <td className="whitespace-nowrap px-4 py-1"><span className="font-mono text-sm text-neutral-900">{t.transactionNo}</span></td>
                      <td className="px-4 py-1">
                        <Badge variant={t.type === 'income' ? 'success' : 'error'}>
                          {FinanceTransactionTypeLabels[t.type] || t.type}
                        </Badge>
                      </td>
                      <td className={cn('whitespace-nowrap px-4 py-1 text-right text-sm font-medium', t.type === 'income' ? 'text-green-600' : 'text-red-600')}>
                        {t.type === 'income' ? '+' : '-'}{fmtMoney(t.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-700">
                        {t.paymentMethod ? FinancePaymentMethodLabels[t.paymentMethod as FinancePaymentMethod] || t.paymentMethod : '-'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-1"><span className="font-mono text-sm text-neutral-600">{t.orderNo || '-'}</span></td>
                      <td className="px-4 py-1">
                        <Badge variant={t.status === 'success' ? 'success' : t.status === 'failed' ? 'error' : 'default'}>
                          {FinanceTransactionStatusLabels[t.status] || t.status}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-600">{t.operator || '-'}</td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-500"><DateTimeCell value={t.occurredAt || t.createdAt} inline /></td>
                      {/* issue #10335：备注不再省略号截断——长备注在列宽内换行显示全 */}
                      <td className="px-4 py-1 text-sm text-neutral-500 min-w-[160px] max-w-[240px] whitespace-normal break-words">{t.remark || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          )}
          <Pagination
            current={txnPage}
            pageSize={txnSize}
            total={txnTotal}
            totalReliable={!txnError}
            onChange={setTxnPage}
            onPageSizeChange={(size) => { setTxnSize(size); setTxnPage(1) }}
          />
        </div>
      )}

      {/* ===== 收支汇总 ===== */}
      {tab === 'summary' && (
        <div data-testid="finance-summary-scroll" className="min-h-0 flex-1 overflow-auto border-neutral-200 p-6">
          <h3 className="text-sm font-semibold text-neutral-900 mb-3">按支付方式</h3>
          <div className="overflow-x-auto mb-6">
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/50">
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">支付方式</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">收入</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">退款</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">净额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {(summary?.byPaymentMethod ?? []).length === 0 ? (
                  /* issue #8040：说清「为什么是空的」—— 有收付才有这张汇总表；
                     issue #8049：读失败 ≠ 空（与同页「资金流水」「应收对账」同口径）—— 改前故障被画成「还没有收付款」 */
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-neutral-400">
                    {summaryError
                      ? '收支汇总没读到 —— 见上方失败提示'
                      : '这个时间范围里还没有收付款 —— 有收款或退款后才会按支付方式汇总'}
                  </td></tr>
                ) : (
                  (summary?.byPaymentMethod ?? []).map((m) => (
                    <tr key={m.paymentMethod} className="hover:bg-neutral-50/50">
                      <td className="px-4 py-1 text-sm text-neutral-900">{FinancePaymentMethodLabels[m.paymentMethod as FinancePaymentMethod] || m.paymentMethod}</td>
                      <td className="px-4 py-1 text-right text-sm text-green-600">{fmtMoney(m.income)}</td>
                      <td className="px-4 py-1 text-right text-sm text-red-600">{fmtMoney(m.refund)}</td>
                      <td className="px-4 py-1 text-right text-sm font-medium text-neutral-900">{fmtMoney(m.net)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <h3 className="text-sm font-semibold text-neutral-900 mb-3">按日趋势</h3>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/50">
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">日期</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">收入</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">退款</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider">净额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {(summary?.dailyTrend ?? []).length === 0 ? (
                  /* issue #8040：与「按支付方式」分开说 —— 这张表是按日汇总；
                     issue #8049：同上 —— 读失败时改口「没读到」，不说「没有收支」 */
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-neutral-400">
                    {summaryError
                      ? '收支汇总没读到 —— 见上方失败提示'
                      : '这个时间范围里没有收支 —— 换个月份或把日期范围放宽再看看'}
                  </td></tr>
                ) : (
                  (summary?.dailyTrend ?? []).map((d) => (
                    <tr key={d.date} className="hover:bg-neutral-50/50">
                      <td className="px-4 py-1 text-sm text-neutral-900">{d.date || '-'}</td>
                      <td className="px-4 py-1 text-right text-sm text-green-600">{fmtMoney(d.income)}</td>
                      <td className="px-4 py-1 text-right text-sm text-red-600">{fmtMoney(d.refund)}</td>
                      <td className="px-4 py-1 text-right text-sm font-medium text-neutral-900">{fmtMoney(d.net)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===== 应收对账 ===== */}
      {tab === 'reconciliation' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-neutral-100 p-4">
            <div className="min-w-[220px]">
              <Input
                label="关键词"
                placeholder="订单号 / 客户名 / 手机号"
                value={recKeyword}
                onChange={(e) => setRecKeyword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleRecSearch()}
              />
            </div>
            <div className="min-w-[140px]">
              <Input
                label="制单人"
                placeholder="制单人姓名"
                value={recCreator}
                onChange={(e) => setRecCreator(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleRecSearch()}
              />
            </div>
            <div className="min-w-[140px]">
              <Select
                label="收款方式"
                value={recPaymentMethod}
                onChange={(e) => setRecPaymentMethod(e.target.value as FinancePaymentMethod | '')}
                options={[
                  { value: '', label: '全部' },
                  ...Object.entries(FinancePaymentMethodLabels).map(([value, label]) => ({ value, label })),
                ]}
              />
            </div>
            <Button variant="secondary" onClick={handleRecSearch}>查询</Button>
            <div className="ml-auto flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-neutral-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyDiff}
                  onChange={(e) => {
                    setOnlyDiff(e.target.checked)
                    setSelectedOrderIds([])
                  }}
                  className="w-4 h-4 rounded border-neutral-300 text-primary-600"
                />
                仅看异常（差额 ≠ 0）
              </label>
              <Button
                variant="secondary"
                onClick={handleExportRecs}
                loading={exportingRecs}
                data-testid="finance-reconciliation-export"
              >
                <Download className="w-4 h-4 mr-1" />
                导出 Excel
              </Button>
              {canConfirmPayments && (
                <Button
                  onClick={() => setBatchConfirmOpen(true)}
                  disabled={selectedOrderIds.length === 0}
                  data-testid="finance-reconciliation-confirm"
                >
                  批量确认收款{selectedOrderIds.length > 0 ? `（${selectedOrderIds.length}）` : ''}
                </Button>
              )}
            </div>
          </div>

          {recError && (
            // 失败态 ≠ 空态（issue #6703）
            <div className="shrink-0 px-4 pt-4">
              <ListLoadError
                testId="finance-reconciliation-load-error"
                message="应收对账加载失败 —— 没读到数据，下面的条数不可信。请检查网络后重试。"
                onRetry={() => void loadRecs()}
                retrying={recLoading}
              />
            </div>
          )}

          {/* issue #8056：与资金流水同一口径（本页两张列表同一读面节奏），与本表 12 列对齐。 */}
          {recLoading && recs.length === 0 ? (
            <TableSkeleton rows={recSize} columns={12} />
          ) : (
          <div data-testid="finance-reconciliation-scroll" className="min-h-0 flex-1 overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/50">
                  <th className="sticky top-0 z-10 w-8 bg-neutral-50 px-3 py-2 text-left whitespace-nowrap">
                    {canConfirmPayments && (
                      <input
                        type="checkbox"
                        aria-label="全选当前页待付款订单"
                        checked={allPendingSelected}
                        disabled={pendingVisibleRecs.length === 0}
                        onChange={toggleAllPending}
                        className="w-4 h-4 rounded border-neutral-300 text-primary-600"
                      />
                    )}
                  </th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">订单号</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">制单人</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">客户</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">收款方式</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">状态</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">应收</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">实收</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">已退</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-right px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">差额</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">对账</th>
                  <th className="sticky top-0 z-10 bg-neutral-50 text-left px-4 py-2 text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">下单时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {visibleRecs.length === 0 ? (
                  /* issue #8040：勾了「仅看异常」时的空 ≠ 真没有可对账的订单，两句话分开说 */
                  <tr><td colSpan={12} className="px-4 py-12 text-center text-neutral-400">
                    {recError
                      ? '对账数据没读到 —— 见上方失败提示'
                      : onlyDiff
                        ? '当前没有差额异常的订单 —— 取消「仅看异常」看全部'
                        : '这个时间范围里没有可对账的订单 —— 把日期范围放宽再看看'}
                  </td></tr>
                ) : (
                  visibleRecs.map((r) => (
                    <tr key={r.orderId} className="hover:bg-neutral-50/50 transition-colors">
                      <td className="px-3 py-1">
                        {canConfirmPayments && r.status === 'pending' ? (
                          <input
                            type="checkbox"
                            aria-label={`选择订单 ${r.orderNo}`}
                            checked={selectedOrderIds.includes(r.orderId)}
                            onChange={() => toggleOrder(r.orderId)}
                            className="w-4 h-4 rounded border-neutral-300 text-primary-600"
                          />
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-1"><span className="font-mono text-sm text-neutral-900">{r.orderNo}</span></td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-700">{r.createdByName || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-700">{r.customerName || '-'}</td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-700">{paymentMethodText(r.paymentMethod, r.paymentMethodRemark) ?? '未指定'}</td>
                      <td className="px-4 py-1">
                        <Badge variant="default">{ORDER_STATUS_LABELS[r.status] || r.status}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-1 text-right text-sm text-neutral-700">{fmtMoney(r.receivableAmount)}</td>
                      <td className="whitespace-nowrap px-4 py-1 text-right text-sm text-neutral-700">{fmtMoney(r.receivedAmount)}</td>
                      <td className="whitespace-nowrap px-4 py-1 text-right text-sm text-red-600">{r.refundAmount > 0 ? fmtMoney(r.refundAmount) : '-'}</td>
                      <td className={cn('whitespace-nowrap px-4 py-1 text-right text-sm font-medium', r.difference === 0 ? 'text-neutral-500' : r.difference > 0 ? 'text-amber-600' : 'text-red-600')}>
                        {r.difference === 0 ? '0.00' : (r.difference > 0 ? '+' : '') + fmtMoney(r.difference)}
                      </td>
                      <td className="px-4 py-1">
                        <Badge variant={diffVariant(r)}>{diffLabel(r)}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-1 text-sm text-neutral-500"><DateTimeCell value={r.createdAt} inline /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          )}
          <Pagination
            current={recPage}
            pageSize={recSize}
            total={recTotal}
            totalReliable={!recError}
            onChange={(p) => { setRecPage(p); setSelectedOrderIds([]) }}
            onPageSizeChange={(size) => { setRecSize(size); setRecPage(1); setSelectedOrderIds([]) }}
          />
        </div>
      )}
      {tab === 'statement' && (
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <StatementReconciliationPanel />
        </div>
      )}
      </PageCard>

      {/* 登记收支弹窗 */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="登记收支"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button onClick={handleCreate} loading={creating} disabled={hasInvalid}>提交</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">收支类型 *</label>
            <div className="flex gap-2">
              {(['income', 'refund'] as FinanceTransactionType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setForm((f) => ({ ...f, type: t }))}
                  className={cn(
                    'px-4 py-1.5 rounded-lg border text-sm font-medium transition-all',
                    form.type === t
                      ? t === 'income' ? 'border-green-500 bg-green-50 text-green-700' : 'border-red-500 bg-red-50 text-red-700'
                      : 'border-neutral-200 hover:border-neutral-300 text-neutral-700'
                  )}
                >
                  {FinanceTransactionTypeLabels[t]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">金额 *</label>
            {/* issue #8004：涉钱面 —— 共享 `DecimalInput`（`type="number"` 会吞 `12.` 中间态与千分位） */}
            <DecimalInput
              data-testid="finance-form-amount"
              field="金额"
              min={0.01}
              placeholder="0.00"
              value={form.amount}
              onChange={(amount) => setForm((f) => ({ ...f, amount }))}
              onValidityChange={trackValidity}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">支付方式</label>
            <Select
              value={form.paymentMethod}
              onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value as FinancePaymentMethod }))}
              options={Object.entries(FinancePaymentMethodLabels).map(([value, label]) => ({ value, label }))}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">关联订单号（可选）</label>
            <Input
              placeholder="输入订单号或订单 UUID"
              value={form.orderId}
              onChange={(e) => setForm((f) => ({ ...f, orderId: e.target.value }))}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">交易时间（可选）</label>
            <Input
              type="datetime-local"
              value={form.occurredAt}
              onChange={(e) => setForm((f) => ({ ...f, occurredAt: e.target.value }))}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">备注</label>
            <textarea
              value={form.remark}
              onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))}
              rows={3}
              className="w-full px-3 py-2 rounded border border-neutral-300 bg-white text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 resize-none"
            />
          </div>
        </div>
      </Modal>

      {/* 对账后批量确认收款（#10465）：逐单确认、失败单列出原因 */}
      <Modal
        open={batchConfirmOpen}
        onClose={() => !batchConfirming && setBatchConfirmOpen(false)}
        title="批量确认收款"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBatchConfirmOpen(false)} disabled={batchConfirming}>
              取消
            </Button>
            <Button onClick={handleBatchConfirmPayments} loading={batchConfirming}>
              确认收款（{selectedOrderIds.length} 单）
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-neutral-800">
            将把选中的 <strong>{selectedOrderIds.length}</strong> 张待付款订单标记为已收款。
          </p>
          <ul className="max-h-40 overflow-auto rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-mono text-neutral-700 space-y-0.5">
            {selectedOrders.map((o) => (
              <li key={o.orderId}>
                {o.orderNo} · {paymentMethodText(o.paymentMethod, o.paymentMethodRemark) ?? '收款方式未指定'}
              </li>
            ))}
          </ul>
          <p className="text-xs text-neutral-500">
            每张订单沿用订单上的收款方式（未填写的保持未指定）；成功后生成收款流水、扣减库存并锁定收款方式。
            库存不足或状态已变化的订单会单独失败，不影响其它订单。
          </p>
        </div>
      </Modal>

      <Modal
        open={batchResultOpen}
        onClose={() => setBatchResultOpen(false)}
        title="批量确认收款结果"
        footer={
          <Button variant="secondary" onClick={() => setBatchResultOpen(false)}>知道了</Button>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-neutral-800">以下 {batchFailures.length} 张订单未能确认收款：</p>
          <ul className="max-h-64 overflow-auto rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 space-y-1">
            {batchFailures.map((f) => (
              <li key={f.orderId}>
                {f.orderNo || f.orderId}：{f.reason}
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    </div>
  )
}

function SummaryCard({ title, icon, value, hint, accent }: {
  title: string
  icon: React.ReactNode
  value: number | null | undefined
  hint?: string
  accent?: string
}) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-1 shadow-card">
      <div className="flex items-center justify-between">
        <span className="text-sm text-neutral-500">{title}</span>
        {icon}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <div className={cn('text-2xl font-semibold', accent ?? 'text-neutral-900')}>
          {/* `undefined` = 读面失败（issue #6703）⇒ 印 `—`，不印 ¥0.00（那是「本期没进账」的假读数） */}
          {value === undefined ? '—' : value === null ? '...' : fmtMoney(value)}
        </div>
        {hint && <span className="whitespace-nowrap text-xs text-neutral-400">{hint}</span>}
      </div>
    </div>
  )
}
