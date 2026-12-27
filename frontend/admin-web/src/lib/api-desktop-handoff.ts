import request from './request'
import type { ApiResponse, LoginResponse } from '@/types'

/**
 * Windows 终端企业员工免登录跳转（issue #10663）的认证 API。
 *
 * 单独一个模块而不是挂进 `lib/api.ts`：后者在 `loc_freeze_ledger.json` 的冻结面里
 * （只许缩短）；复用既有 `POST /api/auth/qr/exchange`，不改后端端点语义。
 */
export const desktopHandoffApi = {
  /** 一次性票据换会话（与 bmini 扫码登录共用兑换端点） */
  qrExchange: (ticket: string) =>
    request.post<ApiResponse<LoginResponse>>('/api/auth/qr/exchange', { ticket }),
}
