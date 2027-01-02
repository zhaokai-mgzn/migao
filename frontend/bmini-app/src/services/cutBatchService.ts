/**
 * 整单批量裁剪报工服务（issue #10453）—— `/api/worker/production/cut-batch`。
 *
 * 只负责网络与形状归一；选中/批量由服务端重新解析，读面返回的 selector 也只用来展示。
 */
import { get, post } from '../utils/request'
import { API_BASE_URL } from '../utils/constants'
import { workerSessionHeaders } from '../utils/workerSession'

export const CLIENT_REQUEST_ID_HEADER = 'X-Client-Request-Id'

/**
 * 整单码对不上任何加工单（404 / 410）时给工人的中文可行动文案（issue #10605）。
 * 旧行为把请求层的 `Request failed with status 404` 原样印在页面上（不是人话）。
 */
export const CUT_BATCH_NOT_FOUND_HINT =
  '没找到这张加工单：请确认扫的是加工单上的整单二维码，或请商家核对后再扫'

/** 失败文案：先取服务端中文 error.message，再回落中文兜底；**绝不**把英文技术串摆给工人。 */
function failureMessage(error: any, fallback: string): string {
  const statusCode = error?.statusCode
  if (statusCode === 404 || statusCode === 410) return CUT_BATCH_NOT_FOUND_HINT
  const serverMessage = error?.data?.error?.message || error?.data?.message || ''
  return serverMessage || fallback
}

export interface CutBatchCandidate {
  batch_no: string
  remaining_meters?: number | null
  enough?: boolean
}

export interface CutBatchOperation {
  operation_id: string
  logical_name?: string | null
  operation_name?: string | null
  position_kind?: string | null
  position_name?: string | null
  position?: string | null
  order_item_id?: string | null
  qty?: number | null
  done_qty?: number | null
  unit?: string | null
  status?: string | null
  eligible?: boolean
  worker_allowed?: boolean
  batch_required?: boolean
  batch_no?: string | null
  batch_candidates?: CutBatchCandidate[]
}

export interface CutBatchItem {
  order_item_id?: string | null
  position_kind?: string | null
  position_name?: string | null
  product_name?: string | null
  product_code?: string | null
  color_name?: string | null
  width?: number | string | null
  height?: number | string | null
  fee_combination_items?: string[] | null
  special_options?: string[] | null
  batch_no?: string | null
}

export interface CutBatchSet {
  set_id: string
  set_no: string
  set_index: number
  status: 'no_cut' | 'pending' | 'partial' | 'done' | string
  selectable?: boolean
  pending_count?: number
  eligible_count?: number
  items?: CutBatchItem[]
  cut_operations: CutBatchOperation[]
}

export interface CutBatchSummary {
  total_sets?: number
  cut_sets?: number
  pending_sets?: number
  completed_sets?: number
  selectable_sets?: number
  eligible_operations?: number
}

export interface FullRollCandidate {
  batch_no: string
  remaining_meters?: number | null
  roll_length_m?: number | null
  received_date?: string | null
}

export interface FullRollItem {
  order_item_id: string
  product_name?: string | null
  sku?: string | null
  quantity?: number | string | null
  unit?: string | null
  selling_method?: string | null
  roll_count?: number | null
  roll_length_m?: number | string | null
  candidates?: FullRollCandidate[]
  outbound_batches?: Array<{ batch_no: string; meters?: number | string | null }>
}

export interface CutBatchData {
  processing_order_id: string
  processing_order_no: string
  order_id?: string | null
  order_no?: string | null
  customer_name?: string | null
  created_by_name?: string | null
  /** 作业单类型：`outbound` = 面料单（issue #10397，只有一个裁剪项、无成品套帘） */
  order_kind?: string | null
  /** `full_roll` = 整卷面料单扫码出库（issue #11062）；缺省 = 裁剪报工 */
  mode?: string | null
  full_roll_items?: FullRollItem[]
  outbound_registered?: boolean
  outbound_no?: string | null
  sets: CutBatchSet[]
  summary?: CutBatchSummary
  worker_operations?: string[]
}

export interface CutBatchResponse<T> {
  success: boolean
  data?: T
  message?: string
  statusCode?: number
  offline?: boolean
}

export interface CutBatchReportResult {
  processing_order_id?: string
  processing_order_no?: string
  reported_sets?: number
  reported_operations?: number
  items?: Array<Record<string, unknown>>
  replayed?: boolean
}

