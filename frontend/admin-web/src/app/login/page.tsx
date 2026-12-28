'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Smartphone, ShieldCheck, User, Lock, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import Logo from '@/components/ui/Logo'
import { useAuthStore } from '@/store/auth'
import { authApi } from '@/lib/api'
import { extractApiErrorMessage } from '@/lib/api-error'
import { landingPath } from '@/lib/menu-nav'
import { clearRememberedEmployeeLogin, loadRememberedEmployeeLogin, saveRememberedEmployeeLogin } from '@/lib/login-remember'

const SMS_CODE_LENGTH = 6
const COUNTDOWN_SECONDS = 60

/**
 * 登录成功后要回的地址（`?callbackUrl=/orders`）。
 *
 * ⚠️ **刻意不用 `useSearchParams()`**（issue #6665 的连带修复）：它会让整页在**静态预渲染**阶段
 * 直接失败/退化成空壳 —— 实测 `next build` 报
 * `Error occurred prerendering page "/login" ... Export encountered an error on /login/page`
 * （根因见 Next 的 `missing-suspense-with-csr-bailout`：`useSearchParams` 必须包在 `<Suspense>` 里，
 * 而包了之后首屏 HTML 就只剩 fallback ⇒ 与「匿名可见面首屏要有正文」直接冲突）。
 * 这里只在**提交成功后的点击处理器**里读一次 URL —— 那时一定在客户端，读 `window.location.search` 语义等价。
 *
 * 🔴 issue #6758：**没有** `callbackUrl` 时不再硬编码 `/dashboard` —— 落点改由权限算
 * （`landingPath` = 第一个可见菜单项）。写死 `/dashboard` 的现场形态：客服岗位（自建岗位 /
 * 员工个人权限没勾「经营看板」⇒ 无 `dashboard:view`）登录即落 403 面，而 403 修前还吞掉
 * 整个外壳 ⇒ 该员工**没有任何导航出口**。
 * 显式 `callbackUrl` 仍**优先**（用户明确说要去哪一页就去哪一页；那一页现在会渲染 403 + 完整外壳）。
 */
function callbackUrlFromLocation(permissions: string[], roles: string[]): string {
  const explicit =
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('callbackUrl')
  return explicit || landingPath({ permissions, roles })
}

/**
 * 登录页两个入口（issue #5485）—— 谁用哪个要一眼看懂：
 *
 * | 主体 | 凭据 | 说明 |
 * |---|---|---|
 * | 员工（默认） | `用户名@企业编码` + 密码 | 账号由企业管理员在「员工管理」里分配 |
 * | 企业管理员 / 平台超管 | 手机号 + 短信验证码 | 员工走短信会被服务端拒绝并给引导文案 |
 *
 * 登录成功后：`mustChangePassword === true` ⇒ **直接**去改密页（不要先进业务页再等 403）。
 */
type LoginMode = 'employee' | 'admin'

