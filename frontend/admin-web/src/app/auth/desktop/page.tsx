'use client'

/**
 * Windows 终端企业员工免登录跳转落地页（issue #10663）。
 *
 * 终端已让员工登录，再用一次性票据（`/api/auth/qr/ticket` 签发、`/api/auth/qr/exchange` 兑换）
 * 让默认浏览器免登录接管后台会话。本页在认证守卫之外（PUBLIC_ROUTES），先兑换、清 URL，
 * 再按权限落首页 / 首登强制改密页；失败只提示回终端重试，不清已有浏览器会话。
 */
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { landingPath } from '@/lib/menu-nav'
import { useAuthStore } from '@/store/auth'
import { handoffErrorMessage, readHandoffTicket, stripHandoffTicket } from '@/lib/desktop-handoff'

export default function DesktopHandoffPage() {
  const router = useRouter()
  const startedRef = useRef(false)
  const loginByHandoffTicket = useAuthStore((s) => s.loginByHandoffTicket)
  const [error, setError] = useState('')

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    const ticket = readHandoffTicket(window.location.search)
    // 先抹掉地址里的票据（成功/失败都不留；避免进历史与 Referer）
    window.history.replaceState(null, '', stripHandoffTicket(window.location.href))

    if (!ticket) {
      setError(handoffErrorMessage(401))
      return
    }

    void (async () => {
      try {
        const outcome = await loginByHandoffTicket(ticket)
        if (outcome.mustChangePassword) {
          router.replace('/change-password')
          return
        }
        const { user } = useAuthStore.getState()
        router.replace(landingPath({ permissions: user?.permissions || [], roles: user?.roles || [] }))
      } catch (e: unknown) {
        const status = (e as { response?: { status?: number } })?.response?.status
        setError(handoffErrorMessage(status))
      }
    })()
  }, [loginByHandoffTicket, router])

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-neutral-100 px-4">
      <div className="w-full max-w-[420px] rounded-2xl border border-neutral-100 bg-white p-8 text-center shadow-xl">
        {error ? (
          <>
            <h1 className="text-lg font-semibold text-neutral-900">登录跳转未完成</h1>
            <p role="alert" data-testid="desktop-handoff-error" className="mt-3 text-sm text-red-700">
              {error}
            </p>
            <button
              type="button"
              onClick={() => router.replace('/login')}
              className="mt-6 h-10 w-full rounded-lg bg-primary-600 text-sm font-medium text-white hover:bg-primary-700"
            >
              前往登录页
            </button>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold text-neutral-900">正在打开生意管家…</h1>
            <p role="status" aria-live="polite" className="mt-2 text-sm text-neutral-700">
              正在完成企业员工登录跳转
            </p>
          </>
        )}
      </div>
    </main>
  )
}
