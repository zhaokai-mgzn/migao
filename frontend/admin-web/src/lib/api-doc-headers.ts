import request from './request'
import type { ApiResponse } from '@/types'
import type { DocHeader, DocHeaderInput } from './doc-header'

/**
 * 单据抬头（issue #10373）接口面。
 *
 * 单独成模块：`lib/api.ts` 在 LOC 冻结面里（只许缩短），新接口面一律下沉。
 *
 * 两个读面：
 * - `list()` → `GET /api/admin/doc-headers`（打印预览用；权限 `order:view` / legacy order:list|order:detail）
 * - `listManage()` → `GET /api/admin/settings/doc-headers`（企业信息管理用；`system:manage`）
 * 写面统一 `system:manage`，均由企业信息域挂载。
 */
export const docHeaderApi = {
  /** 打印面：订单详情打印预览取抬头列表（默认选默认抬头） */
  list: () => request.get<ApiResponse<DocHeader[]>>('/api/admin/doc-headers'),
  /** 管理面：企业信息里的抬头管理列表 */
  listManage: () => request.get<ApiResponse<DocHeader[]>>('/api/admin/settings/doc-headers'),
  create: (data: DocHeaderInput) =>
    request.post<ApiResponse<DocHeader>>('/api/admin/settings/doc-headers', data),
  update: (id: number, data: DocHeaderInput) =>
    request.put<ApiResponse<DocHeader>>(`/api/admin/settings/doc-headers/${id}`, data),
  remove: (id: number) =>
    request.delete<ApiResponse<void>>(`/api/admin/settings/doc-headers/${id}`),
}
