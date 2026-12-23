// 桌面端「企业员工登录 → 生意管家商家后台」入口（issue #10010）。
//
// 口径（2026-12-17 用户确认）：
//   · 仅 Windows / Mac 桌面电脑可见；Android / iOS 移动端不渲染；
//   · 目标 = 同环境的商家后台登录页（`app.<域>` → `merchant.<域>/login`）；
//   · 纯判定、不碰 DOM / window；navigator / location 由装配层 app.mjs 传入。

/**
 * Windows / Mac 桌面电脑。
 * iPad 的 Safari 桌面 UA 也带 `Macintosh`（多点触控）⇒ 排除；Mac 本机没有触控屏（maxTouchPoints = 0）。
 */
export function isDesktopComputer(userAgent, maxTouchPoints = 0) {
  const ua = String(userAgent || '')
  if (/Windows NT/i.test(ua)) return true
  if (!/Macintosh/i.test(ua)) return false
  if (/iPhone|iPad|iPod/i.test(ua)) return false
  return !(Number(maxTouchPoints) > 1)
}

/**
 * 由终端页面地址推出同环境的商家后台登录页；不是 `app.*` 域 ⇒ 返回空串（入口不渲染，fail-closed）。
 */
export function merchantLoginUrlFrom(href) {
  try {
    const u = new URL(href)
    if (!/^app\./i.test(u.hostname)) return ''
    return `${u.protocol}//merchant.${u.hostname.slice(4)}${u.port ? `:${u.port}` : ''}/login`
  } catch {
    return ''
  }
}
