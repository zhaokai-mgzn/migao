/**
 * 微信客服「结束本段」的前端调用（issue #9457）。
 *
 * <p>单独成文件而不是加进 `agentSessionApi`：`lib/api.ts` 是 LOC 棘轮**冻结**文件（只许向下），
 * 新能力必须落在新文件里。</p>
 *
 * <p>为什么要这个动作：顾客被企微推进「待接入池」(2) 或由企微侧人工接待(3) 时，
 * 本平台**发不出**任何消息（企微只允许 0/1 调 `kf/send_msg`）。结束本段后，
 * 顾客的下一条消息会开一个新段、回到「未处理/智能助手接待」⇒ AI 与工作台都能接。</p>
 */
import request from '@/lib/request'
import type { ApiResponse } from '@/types'

export interface KfReturnToAiResult {
  sessionId: string
  stateBefore?: number
  steps?: string[]
  needNewMessage?: boolean
  ok?: boolean
  error?: string
}

/**
 * 把会话「交还智能客服」：企微侧 `2→3→4`（`2→4` 不允许）/ `3→4`，并关闭本地人工会话。
 *
 * <p>⚠️ 服务端在企微报错时返回 **HTTP 200 + `ok:false` + `error`**（不抛 500），
 * 调用方必须判 `ok` 并把 `error` 原文展示 —— 那通常就是可行动的原因（如没有接待人员）。</p>
 */
export async function returnKfSessionToAi(sessionId: string): Promise<KfReturnToAiResult> {
  const res = await request.post<ApiResponse<KfReturnToAiResult>>(
    `/api/admin/kf/sessions/${sessionId}/return-to-ai`,
  )
  // 后端统一信封 `{ success, data }`（`ApiResponse.success(map)`），真正的 `ok/error` 在 `data.data` 里。
  // 读 `res.data` 会把 `ok:false` 当成成功（2026-12-04 修：旧实现 + 旧单测都按裸对象 mock，属假绿）。
  return res?.data?.data ?? { sessionId }
}
