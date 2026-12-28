/**
 * 「记住密码」（issue #10785，用户 2026-12-28）—— 员工登录的成功凭据在本机浏览器记住：
 * 企业编码（含在「用户名@企业编码」标识里）+ 用户名 + 密码。只在勾选「记住密码」且登录成功时写。
 * 管理员短信验证码登录没有密码，不走这里（验证码永不落盘）。
 */
export const REMEMBERED_EMPLOYEE_LOGIN_KEY = 'migao:login:remember:employee'

export interface RememberedEmployeeLogin {
  identifier: string
  password: string
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function loadRememberedEmployeeLogin(): RememberedEmployeeLogin | null {
  try {
    const raw = storage()?.getItem(REMEMBERED_EMPLOYEE_LOGIN_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<RememberedEmployeeLogin> | null
    if (!value || typeof value.identifier !== 'string' || typeof value.password !== 'string') return null
    if (!value.identifier || !value.password) return null
    return { identifier: value.identifier, password: value.password }
  } catch {
    return null
  }
}

export function saveRememberedEmployeeLogin(value: RememberedEmployeeLogin): void {
  try {
    storage()?.setItem(REMEMBERED_EMPLOYEE_LOGIN_KEY, JSON.stringify(value))
  } catch {}
}

export function clearRememberedEmployeeLogin(): void {
  try {
    storage()?.removeItem(REMEMBERED_EMPLOYEE_LOGIN_KEY)
  } catch {}
}
