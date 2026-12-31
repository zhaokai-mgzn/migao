'use client'

import { useCallback, useEffect, useState } from 'react'
import { ClipboardList, Layers, RefreshCw, Search, X } from 'lucide-react'
import { InlineMarkdown } from '@/lib/inline-markdown'
import { Button, ListToolbar, PageCard, PageHeader, TableSkeleton } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import { batchStockApi, productApi, stockLedgerApi } from '@/lib/api'
import { batchLossApi } from '@/lib/batch-loss-api'
import { formatLossRate, HIGH_LOSS_RATE_LABEL, isHighLossRate } from '@/lib/batch-loss'
import { formatCost, formatDelta, formatQty, formatTime, reasonLabel } from '@/lib/stock-ledger'
import type { BatchLossStats } from '@/types/batch-loss'
import type { BatchRemaining, StockLedgerEntry } from '@/types'

/**
 * 库存明细 `/stock-ledger`（issue #6404）—— 大菜单「仓储与物料 ▸ 库存明细」的第一屏。
 *
 * ## 它是什么 / 不是什么
 *
 * ✅ 两个视图，**同一页面、同一权限码**（`product:list`）：
 *   ① **库存流水（按 SKU）**：一行 = 一次 SKU 级库存变更（before → after 首尾相接可对账）；
 *   ② **批次余量（每卷剩多少）**：一行 = 一个**批次**（一卷布）—— 入库米数 / 已消耗 / **剩余米数**
 *      （issue #6417：用户 2026-10-06「库存明细还是缺乏单批次的剩余量，比如 1 卷 = 67 米，
 *      经过加工裁剪后应该有个剩余米数」⇒ 本视图补的就是这一列）。
 *      + **批次损耗**（issue #10979）：顶部汇总平均损耗率（Σ损耗 ÷ Σ入库，服务端值原样渲染），
 *      逐行展示该批次损耗米数与损耗率（未结清批次 = 未结清），损耗率超过 10% 标红提醒。
 *      损耗读面 `GET /api/admin/batch-stock/loss-stats`（V277 / issue #10745）与商品详情同一口径。
 * ❌ **不是**余料台账（那是裁下的小件：`/production/remnants`）。
 *
 * 两个视图**回答不同的问题**，别互相顶替：
 *   · 「系统说还有 30 米、实际只剩 12 米，为什么？」⇒ **只有流水能回答**（逐行 before/after）；
 *   · 「这一卷（这批）裁剪完还剩多少米？」⇒ **只有批次余量能回答**（流水是 SKU 级、没有批次维度）。
 *   两本账在数据层就是两本（`stock_ledger_entries` = SKU 销售账；`stock_batch_consumptions` = 批次加工账，
 *   见 `StockBatchConsumption` 的 javadoc）⇒ 本页**不把它们并成一行**（量纲不同，合并即造假口径）。
 *
 * ## 🔴 为什么这页必须有（而不是让生意管家答就行）
 *
 * 后端端点（issue #4055）与 agent 工具（issue #5247）**早就有**，页面是 `StockLedgerController`
 * 的 javadoc 里逐字登记的**显式延后项**（「本轮只做只读端点，不做前端页面」）⇒
 * 后果是同一个问题 AI 答得出、商家在后台**点不出来**。
 * 批次余量同理：读面（`GET /api/admin/batch-stock/batches`）与商品详情 → 批次账面**早就有**，
 * 但商家在「库存明细」里看不到（要先知道去某个商品详情页里翻）—— issue #6417 补的就是这个可达性缺口。
 *
 * ## 🔴 本页不判口径、不算数
 *
 * `delta` / `beforeQty` / `afterQty` / 金额 / `inboundMeters` / `consumedMeters` / `remainingMeters`
 * 一律**原样渲染服务端值**（口径单一真值 = `StockLedgerController` / `StockBatchController` 与
 * 对应实体 javadoc；余量是**派生值** `入库量 + Σ消耗`，本页不自己再减一遍）；
 * 展示口径的纯函数在 `frontend/admin-web/src/lib/stock-ledger.ts`。
 *
 * ## 🔴 批次余量**默认就是一张分页列表**（issue #7604）
 *
 * 改前（#6417）这一屏必须先选商品：`GET /api/admin/batch-stock/batches` **没有分页参数**，
 * 不选商品 = 一次拉整个租户的批次 ⇒ 页面宁可"不查 + 一句黄色提示"。用户 2026-10-24 逐字：
 * 「这里是不是应该默认给个分页查询展示当前批次库存」。
 *
 * ⇒ 服务端补了分页读面 `GET /api/admin/batch-stock/batches/page`（`PageResponse<BatchRemaining>`，
 * 排序 = 收货日期倒序；`keyword` 命中批号 / 缸号 / 入库单号 / 货号），本页：
 *   · 切到「批次余量」即拉第 1 页（**不要求先选商品**），首屏直接是可读的表 + 「共 N 条」；
 *   · 商品搜索仍在，但只是**可选的收窄**（选中 ⇒ 按 `productId` 查该商品的批次）；
 *   · 旧端点 `/batches` 本页**不再调用** —— 它按商品取全量，给派工候选 / 分布 / 对账 / Agent 工具用。
 *
 * ## 🔴 商品筛选为什么分两步
 *
 * `GET /api/admin/stock-ledger` **没有关键词参数**（`skuId` / `productId` / `refNo` 三个精确过滤）
 * ⇒ 传关键词会被服务端**静默丢弃** = 拿全量冒充过滤结果。所以商品侧必须先走**既有商品搜索**
 *（`productApi.getProducts`）拿到 `productId`，再按 id 查流水（批次视图同理）。
 *
 * ## 只读
 *
 * 本页**没有任何写操作**（库存流水与批次消耗的写入方在库存/派工的既有实现点，不经过本页）。
 */
