import { operationDisplayName } from '@/lib/operation-display'
import type { ProductionWorkLog } from '@/types'

/**
 * 裁剪批次变更（issue #10385）—— 分配批次 ≠ 实际裁剪批次的一行。
 *
 * 数据源 = 报工流水（`work_logs[]` 的 `assigned_batch_no` / `actual_batch_no`，issue #10137 落库）；
 * 前端只做「挑出不一致的行」，**不改写、不重算**任何批次或米数。
 */
export interface BatchChangeRow {
  key: string
  operationName: string
  assignedBatchNo: string
  actualBatchNo: string
  workerName: string
}

/**
 * 从报工流水挑出「已变更批次」的行（新→旧，与 `work_logs` 同序）。
 *
 * 判定：两键都是非空字符串且**不相等**（一致 = 工人确认了派工批次，不算变更）。
 * 同一 (工序, 分配批, 实际批) 的重复报工只留最新一行 —— 分次报工会让同一变更出现多条，
 * 全列出来只会刷屏，不增加信息。键缺 / 老读面（无两键）⇒ 不产生行。
 */
export function batchChangeRows(workLogs?: ProductionWorkLog[] | null): BatchChangeRow[] {
  const rows: BatchChangeRow[] = []
  const seen = new Set<string>()
  for (const log of workLogs ?? []) {
    const assigned = typeof log.assigned_batch_no === 'string' ? log.assigned_batch_no.trim() : ''
    const actual = typeof log.actual_batch_no === 'string' ? log.actual_batch_no.trim() : ''
    if (!assigned || !actual || assigned === actual) continue
    const operationName = operationDisplayName(log) || '—'
    const key = `${operationName}\u0000${assigned}\u0000${actual}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({
      key,
      operationName,
      assignedBatchNo: assigned,
      actualBatchNo: actual,
      workerName: typeof log.worker_name === 'string' ? log.worker_name.trim() : '',
    })
  }
  return rows
}
