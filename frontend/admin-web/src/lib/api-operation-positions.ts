/**
 * 工序单价行的**写面补充**（issue #9830 / #9837）—— 单独一个文件，不并进 `lib/api.ts`。
 *
 * <p>为什么不合进去：`api.ts` 是**冻结文件**（> 2000 行，冻结值见
 * `tests/unit_ci_workflows/loc_freeze_ledger.json`），新增面往上叠会让「冻结行数上涨」判红
 * （判据 = `tests/unit_ci_workflows/test_loc_ratchet.py`）。这里只声明形状，走同一个 `request`。</p>
 *
 * <p>语义：只允许删「工序已从工序库删除、只剩这张单价行」的行 —— 护栏不在前端，
 * 后端按读面同一把尺判（解析得到工序，**含已停用的**，一律 422 + 可行动 hint）；软删不物理删。</p>
 */
import request from './request'
import type { ApiResponse } from '@/types'

export const deleteOperationPosition = (id: string) =>
  request.delete<ApiResponse<{ id: string; deleted: boolean }>>(
    `/api/admin/production/operation-positions/${id}`,
  )

/**
 * 补价目行（issue #9845）：给「工序库里在、没有任何价目行」的工序补一行。
 *
 * 后端写 `position='通用'`、`unit_price` 缺省 = 未定价（≠ 0 元）；同一 (租户, 逻辑名) 已有未删行 /
 * 工序库里没这道工序 / 词表外键 ⇒ 422（一行不落库）。放本文件而非 `api.ts`：后者已冻结（见文件头）。
 */
export const createOperationPosition = (data: { logical_name: string; unit_price?: number | null }) =>
  request.post<ApiResponse<Record<string, unknown>>>(
    '/api/admin/production/operation-positions',
    data,
  )