const PAGE_SIZE = 20

/**
 * 读面失败的**归因话术**（issue #6707；与 #6702 的 `remnantReadErrorCopy` 同一范式）。
 *
 * 判据只有一条：**话术说的原因必须是真原因**。
 * · `403` ⇒ 是权限（终态，给去处：找管理员开**本页**对应的读码 —— 本页两个读面
 *   （`GET /api/admin/stock-ledger` / `GET /api/admin/batch-stock/batches/page`）的方法级读码
 *   都是 `product:list`，对商家的可见名 = 菜单「商品管理」）；
 * · 其余（服务未起 / 超时 / 5xx / 网络）⇒ 是**服务侧**，只说事实 + 下一步，并**明说不是权限问题**
 *   —— 改前两处 `catch` 一律说「可能是当前岗位没有「商品管理」权限」，把 500 说成权限，
 *   让商家去找管理员开一个**本来就有的**权限，真因被话术掩盖（同族实证：#6580 / #6702）。
 *
 * 同族既有范式 = `frontend/admin-web/src/app/(dashboard)/settings/page.tsx` 的 `calcReadErrorCopy`
 * （issue #6580 真机验收后按状态分流）。类级元守卫 =
 * `frontend/admin-web/tests/unit/read-failure-copy-attribution-guard.test.ts`。
 *
 * @param err 读接口抛出的错误（axios 风格 `response.status` 或裸 `status`）
 * @param subject 出问题的读面名（上屏用：`库存明细` / `批次余量`）
 */
export function stockLedgerReadErrorCopy(err: unknown, subject = '库存明细'): string {
  const status =
    (err as { response?: { status?: number } })?.response?.status ??
    (err as { status?: number })?.status
  if (status === 403) {
    return `你没有查看「${subject}」的权限（本页读码同「商品管理」）—— 请联系管理员开通「商品管理」查看权限后重试`
  }
  return `${subject}暂时读不到（读数服务暂时不可用，不是你的权限问题）—— 请稍后重试`
}

interface ProductOption {
  id: string
  name: string
}

/** 视图（两个读面回答不同问题，见页头注释） */
type View = 'flow' | 'batch'

