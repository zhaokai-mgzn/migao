/**
 * 工人档案的**改名**写面（issue #9911）—— 单独一个文件，不并进 `lib/api.ts`
 * （`api.ts` 是冻结文件，冻结行数不得上涨；同先例见 `api-operation-positions.ts`）。
 *
 * 语义：只改展示名（`workers.name` / `users.nickname`）；工号、岗位、菜单、工序、状态一格不动；
 * 已生成的报工 / 计件单据里的姓名快照**不回填**（那是已发工资凭据）。
 */
import request from './request'
import type { ApiResponse } from '@/types'

export const updateWorkerName = (id: string, name: string) =>
  request.put<ApiResponse<Record<string, unknown>>>(`/api/admin/workers/${id}/name`, { name })
