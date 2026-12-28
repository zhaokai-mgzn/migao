'use client'

import { useCallback, useEffect, useState } from 'react'
import { batchStockApi } from '@/lib/api'
import { batchLossApi } from '@/lib/batch-loss-api'
import { formatStockQuantity } from '@/lib/stock-quantity'
import type { BatchDistribution, BatchReconcile, BatchRemaining } from '@/types'
import type { BatchLossStats } from '@/types/batch-loss'
import BatchStocktakeForm from '@/components/products/BatchStocktakeForm'

/**
 * 批次账读面（V116 / issue #5145 阶段 1）——挂在商品详情「批次与库存」区域里（issue #8934）。
 *
 * 四个读面：① 批次余量（**派生** = 入库量 − 已派工消耗）；② 按批次盘点（写面，V143 / issue #5865）；
 * ③ 剩余量分布（恒四档）；④ 对账（`product_skus.stock` vs Σ批次余量）。
 *
 * 本组件自身**只读**；盘点提交成功 ⇒ 本组件重新拉三个读面 ⇒ 「差异已落账」当场看得见
 * （不是「提交成功但列表还是旧值」）。
 *
 * 版式（issue #8934）：本组件不再自成一张小灰卡，而是宿主区域卡里的**四个子块**（h3 + 分隔线）；
 * 区域标题（h2「批次与库存」）与库存概览由宿主 `ProductDetail` 承载。
 *
 * 口径单一真值 = 后端 `BatchStockViews` 的 javadoc；本组件只渲染、不重算：
 * - 余量**不是**另立一份库存数，而是「这批还有多少」的派生值；
 * - 对账差额**不是异常**——它等于「已售未派 + 台账外存量」（台账外存量 = 本功能上线前就有的库存）。
 */
interface Props {
  productId: string
  /** 缺省 = 整商品的批次账；给 skuId 则只看该 SKU */
  skuId?: number
}

/** 单值展示：0 值也照实显示（缺档 = 数据缺失还是 0，不能靠猜） */
const meters = (v?: string | null) => formatStockQuantity(v ?? null)
const percent = (v?: string | null) => {
  if (v == null || v === '') return '—'
  const n = Number(v)
  return Number.isFinite(n) ? `${(n * 100).toFixed(2)}%` : '—'
}

