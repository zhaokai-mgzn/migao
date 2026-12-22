/**
 * H5 启动期扫码落地（issue #10078）。
 *
 * ## 为什么不能再用 `Taro.redirectTo` 做首屏落地
 *
 * 真机（Qbao_h2 / Android WebView，2026-12-18）实测：从 `/b/?t=<token>` 冷启动时，
 * `app.tsx` 的 `Taro.redirectTo({ url: 'pages/worker/report/index?t=…' })` **只把 hash 改成了
 * 报工页路由，页面却还是商家首页**（URL 已是 `#/pages/worker/report/index?t=…`，DOM 仍是
 * 「问黄金策」）。工人账号因此停在员工/管理员面 —— 不可接受。
 *
 * 同一 URL 用 `location.replace('/b/#/pages/worker/report/index?t=…')` 在同一 WebView 里
 * 能正确渲染报工页（真机 CDP 验证）。所以 H5 的首屏落地改为**整页替换到 hash 路由**，
 * 小程序（weapp）仍走 `Taro.redirectTo`（那边没有 URL hash 这回事）。
 *
 * 路由与参数名只复用 `reportLandingUrl` / `reprintLandingUrl`（不另拼一份）。
 */
import { isH5 } from './platform'
import { resolveScanLanding } from './scanInput'
import { reprintLandingUrl, reportLandingUrl } from './inbound/deepLink'

/** 当前 URL search 是否带扫码落地意图；有 ⇒ 返回应整页替换到的 hash 路由（以 `/` 开头）。 */
export function h5BootLandingRoute(search: string | null | undefined): string | null {
  if (!isH5()) return null
  const landing = resolveScanLanding({ search })
  if (landing.kind === 'report') return reportLandingUrl(landing.code)
  if (landing.kind === 'reprint') return reprintLandingUrl(landing.code)
  return null
}

/** 整页替换到 hash 路由（站内既有 path，不带原 search —— 参数只在 hash 路由里）。 */
export function replaceH5Landing(route: string): void {
  if (typeof window === 'undefined') return
  window.location.replace(`${window.location.pathname}#${route}`)
}