export default function LoginPage() {
  const router = useRouter()
  const {
    employeeLogin: storeEmployeeLogin,
    smsLogin: storeSmsLogin,
    isAuthenticated,
    user,
  } = useAuthStore()

  // 默认「员工登录」：绝大多数使用者是员工；管理员是少数（且他一定知道自己要切 tab）
  const [mode, setMode] = useState<LoginMode>('employee')

  // 员工登录
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  // 记住密码（issue #10785）：上次勾过且存了凭据 ⇒ 默认勾选并预填（仅在客户端挂载后读，避免 SSR 水合不一致）
  const [rememberPassword, setRememberPassword] = useState(false)

  useEffect(() => {
    const saved = loadRememberedEmployeeLogin()
    if (!saved) return
    setIdentifier(saved.identifier)
    setPassword(saved.password)
    setRememberPassword(true)
  }, [])

  // 管理员登录
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [countdown, setCountdown] = useState(0)

  const [isLoading, setIsLoading] = useState(false)
  const [loginError, setLoginError] = useState('')
  /** 验证码发送失败的行内提示（**不得**说成「已发送」—— 那会让商家等一条永远不来的短信） */
  const [codeError, setCodeError] = useState('')
  const [errors, setErrors] = useState<{ identifier?: string; password?: string; phone?: string; code?: string }>({})

  const mustChangePassword = !!user?.mustChangePassword

  // F21（issue #10564）：字段 / 错误横幅的焦点目标（提交失败后把焦点交给「首个错误」）
  const identifierRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const phoneRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const loginErrorRef = useRef<HTMLDivElement>(null)
  const codeErrorRef = useRef<HTMLParagraphElement>(null)

  // 已登录访问登录页：按「是否需先改密」分流（#5485）
  useEffect(() => {
    if (!isAuthenticated) return
    if (mustChangePassword) {
      router.replace('/change-password')
      return
    }
    // 已登录访问登录页：同样按**权限**算落点（issue #6758）
    router.replace(landingPath({ permissions: user?.permissions || [], roles: user?.roles || [] }))
  }, [isAuthenticated, mustChangePassword, router, user])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setInterval(() => setCountdown(c => c - 1), 1000)
    return () => clearInterval(timer)
  }, [countdown])

  // F21：服务端登录失败 / 验证码发送失败后，焦点移到对应的 role=alert 错误提示
  //（live region 负责公告；焦点移动负责键盘 / 读屏用户立刻落到错误上，而不是留在提交按钮）
  useEffect(() => {
    if (loginError) loginErrorRef.current?.focus()
  }, [loginError])
  useEffect(() => {
    if (codeError) codeErrorRef.current?.focus()
  }, [codeError])

  const switchMode = (next: LoginMode) => {
    setMode(next)
    setLoginError('')
    setErrors({})
  }

  // 返回**首个**无效字段（无错误 ⇒ null）—— 提交失败后据此把焦点移到该字段（F21）
  const validateEmployee = (): 'identifier' | 'password' | null => {
    const errs: typeof errors = {}
    const id = identifier.trim()
    if (!id) errs.identifier = '请输入账号'
    // 标识形态 `用户名@企业编码`：只校验「有且仅有一段 @ 前非空、@ 后非空」。
    // ⚠️ 不在这里校验企业编码字符集/用户名规则 —— 那是服务端的事（前端自己写更严的正则
    // 会把合法的存量编码挡在门外，且两边规则一旦漂移就是「登不进去又看不出为什么」）。
    else if (!/^[^@\s]+@[^@\s]+$/.test(id)) errs.identifier = '账号格式为 用户名@企业编码'
    if (!password) errs.password = '请输入密码'
    setErrors(errs)
    if (errs.identifier) return 'identifier'
    if (errs.password) return 'password'
    return null
  }

  const validateAdmin = (): 'phone' | 'code' | null => {
    const errs: typeof errors = {}
    if (!phone.trim()) errs.phone = '请输入手机号'
    else if (!/^\d{11}$/.test(phone.trim())) errs.phone = '请输入正确的11位手机号'
    if (!code.trim()) errs.code = '请输入验证码'
    else if (code.trim().length !== SMS_CODE_LENGTH) errs.code = `验证码为${SMS_CODE_LENGTH}位数字`
    setErrors(errs)
    if (errs.phone) return 'phone'
    if (errs.code) return 'code'
    return null
  }

  /**
   * 登录成功后的落点：需改密 ⇒ 改密页；否则回 `callbackUrl`（无则 = 第一个**可见菜单项**，issue #6758）。
   * 两条登录路共用 —— 管理员也可能被要求改密（管理员由他人创建时同样置了标记）。
   */
  const goAfterLogin = (needChangePassword: boolean) => {
    if (needChangePassword) {
      router.push('/change-password')
      return
    }
    // 🔴 issue #6758：user **从 store 现取** —— 本函数所在闭包里的 `user` 还是登录前那一份
    // （store 的 set 尚未触发这次重渲染），拿它算落点只会得到空权限 ⇒ 又回落 `/dashboard`
    // （正是本单要修的那个死页）。
    const currentUser = useAuthStore.getState().user
    router.push(callbackUrlFromLocation(currentUser?.permissions || [], currentUser?.roles || []))
  }

  const handleEmployeeLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    const invalidField = validateEmployee()
    if (invalidField) {
      ;(invalidField === 'identifier' ? identifierRef : passwordRef).current?.focus()
      return
    }
    setIsLoading(true)
    setLoginError('')
    try {
      // 标识**原样**发服务端：租户由服务端按企业编码解析，前端不做任何租户推断（#5485 I1）
      const outcome = await storeEmployeeLogin(identifier.trim(), password)
      // 记住密码（issue #10785）：成功且勾选才存；未勾 ⇒ 清掉已记住的密码
      if (rememberPassword) saveRememberedEmployeeLogin({ identifier: identifier.trim(), password })
      else clearRememberedEmployeeLogin()
      goAfterLogin(outcome.mustChangePassword)
    } catch (error) {
      setLoginError(extractApiErrorMessage(error, '登录失败，请检查账号与密码'))
    } finally {
      setIsLoading(false)
    }
  }

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    const invalidField = validateAdmin()
    if (invalidField) {
      ;(invalidField === 'phone' ? phoneRef : codeRef).current?.focus()
      return
    }
    setIsLoading(true)
    setLoginError('')
    try {
      const outcome = await storeSmsLogin(phone.trim(), code.trim())
      goAfterLogin(outcome.mustChangePassword)
    } catch (error) {
      setLoginError(extractApiErrorMessage(error, '登录失败'))
    } finally {
      setIsLoading(false)
    }
  }

  const handleSendCode = async () => {
    if (!phone.trim() || !/^\d{11}$/.test(phone.trim())) {
      setErrors({ phone: '请输入正确的11位手机号' })
      phoneRef.current?.focus()
      return
    }
    setCodeError('')
    try {
      await authApi.sendSmsCode(phone.trim())
      toast.success('验证码已发送')
      // 倒计时**只在真发出去之后**启动：失败还倒计时会让商家干等 60 秒再重试
      setCountdown(COUNTDOWN_SECONDS)
    } catch {
      // 🔴 失败必须**说出来**，且给可行动的下一步；不要把失败画成成功（这条短信永远不来）。
      setCodeError('验证码发送失败 —— 请稍后重试；若一直失败，请联系企业管理员核对手机号')
    }
  }

  const inputClass = (hasError?: string) =>
    cn(
      'w-full h-11 rounded-lg border text-sm transition-all focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
      // F9（issue #10564）：placeholder 是信息性文字 ⇒ ≥4.5:1（neutral-600，白底 4.89:1）
      'placeholder:text-neutral-600',
      hasError ? 'border-red-300' : 'border-neutral-300'
    )

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-neutral-100 px-4">
      <div className="w-full max-w-[420px] relative z-10">
        <div className="flex flex-col items-center mb-8">
          <Logo size="large" className="mb-4" />
          <h1 className="text-2xl font-bold text-neutral-900">生意管家</h1>
          <p className="mt-1.5 text-sm text-neutral-700">企业级AI经营管理平台</p>
        </div>

        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-xl border border-neutral-100 p-8">
          {/* 两个入口：员工（默认）/ 管理员 */}
          <div className="grid grid-cols-2 gap-1 p-1 mb-6 rounded-xl bg-neutral-100" role="tablist">
            {([
              { key: 'employee' as const, label: '员工登录', icon: User, hint: '账号密码' },
              { key: 'admin' as const, label: '管理员登录', icon: ShieldCheck, hint: '手机验证码' },
            ]).map(tab => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={mode === tab.key}
                onClick={() => switchMode(tab.key)}
                className={cn(
                  'flex flex-col items-center justify-center gap-0.5 h-14 rounded-lg text-sm font-medium transition-colors',
                  mode === tab.key
                    ? 'bg-white text-primary-700 shadow-sm'
                    : 'text-neutral-700 hover:text-neutral-900'
                )}
              >
                <span className="flex items-center gap-1.5">
                  <tab.icon className="w-4 h-4" />
                  {tab.label}
                </span>
                <span className="text-[11px] font-normal text-neutral-700">{tab.hint}</span>
              </button>
            ))}
          </div>

          {loginError && (
            <div
              ref={loginErrorRef}
              id="login-error"
              role="alert"
              tabIndex={-1}
              className="mb-4 p-3 rounded-lg bg-red-50 border border-red-100 focus:outline-none"
            >
              {/* F9：red-50 底上 red-600 仅 4.41:1 ⇒ 用 red-700（5.91:1） */}
              <p className="text-sm text-red-700">{loginError}</p>
            </div>
          )}

          {/* ============ 员工登录：用户名@企业编码 + 密码 ============ */}
          {mode === 'employee' && (
            <>
              <p className="mb-5 text-xs leading-relaxed text-neutral-600">
                员工请用管理员分配的账号登录。账号形态为「<span className="font-medium text-neutral-700">用户名@企业编码</span>」，
                企业编码见企业管理员设置页（例如 <span className="text-neutral-600">zhangsan@migao</span>）。
              </p>
              <form onSubmit={handleEmployeeLogin} className="space-y-5">
                <div>
                  <label htmlFor="identifier" className="block text-sm font-medium text-neutral-700 mb-1.5">账号</label>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                    <input ref={identifierRef} id="identifier" type="text" autoComplete="username" value={identifier}
                      aria-invalid={errors.identifier ? true : undefined}
                      aria-describedby={errors.identifier ? 'identifier-error' : undefined}
                      onChange={e => { setIdentifier(e.target.value); if (errors.identifier) setErrors(p => ({ ...p, identifier: '' })) }}
                      placeholder="用户名@企业编码"
                      className={cn(inputClass(errors.identifier), 'pl-10 pr-3.5')} />
                  </div>
                  {errors.identifier && <p id="identifier-error" className="mt-1.5 text-xs text-red-600">{errors.identifier}</p>}
                </div>

                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-neutral-700 mb-1.5">密码</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                    <input ref={passwordRef} id="password" type="password" autoComplete="current-password" value={password}
                      aria-invalid={errors.password ? true : undefined}
                      aria-describedby={errors.password ? 'password-error' : undefined}
                      onChange={e => { setPassword(e.target.value); if (errors.password) setErrors(p => ({ ...p, password: '' })) }}
                      placeholder="请输入密码"
                      className={cn(inputClass(errors.password), 'pl-10 pr-3.5')} />
                  </div>
                  {errors.password && <p id="password-error" className="mt-1.5 text-xs text-red-600">{errors.password}</p>}
                </div>

                <label htmlFor="remember-password" className="flex items-center gap-2 text-sm text-neutral-600 cursor-pointer select-none">
                  <input id="remember-password" type="checkbox" checked={rememberPassword}
                    onChange={e => setRememberPassword(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500/30" />
                  记住密码
                </label>

                <button type="submit" disabled={isLoading}
                  className={cn('w-full h-11 rounded-lg text-sm font-semibold text-white transition-all bg-gradient-to-r from-primary-600 to-primary-700 hover:shadow-lg', isLoading && 'opacity-70 cursor-not-allowed')}>
                  {isLoading ? <span className="flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />登录中...</span> : '登 录'}
                </button>

                <p className="text-center text-xs text-neutral-600">
                  还没有账号？请联系企业管理员在「员工管理」中分配用户名与初始密码
                </p>
              </form>
            </>
          )}

          {/* ============ 管理员登录：手机号 + 短信验证码 ============ */}
          {mode === 'admin' && (
            <>
              <p className="mb-5 text-xs leading-relaxed text-neutral-600">
                仅企业管理员与平台超管可使用短信验证码登录。员工请切到「<span className="font-medium text-neutral-700">员工登录</span>」用账号密码进入。
              </p>
              <form onSubmit={handleAdminLogin} className="space-y-5">
                <div>
                  <label htmlFor="phone" className="block text-sm font-medium text-neutral-700 mb-1.5">手机号</label>
                  <div className="relative">
                    <Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                    <input ref={phoneRef} id="phone" type="tel" value={phone}
                      aria-invalid={errors.phone ? true : undefined}
                      aria-describedby={errors.phone ? 'phone-error' : undefined}
                      onChange={e => { setPhone(e.target.value); if (errors.phone) setErrors(p => ({ ...p, phone: '' })) }}
                      placeholder="请输入手机号"
                      className={cn(inputClass(errors.phone), 'pl-10 pr-3.5')} />
                  </div>
                  {errors.phone && <p id="phone-error" className="mt-1.5 text-xs text-red-600">{errors.phone}</p>}
                </div>

                <div>
                  <label htmlFor="code" className="block text-sm font-medium text-neutral-700 mb-1.5">验证码</label>
                  <div className="flex gap-2">
                    <input ref={codeRef} id="code" type="text" maxLength={SMS_CODE_LENGTH} value={code}
                      aria-invalid={errors.code ? true : undefined}
                      aria-describedby={[errors.code ? 'code-error' : null, codeError ? 'sms-code-error' : null].filter(Boolean).join(' ') || undefined}
                      onChange={e => { setCode(e.target.value.replace(/\D/g, '')); if (errors.code) setErrors(p => ({ ...p, code: '' })) }}
                      placeholder={`请输入${SMS_CODE_LENGTH}位验证码`}
                      className={cn(inputClass(errors.code), 'flex-1 px-3.5')} />
                    <button type="button" onClick={handleSendCode} disabled={countdown > 0}
                      className={cn('h-11 px-4 rounded-lg text-sm font-medium whitespace-nowrap transition-colors', countdown > 0 ? 'bg-neutral-100 text-neutral-400 cursor-not-allowed' : 'bg-primary-50 text-primary-600 hover:bg-primary-100')}>
                      {countdown > 0 ? `重新发送(${countdown}s)` : '获取验证码'}
                    </button>
                  </div>
                  {errors.code && <p id="code-error" className="mt-1.5 text-xs text-red-600">{errors.code}</p>}
                  {/* 发送失败的行内提示：与倒计时**互斥**（失败不启动倒计时 ⇒ 可立刻重试）；
                      F21：role=alert 公告 + 可聚焦（发送失败后焦点落到这里，不留在按钮上） */}
                  {codeError && (
                    <p
                      ref={codeErrorRef}
                      id="sms-code-error"
                      role="alert"
                      tabIndex={-1}
                      data-testid="login-sms-code-error"
                      className="mt-1.5 text-xs text-red-600 focus:outline-none"
                    >
                      {codeError}
                    </p>
                  )}
                </div>

                <button type="submit" disabled={isLoading}
                  className={cn('w-full h-11 rounded-lg text-sm font-semibold text-white transition-all bg-gradient-to-r from-primary-600 to-primary-700 hover:shadow-lg', isLoading && 'opacity-70 cursor-not-allowed')}>
                  {isLoading ? <span className="flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />登录中...</span> : '登 录'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-neutral-700">© 2026 杭州词元通达科技有限公司 · 生意管家</p>
      </div>
    </div>
  )
}