export default function BatchStockPanel({ productId, skuId }: Props) {
  const [batches, setBatches] = useState<BatchRemaining[]>([])
  const [distribution, setDistribution] = useState<BatchDistribution | null>(null)
  const [reconcile, setReconcile] = useState<BatchReconcile | null>(null)
  const [lossStats, setLossStats] = useState<BatchLossStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    if (!productId) return
    setLoading(true)
    setFailed(false)
    try {
      const params = { productId, skuId }
      const [b, d, r, l] = await Promise.all([
        batchStockApi.batches({ ...params, onlyAvailable: false }),
        batchStockApi.distribution({ productId }),
        batchStockApi.reconcile(params),
        batchLossApi.stats(params),
      ])
      setBatches(b.data?.data ?? [])
      setDistribution(d.data?.data ?? null)
      setReconcile(r.data?.data ?? null)
      setLossStats(l.data?.data ?? null)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [productId, skuId])

  useEffect(() => { load() }, [load])

  if (loading) return <div className="border-t border-neutral-100 pt-6 text-sm text-neutral-400" data-testid="batch-stock-panel">批次账加载中…</div>
  if (failed) return <div className="border-t border-neutral-100 pt-6 text-sm text-neutral-400" data-testid="batch-stock-panel">批次账加载失败</div>

  return (
    <div className="space-y-6" data-testid="batch-stock-panel">
      {/* ① 批次余量（派生） */}
      <section data-testid="batch-remaining-section" className="border-t border-neutral-100 pt-6">
        <h3 className="text-sm font-semibold text-neutral-700">批次余量</h3>
        <p className="mt-1 text-xs text-neutral-500">
          余量 = 入库量 − 已派工消耗（这个数是算出来的，不另立一份库存数）。与 SKU 库存的差额见下方「库存对账」。
          余量为 0 或负数只作提示：若实物已用完/报废，在下方盘点填 0 提交才会结清并结算损耗（不会自动结清）。
        </p>
        {batches.length === 0 ? (
          <p className="mt-2 text-xs text-neutral-400">暂无批次（批次由入库单过账产生）</p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-md border border-neutral-200 bg-white">
            <table className="list-table min-w-full text-sm" data-testid="batch-remaining-table">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">批次号</th>
                  <th className="px-3 py-2 text-left font-medium">货号</th>
                  <th className="px-3 py-2 text-right font-medium">入库量</th>
                  <th className="px-3 py-2 text-right font-medium">已消耗</th>
                  <th className="px-3 py-2 text-right font-medium">余量</th>
                  <th className="px-3 py-2 text-left font-medium">收货日期</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {batches.map((b) => (
                  <tr key={b.batchId} className="text-neutral-900">
                    <td className="px-3 py-2 font-mono text-xs">{b.batchNo}</td>
                    <td className="px-3 py-2 font-mono text-xs">{b.skuCode || '-'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{meters(b.inboundMeters)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{meters(b.consumedMeters)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">{meters(b.remainingMeters)}</td>
                    <td className="px-3 py-2 text-xs text-neutral-500">{b.receivedDate || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ② 按批次盘点（V143 / issue #5865）：实盘录入 + 差异预览 + 一次提交 ⇒ 提交后刷新上面三个读面 */}
      <BatchStocktakeForm productId={productId} batches={batches} onApplied={() => { void load() }} />

      {/* ③ 剩余量分布（恒四档） */}
      {distribution && (
        <section data-testid="batch-distribution-section" className="border-t border-neutral-100 pt-6">
          <h3 className="text-sm font-semibold text-neutral-700">剩余量分布</h3>
          <p className="mt-1 text-xs text-neutral-500">
            按余量分四档（余量为 0 的档也列出）：共
            <span data-testid="distribution-total" className="mx-1 tabular-nums text-neutral-700">
              {distribution.totalBatches}
            </span>
            个批次。余量小的批次越多，说明越需要用得更干净。
          </p>
          <div className="mt-2 overflow-x-auto rounded-md border border-neutral-200 bg-white">
            <table className="list-table min-w-full text-sm" data-testid="batch-distribution">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">档位</th>
                  <th className="px-3 py-2 text-right font-medium">批次数</th>
                  <th className="px-3 py-2 text-right font-medium">占比</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {distribution.buckets.map((b) => (
                  <tr key={b.key} className="text-neutral-900">
                    <td className="px-3 py-2">{b.label}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{b.batchCount}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatStockQuantity(b.share)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 批次损耗（V277 / issue #10745）：已结清批次（用尽/报废）的损耗 = 入库 − 累计裁出 */}
      <section data-testid="batch-loss-section" className="border-t border-neutral-100 pt-6">
        <h3 className="text-sm font-semibold text-neutral-700">批次损耗</h3>
        <p className="mt-1 text-xs text-neutral-500">
          损耗 = 入库米数 − 累计裁出米数（用尽/报废时一次结算；含裁剪多裁与来料短米，不拆分）。负数表示裁出多于入库。
        </p>
        {!lossStats || lossStats.closedCount === 0 ? (
          <p className="mt-2 text-xs text-neutral-400" data-testid="batch-loss-empty">
            暂无已结清批次：在库存修正/盘点把实盘填 0 提交即结清；账面余量为 0 不会自动结清。
          </p>
        ) : (
          <>
            <p className="mt-2 text-xs text-neutral-600" data-testid="batch-loss-summary">
              已结清 <span className="tabular-nums">{lossStats.closedCount}</span> 批 · 入库{' '}
              <span className="tabular-nums">{meters(lossStats.totalInboundMeters)}</span> 米 · 裁出{' '}
              <span className="tabular-nums">{meters(lossStats.totalCutMeters)}</span> 米 · 损耗{' '}
              <span className="tabular-nums font-medium">{meters(lossStats.totalLossMeters)}</span> 米 · 损耗率{' '}
              <span className="tabular-nums font-medium">{percent(lossStats.lossRate)}</span>
              {lossStats.unknownCostCount > 0 && (
                <span className="ml-1 text-neutral-400">（{lossStats.unknownCostCount} 批均价未知，未计金额）</span>
              )}
              {lossStats.totalLossAmount != null && (
                <span className="ml-1">· 损耗金额 ¥{lossStats.totalLossAmount}</span>
              )}
            </p>
            <div className="mt-2 overflow-x-auto rounded-md border border-neutral-200 bg-white">
              <table className="list-table min-w-full text-sm" data-testid="batch-loss-table">
                <thead className="bg-neutral-50 text-neutral-600">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">批次号</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">货号</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">结清</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">入库</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">裁出</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">损耗</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">损耗率</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">金额</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">结清时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {lossStats.rows.map((r) => (
                    <tr key={r.batchId} className="text-neutral-900">
                      <td className="px-3 py-2 font-mono text-xs">{r.batchNo}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.skuCode || '-'}</td>
                      <td className="px-3 py-2 text-xs">{r.closeReason === 'scrapped' ? '报废' : '用尽'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.inboundMeters)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.cutMeters)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{meters(r.lossMeters)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{percent(r.lossRate)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {r.lossAmount == null ? '—' : `¥${r.lossAmount}`}
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-500">{r.closedAt || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* ④ 对账（差额可读出、可解释） */}
      {reconcile && (
        <section data-testid="batch-reconcile-section" className="border-t border-neutral-100 pt-6">
          <h3 className="text-sm font-semibold text-neutral-700">库存对账</h3>
          <p data-testid="reconcile-legend" className="mt-1 text-xs text-neutral-500">
            SKU 库存 vs 批次余量：差额 = 已售未派 + 台账外存量（本功能上线前就有的库存 / 建品时直接写的库存）。
            差额是口径差异，不是异常；只有差额无法由这两项解释时才需排查。
          </p>
          {reconcile.unreconciledCount > 0 && (
            <p className="mt-1 text-xs text-red-600" data-testid="reconcile-unbalanced">
              有 {reconcile.unreconciledCount} 个 SKU 的差额无法由「已售未派 + 台账外存量」解释，需排查
            </p>
          )}
          {reconcile.rows.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-400">暂无与批次账相关的 SKU（从未入库过的 SKU 无批次来源）</p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-md border border-neutral-200 bg-white">
              <table className="list-table min-w-full text-sm" data-testid="reconcile-table">
                <thead className="bg-neutral-50 text-neutral-600">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">货号</th>
                    <th className="px-3 py-2 text-right font-medium">SKU 库存</th>
                    <th className="px-3 py-2 text-right font-medium">批次余量</th>
                    <th className="px-3 py-2 text-right font-medium">差额</th>
                    <th className="px-3 py-2 text-right font-medium">已售扣减</th>
                    <th className="px-3 py-2 text-right font-medium">已派工扣减</th>
                    <th className="px-3 py-2 text-right font-medium">其它台账</th>
                    <th className="px-3 py-2 text-right font-medium">台账外存量</th>
                    <th className="px-3 py-2 text-left font-medium">恒等式</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {reconcile.rows.map((r) => (
                    <tr key={r.skuId} className="text-neutral-900">
                      <td className="px-3 py-2 font-mono text-xs">{r.skuCode || r.skuId}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.skuStock)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.batchRemaining)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{meters(r.diff)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.soldDeductedMeters)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.dispatchedMeters)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.otherLedgerDeltaMeters)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{meters(r.unbatchedMeters)}</td>
                      <td className="px-3 py-2 text-xs">
                        {r.reconciled ? (
                          <span className="text-green-600">差额可解释</span>
                        ) : (
                          <span className="font-medium text-red-600" data-testid={`reconcile-row-bad-${r.skuId}`}>
                            差额解释不通，需排查
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
