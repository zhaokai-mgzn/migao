// case_ids: AU-001, AU-003, AU-004, AU-005, UI-037
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Mock useAuthStore
const mockEmployeeLogin = vi.fn()
const mockSmsLogin = vi.fn()
const mockUseAuthStore = vi.fn()

vi.mock('@/store/auth', () => {
  const useAuthStore: any = (...args: any[]) => mockUseAuthStore(...args)
  // issue #6758：登录落点按权限算 ⇒ 登录页从 store **现取**登录后的 user（本函数所在闭包里的
  // `user` 还是登录前那一份）。替身必须照实现真 store 的 API（zustand 的 `getState`）。
  useAuthStore.getState = () => mockUseAuthStore()
  return { useAuthStore }
})

// Mock next/link
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

// Mock next/navigation（登录后的落点由用例通过地址栏控制，见 installCallbackUrl）
const mockPush = vi.fn()
const mockReplace = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}))

// Mock sonner
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
import { toast } from 'sonner'

// Mock authApi (still used for handleSendCode)
const mockSendSmsCode = vi.fn()
vi.mock('@/lib/api', () => ({
  authApi: { sendSmsCode: (...args: any[]) => mockSendSmsCode(...args) },
}))

// Mock lucide-react icons
vi.mock('lucide-react', async (importOriginal) => ({
  // issue #7007：整模块 mock 换成 **真实模块 + 局部覆盖**（helper 与 issue #6664 同源）。
  // 理由同 `change-password.test.tsx`；下面几项是本文件断言过 testid 的，原样覆盖。
  ...(await import('../helpers/lucide-mock')).lucideMock(await importOriginal()),
  Loader2: (props: any) => <span data-testid="icon-loader" {...props} />,
  ShieldCheck: (props: any) => <span data-testid="icon-shield" {...props} />,
  Smartphone: (props: any) => <span data-testid="icon-smartphone" {...props} />,
  User: (props: any) => <span data-testid="icon-user" {...props} />,
  Lock: (props: any) => <span data-testid="icon-lock" {...props} />,
}))

// Mock Logo component
vi.mock('@/components/ui/Logo', () => ({
  default: (props: any) => <span data-testid="logo" {...props} />,
}))

import LoginPage from '@/app/login/page'
import { REMEMBERED_EMPLOYEE_LOGIN_KEY } from '@/lib/login-remember'

/** 切到「管理员登录」入口 */
async function switchToAdminTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: /管理员登录/ }))
}

/**
 * 把地址栏设成带 `callbackUrl` 的形态。
 *
 * 口径与登录页一致（`src/app/login/page.tsx` 的 `callbackUrlFromLocation`）：登录页**只在提交成功的
 * 点击处理器里**读一次 URL，所以用地址栏控制落点；禁用 `useSearchParams()` 是**有意**的 ——
 * 它会让 `/login` 在静态预渲染阶段失败（见 anonymous-first-screen-pages.ssr.test.tsx 的源码判据）。
 */
function installCallbackUrl(url = '/login') {
  window.history.replaceState(null, '', url)
}

