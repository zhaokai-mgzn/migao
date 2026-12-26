import request from './request'
import type { ApiResponse } from '@/types'
import type { PrintFieldsConfig } from './print-fields'

/**
 * 打印字段自定义接口面（issue #10475）。
 *
 * - `get()` → `GET /api/admin/print-fields`：打印面读（order:view），能打单的岗位都能取；
 * - `save(config)` → `PUT /api/admin/print-fields`：企业设置写（system:manage）。
 *
 * 单独成模块（`lib/api.ts` 在 LOC 冻结面里，新接口面一律下沉）。
 */
export const printFieldsApi = {
  get: () => request.get<ApiResponse<PrintFieldsConfig>>('/api/admin/print-fields'),
  /** 管理面读（企业设置面板用；system:manage） */
  getManage: () =>
    request.get<ApiResponse<PrintFieldsConfig>>('/api/admin/settings/print-fields'),
  save: (config: PrintFieldsConfig) =>
    request.put<ApiResponse<PrintFieldsConfig>>('/api/admin/print-fields', config),
}
