/**
 * B 端登录页测试（黄金策商家端，issue #5485 起＝账号密码；issue #5721 加管理员短信入口）
 *
 * 覆盖: 渲染（账号 + 密码 + 登录按钮）、提交调用、空输入拦截、
 *       成功跳转、失败不跳转、密码框遮蔽、微信授权按钮已退场、
 *       两个入口的切换、管理员「手机号 + 验证码」链路（发码 / 冷却 / 提交 / 失败不跳转）
 */
// case_ids: AU-001, AU-003, AU-006, BM-001, BM-002, BM-027, BM-033, BM-045, BM-064, BM-079
import React from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'

// Mock stores
const mockEmployeeLoginAction = jest.fn()
const mockSmsLoginAction = jest.fn()
const mockLogin = jest.fn()
const mockGetState = jest.fn()
// 发码是**副作用调用**（不进 store），页面直接从 utils/auth 取 ⇒ 这里 mock 掉整模块
const mockSendSmsCode = jest.fn()

jest.mock('../src/store/authStore', () => ({
  useAuthStore: Object.assign(
    jest.fn(() => ({
      isLoading: false,
      login: mockLogin,
      employeeLoginAction: mockEmployeeLoginAction,
      smsLoginAction: mockSmsLoginAction,
    })),
    // 登录页在动作之后读的是**最新**状态（首登强制改密 ⇒ 去改密页）
    { getState: () => mockGetState() },
  ),
}))

jest.mock('../src/utils/auth', () => ({
  sendSmsCode: (...args: unknown[]) => mockSendSmsCode(...args),
}))

// 工人入口（issue #6467）：第三 tab 走**既有** workerLogin（POST /api/worker/login），
// 不新造端点 / 不新造登录服务 —— 这里替身掉它，判据关心的是「调没调、调了几次、成功去哪」。
const mockWorkerLogin = jest.fn()
jest.mock('../src/services/workerService', () => ({
  workerLogin: (...args: unknown[]) => mockWorkerLogin(...args),
}))

import Taro from '@tarojs/taro'
import LoginPage from '../src/pages/auth/login/index'
import { WORKER_HOME_ROUTE } from '../src/utils/inbound/gaps'

const USERNAME_PLACEHOLDER = '用户名'
const EMPLOYEE_TENANT_PLACEHOLDER = '企业编码'
const PASSWORD_PLACEHOLDER = '请输入密码'
const PHONE_PLACEHOLDER = '请输入管理员手机号'
const CODE_PLACEHOLDER = '请输入验证码'

/** 勾选协议（默认不勾选，登录前必须由用户主动选择；已勾选时不重复点，避免点回去） */
function agreeToAgreement() {
  const checkbox = screen.getByTestId('login-agreement-checkbox')
  if (checkbox.getAttribute('aria-checked') !== 'true') {
    fireEvent.click(checkbox)
  }
}

/** 填表：`[用户名] @ [企业编码]` 两格（中间固定 `@`，issue #7944）+ 密码 */
function fillForm(username: string, tenantCode: string, password: string, agree = true) {
  fireEvent.change(screen.getByPlaceholderText(USERNAME_PLACEHOLDER), {
    target: { value: username },
  })
  fireEvent.change(screen.getByPlaceholderText(EMPLOYEE_TENANT_PLACEHOLDER), {
    target: { value: tenantCode },
  })
  fireEvent.change(screen.getByPlaceholderText(PASSWORD_PLACEHOLDER), {
    target: { value: password },
  })
  if (agree) agreeToAgreement()
}

/** 点击登录：等异步提交链路走完（switchTab 在 `await` 之后才发生） */
async function clickLogin() {
  await act(async () => {
    fireEvent.click(screen.getByText('登录'))
  })
}

