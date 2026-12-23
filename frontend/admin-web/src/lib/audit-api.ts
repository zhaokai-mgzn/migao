import request from './request'
import type { ApiResponse, AuditLogEntry, PageParams, PageResponse } from '@/types'

/**
 * 操作日志（全量审计）API —— 安全基线 P1-3，issue #9631。
 *
 * 为什么单独成文件而不塞进 `lib/api.ts`：`api.ts` 是**冻结文件**（行数只许缩短，
 * 判据 = 类级守卫对 `frontend/admin-web/src/lib/api.ts` 的冻结行数基线）。
 * 新读面下沉到本文件既满足守卫，也避免让那个 2000+ 行的巨文件继续膨胀。
 *
 * 与 `settingsApi.getLoginLogs` 的分工：那个只查 `action=login`；这里查全部动作并支持筛选。
 * 时间用 ISO-8601（带偏移），后端格式错会 **422** —— 不静默忽略筛选。
 */
export const auditApi = {
  getAuditLogs: (
    params?: PageParams & {
      action?: string
      resourceType?: string
      userId?: string
      start?: string
      end?: string
      /** 只看失败（业务失败 `details.success=false` + 登录失败），issue #9639 的读侧配套 */
      failedOnly?: boolean
    },
  ) =>
    request.get<ApiResponse<PageResponse<AuditLogEntry>>>('/api/admin/settings/audit-logs', {
      params,
    }),
}
