// case_ids: UI-066, UI-037, UI-122, UI-131, AU-003
/**
 * 类级元守卫（issue #10564 / F9）：**浅色面上的信息性文字 ≥ 4.5:1**。
 *
 * ## 病灶
 *
 * 审查实测（F9）：登录页 9 条低对比度（`neutral-500` 3.2/2.9:1、`neutral-400` 2.0–2.5:1、
 * placeholder 2.5:1），壳层 / 共享原语（Header 面包屑与用户菜单、CommandPalette 的 ESC 提示 /
 * 组名 / 无结果、Input 的 placeholder）也在用 `neutral-400/500` 渲染**信息性文字**。
 * 设计 token 基线**不修改**（`design-baseline-token-contract` 钉住）—— 改的是**使用处**。
 *
 * ## 判据（会红）
 *
 * 对登录页 / Header / CommandPalette / Input / Select / Modal 渲染出的 DOM：
 *   ① 任何带直接文本的元素，**生效文字色**（取最近祖先上的 `text-*` 色类）不得是
 *      `neutral-300/400/500`、`red-400/500`、`amber-500/600`（白底/亚麻底均 < 4.5:1）；
 *      `aria-hidden` 的装饰（必填星号、面包屑分隔符）与 `disabled` 控件豁免；
 *   ② 带 `placeholder` 的输入框必须显式带 ≥`neutral-600` 的 placeholder 色类（原 400 2.28:1）；
 *   ③ 基线读数：neutral-400/500 白底 < 4.5、neutral-600 白底/亚麻底 ≥ 4.5（证明选 600 不是拍脑袋）。
 *
 * ## 边界（照实登记）
 *
 *   · 只判**浅色面**（登录 / Header / 命令面板 / 共享原语）；深色侧栏 `#171e30` 上的
 *     `neutral-500` ≈ 5.07:1 本就达标，按语境保留；装饰图标 / 禁用态按 F9 口径保留；
 *   · jsdom 不计算 CSS 级联后的真实像素 → 守卫判**类名语义**，真实对比度由部署后的
 *     Playwright 截图 + 读图复核（PR 验收段）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import config from '../../tailwind.config'

const mockSendSmsCode = vi.fn()
const mockEmployeeLogin = vi.fn()
const mockSmsLogin = vi.fn()
const mockLogout = vi.fn()
const mockOpenAssistant = vi.fn()

vi.mock('@/store/auth', () => {
  // ⚠️ 工厂在 import 求值期执行 ⇒ 不能直接引用尚未初始化的 const（mockLogout 等）——
  // 用函数延迟到组件调用时再取（同 package 既有的替身写法）。
  const state = () => ({
    user: {
      id: '1',
      username: 'admin',
      name: '管理员',
      email: 'admin@example.com',
      position: '运营',
      tenantName: '测试企业',
      permissions: ['*'],
      roles: ['admin'],
    },
    logout: mockLogout,
    employeeLogin: mockEmployeeLogin,
    smsLogin: mockSmsLogin,
    isAuthenticated: false,
  })
  const useAuthStore: any = () => state()
  useAuthStore.getState = () => state()
  return { useAuthStore }
})
vi.mock('@/store/chat', () => ({
  useChatStore: { getState: () => ({ openAssistant: mockOpenAssistant }) },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/orders/new',
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
vi.mock('@/components/layout/NotificationBell', () => ({ default: () => null }))
vi.mock('@/components/layout/ApprovalBell', () => ({ default: () => null }))
vi.mock('@/components/layout/MobileEntry', () => ({ default: () => null }))
vi.mock('@/components/ui/Logo', () => ({ default: () => null }))
vi.mock('@/lib/api', () => ({
  authApi: { sendSmsCode: (...args: any[]) => mockSendSmsCode(...args) },
}))

import Input from '@/components/ui/Input'
import Select from '@/components/ui/Select'
import Modal from '@/components/ui/Modal'
import Header from '@/components/layout/Header'
import CommandPalette from '@/components/layout/CommandPalette'
import LoginPage from '@/app/login/page'

type Scale = Record<string, string>
const NEUTRAL = ((config.theme?.extend?.colors ?? {}) as { neutral?: Scale }).neutral as Scale

/** WCAG 相对亮度 / 对比度（与浏览器实测同公式） */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const BANNED = new Set([
  'text-neutral-300',
  'text-neutral-400',
  'text-neutral-500',
  'text-red-400',
  'text-red-500',
  'text-amber-500',
  'text-amber-600',
])
const SIZE_TOKENS = new Set([
  'text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl', 'text-2xl', 'text-3xl',
  'text-left', 'text-center', 'text-right', 'text-justify', 'text-start', 'text-end',
  'text-wrap', 'text-nowrap', 'text-balance', 'text-pretty', 'text-ellipsis', 'text-clip',
])
const isColorToken = (t: string): boolean =>
  t.startsWith('text-') && !SIZE_TOKENS.has(t) && !t.startsWith('text-opacity') && !t.includes(':')

function closestTextColor(el: HTMLElement, root: HTMLElement): string | null {
  let cur: HTMLElement | null = el
  while (cur && (root === cur || root.contains(cur))) {
    const tokens = (cur.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
    const color = tokens.find(isColorToken)
    if (color) return color
    cur = cur.parentElement
  }
  return null
}

function isDisabledOrHidden(el: HTMLElement): boolean {
  let cur: HTMLElement | null = el
  while (cur) {
    if (cur.getAttribute('aria-hidden') === 'true') return true
    if (cur.hasAttribute('disabled')) return true
    cur = cur.parentElement
  }
  return false
}

/** 直接文本元素 → 生效文字色；返回违规清单（空 = 达标） */
function textViolations(root: HTMLElement): string[] {
  const out: string[] = []
  const seen = new Set<HTMLElement>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = (node.textContent ?? '').trim()
    if (!text) continue
    const el = node.parentElement
    if (!el || seen.has(el)) continue
    seen.add(el)
    if (isDisabledOrHidden(el)) continue
    const color = closestTextColor(el, root)
    if (color && BANNED.has(color)) out.push(`${el.tagName}「${text.slice(0, 20)}」用了 ${color}`)
  }
  return out
}

