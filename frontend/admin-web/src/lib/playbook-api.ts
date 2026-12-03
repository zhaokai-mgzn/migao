import request from './request'
import type { ApiResponse, PageResponse } from '@/types'

/**
 * 口径卡（B 端「纠正即口径」，issue #9517 / #9516 / #8175）。
 *
 * 真值 owner = `backend/admin-api` 的 `Playbook` 实体；字段名逐字对齐（camelCase）。
 * 独立成文件而不是继续塞 `lib/api.ts`：`api.ts` 在 LOC 棘轮冻结清单里（#9516 的教训）。
 */
export type PlaybookState = 'draft' | 'active' | 'retired'

export interface Playbook {
  id: string
  tenantId: number
  scope: 'tenant' | 'role'
  scopeRole?: string | null
  /** 结构化条件语言 JSON（字符串）：`{"field":"user_text","op":"contains","value":"整卷"}` */
  triggerJson: string
  correctText: string
  counterJson?: string | null
  sourceSessionId?: string | null
  sourceTurn?: number | null
  /** 命中次数（只有 active 且 `PLAYBOOK_HIT_TRACKING_ENABLED` 打开时增长） */
  hits?: number
  state: PlaybookState
  /** 非空 = 同触发条件下还有别的说法（待人工裁定） */
  conflictKey?: string | null
  createdAt?: string
  activatedAt?: string | null
  retiredAt?: string | null
}

/** 学习面基线读数（issue #9521）；`adoptionRate` / `oldestDraftDays` 的 null = 不可判定。 */
export interface PlaybookStats {
  days: number
  created: number
  activated: number
  adoptionRate: number | null
  active: number
  retired: number
  draft: number
  hits: number
  conflicts: number
  oldestDraftDays: number | null
}

export const playbookApi = {
  /** 审核队列 / 已生效 / 已退役（`state` 缺省由后端按 draft 处理）。 */
  list: (params: { state?: PlaybookState; page?: number; size?: number } = {}) =>
    request.get<ApiResponse<PageResponse<Playbook>>>('/api/admin/playbooks', { params }),

  /**
   * 审核通过（draft → active）。
   * `supersedes` = 同冲突组里要替换掉的**生效卡** id（服务端只接受同组 active 卡）。
   */
  activate: (id: string, supersedes?: string) =>
    request.post<ApiResponse<Playbook>>(
      `/api/admin/playbooks/${id}/activate`,
      undefined,
      supersedes ? { params: { supersedes } } : undefined,
    ),

  /** 退役（active → retired，立即从所有 prompt 出口消失）。 */
  retire: (id: string) => request.post<ApiResponse<Playbook>>(`/api/admin/playbooks/${id}/retire`),

  /** 学习面读数（只读；`days` 由后端限幅到 [1,365]，非法归一 30）。 */
  stats: (days = 30) =>
    request.get<ApiResponse<PlaybookStats>>('/api/admin/playbooks/stats', { params: { days } }),
}
