import type { Metadata } from 'next'
import { Toaster } from 'sonner'
import AuthProvider from '@/components/providers/AuthProvider'
import { AuthGuard } from '@/components/auth-guard'
// issue #6799 ② / #6946：`performance.measure` 区间守卫（React 开发态埋点在极端时序下取到**负时间戳** ⇒
// 浏览器抛 `cannot have a negative time stamp` ⇒ 冒烟把 pageerror 当旅程失败）。
// ⚠️ 必须走**客户端组件**：本文件是 Server Component，直接 `import '../lib/user-timing-guard'` 只在 Node 侧执行
// ⇒ 浏览器里守卫根本没装上（#6946 实测 `__userTimingGuardInstalled === false`、`measure` 仍是 `[native code]`）。
import UserTimingGuard from '@/components/UserTimingGuard'
// issue #8203（P0-03）：全局错误上报的客户端接线点（`window.onerror` / `unhandledrejection`）。
// ⚠️ 同样**必须**是客户端组件（理由同上）；模块顶层安装 ⇒ 早于 hydration。
import ClientErrorReporter from '@/components/ClientErrorReporter'
import TimeZoneProvider from '@/components/providers/TimeZoneProvider'
import { resolveServerBusinessTimeZone, setBusinessTimeZone } from '@/lib/timezone'
import './globals.css'

export const metadata: Metadata = {
  title: '生意管家 - AI经营管理平台',
  description: '生意管家是词元通达旗下的AI经营管理平台，覆盖客服、交易、生产与仓储，为企业提供一站式经营管理解决方案',
  icons: {
    icon: '/favicon.svg',
  },
}

/**
 * 早期同步脚本：还原 SPA fallback 透传的原始 URL
 *
 * 静态导出 + OSS 部署下，访问动态路由（例如 /products/123/edit/）时，
 * OSS ErrorDocument 会先把请求改派到 /products/_/edit/?__spa_path=/products/123/edit/。
 * 此脚本在 Next.js bundle 与任何业务组件 hydrate 之前同步执行，
 * 用 history.replaceState 把地址栏 URL 还原成 /products/123/edit/，
 * 然后 useRouteId 等组件可以从 window.location.pathname 读取真实 ID。
 *
 * 限定条件：
 *   - 仅在 query 中存在 __spa_path 时生效；
 *   - 仅识别同源、以 / 开头的内部路径，避免开放重定向；
 *   - 仅在当前 pathname 含占位段 "/_" 或 "/_/" 时执行还原，避免误伤其它页面；
 *   - 还原后立即清理 query，避免污染历史栈。
 */
const SPA_PATH_RESTORE_SCRIPT = `(() => {
  try {
    var url = new URL(window.location.href);
    var sp = url.searchParams;
    var raw = sp.get('__spa_path');
    if (!raw) return;
    if (raw.charAt(0) !== '/' || raw.charAt(1) === '/') return;
    if (!/[/]_([/]|$)/.test(url.pathname)) return;
    sp.delete('__spa_path');
    var rest = sp.toString();
    var sepIdx = raw.indexOf('?');
    var hashIdx = raw.indexOf('#');
    if (rest) {
      if (sepIdx === -1 && hashIdx === -1) raw = raw + '?' + rest;
      else if (sepIdx === -1) raw = raw.slice(0, hashIdx) + '?' + rest + raw.slice(hashIdx);
      else raw = raw + '&' + rest;
    }
    window.history.replaceState(null, '', raw);
  } catch (e) { /* swallow */ }
})();`

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // 系统业务时区（issue #10777）：服务端与客户端首帧必须一致，避免 hydration 文案漂移。
  const businessTimeZone = resolveServerBusinessTimeZone()
  setBusinessTimeZone(businessTimeZone)
  const timeZoneScript = `window.__MIGAO_TIMEZONE__=${JSON.stringify(businessTimeZone)};`

  return (
    <html lang="zh-CN">
      <body>
        {/* 必须最先执行：业务时区供客户端首帧渲染/时间格式化使用（服务端已按同一配置渲染） */}
        <script dangerouslySetInnerHTML={{ __html: timeZoneScript }} />
        {/* 必须最先执行：在 Next.js 客户端 router 与任何组件 hydrate 之前还原 URL */}
        <script dangerouslySetInnerHTML={{ __html: SPA_PATH_RESTORE_SCRIPT }} />
        {/* 装上 `performance.measure` 区间守卫（客户端模块顶层执行，早于 React 首次 commit 埋点）—— issue #6946 */}
        <UserTimingGuard />
        {/* 装上全局错误上报（幂等；渲染 null）—— issue #8203 */}
        <ClientErrorReporter />
        <AuthProvider>
          <TimeZoneProvider>
            <AuthGuard>{children}</AuthGuard>
          </TimeZoneProvider>
        </AuthProvider>
        <Toaster 
          position="top-center"
          toastOptions={{
            style: {
              background: '#fff',
              border: '1px solid #e5e7eb',
              padding: '12px 16px',
              borderRadius: '8px',
              fontSize: '14px',
            },
          }}
        />
      </body>
    </html>
  )
}
