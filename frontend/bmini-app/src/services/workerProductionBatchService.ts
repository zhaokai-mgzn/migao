/**
 * 工人端裁剪批次候选搜索（issue #10798）—— 端点真值在后端
 * `WorkerProductionController#batchCandidates`（`GET /api/worker/production/batch-candidates`）。
 *
 * 单独成件（不放进 `productionService.ts`）：那个文件已到源码大文件台账的 800 行门槛，
 * 且本端点只服务批次候选读面。
 */
import { get } from '../utils/request'
import { API_BASE_URL } from '../utils/constants'
import { workerSessionHeaders } from '../utils/workerSession'

/** 搜索回执（服务端只在**同一 SKU 且余量够应做**的批次里找）。 */
export interface BatchCandidateSearchResult {
  batch_candidates?: Array<{
    batch_no?: string | null
    remaining_meters?: number | null
    enough?: boolean | null
  }> | null
}

/** 统一响应形状（沿用 bmini 既有：`success` + `data` + `message`）。 */
export interface WorkerBatchResponse<T> {
  success: boolean
  data?: T
  message: string
  offline?: boolean
  statusCode?: number
}

/**
 * 裁剪批次候选 / 模糊搜索：空关键词 = 前 8 条满足条件的批次（点输入框即展示）；
 * 有关键词 = 在同一批满足条件的批次里按批次号包含关键词（忽略大小写）找。
 */
export async function searchBatchCandidates(
  operationId: string,
  keyword: string,
): Promise<WorkerBatchResponse<BatchCandidateSearchResult>> {
  try {
    const res = await get<{ success?: boolean; data?: BatchCandidateSearchResult; message?: string }>(
      `/api/worker/production/batch-candidates?operation_id=${encodeURIComponent(operationId)}`
        + `&keyword=${encodeURIComponent(keyword)}`,
      { baseURL: API_BASE_URL, headers: workerSessionHeaders() },
    )
    return {
      success: !!res?.success && res?.data !== undefined,
      data: res?.data,
      message: res?.message || '搜索批次失败，请重试',
    }
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.error?.message || error?.data?.message || error?.message || '搜索批次失败，请重试',
      offline: !error?.statusCode,
      statusCode: error?.statusCode,
    }
  }
}
