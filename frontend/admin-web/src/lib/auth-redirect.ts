/**
 * 认证重定向守卫 — 修复生产 P0：登录页无限重载死循环（issue #2757）
 *
 * 根因：AuthProvider 对所有页面（含 /login）执行 initialize() → 无 cookie 时
 * /api/auth/me 401 → axios 拦截器尝试 refresh → refresh 401 → 强制
 * window.location.href='/login' → 页面重载 → 又 initialize → 死循环（实测 237 次导航）。
 *
 * 修复：public route（登录/注册等）不需要会话恢复，AuthProvider 跳过 initialize；
 * 拦截器在 public route 也不强制跳转（避免循环）。
 */

/**
 * 公开路由（无需登录即可访问；**单一源**，别处不得再抄一份）
 *
 * ⚠️ `/` 必须在内（issue #4903）：官网首页是匿名访客的落地页。缺它 ⇒ AuthProvider 把首页
 * 当受保护页执行 initialize() → 无 cookie 时 401 → axios 拦截器强制跳 /login
 * （生产实测：首页先渲染再被跳走）。放宽的只是首页/官网公开页，
 * **受保护业务页的跳转一条不放宽**。
 *
 * ⚠️ **`/download` 必须在内**（2026-11-24 现场取证）：官网终端下载页是公开面。缺它 ⇒
 * 无 cookie 打开 `https://migaozn.com/download` 会被 AuthGuard 判成受保护页 →
 * `nav` 实测 `…/download → …/login`，商家看到的是登录框。它与 issue #4903 是同一个病：
 * 官网路由要在**两处**登记（本表的 `PUBLIC_ROUTES` + `src/proxy.ts` 的 `CORPORATE_PREFIXES`）。
 * ⇒ 类级判据 = `tests/unit/pages/corporate-public-routes.test.ts`（新增官网页面漏登记即红）。
 */
export const PUBLIC_ROUTES = [
  '/', '/login', '/register', '/about', '/services', '/contact', '/download',
  // 打印站打印页（issue #9871）：打印站的隐藏浏览器没有商家 cookie，凭一次性打印页 token
  // 自己换数据；在公开名单里 ⇒ AuthProvider 不跑会话恢复、401 也不会被跳登录页。
  '/print',
  // Windows 终端企业员工免登录跳转落地页（issue #10663）：打开时还没有浏览器会话，
  // 凭 URL 里的一次性票据兑换；必须公开，否则 AuthProvider 先判未登录把票据丢掉。
  '/auth/desktop',
]

/** 是否公开路由（无需认证即可访问；精确匹配 + 子路径前缀；容忍 query string） */
export function isPublicRoute(pathname: string): boolean {
  if (!pathname) return false
  // 剥离 query/hash（Next.js usePathname 不含 query，但 window.location.pathname 场景防御）
  const clean = pathname.split(/[?#]/)[0]
  return PUBLIC_ROUTES.some((p) => clean === p || clean.startsWith(`${p}/`))
}

/**
 * 401 时是否应跳转登录页。
 * 已在公开路由（如登录页本身）时不跳转——避免 refresh 401 → 强制跳 /login →
 * 页面重载 → 又 initialize 的死循环。
 */
export function shouldRedirectToLogin(pathname: string | undefined): boolean {
  if (!pathname) return true
  return !isPublicRoute(pathname)
}