export default function StockLedgerPage() {
  const [view, setView] = useState<View>('flow')

  // ── 已生效的筛选（变它 ⇒ 重新取数）──
  const [product, setProduct] = useState<ProductOption | null>(null)
  const [appliedRefNo, setAppliedRefNo] = useState('')
  const [page, setPage] = useState(1)

  // ── 草稿态（用户正在敲，点「查询」才生效）──
  const [refNoInput, setRefNoInput] = useState('')
  const [batchKeywordInput, setBatchKeywordInput] = useState('')
  const [appliedBatchKeyword, setAppliedBatchKeyword] = useState('')

  // ── 商品搜索（两步走：先搜商品，再按 productId 查）──
  const [keyword, setKeyword] = useState('')
  const [options, setOptions] = useState<ProductOption[]>([])
  const [searching, setSearching] = useState(false)
  const [searchHint, setSearchHint] = useState('')
  /**
   * 商品搜索**读失败**（issue #6691，灰区裁定）：`searchHint` 已经**分两句**
   * （失败 = 「商品搜索失败 —— 请稍后重试」；搜到 0 条 = 「没有匹配的商品 —— 换个关键词试试」）
   * —— 失败**可见**这一半本来就成立。本标记只补另一半：**重试出口** + `role="alert"`
   * （失败说给读屏器听，且与「换个关键词」的引导型提示区分开）。
   */
  const [searchFailed, setSearchFailed] = useState(false)

  const [rows, setRows] = useState<StockLedgerEntry[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // ── 批次余量（issue #6417；默认分页列表 = issue #7604）──
  const [batches, setBatches] = useState<BatchRemaining[]>([])
  const [batchTotal, setBatchTotal] = useState(0)
  const [batchPage, setBatchPage] = useState(1)
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchError, setBatchError] = useState('')

  // ── 批次损耗（issue #10979）：平均损耗率 + 单批次损耗 + 损耗率偏高提醒 ──
  const [lossStats, setLossStats] = useState<BatchLossStats | null>(null)
  const [lossLoading, setLossLoading] = useState(false)
  const [lossError, setLossError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await stockLedgerApi.ledger({
        productId: product?.id,
        refNo: appliedRefNo.trim() || undefined,
        page,
        size: PAGE_SIZE,
      })
      const data = res.data?.data
      setRows(data?.items ?? [])
      setTotal(Number(data?.total ?? 0))
    } catch (e) {
      setRows([])
      // 🔴 issue #6703：**不清 total** —— 清零会把「读不到」印成「共 0 条」；
      // 计数行改由 `error` 门控（印 `—`），与下面那处 `stock-ledger-error` 同源。
      // 🔴 issue #6707：话术按**状态**分流（只有 `403` 才谈权限，且点名本页读码；其余只说服务侧事实）。
      setError(stockLedgerReadErrorCopy(e, '库存明细'))
    }
    setLoading(false)
  }, [product, appliedRefNo, page])

  const loadBatches = useCallback(async () => {
    setBatchLoading(true)
    setBatchError('')
    try {
      const res = await batchStockApi.batchesPage({
        productId: product?.id,
        keyword: appliedBatchKeyword.trim() || undefined,
        page: batchPage,
        size: PAGE_SIZE,
      })
      const data = res.data?.data
      setBatches((data?.items ?? []) as BatchRemaining[])
      setBatchTotal(Number(data?.total ?? 0))
    } catch (e) {
      setBatches([])
      // 🔴 issue #6707：与流水读面**同一范式**（本页两个读面同一读码 `product:list`）。
      setBatchError(stockLedgerReadErrorCopy(e, '批次余量'))
    }
    setBatchLoading(false)
  }, [product, appliedBatchKeyword, batchPage])

  const loadLoss = useCallback(async () => {
    setLossLoading(true)
    setLossError('')
    try {
      const res = await batchLossApi.stats({ productId: product?.id })
      setLossStats(res.data?.data ?? null)
    } catch (e) {
      // 读不到不冒充 0：清掉旧读数、显式报错（与流水/批次同一归因范式）
      setLossStats(null)
      setLossError(stockLedgerReadErrorCopy(e, '批次损耗'))
    }
    setLossLoading(false)
  }, [product])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (view === 'batch') void loadBatches()
  }, [view, loadBatches])

  useEffect(() => {
    if (view === 'batch') void loadLoss()
  }, [view, loadLoss])

  const searchProducts = useCallback(async () => {
    const kw = keyword.trim()
    if (!kw) {
      setSearchHint('请先输入商品关键词，再从搜索结果里点选一个商品 —— 库存要用选中的商品查')
      setOptions([])
      return
    }
    setSearching(true)
    setSearchHint('')
    setSearchFailed(false)
    try {
      const res = await productApi.getProducts({ keyword: kw, page: 1, size: 20 })
      const items = (res.data?.data?.items ?? []) as ProductOption[]
      setOptions(items)
      if (items.length === 0) setSearchHint('没有匹配的商品 —— 换个关键词试试')
    } catch {
      // 读失败 ⇒ 说清是**没读到**（与「没有匹配的商品」两句话、两种语义），并置重试出口标记
      setSearchHint('商品搜索失败 —— 请稍后重试')
      setSearchFailed(true)
    }
    setSearching(false)
  }, [keyword])

  const pickProduct = useCallback((option: ProductOption) => {
    setProduct(option)
    setOptions([])
    setKeyword('')
    setSearchHint('')
    setPage(1)
    setBatchPage(1)
  }, [])

  const clearProduct = useCallback(() => {
    setProduct(null)
    setPage(1)
    setBatchPage(1)
  }, [])

  /** 查询 = 让**当前视图**的草稿生效（两个视图各有一个可查询的过滤条件） */
  const applyQuery = useCallback(() => {
    if (view === 'batch') {
      setAppliedBatchKeyword(batchKeywordInput)
      setBatchPage(1)
      return
    }
    setAppliedRefNo(refNoInput)
    setPage(1)
  }, [view, batchKeywordInput, refNoInput])

  const reset = useCallback(() => {
    setRefNoInput('')
    setAppliedRefNo('')
    setBatchKeywordInput('')
    setAppliedBatchKeyword('')
    setProduct(null)
    setKeyword('')
    setOptions([])
    setSearchHint('')
    setPage(1)
    setBatchPage(1)
  }, [])

  /** 刷新 = 刷新**当前视图**（刷错了会让人以为「刷新没反应」） */
  const refresh = useCallback(() => {
    if (view === 'batch') {
      void loadBatches()
      void loadLoss()
    } else void load()
  }, [view, load, loadBatches, loadLoss])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const batchTotalPages = Math.max(1, Math.ceil(batchTotal / PAGE_SIZE))

  // 批次损耗：按 batchId 对齐到当前页的批次行（损耗读面服务端值原样渲染，本页不重算）
  const lossByBatchId = new Map((lossStats?.rows ?? []).map((r) => [r.batchId, r]))
  const highLossCount = (lossStats?.rows ?? []).filter((r) => isHighLossRate(r.lossRate)).length

  return (
    <div data-testid="stock-ledger-page" className="space-y-4 p-6">
      {/* 页头 + 视图切换（issue #10726：刷新并入 Tab 行） */}
      <div className="shrink-0">
        <PageHeader
          title={
            <span className="flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-primary-600" />
              库存明细
            </span>
          }
          subtitle={
            <InlineMarkdown
              text={
                view === 'flow'
                  ? '每次库存变动都记在这里：**什么时候、因为哪张单、从多少变成多少** —— 想查库存为什么变，按时间往下看。'
                  : '每一卷布还剩多少米：**由入库米数减去已消耗算出**，不另立库存数。'
              }
            />
          }
        />

        {/* 视图切换：两个读面回答不同问题（流水 × 批次），标签写清口径，别让人猜 */}
        <ListToolbar
          leading={(
            <div className="flex gap-2" role="tablist" aria-label="库存明细视图">
              <button
                type="button"
                role="tab"
                data-testid="view-flow"
                aria-selected={view === 'flow'}
                onClick={() => setView('flow')}
                className={
                  'rounded-md border px-3 py-1.5 text-sm ' +
                  (view === 'flow'
                    ? 'border-primary-300 bg-primary-50 text-primary-700'
                    : 'border-neutral-300 bg-white text-neutral-600 hover:border-primary-300')
                }
              >
                库存流水（按 SKU）
              </button>
              <button
                type="button"
                role="tab"
                data-testid="view-batch"
                aria-selected={view === 'batch'}
                onClick={() => setView('batch')}
                className={
                  'rounded-md border px-3 py-1.5 text-sm inline-flex items-center gap-1 ' +
                  (view === 'batch'
                    ? 'border-primary-300 bg-primary-50 text-primary-700'
                    : 'border-neutral-300 bg-white text-neutral-600 hover:border-primary-300')
                }
              >
                <Layers className="w-4 h-4" />
                批次余量（每卷剩多少）
              </button>
            </div>
          )}
          actions={(
            <Button variant="secondary" onClick={refresh} aria-label="刷新库存明细">
              <RefreshCw className="w-4 h-4 mr-1" />
              刷新
            </Button>
          )}
        />
      </div>

      {/* 筛选：商品（两步走，批次视图下为**可选**收窄）+ 各视图自己的关键字 */}
      <div className="shrink-0 space-y-3 rounded-lg bg-neutral-50 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="ledger-product" className="block text-xs text-neutral-500 mb-1">
              {view === 'flow' ? '商品（按商品查某项货号的流水）' : '商品（可选：只看某个商品的批次）'}
            </label>
            <div className="flex gap-2">
              <input
                id="ledger-product"
                aria-label="搜索商品"
                className="border border-neutral-300 rounded-md px-3 py-2 text-sm w-56"
                placeholder="商品标题关键词"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void searchProducts()
                }}
              />
              <Button variant="secondary" onClick={() => void searchProducts()} disabled={searching}>
                <Search className="w-4 h-4 mr-1" />
                搜索商品
              </Button>
            </div>
          </div>

          {view === 'flow' ? (
            <div>
              <label htmlFor="ledger-refno" className="block text-xs text-neutral-500 mb-1">
                业务单据号（订单号 / 工单号 / 入库单号）
              </label>
              <input
                id="ledger-refno"
                aria-label="业务单据号"
                className="border border-neutral-300 rounded-md px-3 py-2 text-sm w-64"
                placeholder="如 RK-20261001-0001"
                value={refNoInput}
                onChange={(e) => setRefNoInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyQuery()
                }}
              />
            </div>
          ) : (
            <div>
              <label htmlFor="ledger-batch-keyword" className="block text-xs text-neutral-500 mb-1">
                批次关键字（批次号 / 缸号 / 入库单号 / 货号）
              </label>
              <input
                id="ledger-batch-keyword"
                aria-label="批次关键字"
                className="border border-neutral-300 rounded-md px-3 py-2 text-sm w-64"
                placeholder="如 PC-20261001-0001"
                value={batchKeywordInput}
                onChange={(e) => setBatchKeywordInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyQuery()
                }}
              />
            </div>
          )}

          <Button onClick={applyQuery}>查询</Button>
          <Button variant="secondary" onClick={reset}>
            重置
          </Button>
        </div>

        {/* 已选商品：显式可见 + 可清除（不然用户不知道当前过滤的是什么） */}
        {product && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-neutral-500">当前商品：</span>
            <span
              data-testid="selected-product"
              className="inline-flex items-center gap-1 rounded-md border border-primary-200 bg-primary-50 px-2 py-0.5 text-primary-700"
            >
              {product.name}
              <button type="button" aria-label="清除商品筛选" onClick={clearProduct}>
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          </div>
        )}

        {/* 商品候选：**必须点选**（流水端点没有关键词参数，绝不把关键词发下去） */}
        {options.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                data-testid="product-option"
                className="rounded-md border border-neutral-300 bg-white px-3 py-1 text-sm hover:border-primary-400"
                onClick={() => pickProduct(o)}
              >
                {o.name}
              </button>
            ))}
          </div>
        )}
        {searchHint && (
          <p
            data-testid="stock-ledger-search-hint"
            role={searchFailed ? 'alert' : undefined}
            className="text-xs text-amber-600"
          >
            {searchHint}
            {searchFailed && (
              <button
                type="button"
                aria-label="重试商品搜索"
                onClick={() => void searchProducts()}
                className="ml-2 text-primary-600 underline"
              >
                重试
              </button>
            )}
          </p>
        )}
      </div>

      {view === 'flow' && error && (
        // 读面失败的**常驻**锚点 + 真重发出口（issue #6691 起；#6703 补上「重试」按钮：
        // 改前这里只印一句「请稍后重试」，屏上没有任何可点的出口）
        <ListLoadError testId="stock-ledger-error" message={error} onRetry={() => void load()} retrying={loading} />
      )}

      {view === 'batch' && batchError && (
        <div data-testid="batch-error" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {batchError}
        </div>
      )}

      {/* ── 视图 ①：SKU 级流水（issue #6404）────────────────────────────── */}
      {view === 'flow' && (
        <>
          {/* issue #8056：加载态 = 通用表格骨架（#8036 / #8048 已验收口径：页面级三元），与本表 9 列对齐；
              不再在表体下方印裸「库存明细加载中…」+ 空白表。
              🔴 闸门 = `loading && 列表为空`：查询 / 翻页 / 切视图都会触发刷新，刷新时已有读数 ⇒
              表格照旧在场（不换骨架、行内按钮与焦点不被摘掉 —— #8048 直出 `loading` 踩过的回归）。 */}
          <div data-testid="stock-ledger-flow-scroll" className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            {loading && rows.length === 0 ? (
              <TableSkeleton rows={PAGE_SIZE} columns={9} />
            ) : (
            <table className="list-table min-w-full text-sm">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr className="bg-neutral-50 text-left text-neutral-600">
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">时间</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">货号 / SKU</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">变动(米)</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">变动前(米)</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">变动后(米)</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">原因</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">单据号</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作人</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">成本金额</th>
                </tr></thead>
              
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-testid="stock-ledger-row" className="border-t border-neutral-100">
                    <td data-testid="ledger-time" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {formatTime(r.createdAt)}
                    </td>
                    <td data-testid="ledger-sku" className="px-3 py-2 whitespace-nowrap">
                      {r.skuCode || '—'}
                    </td>
                    <td data-testid="ledger-delta" className="px-3 py-2 text-right tabular-nums font-medium">
                      {formatDelta(r.delta)}
                    </td>
                    <td data-testid="ledger-before" className="px-3 py-2 text-right tabular-nums text-neutral-600">
                      {formatQty(r.beforeQty)}
                    </td>
                    <td data-testid="ledger-after" className="px-3 py-2 text-right tabular-nums">
                      {formatQty(r.afterQty)}
                    </td>
                    <td data-testid="ledger-reason" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {reasonLabel(r.reason)}
                    </td>
                    <td data-testid="ledger-refno" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {r.refNo || '—'}
                    </td>
                    <td data-testid="ledger-operator" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {r.operatorName || r.operator || '—'}
                    </td>
                    {/* 🔴 NULL = 成本未知（不伪造 ¥0.00） */}
                    <td data-testid="ledger-cost" className="px-3 py-2 text-right tabular-nums text-neutral-600">
                      {formatCost(r.costAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}

            {!loading && rows.length === 0 && !error && (
              /* issue #8040：筛选下为空（换个条件再查）与「真还没有流水」（说清流水从哪来）分开说 */
              <p className="px-4 py-8 text-center text-sm text-neutral-400">
                {product || appliedRefNo
                  ? '没有符合筛选条件的流水 —— 换个商品、批次号或单号再查一次'
                  : '还没有库存流水 —— 入库、出库、盘点调整等每次库存变动都会在这里记一条'}
              </p>
            )}
          </div>

          {/* 分页 */}
          <div className="flex shrink-0 items-center justify-between text-sm text-neutral-500">
            <span data-testid="ledger-total">共 {error ? '—' : total} 条</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                aria-label="上一页"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <span>
                第 {page} / {totalPages} 页
              </span>
              <Button
                variant="secondary"
                aria-label="下一页"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        </>
      )}

      {/* ── 视图 ②：批次余量（每卷剩多少，issue #6417；默认分页列表 = issue #7604）────── */}
      {view === 'batch' && (
        <>
          {/* 批次损耗汇总（issue #10979）：平均损耗率 = Σ损耗 ÷ Σ入库（服务端 lossRate 原样渲染） */}
          {lossError ? (
            <div
              data-testid="batch-loss-error"
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {lossError}
              <button
                type="button"
                onClick={() => void loadLoss()}
                className="ml-2 text-primary-600 underline"
              >
                重试
              </button>
            </div>
          ) : lossStats && lossStats.closedCount > 0 ? (
            <div
              data-testid="batch-loss-summary"
              className="rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-700"
            >
              <span>已结清 <span className="tabular-nums">{lossStats.closedCount}</span> 批</span>
              <span className="mx-2 text-neutral-300">|</span>
              <span>
                平均损耗率{' '}
                <span className="tabular-nums font-medium">{formatLossRate(lossStats.lossRate)}</span>
              </span>
              <span className="mx-2 text-neutral-300">|</span>
              <span>
                损耗 <span className="tabular-nums">{formatQty(lossStats.totalLossMeters)}</span> 米 / 入库{' '}
                <span className="tabular-nums">{formatQty(lossStats.totalInboundMeters)}</span> 米
              </span>
              {lossStats.totalLossAmount != null && (
                <span className="ml-2">· 损耗金额 ¥{lossStats.totalLossAmount}</span>
              )}
              {highLossCount > 0 && (
                <p data-testid="batch-loss-alert" role="alert" className="mt-1 text-red-600">
                  有 {highLossCount} 个批次损耗率超过 {HIGH_LOSS_RATE_LABEL}，建议排查（下表标红）
                </p>
              )}
              {appliedBatchKeyword.trim() && (
                <p className="mt-1 text-xs text-neutral-400">汇总按当前商品范围统计，不受批次关键字影响。</p>
              )}
            </div>
          ) : lossStats ? (
            <p data-testid="batch-loss-empty" className="text-xs text-neutral-400">
              暂无已结清批次 —— 库存修正/盘点实盘填 0 结清后才有损耗统计（账面余量为 0 不会自动结清）。
            </p>
          ) : lossLoading ? (
            <p data-testid="batch-loss-loading" className="text-xs text-neutral-400">损耗统计加载中…</p>
          ) : null}

          {/* issue #8056：与流水视图同一口径，与本表 10 列对齐（同一个 `PAGE_SIZE` 分页）。 */}
          <div data-testid="stock-ledger-batch-scroll" className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            {batchLoading && batches.length === 0 ? (
              <TableSkeleton rows={PAGE_SIZE} columns={10} />
            ) : (
            <table className="list-table min-w-full text-sm">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr className="bg-neutral-50 text-left text-neutral-600">
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">批次号</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">货号 / SKU</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">缸号</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">入库单</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">入库米数</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">已消耗</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">剩余米数</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">损耗(米)</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">损耗率</th>
                  <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">收货日期</th>
                </tr></thead>
              
              <tbody>
                {batches.map((b) => {
                  const loss = lossByBatchId.get(b.batchId)
                  const high = isHighLossRate(loss?.lossRate)
                  return (
                  <tr key={b.batchId} data-testid="batch-row" className="border-t border-neutral-100">
                    <td data-testid="batch-no" className="px-3 py-2 whitespace-nowrap font-medium">
                      {b.batchNo || '—'}
                    </td>
                    <td data-testid="batch-sku" className="px-3 py-2 whitespace-nowrap">
                      {b.skuCode || '—'}
                    </td>
                    <td data-testid="batch-dyelot" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {b.dyeLot || '—'}
                    </td>
                    <td data-testid="batch-inbound-no" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {b.inboundNo || '—'}
                    </td>
                    {/* 三列一律**原样**渲染服务端值（余量是派生值，本页不再减一遍） */}
                    <td data-testid="batch-inbound" className="px-3 py-2 text-right tabular-nums text-neutral-600">
                      {formatQty(b.inboundMeters)}
                    </td>
                    <td data-testid="batch-consumed" className="px-3 py-2 text-right tabular-nums text-neutral-600">
                      {formatQty(b.consumedMeters)}
                    </td>
                    <td
                      data-testid="batch-remaining"
                      className={
                        'px-3 py-2 text-right tabular-nums font-medium ' +
                        (Number(b.remainingMeters) <= 0 ? 'text-amber-600' : 'text-neutral-900')
                      }
                    >
                      {formatQty(b.remainingMeters)}
                    </td>
                    {/* 单批次损耗（issue #10979）：结清过才有；未结清 = 「未结清」（不是 0） */}
                    <td data-testid="batch-loss-meters" className="px-3 py-2 text-right tabular-nums text-neutral-600">
                      {loss ? formatQty(loss.lossMeters) : '—'}
                    </td>
                    <td
                      data-testid="batch-loss-rate"
                      className={
                        'px-3 py-2 text-right tabular-nums whitespace-nowrap ' +
                        (high ? 'font-medium text-red-600' : 'text-neutral-600')
                      }
                    >
                      {loss ? (
                        <>
                          {formatLossRate(loss.lossRate)}
                          {high && (
                            <span
                              data-testid="batch-loss-high"
                              className="ml-1 rounded bg-red-50 px-1 text-xs font-medium text-red-600"
                            >
                              偏高
                            </span>
                          )}
                        </>
                      ) : '未结清'}
                    </td>
                    <td data-testid="batch-received" className="px-3 py-2 whitespace-nowrap text-neutral-600">
                      {b.receivedDate || '—'}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
            )}

            {!batchLoading && batches.length === 0 && !batchError && (
              <p className="px-4 py-8 text-center text-sm text-neutral-400">
                没有匹配的批次（批次来自入库过账 —— 按批次入库后，这里才有每卷的剩余米数）
              </p>
            )}
          </div>

          {/* 分页（职责同流水视图：计数 + 翻页；读失败时计数印 `—`，不印 0） */}
          <div className="flex shrink-0 items-center justify-between text-sm text-neutral-500">
            <span data-testid="batch-total">共 {batchError ? '—' : batchTotal} 条</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                aria-label="上一页"
                disabled={batchPage <= 1}
                onClick={() => setBatchPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <span data-testid="batch-page-info">
                第 {batchPage} / {batchTotalPages} 页
              </span>
              <Button
                variant="secondary"
                aria-label="下一页"
                disabled={batchPage >= batchTotalPages}
                onClick={() => setBatchPage((p) => p + 1)}
              >
                下一页
              </Button>
            </div>
          </div>

          <p className="shrink-0 text-xs text-neutral-400">
            「剩余米数」= 入库米数 − 已派工消耗：入库时按批次记账，派加工单指定批次时扣减、作废时回补。
            它不是另一份库存数 —— 与商品详情 →「批次账」是同一个口径、同一个数。
            「损耗」= 入库米数 − 累计裁出米数，用尽/报废（实盘填 0）时结清定稿；「平均损耗率」= Σ损耗 ÷ Σ入库。
            损耗率超过 {HIGH_LOSS_RATE_LABEL} 的批次会标红提醒。
          </p>
        </>
      )}
    </div>
  )
}
