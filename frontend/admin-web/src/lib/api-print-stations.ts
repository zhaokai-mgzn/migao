import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 生意管家打印站（issue #9871）：配对码 / 打印站列表 / 下发打印 / 近期任务。
 *
 * 为什么单独一个模块而不是挂进 `src/lib/api.ts`：后者在
 * `tests/unit_ci_workflows/loc_freeze_ledger.json` 的**冻结面**里（只许缩短，见
 * `test_loc_ratchet.py`），把打印站这 59 行塞进去会让 `api.ts` 从 2362 涨到 2421 ⇒ 判红。
 * 下沉到本文件即可，冻结值不必抬高（同 `api-quality-reasons.ts` / `api-waybill.ts` 的口径）。
 */
export interface PrintStationPrinter {
  name: string
  isDefault?: boolean
}

export interface PrintStationView {
  id: number
  name: string
  platform?: string | null
  agentVersion?: string | null
  printers: PrintStationPrinter[]
  online: boolean
  lastSeenAt?: string | null
  createdAt?: string | null
}

export type PrintStationDocTarget = 'quotation' | 'sales' | 'processing' | 'labels'

/** 站点级默认出纸（issue #10665）：单据类型 × 纸型 → 本打印站上的打印机名 */
export interface StationPrintDefault {
  docTarget: PrintStationDocTarget
  mediaId: string
  printerName: string
}

export interface PrintStationJobRequest {
  stationId: number
  printerName: string
  docTarget: PrintStationDocTarget
  orderId: string
  mediaId: string
  /** 本次打印所用的单据抬头（issue #10373）；缺省 ⇒ 打印页按默认抬头回落 */
  docHeaderId?: number | null
}

export interface PrintStationJobView {
  id: number
  stationId: number
  printerName: string
  docTarget: PrintStationDocTarget
  orderId: string
  mediaId: string
  status: 'pending' | 'dispatched' | 'printing' | 'succeeded' | 'failed'
  errorMessage?: string | null
  createdAt?: string | null
  dispatchedAt?: string | null
  printingAt?: string | null
  finishedAt?: string | null
}

export const printStationApi = {
  /** 本租户打印站列表（含在线态与本机打印机） */
  list: () => request.get<ApiResponse<PrintStationView[]>>('/api/admin/print-stations'),
  /** 生成一次性配对码（10 分钟；打印站用它换设备 token） */
  createPairCode: () =>
    request.post<ApiResponse<{ code: string; expiresAt: string }>>('/api/admin/print-stations/pair-codes'),
  /** 撤销一台打印站（软删 + 断长连接） */
  revoke: (id: number) => request.delete<ApiResponse<void>>(`/api/admin/print-stations/${id}`),
  /** 发起打印（打印站离线 / 打印机不在清单 ⇒ 409，不排队） */
  createJob: (data: PrintStationJobRequest) =>
    request.post<ApiResponse<PrintStationJobView>>('/api/admin/print-stations/jobs', data),
  /** 本机直打：生成一次性打印页（不绑定打印站；由终端本机服务加载出纸，issue #10157） */
  createLocalPage: (data: Omit<PrintStationJobRequest, 'stationId'>) =>
    request.post<ApiResponse<{ url: string; expiresAt?: string }>>('/api/admin/print/local-pages', data),
  /** 近期打印任务（新→旧，最多 100 条） */
  listJobs: (params?: { stationId?: number; limit?: number }) =>
    request.get<ApiResponse<PrintStationJobView[]>>('/api/admin/print-stations/jobs', { params }),
  /**
   * 站点级默认出纸（issue #10665）——员工只读面，不要求 system:manage。
   * 打印预览在浏览器没有显式记忆时用它决定这一张默认打哪台。
   */
  teamDefaults: (stationId: number) =>
    request.get<ApiResponse<StationPrintDefault[]>>(`/api/admin/print-stations/team/${stationId}/defaults`),
}
