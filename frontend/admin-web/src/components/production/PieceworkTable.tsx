'use client'

import { useState } from 'react'
import { Info } from 'lucide-react'
import { operationDisplayName } from '@/lib/operation-display'
import UnpricedNotice from '@/components/production/UnpricedNotice'
import type { PieceworkSummary } from '@/types'

/**
 * 计件汇总（issue #4000，M4-H 按需单据渲染；issue #10833 改为单卡双列紧凑布局）
 *
 * 内部计件（给工人）合计 + per_operation 明细 + per_worker 分人；与对外加工费（per_meter 收顾客）
 * **两套账分离**，此处只呈现内部计件（真值源：docs/curtain-production-rules.md §4）。
 * 返工/报废不计件由后端聚合时排除，本组件只做展示。
 *
 * 工序显示名走**唯一**口径 `operationDisplayName()`（issue #4630，同 `per_operation` 的
 * 第 4 个消费面）：渲染「逻辑名 · 部位」，**不渲染工人端快照名**（变体名）。
 *
 * 布局（#10833）：标题与计件合计同一行（公式说明收进 ⓘ 悬浮提示）；「按工序 | 按工人」
 * 在 md 及以上并排两列、窄屏上下堆叠；单列超过 8 条默认折叠，提供「展开全部 / 收起」。
 */
interface PieceworkTableProps {
  /** 后端计件响应（snake_case 键）；缺省/null → 空态 */
  summary?: PieceworkSummary | null
  className?: string
}

const FORMULA_NOTE = 'Σ 合格数量 × 工序单价 × 系数，不含返工/报废'
/** 单列默认展示的行数，超出折叠（issue #10833） */
const COLLAPSED_ROWS = 8

function formatMoney(value?: number): string {
  return `¥${(value ?? 0).toFixed(2)}`
}

export default function PieceworkTable({ summary, className }: PieceworkTableProps) {
  const [expandedOperations, setExpandedOperations] = useState(false)
  const [expandedWorkers, setExpandedWorkers] = useState(false)
  const perOperation = summary?.per_operation ?? []
  const perWorker = Object.entries(summary?.per_worker ?? {})
  const total = summary?.total ?? 0
  // 未定价块（V90，issue #4696）：**必须参与空态判定** —— 只有未定价报工的单子里
  // `per_operation`/`per_worker`/`total` 全是空的，若只看它们就会渲染「暂无计件数据」，
  // 把「干了活但没定价、一分钱没有」这句话彻底藏起来（正是本 issue 要治的静默形态）。
  const hasUnpriced = (summary?.unpriced?.operations ?? []).length > 0

  if (perOperation.length === 0 && perWorker.length === 0 && !total && !hasUnpriced) {
    return (
      <div className={className} data-testid="piecework-empty">
        <h2 className="text-base font-medium text-neutral-900">计件汇总</h2>
        <p className="py-8 text-center text-sm text-neutral-400">暂无计件数据</p>
      </div>
    )
  }

  const bothColumns = perOperation.length > 0 && perWorker.length > 0
  const visibleOperations = expandedOperations ? perOperation : perOperation.slice(0, COLLAPSED_ROWS)
  const visibleWorkers = expandedWorkers ? perWorker : perWorker.slice(0, COLLAPSED_ROWS)

  return (
    <div className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-medium text-neutral-900">计件汇总</h2>
        <div className="flex items-baseline gap-1.5">
          <span className="text-sm text-neutral-500">计件合计</span>
          <span
            className="text-lg font-semibold tabular-nums text-neutral-900"
            data-testid="piecework-total"
          >
            {formatMoney(total)}
          </span>
          <span
            className="inline-flex cursor-help items-center self-center text-neutral-400 hover:text-neutral-600"
            title={FORMULA_NOTE}
            aria-label={`计件口径：${FORMULA_NOTE}`}
            data-testid="piecework-formula-hint"
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>

      {hasUnpriced && <UnpricedNotice unpriced={summary?.unpriced} className="mt-3" />}

      <div className={`mt-2 grid grid-cols-1 gap-y-3 ${bothColumns ? 'md:grid-cols-2 md:gap-x-8' : ''}`}>
        {perOperation.length > 0 && (
          <section aria-label="按工序计件" data-testid="piecework-operation-section">
            <div className="overflow-x-auto">
              <table className="list-table w-full text-sm">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="whitespace-nowrap pb-1 text-left text-xs font-normal text-neutral-500"
                  >
                    工序（{perOperation.length} 道）
                  </th>
                  <th
                    scope="col"
                    className="w-24 whitespace-nowrap pb-1 text-right text-xs font-normal text-neutral-500 !text-right"
                  >
                    计件金额
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleOperations.map((item, index) => (
                  <tr
                    key={`${operationDisplayName(item)}-${index}`}
                    data-testid={`piecework-operation-${index}`}
                    className="border-b border-neutral-100 last:border-b-0"
                  >
                    <td className="py-1.5 text-neutral-900">{operationDisplayName(item)}</td>
                    <td
                      className="w-24 py-1.5 text-right whitespace-nowrap tabular-nums text-neutral-900 !text-right"
                      data-testid="piecework-operation-amount"
                    >
                      {formatMoney(item.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {perOperation.length > COLLAPSED_ROWS && (
              <button
                type="button"
                className="mt-1 text-xs font-medium text-primary-600 hover:text-primary-700"
                aria-expanded={expandedOperations}
                data-testid="piecework-operation-toggle"
                onClick={() => setExpandedOperations((value) => !value)}
              >
                {expandedOperations ? '收起' : `展开全部（${perOperation.length} 道）`}
              </button>
            )}
            </div>
          </section>
        )}

        {perWorker.length > 0 && (
          <section
            aria-label="按工人计件"
            data-testid="piecework-worker-section"
            className={bothColumns ? 'md:border-l md:border-neutral-100 md:pl-8' : undefined}
          >
            <div className="overflow-x-auto">
              <table className="list-table w-full text-sm">
                <thead>
                <tr>
                  <th
                    scope="col"
                    className="whitespace-nowrap pb-1 text-left text-xs font-normal text-neutral-500"
                  >
                    工人（{perWorker.length} 人）
                  </th>
                  <th
                    scope="col"
                    className="w-24 whitespace-nowrap pb-1 text-right text-xs font-normal text-neutral-500 !text-right"
                  >
                    计件金额
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleWorkers.map(([worker, amount], index) => (
                  <tr
                    key={worker}
                    data-testid={`piecework-worker-${index}`}
                    className="border-b border-neutral-100 last:border-b-0"
                  >
                    <td className="py-1.5 text-neutral-900">{worker}</td>
                    <td
                      className="w-24 py-1.5 text-right whitespace-nowrap tabular-nums text-neutral-900 !text-right"
                      data-testid="piecework-worker-amount"
                    >
                      {formatMoney(amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
            {perWorker.length > COLLAPSED_ROWS && (
              <button
                type="button"
                className="mt-1 text-xs font-medium text-primary-600 hover:text-primary-700"
                aria-expanded={expandedWorkers}
                data-testid="piecework-worker-toggle"
                onClick={() => setExpandedWorkers((value) => !value)}
              >
                {expandedWorkers ? '收起' : `展开全部（${perWorker.length} 人）`}
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