export interface FullRollOutboundResult {
  processing_order_id?: string
  processing_order_no?: string
  outbound_no?: string | null
  registered_rolls?: number
  batches?: Array<{ order_item_id?: string; batch_no?: string; meters?: number | string }>
  replayed?: boolean
}

/** 一次用户批量动作一个幂等键；同一次重试复用（issue #4116 的既有口径）。 */
export function newCutBatchRequestId(): string {
  const nativeUuid = (globalThis as any)?.crypto?.randomUUID
  const suffix =
    typeof nativeUuid === 'function'
      ? nativeUuid.call((globalThis as any).crypto)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  return `cutbatch-${suffix}`
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

/** 读面（`GET /api/worker/production/cut-batch?code=<加工单短码>`）。 */
export async function fetchCutBatch(code: string): Promise<CutBatchResponse<CutBatchData>> {
  const normalizedCode = text(code)
  if (normalizedCode === '') {
    return { success: false, message: '缺少整单码，请重新扫码' }
  }
  try {
    const res = await get<{ success?: boolean; data?: CutBatchData; message?: string }>(
      `/api/worker/production/cut-batch?code=${encodeURIComponent(normalizedCode)}`,
      { baseURL: API_BASE_URL, headers: workerSessionHeaders() },
    )
    if (res?.success && res.data) {
      return { success: true, data: res.data }
    }
    return { success: false, message: res?.message || '读取整单报工清单失败，请重试' }
  } catch (error: any) {
    return {
      success: false,
      message: failureMessage(error, '读取整单报工清单失败，请重试'),
      statusCode: error?.statusCode,
      offline: !error?.statusCode,
    }
  }
}

/** 批量报工：请求只带勾选的套与实际裁剪批次；数量、工序与权限全部由服务端重算。 */
export async function reportCutBatch(
  code: string,
  setIds: string[],
  batches: Record<string, string>,
  requestId?: string,
): Promise<CutBatchResponse<CutBatchReportResult>> {
  const normalizedCode = text(code)
  if (normalizedCode === '') {
    return { success: false, message: '缺少整单码，请重新扫码' }
  }
  try {
    const res = await post<{ success?: boolean; data?: CutBatchReportResult; message?: string }>(
      '/api/worker/production/cut-batch/report',
      { code: normalizedCode, set_ids: setIds, batches },
      {
        baseURL: API_BASE_URL,
        headers: {
          [CLIENT_REQUEST_ID_HEADER]: requestId || newCutBatchRequestId(),
          ...workerSessionHeaders(),
        },
      },
    )
    if (res?.success && res.data) {
      return { success: true, data: res.data }
    }
    return { success: false, message: res?.message || '批量报工失败，请重试' }
  } catch (error: any) {
    return {
      success: false,
      message: failureMessage(error, '批量报工失败，请重试'),
      statusCode: error?.statusCode,
      offline: !error?.statusCode,
    }
  }
}

/**
 * 整卷面料单扫码出库（issue #11062）：按卷提交批次号；数量/批次记账/出库单全部由服务端重算。
 * `rolls` 一行 = 一卷。
 */
export async function reportFullRollOutbound(
  code: string,
  rolls: Array<{ order_item_id: string; batch_no: string }>,
  requestId?: string,
): Promise<CutBatchResponse<FullRollOutboundResult>> {
  const normalizedCode = text(code)
  if (normalizedCode === '') {
    return { success: false, message: '缺少整单码，请重新扫码' }
  }
  try {
    const res = await post<{ success?: boolean; data?: FullRollOutboundResult; message?: string }>(
      '/api/worker/production/cut-batch/full-roll-outbound',
      { code: normalizedCode, rolls: rolls.map((r) => ({ order_item_id: r.order_item_id, batch_no: r.batch_no })) },
      {
        baseURL: API_BASE_URL,
        headers: {
          [CLIENT_REQUEST_ID_HEADER]: requestId || newCutBatchRequestId(),
          ...workerSessionHeaders(),
        },
      },
    )
    if (res?.success && res.data) {
      return { success: true, data: res.data }
    }
    return { success: false, message: res?.message || '整卷出库登记失败，请重试' }
  } catch (error: any) {
    return {
      success: false,
      message: failureMessage(error, '整卷出库登记失败，请重试'),
      statusCode: error?.statusCode,
      offline: !error?.statusCode,
    }
  }
}
