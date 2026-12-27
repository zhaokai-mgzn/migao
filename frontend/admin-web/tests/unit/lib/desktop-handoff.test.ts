// case_ids: AU-014
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { handoffErrorMessage, readHandoffTicket, stripHandoffTicket } from '@/lib/desktop-handoff'

function src(rel: string): string {
  return readFileSync(join(process.cwd(), 'src', rel), 'utf8')
}

describe('Windows 终端企业员工免登录跳转（issue #10663，复用一次性票据）', () => {
  it('读取 ?ticket= 并立刻从地址栏抹掉（保留其它 query / hash）', () => {
    expect(readHandoffTicket('?ticket=abc-123&x=1')).toBe('abc-123')
    expect(readHandoffTicket('?x=1')).toBe('')
    expect(readHandoffTicket('')).toBe('')

    const cleaned = stripHandoffTicket('https://merchant.example/auth/desktop?ticket=abc-123&x=1#tab')
    expect(cleaned).not.toContain('ticket=')
    expect(cleaned).toContain('x=1')
    expect(cleaned).toContain('#tab')
  })

  it('兑换失败按状态码给人话：凭据问题回终端重开，其余通用重试', () => {
    const expired = handoffErrorMessage(401)
    expect(handoffErrorMessage(403)).toBe(expired)
    expect(handoffErrorMessage(500)).not.toBe(expired)
    expect(handoffErrorMessage(undefined)).not.toBe(expired)
    expect(expired).toContain('终端')
  })

  it('落地页接线：读票 → 兑换 → 清票 → 改密 / 权限落点', () => {
    const page = src('app/auth/desktop/page.tsx')
    expect(page).toContain('readHandoffTicket(window.location.search)')
    expect(page).toContain('stripHandoffTicket(window.location.href)')
    expect(page).toContain('loginByHandoffTicket(ticket)')
    expect(page).toContain("router.replace('/change-password')")
    expect(page).toContain('landingPath({ permissions: user?.permissions || [], roles: user?.roles || [] })')

    const store = src('store/auth.ts')
    expect(store).toContain('loginByHandoffTicket')
    expect(store).toContain('desktopHandoffApi.qrExchange(ticket)')

    // api.ts 在 loc 冻结面里；兑换调用单独下沉到 api-desktop-handoff.ts，保持原冻结文件不增长。
    const api = src('lib/api-desktop-handoff.ts')
    expect(api).toContain("'/api/auth/qr/exchange'")

    // 票据过期/已用不能被 401 拦截器吞成「登录已过期」再刷新/跳登录。
    const request = src('lib/request.ts')
    expect(request).toContain("'/api/auth/qr/exchange'")

    const redirect = src('lib/auth-redirect.ts')
    expect(redirect).toContain("'/auth/desktop'")
  })
})
