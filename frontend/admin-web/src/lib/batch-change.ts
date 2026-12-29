import { operationDisplayName } from '@/lib/operation-display'
import type { ProductionOperations } from '@/types'

/**
 * 报工流水一行（`GET /api/admin/production/orders/{orderId}/operations` 的 `work_logs[]`）。
 * 分配/实际批次两键由 issue #10137 追加：仅裁剪报工写入，一致也算一次确认（不一致 = 换批审计）。
 * 独立于此（types/index.ts 已 LOC 冻结，不再往上加类型）。
 */
export interface ProductionWorkLog {
  /** 报工流水 id（V279，issue #10813；撤销报工按它精确指定） */
  id?: string | null
  /** 所属工序实例 id（V279，issue #10813） */
  operation_id?: string | null
  /** 报工数量（V279；展示/核对用） */
  qty?: number | null
  /** 工人端快照名（变体名，web 不直接渲染；显示名走 `operationDisplayName`） */
  operation_name?: string | null
  logical_name?: string | null
  position?: string | null
  worker_name?: string | null
  qualified_qty?: number | null
  work_type?: string | null
  assigned_batch_no?: string | null
  actual_batch_no?: string | null
  created_at?: string | null
}

/** `/operations` 读面 + 报工流水（`ProductionOperations` 不含 `work_logs`，见 `types/index.ts`） */
export type ProductionOperationsWithWorkLogs = ProductionOperations & {
  work_logs?: ProductionWorkLog[] | null
}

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
