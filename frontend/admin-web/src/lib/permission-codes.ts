/**
 * 权限码判定 + 旧码兼容（RBAC v2 / issue #10023）。
 *
 * 存量员工权限快照里还是旧码（不重写）⇒ 菜单/路由这类「读面」判定必须同时认旧码。
 * 只在这里维护**唯一**一份别名表：`permission.ts`（页面守卫）与 `menu-nav.ts`（侧边栏过滤）
 * 共用，避免两处各写一份、改一处不生效。
 */
export const LEGACY_ALIASES: Record<string, string[]> = {
  // 读面两态化：order:view ← 旧码 order:list / order:detail
  'order:view': ['order:list', 'order:detail'],
}

/** 是否持有 `code`（含 `*` 通配与旧码别名）。 */
export function hasPermissionCode(permissions: string[], code: string): boolean {
  if (permissions.includes('*') || permissions.includes(code)) return true
  return (LEGACY_ALIASES[code] || []).some((alias) => permissions.includes(alias))
}
