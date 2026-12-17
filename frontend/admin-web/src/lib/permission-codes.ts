/**
 * 权限码判定 + 旧码兼容（RBAC v2 / issue #10023）。
 *
 * 存量员工权限快照里还是旧码（不重写）⇒ 菜单/路由这类「读面」判定必须同时认旧码。
 * 只在这里维护**唯一**一份别名表：`permission.ts`（页面守卫）与 `menu-nav.ts`（侧边栏过滤）
 * 共用，避免两处各写一份、改一处不生效。
 */
export const LEGACY_ALIASES: Record<string, string[]> = {
  // 读面两态化（RBAC v2）：新码 order:view 认旧码 order:list / order:detail；持 order:manage 者隐含可读
  'order:view': ['order:list', 'order:detail', 'order:manage'],
  // 旧页面的读校验（has('order:list') / has('order:detail')）也要认新码
  'order:list': ['order:view', 'order:manage'],
  'order:detail': ['order:view', 'order:manage'],
  // 写面：持 order:manage 覆盖建单/改单/退款；旧调用点（has('order:create') 等）改认 manage
  'order:create': ['order:manage'],
  'order:update': ['order:manage'],
  'order:refund': ['order:manage'],
}

/** 是否持有 `code`（含 `*` 通配与旧码别名）。 */
export function hasPermissionCode(permissions: string[], code: string): boolean {
  if (permissions.includes('*') || permissions.includes(code)) return true
  return (LEGACY_ALIASES[code] || []).some((alias) => permissions.includes(alias))
}

/**
 * 与 `code` 等价（可互相满足）的整组码 —— 用于「角色按 id 勾选」这类没有 user 权限列表的场景：
 * 新码 `order:view` ↔ 旧码 `order:list` / `order:detail`；写码 `order:manage` 覆盖旧写码与读码。
 */
export function equivalentCodes(code: string): string[] {
  const out = new Set<string>([code])
  for (const alias of LEGACY_ALIASES[code] || []) out.add(alias)
  // 反向：任何把 code 列为别名的码也与它等价
  for (const [target, aliases] of Object.entries(LEGACY_ALIASES)) {
    if (aliases.includes(code)) out.add(target)
  }
  return [...out]
}
