// case_ids: AU-001
import { describe, it, expect, beforeEach } from 'vitest'
import {
  REMEMBERED_EMPLOYEE_LOGIN_KEY,
  clearRememberedEmployeeLogin,
  loadRememberedEmployeeLogin,
  saveRememberedEmployeeLogin,
} from '@/lib/login-remember'

describe('login-remember（issue #10785 记住密码）', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('保存后原样读回（账号含企业编码 + 密码）；清掉后为 null', () => {
    expect(loadRememberedEmployeeLogin()).toBeNull()
    saveRememberedEmployeeLogin({ identifier: 'zhangsan@migao', password: 'Init#12345' })
    expect(window.localStorage.getItem(REMEMBERED_EMPLOYEE_LOGIN_KEY)).toBeTruthy()
    expect(loadRememberedEmployeeLogin()).toEqual({ identifier: 'zhangsan@migao', password: 'Init#12345' })
    clearRememberedEmployeeLogin()
    expect(loadRememberedEmployeeLogin()).toBeNull()
  })

  it('本机数据损坏 / 缺字段 / 空值 ⇒ null（不崩、不猜）', () => {
    window.localStorage.setItem(REMEMBERED_EMPLOYEE_LOGIN_KEY, '{bad json')
    expect(loadRememberedEmployeeLogin()).toBeNull()
    window.localStorage.setItem(REMEMBERED_EMPLOYEE_LOGIN_KEY, JSON.stringify({ identifier: 'zhangsan@migao' }))
    expect(loadRememberedEmployeeLogin()).toBeNull()
    window.localStorage.setItem(REMEMBERED_EMPLOYEE_LOGIN_KEY, JSON.stringify({ identifier: '', password: 'x' }))
    expect(loadRememberedEmployeeLogin()).toBeNull()
    window.localStorage.setItem(REMEMBERED_EMPLOYEE_LOGIN_KEY, JSON.stringify({ identifier: 'x@y', password: '' }))
    expect(loadRememberedEmployeeLogin()).toBeNull()
  })
})
