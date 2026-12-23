'use client'

import { AlertCircle } from 'lucide-react'
import { batchChangeRows } from '@/lib/batch-change'
import type { ProductionWorkLog } from '@/lib/batch-change'

/**
 * 「裁剪批次已变更」提示（issue #10385）。
 *
 * 工人扫码报工时把实际裁剪批次改成了另一批：报工流水已同时落 `assigned_batch_no` /
 * `actual_batch_no`（#10137），批次台账也已按实际批次记账，但页面此前只显示其中一个批次号
 * ⇒ 商家看不出「派工指定的 A 被工人换成了 B」。本块把两批并列摆出来，零条变更不渲染。
 *
 * ⚠️ 只读：不改写任何批次/米数，也不做「同批次 = 已变更」的模糊判断（严格按两键不等）。
 */
interface BatchChangeNoticeProps {
  /** `/operations` 的 `work_logs[]`（已含分配/实际批两键） */
  workLogs?: ProductionWorkLog[] | null
  className?: string
}

export default function BatchChangeNotice({ workLogs, className }: BatchChangeNoticeProps) {
  const rows = batchChangeRows(workLogs)
  if (rows.length === 0) return null

  return (
    <div
      className={`rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 ${className ?? ''}`}
      data-testid="batch-change-notice"
    >
      <p className="flex items-center gap-2 font-medium">
        <AlertCircle className="w-4 h-4" />
        <span data-testid="batch-change-notice-title">裁剪批次已变更</span>
      </p>
      <p className="mt-1 text-xs opacity-90" data-testid="batch-change-notice-detail">
        派工指定的批次与工人实际裁剪的批次不一致；库存已按实际裁剪批次记账。
      </p>
      <ul className="mt-2 space-y-1 text-xs" data-testid="batch-change-notice-list">
        {rows.map((row, index) => (
          <li
            key={row.key}
            className="flex flex-wrap items-center gap-x-1"
            data-testid={`batch-change-notice-row-${index}`}
          >
            <span className="font-medium">{row.operationName}</span>
            <span>：分配批次</span>
            <span className="font-mono" data-testid={`batch-change-notice-assigned-${index}`}>
              {row.assignedBatchNo}
            </span>
            <span>→ 实际裁剪批次</span>
            <span className="font-mono" data-testid={`batch-change-notice-actual-${index}`}>
              {row.actualBatchNo}
            </span>
            {row.workerName && <span>· {row.workerName}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