describe('LoginPage', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // 缺省：普通员工（不强制改密）⇒ 直接进主界面
    mockGetState.mockReturnValue({ user: { mustChangePassword: false } })
  })

  it('应渲染品牌、账号密码两个输入框与登录按钮', () => {
    render(<LoginPage />)

    // issue #8614：登录页头衔改为小程序实名「生意管家」（原「黄金策 · 企业智能生产管家」是
    // AI 助手名写在头条位置；黄金策仍是对话里的助手名，见 utils/brand.ts 的 buildBotName）
    expect(screen.getByText('生意管家')).toBeTruthy()
    expect(screen.getByText('经营数据 · AI 客服 · 移动坐席')).toBeTruthy()
    expect(screen.getByText('员工账号')).toBeTruthy()
    expect(screen.getByText('密码')).toBeTruthy()
    expect(screen.getByText('登录')).toBeTruthy()
    expect(screen.getByPlaceholderText(USERNAME_PLACEHOLDER)).toBeTruthy()
    expect(screen.getByPlaceholderText(EMPLOYEE_TENANT_PLACEHOLDER)).toBeTruthy()
  })

  it('密码框是遮蔽输入（password → type="password"）', () => {
    render(<LoginPage />)

    const pwd = screen.getByPlaceholderText(PASSWORD_PLACEHOLDER) as HTMLInputElement
    expect(pwd.getAttribute('type')).toBe('password')
  })

  it('填表提交 → employeeLoginAction(identifier, password)（AU-001 / BM-001）', async () => {
    mockEmployeeLoginAction.mockResolvedValueOnce(true)

    render(<LoginPage />)
    fillForm('zhangsan', 'acme', 'init-pass-123')
    await clickLogin()

    expect(mockEmployeeLoginAction).toHaveBeenCalledWith('zhangsan@acme', 'init-pass-123')
  })

  it('账号两侧空白应去掉后再提交（不解析租户，只做去空白）', async () => {
    mockEmployeeLoginAction.mockResolvedValueOnce(true)

    render(<LoginPage />)
    fillForm('  zhangsan  ', '  acme  ', 'init-pass-123')
    await clickLogin()

    expect(mockEmployeeLoginAction).toHaveBeenCalledWith('zhangsan@acme', 'init-pass-123')
  })

  it('登录成功应跳转到问黄金策页', async () => {
    mockEmployeeLoginAction.mockResolvedValueOnce(true)

    render(<LoginPage />)
    fillForm('zhangsan', 'acme', 'init-pass-123')
    await clickLogin()

    expect(Taro.switchTab).toHaveBeenCalledWith({
      url: '/pages/chat/index/index',
    })
  })

  it('mustChangePassword=true ⇒ 不进主界面，直接转首登改密页（AU-006）', async () => {
    mockEmployeeLoginAction.mockResolvedValueOnce(true)
    mockGetState.mockReturnValue({ user: { mustChangePassword: true } })

    render(<LoginPage />)
    fillForm('zhangsan', 'acme', 'init-pass-123')
    await clickLogin()

    // 改密前后端只放行白名单接口 ⇒ 放进主界面只会每个功能都 403（用户读成「小程序坏了」）
    expect(Taro.switchTab).not.toHaveBeenCalled()
    expect(Taro.redirectTo).toHaveBeenCalledWith({ url: '/pages/auth/change-password/index' })
  })

  it('mustChangePassword 非真 ⇒ 直接进主界面', async () => {
    mockEmployeeLoginAction.mockResolvedValueOnce(true)
    mockGetState.mockReturnValue({ user: { mustChangePassword: false, id: 'emp-1' } })

    render(<LoginPage />)
    fillForm('zhangsan', 'acme', 'init-pass-123')
    await clickLogin()

    expect(Taro.redirectTo).not.toHaveBeenCalledWith({ url: '/pages/auth/change-password/index' })
    expect(Taro.switchTab).toHaveBeenCalledWith({ url: '/pages/chat/index/index' })
  })

  it('账号为空 → 本地拦截并提示，不发请求', async () => {
    render(<LoginPage />)
    fillForm('   ', 'acme', 'init-pass-123')
    await clickLogin()

    expect(mockEmployeeLoginAction).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('用户名') }),
    )
  })

  it('密码为空 → 本地拦截并提示，不发请求', async () => {
    render(<LoginPage />)
    fillForm('zhangsan', 'acme', '')
    await clickLogin()

    expect(mockEmployeeLoginAction).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('密码') }),
    )
  })

  it('登录失败（后端统一 401 文案）→ 不跳转（AU-003）', async () => {
    mockEmployeeLoginAction.mockResolvedValueOnce(false)

    render(<LoginPage />)
    fillForm('zhangsan', 'acme', 'wrong-pass')
    await clickLogin()

    // 失败原因由 authStore 内部 showToast（同一 401 文案），页面不自行编造区分文案、不跳转
    expect(mockEmployeeLoginAction).toHaveBeenCalledTimes(1)
    expect(Taro.switchTab).not.toHaveBeenCalled()
  })

  it('微信授权手机号按钮已整条退场（BM-002）', () => {
    render(<LoginPage />)

    expect(screen.queryByText('微信授权手机号登录')).toBeNull()
    expect(screen.queryByText(/微信授权/)).toBeNull()
    expect(document.body.innerHTML).not.toContain('getPhoneNumber')
  })

  it('点击《用户服务协议》应打开完整协议页（不再是一句话弹窗）', () => {
    render(<LoginPage />)

    fireEvent.click(screen.getByText('《用户服务协议》'))

    expect(Taro.navigateTo).toHaveBeenCalledWith({
      url: '/pages/legal/user-agreement/index',
    })
    expect(Taro.showModal).not.toHaveBeenCalled()
  })

  it('点击《隐私政策》应打开完整隐私政策页（不再是一句话弹窗）', () => {
    render(<LoginPage />)

    fireEvent.click(screen.getByText('《隐私政策》'))

    expect(Taro.navigateTo).toHaveBeenCalledWith({
      url: '/pages/legal/privacy-policy/index',
    })
    expect(Taro.showModal).not.toHaveBeenCalled()
  })

  it('🔴 协议复选框默认未勾选，且不再出现「登录即表示同意」的默认同意表达', () => {
    render(<LoginPage />)

    expect(screen.getByText('我已阅读并同意')).toBeTruthy()
    expect(screen.getByTestId('login-agreement-checkbox').getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText(/登录即表示/)).toBeNull()
  })

  it('🔴 未勾选协议时登录被本地拦截：不发请求并提示先阅读同意', async () => {
    render(<LoginPage />)
    fillForm('zhangsan', 'acme', 'init-pass-123', false)
    await clickLogin()

    expect(mockEmployeeLoginAction).not.toHaveBeenCalled()
    expect(Taro.switchTab).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('同意') }),
    )
  })

  it('协议复选框可主动勾选与取消（不是只读装饰）', () => {
    render(<LoginPage />)
    const checkbox = screen.getByTestId('login-agreement-checkbox')

    fireEvent.click(checkbox)
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(checkbox)
    expect(checkbox.getAttribute('aria-checked')).toBe('false')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 管理员短信入口（issue #5721）
//
// 为什么这条链必须有：管理员身份在设计上是「手机号 + 短信」，而 #5485 之后 H5 只留了
// 员工入口（用户名@企业编码 + 密码），存量账号 `users.username` 又为 NULL
// ⇒ 管理员在**唯一可达的 H5** 上无路可走（线上实测：用户拿 13800138000 + 万能码登录失败）。
// ══════════════════════════════════════════════════════════════════════════════
describe('LoginPage · 管理员短信入口（issue #5721）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // `clearAllMocks` 不清**排队中的** `mockResolvedValueOnce` ⇒ 上一条用例没用掉的返回值会漏到下一条，
    // 把「失败」装成「成功」（实测：服务端拒绝那条因此判红）。这里显式 reset 掉实现队列。
    mockEmployeeLoginAction.mockReset()
    mockSmsLoginAction.mockReset()
    mockSendSmsCode.mockReset()
    mockGetState.mockReturnValue({ user: { mustChangePassword: false } })
    mockSendSmsCode.mockResolvedValue({ success: true })
  })

  /** 切到管理员 tab（两个 tab 的文案互不相同，取精确文本） */
  function switchToAdminTab() {
    fireEvent.click(screen.getByText('管理员登录'))
  }

  /** 填管理员表单 */
  function fillAdminForm(phone: string, code: string) {
    fireEvent.change(screen.getByPlaceholderText(PHONE_PLACEHOLDER), {
      target: { value: phone },
    })
    fireEvent.change(screen.getByPlaceholderText(CODE_PLACEHOLDER), {
      target: { value: code },
    })
    agreeToAgreement()
  }

  it('🔴 未勾选协议时管理员既不能发验证码也不能登录（不收集手机号）', async () => {
    render(<LoginPage />)
    switchToAdminTab()
    fireEvent.change(screen.getByPlaceholderText(PHONE_PLACEHOLDER), {
      target: { value: '13800138000' },
    })

    await act(async () => {
      fireEvent.click(screen.getByText('获取验证码'))
    })
    expect(mockSendSmsCode).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('同意') }),
    )

    fireEvent.change(screen.getByPlaceholderText(CODE_PLACEHOLDER), {
      target: { value: '123456' },
    })
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })
    expect(mockSmsLoginAction).not.toHaveBeenCalled()
  })

  it('两个入口并列渲染，默认停在员工入口（员工字段在、管理员字段不在）', () => {
    render(<LoginPage />)

    expect(screen.getByText('员工登录')).toBeTruthy()
    expect(screen.getByText('管理员登录')).toBeTruthy()
    expect(screen.getByPlaceholderText(USERNAME_PLACEHOLDER)).toBeTruthy()
    expect(screen.queryByPlaceholderText(PHONE_PLACEHOLDER)).toBeNull()
  })

  it('切到管理员入口 ⇒ 渲染手机号 + 验证码 + 获取验证码，员工字段退场', () => {
    render(<LoginPage />)
    switchToAdminTab()

    expect(screen.getByText('手机号')).toBeTruthy()
    expect(screen.getByText('验证码')).toBeTruthy()
    expect(screen.getByText('获取验证码')).toBeTruthy()
    expect(screen.queryByPlaceholderText(USERNAME_PLACEHOLDER)).toBeNull()
    expect(screen.queryByPlaceholderText(PASSWORD_PLACEHOLDER)).toBeNull()
  })

  it('未填手机号就点获取验证码 ⇒ 本地拦截并提示，不发请求', async () => {
    render(<LoginPage />)
    switchToAdminTab()

    await act(async () => {
      fireEvent.click(screen.getByText('获取验证码'))
    })

    expect(mockSendSmsCode).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('手机号') }),
    )
  })

  it('点获取验证码 ⇒ sendSmsCode(phone)，并进入冷却（按钮变「…s 后重发」且不重复发）', async () => {
    render(<LoginPage />)
    switchToAdminTab()

    fireEvent.change(screen.getByPlaceholderText(PHONE_PLACEHOLDER), {
      target: { value: '13800138000' },
    })
    agreeToAgreement()
    await act(async () => {
      fireEvent.click(screen.getByText('获取验证码'))
    })

    expect(mockSendSmsCode).toHaveBeenCalledWith('13800138000')
    // 冷却：文案换成倒计时，期间再点不再发（服务端另有频控，这里是端侧的省事层）
    const cooling = screen.queryByText('获取验证码')
    expect(cooling).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByText(/后重发/))
    })
    expect(mockSendSmsCode).toHaveBeenCalledTimes(1)
  })

  it('发码失败 ⇒ 展示**服务端文案**且不进冷却（不把失败装成成功）', async () => {
    mockSendSmsCode.mockResolvedValueOnce({ success: false, error: '短信发送过于频繁，请稍后再试' })

    render(<LoginPage />)
    switchToAdminTab()
    fireEvent.change(screen.getByPlaceholderText(PHONE_PLACEHOLDER), {
      target: { value: '13800138000' },
    })
    agreeToAgreement()
    await act(async () => {
      fireEvent.click(screen.getByText('获取验证码'))
    })

    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '短信发送过于频繁，请稍后再试' }),
    )
    expect(screen.getByText('获取验证码')).toBeTruthy()
  })

  it('空输入提交被本地拦下（手机号 / 验证码都拦）', async () => {
    render(<LoginPage />)
    switchToAdminTab()

    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })
    expect(mockSmsLoginAction).not.toHaveBeenCalled()

    fireEvent.change(screen.getByPlaceholderText(PHONE_PLACEHOLDER), {
      target: { value: '13800138000' },
    })
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })
    expect(mockSmsLoginAction).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('验证码') }),
    )
  })

  it('提交 ⇒ smsLoginAction(phone, code)，成功进主界面', async () => {
    // ⚠️ 手机号/验证码是 `type="number"`（移动端要数字键盘）⇒ **填不进带空格的串**
    // （`<input type=number>` 会把非法字符清成空串，实测过）。端侧仍保留 `.trim()` 作纵深防御，
    // 但那条分支在这个输入类型下不可达，故不写「去空白」的断言（写了就是空断言）。
    mockSmsLoginAction.mockResolvedValueOnce(true)

    render(<LoginPage />)
    switchToAdminTab()
    fillAdminForm('13800138000', '123456')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    expect(mockSmsLoginAction).toHaveBeenCalledWith('13800138000', '123456')
    expect(mockEmployeeLoginAction).not.toHaveBeenCalled()
    expect(Taro.switchTab).toHaveBeenCalledWith({ url: '/pages/chat/index/index' })
  })

  it('管理员首登强制改密 ⇒ 与员工入口同款去向（先去改密页）', async () => {
    mockSmsLoginAction.mockResolvedValueOnce(true)
    mockGetState.mockReturnValue({ user: { mustChangePassword: true } })

    render(<LoginPage />)
    switchToAdminTab()
    fillAdminForm('13800138000', '123456')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    expect(Taro.switchTab).not.toHaveBeenCalled()
    expect(Taro.redirectTo).toHaveBeenCalledWith({ url: '/pages/auth/change-password/index' })
  })

  it('服务端拒绝（非管理员 / 验证码错 ⇒ 401 + 同一文案）⇒ 不跳转，文案由 store 展示', async () => {
    mockSmsLoginAction.mockResolvedValueOnce(false)

    render(<LoginPage />)
    switchToAdminTab()
    fillAdminForm('13900000000', '000000')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    // 页面不自行判角色、不编造文案（角色门禁与反枚举文案的唯一真值都在服务端）
    expect(mockSmsLoginAction).toHaveBeenCalledTimes(1)
    expect(Taro.switchTab).not.toHaveBeenCalled()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 工人入口（issue #6467 切片 1）
//
// 为什么必须有这条链：现场（2026-10-07 生产）用**管理员**账号在 H5 点「完成报工」⇒
// `POST /api/worker/production/scan/complete` 401 + 请求层把商家登录态清掉、踢回登录页。
// 报工写入口**只认**工人身份（工号 + PIN 签发的 session），而 H5 上此前**没有任何**
// 工人登录入口（只有独立的 `pages/worker/login/index`，报工页/首页都不指向它）。
// ⇒ 登录页补第三 tab（工人），并支持 `?tab=worker` **路由参数直达**（报工/入库页引导过来的入口）。
// ══════════════════════════════════════════════════════════════════════════════
describe('LoginPage · 工人入口（issue #6467 判据 1）', () => {
  const WORKER_NO_PLACEHOLDER = '请输入工号'
  const WORKER_PIN_PLACEHOLDER = '请输入 PIN'
  const DEVICE_PLACEHOLDER = '设备标签（可选）'
  const ENTERPRISE_PLACEHOLDER = '企业编码（向商家索取）'

  beforeEach(() => {
    jest.clearAllMocks()
    mockWorkerLogin.mockReset()
    mockGetState.mockReturnValue({ user: { mustChangePassword: false } })
    // 缺省：无路由参数（`?tab` 不生效）⇒ 用例自己注入 `{ tab: 'worker' }`
    ;(Taro.getCurrentInstance as jest.Mock).mockReturnValue({ router: { params: {} } })
  })

  /** 切到工人 tab（三个 tab 的文案互不相同，取精确文本） */
  function switchToWorkerTab() {
    fireEvent.click(screen.getByText('工人登录'))
  }

  /** 填工人表单 */
  function fillWorkerForm(
    no: string,
    pin: string,
    deviceLabel = '',
    enterpriseCode = 'migao',
    agree = true,
  ) {
    fireEvent.change(screen.getByPlaceholderText(WORKER_NO_PLACEHOLDER), { target: { value: no } })
    fireEvent.change(screen.getByPlaceholderText(WORKER_PIN_PLACEHOLDER), { target: { value: pin } })
    if (deviceLabel) {
      fireEvent.change(screen.getByPlaceholderText(DEVICE_PLACEHOLDER), {
        target: { value: deviceLabel },
      })
    }
    if (enterpriseCode) {
      fireEvent.change(screen.getByPlaceholderText(ENTERPRISE_PLACEHOLDER), {
        target: { value: enterpriseCode },
      })
    }
    if (agree) agreeToAgreement()
  }

  it('🔴 未勾选协议时工人登录被拦截（不发 workerLogin）', async () => {
    render(<LoginPage />)
    switchToWorkerTab()
    fillWorkerForm('G001', '2468', '', 'migao', false)

    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    expect(mockWorkerLogin).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('同意') }),
    )
  })

  it('三个入口并列渲染（员工 / 管理员 / 工人），默认停在员工入口', () => {
    render(<LoginPage />)

    expect(screen.getByText('员工登录')).toBeTruthy()
    expect(screen.getByText('管理员登录')).toBeTruthy()
    expect(screen.getByText('工人登录')).toBeTruthy()
    expect(screen.getByPlaceholderText(USERNAME_PLACEHOLDER)).toBeTruthy()
    expect(screen.queryByPlaceholderText(WORKER_NO_PLACEHOLDER)).toBeNull()
  })

  it('🔴 `?tab=worker` 路由参数 ⇒ 直接停在工人入口（报工页/首页引导过来的直达入口）', () => {
    ;(Taro.getCurrentInstance as jest.Mock).mockReturnValue({ router: { params: { tab: 'worker' } } })

    render(<LoginPage />)

    expect(screen.getByPlaceholderText(WORKER_NO_PLACEHOLDER)).toBeTruthy()
    expect(screen.getByPlaceholderText(WORKER_PIN_PLACEHOLDER)).toBeTruthy()
    // 三条身份链不共用一个表单：员工字段退场
    expect(screen.queryByPlaceholderText(USERNAME_PLACEHOLDER)).toBeNull()
  })

  it('切到工人入口 ⇒ 渲染工号 + PIN + 设备标签（可选），商家字段退场', () => {
    render(<LoginPage />)
    switchToWorkerTab()

    expect(screen.getByText('工号')).toBeTruthy()
    expect(screen.getByText('PIN')).toBeTruthy()
    expect(screen.getByPlaceholderText(WORKER_NO_PLACEHOLDER)).toBeTruthy()
    expect(screen.getByPlaceholderText(WORKER_PIN_PLACEHOLDER)).toBeTruthy()
    expect(screen.getByPlaceholderText(DEVICE_PLACEHOLDER)).toBeTruthy()
    expect(screen.getByPlaceholderText(ENTERPRISE_PLACEHOLDER)).toBeTruthy()
    expect(screen.queryByPlaceholderText(USERNAME_PLACEHOLDER)).toBeNull()
    expect(screen.queryByPlaceholderText(PHONE_PLACEHOLDER)).toBeNull()
  })

  it('🔴 工人 tab 提交 ⇒ workerLogin(工号, PIN, 设备标签, 企业编码) 恰一次 + 成功 redirectTo 工人首页（**不** switchTab 问黄金策）', async () => {
    mockWorkerLogin.mockResolvedValueOnce({
      success: true,
      data: { session_id: 'sess-1', worker_id: 'w-1', worker_no: 'G001', worker_name: '张三' },
    })

    render(<LoginPage />)
    switchToWorkerTab()
    fillWorkerForm('  G001  ', ' 2468 ', 'PAD-车间-01')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    expect(mockWorkerLogin).toHaveBeenCalledTimes(1)
    // 只去空白，不复制服务端的格式规则（格式 / 角色门禁的唯一真值在服务端）
    // 🔴 第 4 个入参 = 企业编码（租户只由服务端解析，issue #6564）
    expect(mockWorkerLogin).toHaveBeenCalledWith('G001', '2468', 'PAD-车间-01', 'migao')
    expect(Taro.redirectTo).toHaveBeenCalledWith({ url: WORKER_HOME_ROUTE })
    // 🔴 工人**没有商家会话**：switchTab 会落到商家 tabBar（问黄金策）⇒ 一律不许
    expect(Taro.switchTab).not.toHaveBeenCalled()
  })

  it('🔴 工人登录失败 ⇒ 原样展示服务端 message（不编造、不复制角色规则），且不跳转', async () => {
    mockWorkerLogin.mockResolvedValueOnce({ success: false, message: '工号或 PIN 不正确' })

    render(<LoginPage />)
    switchToWorkerTab()
    fillWorkerForm('G001', '0000')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    expect(await screen.findByText('工号或 PIN 不正确')).toBeTruthy()
    expect(Taro.redirectTo).not.toHaveBeenCalled()
    expect(Taro.switchTab).not.toHaveBeenCalled()
  })

  it('空输入本地拦下（工号 / PIN 都拦，不白跑一次请求）', async () => {
    render(<LoginPage />)
    switchToWorkerTab()

    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })
    expect(mockWorkerLogin).not.toHaveBeenCalled()

    fillWorkerForm('G001', '')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })
    expect(mockWorkerLogin).not.toHaveBeenCalled()
    expect(Taro.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('工号') }),
    )
  })

  it('工人 tab 不碰商家登录动作（员工 / 管理员两个动作一次都不调）', async () => {
    mockWorkerLogin.mockResolvedValueOnce({ success: false, message: '工号或 PIN 不正确' })

    render(<LoginPage />)
    switchToWorkerTab()
    fillWorkerForm('G001', '2468')
    await act(async () => {
      fireEvent.click(screen.getByText('登录'))
    })

    expect(mockEmployeeLoginAction).not.toHaveBeenCalled()
    expect(mockSmsLoginAction).not.toHaveBeenCalled()
  })
})