const PLACEHOLDER_OK = /^placeholder:text-(?:neutral-(?:600|700|800|900)|primary-(?:600|700|800|900)|red-(?:600|700|800|900))$/
function placeholderViolations(root: HTMLElement): string[] {
  const out: string[] = []
  root.querySelectorAll<HTMLInputElement>('input[placeholder], textarea[placeholder]').forEach((el) => {
    const tokens = (el.getAttribute('class') ?? '').split(/\s+/)
    if (!tokens.some((t) => PLACEHOLDER_OK.test(t))) {
      out.push(`placeholder「${el.getAttribute('placeholder')}」未用 ≥ neutral-600 的色类（${tokens.filter((t) => t.startsWith('placeholder:')).join(' ') || '无'}）`)
    }
  })
  return out
}

describe('F9：浅色面信息性文字对比度（类级元守卫，issue #10564）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('基线读数：neutral-400/500 白底 < 4.5:1，neutral-600 白底与亚麻底 ≥ 4.5:1', () => {
    expect(contrast(NEUTRAL[400], '#ffffff')).toBeLessThan(4.5)
    expect(contrast(NEUTRAL[500], '#ffffff')).toBeLessThan(4.5)
    expect(contrast(NEUTRAL[600], '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(NEUTRAL[600], NEUTRAL[50])).toBeGreaterThanOrEqual(4.5)
    // 判别力自证：把 400 当成信息色 ⇒ 必被守卫的分类集合拦下
    expect(BANNED.has('text-neutral-400')).toBe(true)
    expect(BANNED.has('text-neutral-600')).toBe(false)
  })

  it('登录页：默认 / 字段错误 / 管理员入口 / 发送验证码失败 均无低对比度信息文字，placeholder 达标', async () => {
    mockSendSmsCode.mockRejectedValue(new Error('短信服务不可用'))
    const { container } = render(<LoginPage />)
    expect(textViolations(container)).toEqual([])
    expect(placeholderViolations(container)).toEqual([])

    // 员工入口空提交 → 字段错误（红字）
    fireEvent.click(screen.getByRole('button', { name: /登 录/ }))
    expect(screen.getByText('请输入账号').className).toContain('text-red-600')
    expect(textViolations(container)).toEqual([])

    // 管理员入口：再验一次（说明文字 / tab 提示在 neutral-100 面上仍须达标）
    fireEvent.click(screen.getByRole('tab', { name: /管理员登录/ }))
    expect(textViolations(container)).toEqual([])
    expect(placeholderViolations(container)).toEqual([])

    // 发送验证码失败（红字 + role=alert 行内提示）
    fireEvent.change(screen.getByPlaceholderText('请输入手机号'), { target: { value: '13800138000' } })
    fireEvent.click(screen.getByRole('button', { name: '获取验证码' }))
    await screen.findByTestId('login-sms-code-error')
    expect(textViolations(container)).toEqual([])
  })

  it('登录页：服务端错误横幅（red-50 底上的红字）同样达标', async () => {
    mockEmployeeLogin.mockRejectedValue({
      response: { data: { error: { message: '账号或密码错误' } } },
    })
    const { container } = render(<LoginPage />)
    fireEvent.change(screen.getByPlaceholderText('用户名@企业编码'), { target: { value: 'zhangsan@migao' } })
    fireEvent.change(screen.getByPlaceholderText('请输入密码'), { target: { value: 'wrong' } })
    fireEvent.click(screen.getByRole('button', { name: /登 录/ }))
    await screen.findByRole('alert')
    expect(textViolations(container)).toEqual([])
  })

  it('Header：面包屑（含 /orders/new 专用末级）与用户菜单信息文字全部达标', () => {
    const { container } = render(<Header />)
    expect(screen.getByText('新增订单').className).toContain('text-neutral-900')
    expect(textViolations(container)).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '用户菜单' }))
    expect(screen.getByText('账号名').className).toContain('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('CommandPalette：placeholder / ESC 提示 / 组名 / 无结果文案全部达标', () => {
    const { container } = render(<CommandPalette open onClose={vi.fn()} />)
    expect(placeholderViolations(container)).toEqual([])
    expect(textViolations(container)).toEqual([])
    fireEvent.change(screen.getByTestId('command-palette-input'), { target: { value: 'lb' } })
    expect(textViolations(container)).toEqual([])
    fireEvent.change(screen.getByTestId('command-palette-input'), { target: { value: 'zzz-不存在' } })
    expect(screen.getByText('没有匹配的菜单').className).toContain('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('共享原语 Input / Select / Modal：标签、错误、placeholder 达标（必填星号按装饰豁免）', () => {
    const { container } = render(
      <div>
        <Input label="账号" required error="请输入账号" placeholder="请输入账号" />
        <Select
          label="类型"
          required
          error="类型必选"
          options={[{ value: 'a', label: 'A 类型' }]}
          placeholder="请选择类型"
        />
        <Modal open onClose={vi.fn()} title="弹窗标题">正文</Modal>
      </div>
    )
    expect(screen.getByText('请输入账号').className).toContain('text-red-600')
    expect(screen.getByText('类型必选').className).toContain('text-red-600')
    expect(textViolations(container)).toEqual([])
    expect(placeholderViolations(container)).toEqual([])
  })
})
