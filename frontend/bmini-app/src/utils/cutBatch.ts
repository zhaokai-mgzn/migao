/**
 * 整单批量裁剪页的**纯选择/提交状态**（issue #10453）。
 *
 * 页面只做渲染与事件；默认勾选、取消、实际批次取值、提交 payload 全部由这里决定，
 * 避免「页面一份、单测一份」两套口径。服务端仍会按套重新解析可报项，本模块的结果不是记账依据。
 */
import type { CutBatchData, CutBatchOperation } from '../services/cutBatchService'

export type CutBatchSelection = Record<string, boolean>
export type CutBatchBatchValues = Record<string, string>

/** 页面进入时默认全选：只勾当前工人可报且仍待报的套。 */
export function defaultCutBatchSelection(data: CutBatchData | null | undefined): CutBatchSelection {
  const selection: CutBatchSelection = {}
  for (const set of data?.sets ?? []) {
    selection[set.set_id] = Boolean(set.selectable)
  }
  return selection
}

/** 默认实际批次：服务端给的派工批次只作为**预填**，工人提交前可改。 */
export function defaultCutBatchValues(data: CutBatchData | null | undefined): CutBatchBatchValues {
  const values: CutBatchBatchValues = {}
  for (const set of data?.sets ?? []) {
    for (const op of set.cut_operations ?? []) {
      if (op.eligible && op.batch_required) {
        values[op.operation_id] = String(op.batch_no ?? '')
      }
    }
  }
  return values
}

/** 本套当前工人可报、仍待报的裁剪工序。 */
export function eligibleOperations(op: CutBatchOperation | undefined | null): boolean {
  return Boolean(op?.eligible)
}

/** 当前选中的套 id（保持服务端套序；只返回页面里存在的套）。 */
export function selectedCutBatchSetIds(
  data: CutBatchData | null | undefined,
  selection: CutBatchSelection,
): string[] {
  return (data?.sets ?? []).filter((set) => selection[set.set_id]).map((set) => set.set_id)
}

/** 所选套里的裁剪项数（用于按钮文案「已选 N 套 / M 项」）。 */
export function selectedCutBatchOperationCount(
  data: CutBatchData | null | undefined,
  selection: CutBatchSelection,
): number {
  return (data?.sets ?? [])
    .filter((set) => selection[set.set_id])
    .reduce((total, set) => total + (set.cut_operations ?? []).filter(eligibleOperations).length, 0)
}

/** 所选套中，仍缺实际裁剪批次的必填项（服务端也会拒绝，页面提前禁用提交）。 */
export function missingCutBatchCount(
  data: CutBatchData | null | undefined,
  selection: CutBatchSelection,
  batches: CutBatchBatchValues,
): number {
  let missing = 0
  for (const set of data?.sets ?? []) {
    if (!selection[set.set_id]) continue
    for (const op of set.cut_operations ?? []) {
      if (!op.eligible || !op.batch_required) continue
      if (String(batches[op.operation_id] ?? '').trim() === '') missing++
    }
  }
  return missing
}

/**
 * 提交 payload。只带勾选的套与**这些套里需要批次的裁剪项**的实际值；
 * 数量、单价、工序归属全部由服务端重算（不从这里传）。
 */
export function buildCutBatchPayload(
  data: CutBatchData | null | undefined,
  selection: CutBatchSelection,
  batches: CutBatchBatchValues,
): { setIds: string[]; batches: Record<string, string> } {
  const setIds = selectedCutBatchSetIds(data, selection)
  const payloadBatches: Record<string, string> = {}
  for (const set of data?.sets ?? []) {
    if (!selection[set.set_id]) continue
    for (const op of set.cut_operations ?? []) {
      if (!op.eligible || !op.batch_required) continue
      const value = String(batches[op.operation_id] ?? '').trim()
      if (value !== '') payloadBatches[op.operation_id] = value
    }
  }
  return { setIds, batches: payloadBatches }
}

/** 人话状态（只用于显示，不参与服务端判定）。 */
export function cutBatchSetStatusText(status: string | null | undefined): string {
  switch (status) {
    case 'done':
      return '已报工'
    case 'partial':
      return '部分报工'
    case 'no_cut':
      return '无需裁剪'
    case 'pending':
      return '待报工'
    default:
      return '待确认'
  }
}
