import request from './request'
import type { ApiResponse } from '@/types'
import type { MigrationAnalyzeResult, MigrationMapping, MigrationReport } from '@/types/migration'

// 迁移助手（issue #9761）：库存 / 订单各三步，全部上传**同一份**文件（页面保留 File 对象）。
// analyze 要等 AI 映射建议（120s）；preview/commit 要解析整本 Excel + 逐行查库/写入，显式放宽超时。
// 客户迁移仍走 customerImportApi（#8295），本文件不重复客户端点。
const ANALYZE_TIMEOUT = 120_000
const COMMIT_TIMEOUT = 180_000

function formOf(file: File, mapping?: MigrationMapping): FormData {
  const form = new FormData()
  form.append('file', file)
  if (mapping) form.append('mapping', JSON.stringify(mapping))
  return form
}

export const migrationApi = {
  inventoryAnalyze: (file: File) =>
    request.post<ApiResponse<MigrationAnalyzeResult>>(
      '/api/admin/migration/inventory/analyze',
      formOf(file),
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: ANALYZE_TIMEOUT },
    ),

  inventoryPreview: (file: File, mapping: MigrationMapping) =>
    request.post<ApiResponse<MigrationReport>>(
      '/api/admin/migration/inventory/preview',
      formOf(file, mapping),
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: COMMIT_TIMEOUT },
    ),

  inventoryCommit: (file: File, mapping: MigrationMapping) =>
    request.post<ApiResponse<MigrationReport>>(
      '/api/admin/migration/inventory/commit',
      formOf(file, mapping),
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: COMMIT_TIMEOUT },
    ),

  orderAnalyze: (file: File) =>
    request.post<ApiResponse<MigrationAnalyzeResult>>(
      '/api/admin/migration/orders/analyze',
      formOf(file),
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: ANALYZE_TIMEOUT },
    ),

  orderPreview: (file: File, mapping: MigrationMapping) =>
    request.post<ApiResponse<MigrationReport>>(
      '/api/admin/migration/orders/preview',
      formOf(file, mapping),
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: COMMIT_TIMEOUT },
    ),

  orderCommit: (file: File, mapping: MigrationMapping) =>
    request.post<ApiResponse<MigrationReport>>(
      '/api/admin/migration/orders/commit',
      formOf(file, mapping),
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: COMMIT_TIMEOUT },
    ),
}
