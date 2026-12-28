'use client'

import { Fragment, useEffect, useState } from 'react'
import { getBusinessTimeZone, isValidTimeZone, setBusinessTimeZone } from '@/lib/timezone'

const STORAGE_KEY = 'migao_business_timezone'

function readInitialTimeZone(): string {
  if (typeof window !== 'undefined') {
    const injected = window.__MIGAO_TIMEZONE__
    if (injected && isValidTimeZone(injected)) return injected
    try {
      const cached = window.localStorage.getItem(STORAGE_KEY)
      if (cached && isValidTimeZone(cached)) {
        setBusinessTimeZone(cached)
        return cached
      }
    } catch {
      // localStorage 不可用（隐私模式等）⇒ 用当前时区
    }
  }
  return getBusinessTimeZone()
}

/**
 * 系统业务时区运行时同步（issue #10777）。
 *
 * 首帧用服务端注入值 / 本地缓存，随后读取 admin-api 公开只读配置；配置变化时切换并重挂载
 * 页面子树，让所有时间展示立即按新时区重算（不依赖前端重新构建）。
 */
export default function TimeZoneProvider({ children }: { children: React.ReactNode }) {
  const [timeZone, setTimeZone] = useState<string>(readInitialTimeZone)

  useEffect(() => {
    let cancelled = false
    const base = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8080').replace(/\/$/, '')
    fetch(`${base}/api/version/timezone`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: unknown) => {
        if (cancelled) return
        const tz = (body as { timezone?: unknown } | null)?.timezone
        if (typeof tz !== 'string' || !isValidTimeZone(tz)) return
        setBusinessTimeZone(tz)
        try {
          window.localStorage.setItem(STORAGE_KEY, tz)
        } catch {
          // 写缓存失败不影响本次已生效的时区
        }
        setTimeZone((prev) => (prev === tz ? prev : tz))
      })
      .catch(() => {
        // 读不到配置保持当前值（服务端注入 / 本地缓存 / 缺省）
      })
    return () => {
      cancelled = true
    }
  }, [])

  return <Fragment key={timeZone}>{children}</Fragment>
}
