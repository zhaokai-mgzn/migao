/**
 * Windows 终端企业员工免登录跳转（issue #10663）的 URL 处理。
 *
 * 终端在员工已登录后向 `POST /api/auth/qr/ticket` 申请 120 秒、单次有效的票据，
 * 用默认浏览器打开 `/auth/desktop?ticket=...`。本落地页只有两件必须可测的事：
 *   1. 从地址里读出票据、立刻把票据从地址栏抹掉（不留在历史 / Referer）；
 *   2. 兑换失败时按状态码给回终端重试的人话（不把服务端「二维码」文案暴露出来）。
 */

export const DESKTOP_HANDOFF_TICKET_PARAM = 'ticket'

const EXPIRED_MESSAGE = '登录跳转已过期，请在终端重新打开「生意管家」'
const FAILED_MESSAGE = '无法完成登录跳转，请回到终端重试'

/** 读取 `?ticket=`（只认 query；读不到 / 解析失败 = 空串）。 */
export function readHandoffTicket(search: string): string {
  try {
    return (new URLSearchParams(String(search || '').replace(/^\?/, '')).get(DESKTOP_HANDOFF_TICKET_PARAM) || '').trim()
  } catch {
    return ''
  }
}

/** 抹掉地址里的 ticket（保留其它 query / hash；解析失败原样返回）。 */
export function stripHandoffTicket(href: string): string {
  try {
    const url = new URL(href)
    url.searchParams.delete(DESKTOP_HANDOFF_TICKET_PARAM)
    return url.toString()
  } catch {
    return href
  }
}

/** 兑换失败文案：凭据问题（票据过期 / 已用 / 无效）提示回终端重开，其余给通用重试。 */
export function handoffErrorMessage(status?: number): string {
  if (status === 401 || status === 403) return EXPIRED_MESSAGE
  return FAILED_MESSAGE
}