describe('LoginPage', () => {
  const user = userEvent.setup()

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/login')
    mockSendSmsCode.mockResolvedValue(undefined)
    mockUseAuthStore.mockReturnValue({
      employeeLogin: mockEmployeeLogin,
      smsLogin: mockSmsLogin,
      isAuthenticated: false,
      user: null,
    })
  })

  it('页脚版权行用公司法定全称（issue #7493）', () => {
    render(<LoginPage />)
    expect(screen.getByText('© 2026 杭州词元通达科技有限公司 · 生意管家')).toBeInTheDocument()
    // 旧短名不得残留（出现即红）—— 与官网页脚 / 注册页同源同文
    expect(screen.queryByText('© 2026 词元通达 · 生意管家')).toBeNull()
  })

  // ── 两个入口：谁用哪个要一眼看懂（#5485）──

  it('渲染两个登录入口：员工登录 / 管理员登录，并默认停在员工登录', () => {
    render(<LoginPage />)
    expect(screen.getByRole('tab', { name: /员工登录/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /管理员登录/ })).toBeInTheDocument()
    // 默认 = 员工入口（账号 + 密码），管理员入口的手机号表单不渲染
    expect(screen.getByPlaceholderText('用户名@企业编码')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('请输入密码')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('请输入手机号')).not.toBeInTheDocument()
  })

  it('员工入口说明账号形态为「用户名@企业编码」并指向管理员分配', () => {
    render(<LoginPage />)
    expect(screen.getByText(/用户名@企业编码/)).toBeInTheDocument()
    expect(screen.getByText(/请联系企业管理员在「员工管理」中分配用户名与初始密码/)).toBeInTheDocument()
  })

  it('管理员入口说明「仅管理员可用、员工用账号密码」（#5485 AU-004 的引导面）', async () => {
    render(<LoginPage />)
    await switchToAdminTab(user)
    expect(screen.getByText(/仅企业管理员与平台超管可使用短信验证码登录/)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('请输入手机号')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('请输入6位验证码')).toBeInTheDocument()
    // 切到管理员后不再展示员工账号密码表单
    expect(screen.queryByPlaceholderText('用户名@企业编码')).not.toBeInTheDocument()
  })

  it('渲染系统标题与 Logo', () => {
    render(<LoginPage />)
    expect(screen.getByText('生意管家')).toBeInTheDocument()
    expect(screen.getByText('企业级AI经营管理平台')).toBeInTheDocument()
    expect(screen.getByTestId('logo')).toBeInTheDocument()
  })

  // ── 员工登录（AU-001）──

  it('员工登录：把标识**原样**交给 store（不解析企业编码、不拼 tenantId）', async () => {
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: false })
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@tenant_7478359537')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      // 逐字断言：含下划线的存量编码形态必须原样透传（前端不得改写/截断/转数字）
      expect(mockEmployeeLogin).toHaveBeenCalledWith('zhangsan@tenant_7478359537', 'Init#12345')
    })
    // 只传两个参数 —— 第三个参数（tenantId 之类）一旦出现就是「前端自己解析租户」的回归
    expect(mockEmployeeLogin.mock.calls[0]).toHaveLength(2)
  })

  it('员工登录成功且无需改密 → 回 callbackUrl', async () => {
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: false })
    installCallbackUrl('/login?callbackUrl=%2Forders')
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/orders')
    })
  })

  it('「带 query 直接打开登录页」仍是既有行为：地址栏在 setTimeout 前后都不变时，落点照样是该 query（issue #6665 的负控）', async () => {
    // 为什么单列一条：`/login` 从 `useSearchParams()` 改成读 `window.location.search` 是**连接性修复**
    // （前者会让 `next build` 的静态预渲染失败）。口径必须等价 —— 这条钉的是「进入页面时地址栏就带 query」
    // 这个**真实用户路径**（auth-guard 跳登录时会写 `?callbackUrl=…`），不是只在点击前才塞进去。
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: false })
    installCallbackUrl('/login?callbackUrl=%2Fafter-sales%3Ftab%3Dopen')
    render(<LoginPage />)
    // 自证「进入时就带着」：渲染之后地址栏仍是这条 URL（不是被某处 replaceState 洗掉）
    expect(window.location.search).toContain('callbackUrl=%2Fafter-sales%3Ftab%3Dopen')
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    await waitFor(() => {
      // 逐字：含 query 的 callbackUrl 必须整条还原（不得被截断成 /after-sales?tab=open 之外的东西）
      expect(mockPush).toHaveBeenCalledWith('/after-sales?tab=open')
    })
  })

  it('员工登录成功但 mustChangePassword → **直接**去改密页（不进业务页，AU-006 的前端半边）', async () => {
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: true })
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/change-password')
    })
    expect(mockPush).not.toHaveBeenCalledWith('/dashboard')
  })

  it('员工登录失败：展示服务端原文（反枚举 —— 三种病因同一条文案，前端不得改写，AU-003）', async () => {
    mockEmployeeLogin.mockRejectedValue({
      response: { status: 401, data: { success: false, error: { code: 'UNAUTHORIZED', message: '账号或密码错误' } } },
    })
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(screen.getByText('账号或密码错误')).toBeInTheDocument()
    })
  })

  it('员工登录：账号格式不合规（缺 @）时本地拦截，不发请求', async () => {
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    expect(screen.getByText('账号格式为 用户名@企业编码')).toBeInTheDocument()
    expect(mockEmployeeLogin).not.toHaveBeenCalled()
  })

  it('员工登录：不校验企业编码字符集/用户名规则（那是服务端的事，前端写更严的正则会把合法用户挡在门外）', async () => {
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: false })
    render(<LoginPage />)
    // 含下划线、含点、大写字母的标识一律放行到服务端
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'Zhang.San-01@tenant_7478359537')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(mockEmployeeLogin).toHaveBeenCalledWith('Zhang.San-01@tenant_7478359537', 'Init#12345')
    })
  })

  it('员工登录：空账号/空密码给出必填提示', async () => {
    render(<LoginPage />)
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    expect(screen.getByText('请输入账号')).toBeInTheDocument()
    expect(screen.getByText('请输入密码')).toBeInTheDocument()
  })

  // ── 管理员登录（AU-005：仍可用）──

  it('管理员登录：手机号 + 短信验证码仍可登录并回 callbackUrl', async () => {
    mockSmsLogin.mockResolvedValue({ mustChangePassword: false })
    installCallbackUrl('/login?callbackUrl=%2Fdashboard')
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '13800138000')
    await user.type(screen.getByPlaceholderText('请输入6位验证码'), '123456')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(mockSmsLogin).toHaveBeenCalledWith('13800138000', '123456')
    })
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/dashboard')
    })
  })

  it('管理员登录失败：展示服务端引导文案（非 admin 员工走短信时服务端会拒绝并给出引导）', async () => {
    mockSmsLogin.mockRejectedValue({
      response: { status: 403, data: { success: false, error: { code: 'ROLE_NOT_ALLOWED', message: '该账号不是管理员，请使用账号密码登录' } } },
    })
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '13800138000')
    await user.type(screen.getByPlaceholderText('请输入6位验证码'), '123456')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(screen.getByText('该账号不是管理员，请使用账号密码登录')).toBeInTheDocument()
    })
  })

  it('管理员登录：手机号格式与验证码位数校验', async () => {
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    expect(screen.getByText('请输入正确的11位手机号')).toBeInTheDocument()
    expect(screen.getByText('请输入验证码')).toBeInTheDocument()
    expect(mockSmsLogin).not.toHaveBeenCalled()
  })

  it('管理员登录：无 message 字段时回落到通用文案', async () => {
    mockSmsLogin.mockRejectedValue({})
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '13800138000')
    await user.type(screen.getByPlaceholderText('请输入6位验证码'), '123456')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(screen.getByText('登录失败')).toBeInTheDocument()
    })
  })

  // ── 验证码发送 / 加载态 ──

  it('发送验证码：手机号为空时报错，不发请求', async () => {
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.click(screen.getByRole('button', { name: '获取验证码' }))
    expect(screen.getByText('请输入正确的11位手机号')).toBeInTheDocument()
    expect(mockSendSmsCode).not.toHaveBeenCalled()
  })

  it('发送验证码：合法手机号调用接口并进入倒计时', async () => {
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '13800138000')
    await user.click(screen.getByRole('button', { name: '获取验证码' }))

    await waitFor(() => {
      expect(mockSendSmsCode).toHaveBeenCalledWith('13800138000')
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /重新发送/ })).toBeInTheDocument()
    })
  })

  // ── issue #6663：发送失败**不得**说成成功（那条短信永远不来）──

  it('发送验证码失败：不出现成功提示、**不启动倒计时**、给出可行动的失败文案', async () => {
    mockSendSmsCode.mockRejectedValue(new Error('500 短信服务不可用'))
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '13800138000')
    await user.click(screen.getByRole('button', { name: '获取验证码' }))

    // ① 失败说出来了（可行动：稍后重试 / 找管理员核对手机号）
    const failure = await screen.findByTestId('login-sms-code-error')
    expect(failure).toHaveTextContent('验证码发送失败')
    expect(failure).toHaveTextContent('请稍后重试')
    // ② 绝不说成「已发送」（改前的 `toast.success('验证码已发送（测试模式）')` 形态）
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.queryByText(/已发送/)).not.toBeInTheDocument()
    // ③ 倒计时**没**启动：按钮仍可点、没有「重新发送」文案（否则商家要干等 60 秒才能重试）
    expect(screen.getByRole('button', { name: '获取验证码' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /重新发送/ })).not.toBeInTheDocument()
    // ④ 「测试模式」这类内部态不得进商家可见面（§31 P3）
    expect(screen.queryByText(/测试模式/)).not.toBeInTheDocument()
  })

  it('发送失败后重试成功：失败提示消失、这次才启动倒计时（状态每轮真实）', async () => {
    mockSendSmsCode.mockRejectedValueOnce(new Error('网络错误'))
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入手机号'), '13800138000')
    await user.click(screen.getByRole('button', { name: '获取验证码' }))
    await screen.findByTestId('login-sms-code-error')

    mockSendSmsCode.mockResolvedValue(undefined)
    await user.click(screen.getByRole('button', { name: '获取验证码' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /重新发送/ })).toBeInTheDocument()
    })
    expect(screen.queryByTestId('login-sms-code-error')).not.toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('验证码已发送')
  })

  it('登录中：按钮禁用并显示登录中', async () => {
    mockEmployeeLogin.mockImplementation(() => new Promise(() => {}))
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    await user.click(screen.getByRole('button', { name: /登 录/ }))

    await waitFor(() => {
      expect(screen.getByText('登录中...')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /登录中/ })).toBeDisabled()
  })

  it('退出再切回入口：清掉上一次的报错', async () => {
    mockEmployeeLogin.mockRejectedValue({ response: { data: { error: { message: '账号或密码错误' } } } })
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'wrong')
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    await waitFor(() => {
      expect(screen.getByText('账号或密码错误')).toBeInTheDocument()
    })
    await switchToAdminTab(user)
    expect(screen.queryByText('账号或密码错误')).not.toBeInTheDocument()
  })

  // ── 验证码只允许数字 ──

  it('验证码输入框过滤非数字字符', async () => {
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.type(screen.getByPlaceholderText('请输入6位验证码'), 'a1b2c3')
    const input = screen.getByPlaceholderText('请输入6位验证码') as HTMLInputElement
    expect(input.value).toBe('123')
  })

  // ── F21（issue #10564）：错误可感知 + 字段错误关联 + 失败后焦点移动 ──

  it('F21：字段错误标 aria-invalid 并经 aria-describedby 关联；提交后焦点落到首个无效字段', async () => {
    render(<LoginPage />)
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    const identifier = screen.getByLabelText('账号')
    const password = screen.getByLabelText('密码')
    expect(identifier).toHaveAttribute('aria-invalid', 'true')
    expect(password).toHaveAttribute('aria-invalid', 'true')
    const idError = screen.getByText('请输入账号')
    expect(idError).toHaveAttribute('id', 'identifier-error')
    expect(identifier.getAttribute('aria-describedby')).toContain('identifier-error')
    const passwordError = screen.getByText('请输入密码')
    expect(passwordError).toHaveAttribute('id', 'password-error')
    expect(password.getAttribute('aria-describedby')).toContain('password-error')
    await waitFor(() => expect(document.activeElement).toBe(identifier))
  })

  it('F21：只有密码缺失时焦点落到密码字段（不是停在提交按钮）', async () => {
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    const password = screen.getByLabelText('密码')
    expect(password).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(document.activeElement).toBe(password))
  })

  it('F21：服务端登录失败通过 role=alert 公告，并把焦点移到错误横幅', async () => {
    mockEmployeeLogin.mockRejectedValue({
      response: { status: 401, data: { success: false, error: { code: 'UNAUTHORIZED', message: '账号或密码错误' } } },
    })
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('账号或密码错误')
    await waitFor(() => expect(document.activeElement).toBe(alert))
  })

  it('F21：管理员入口字段错误同样关联；发送验证码失败用 role=alert 公告并聚焦错误提示', async () => {
    mockSendSmsCode.mockRejectedValue(new Error('短信服务不可用'))
    render(<LoginPage />)
    await switchToAdminTab(user)
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    const phone = screen.getByLabelText('手机号')
    const code = screen.getByLabelText('验证码')
    expect(phone).toHaveAttribute('aria-invalid', 'true')
    expect(code).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('请输入手机号')).toHaveAttribute('id', 'phone-error')
    expect(screen.getByText('请输入验证码')).toHaveAttribute('id', 'code-error')
    expect(phone.getAttribute('aria-describedby')).toContain('phone-error')
    expect(code.getAttribute('aria-describedby')).toContain('code-error')
    await waitFor(() => expect(document.activeElement).toBe(phone))

    await user.type(phone, '13800138000')
    await user.click(screen.getByRole('button', { name: '获取验证码' }))
    const failure = await screen.findByTestId('login-sms-code-error')
    expect(failure).toHaveAttribute('role', 'alert')
    expect(failure).toHaveAttribute('id', 'sms-code-error')
    expect(failure).toHaveTextContent('验证码发送失败')
    await waitFor(() => expect(document.activeElement).toBe(failure))
  })
  // ── 记住密码（issue #10785）──

  it('记住密码：勾选 + 登录成功 ⇒ 本机记住账号（含企业编码）与密码；重新打开登录页预填并默认勾选', async () => {
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: false })
    const first = render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'Init#12345')
    const remember = screen.getByRole('checkbox', { name: '记住密码' })
    expect(remember).not.toBeChecked()
    await user.click(remember)
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem(REMEMBERED_EMPLOYEE_LOGIN_KEY) || 'null')).toEqual({
        identifier: 'zhangsan@migao',
        password: 'Init#12345',
      })
    })
    first.unmount()

    render(<LoginPage />)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('用户名@企业编码')).toHaveValue('zhangsan@migao')
    })
    expect(screen.getByPlaceholderText('请输入密码')).toHaveValue('Init#12345')
    expect(screen.getByRole('checkbox', { name: '记住密码' })).toBeChecked()
  })

  it('记住密码：未勾选 + 登录成功 ⇒ 清掉已记住的密码（不再免输）', async () => {
    window.localStorage.setItem(
      REMEMBERED_EMPLOYEE_LOGIN_KEY,
      JSON.stringify({ identifier: 'zhangsan@migao', password: 'OldSecret' }),
    )
    mockEmployeeLogin.mockResolvedValue({ mustChangePassword: false })
    render(<LoginPage />)
    await waitFor(() => expect(screen.getByPlaceholderText('用户名@企业编码')).toHaveValue('zhangsan@migao'))
    await user.click(screen.getByRole('checkbox', { name: '记住密码' })) // 取消勾选
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    await waitFor(() => expect(window.localStorage.getItem(REMEMBERED_EMPLOYEE_LOGIN_KEY)).toBeNull())
  })

  it('记住密码：登录失败不写、不清已记住的', async () => {
    mockEmployeeLogin.mockRejectedValue(new Error('账号或密码错误'))
    render(<LoginPage />)
    await user.type(screen.getByPlaceholderText('用户名@企业编码'), 'zhangsan@migao')
    await user.type(screen.getByPlaceholderText('请输入密码'), 'WrongPass')
    await user.click(screen.getByRole('checkbox', { name: '记住密码' }))
    await user.click(screen.getByRole('button', { name: /登 录/ }))
    await waitFor(() => expect(mockEmployeeLogin).toHaveBeenCalled())
    expect(window.localStorage.getItem(REMEMBERED_EMPLOYEE_LOGIN_KEY)).toBeNull()
  })

})
