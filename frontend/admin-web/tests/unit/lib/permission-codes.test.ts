// case_ids: HR-001, DF-007
import { describe, it, expect } from 'vitest'
import { hasPermissionCode } from '@/lib/permission-codes'

/**
 * 权限码判定 + 旧码兼容（RBAC v2 / issue #10023）。
 *
 * 两态码：`order:view`（读）/ `order:manage`（写，且隐含读）；存量员工快照里还是旧码
 * ⇒ 新码认旧码、旧码认新码（分别控制是否放行页面/按钮）。
 */
describe('hasPermissionCode', () => {
  it('无 `*` 通配时按码精确匹配', () => {
    expect(hasPermissionCode(['order:view'], 'order:view')).toBe(true)
    expect(hasPermissionCode(['order:view'], 'product:list')).toBe(false)
  })

  it('`*` 通配放行任意码', () => {
    expect(hasPermissionCode(['*'], 'order:manage')).toBe(true)
  })

  it('读码 order:view 认旧码 order:list / order:detail，也认写码 order:manage（manage 隐含 view）', () => {
    expect(hasPermissionCode(['order:list'], 'order:view')).toBe(true)
    expect(hasPermissionCode(['order:detail'], 'order:view')).toBe(true)
    expect(hasPermissionCode(['order:manage'], 'order:view')).toBe(true)
    expect(hasPermissionCode(['product:list'], 'order:view')).toBe(false)
  })

  it('旧页面读校验 has(order:list) / has(order:detail) 认新码 order:view / order:manage', () => {
    expect(hasPermissionCode(['order:view'], 'order:list')).toBe(true)
    expect(hasPermissionCode(['order:manage'], 'order:list')).toBe(true)
    expect(hasPermissionCode(['order:view'], 'order:detail')).toBe(true)
  })

  it('写按钮旧码校验 has(order:create/update/refund) 认 order:manage', () => {
    expect(hasPermissionCode(['order:manage'], 'order:create')).toBe(true)
    expect(hasPermissionCode(['order:manage'], 'order:update')).toBe(true)
    expect(hasPermissionCode(['order:manage'], 'order:refund')).toBe(true)
    // 旧写码不互相放行（create-only 看不到改单/退款按钮）
    expect(hasPermissionCode(['order:create'], 'order:update')).toBe(false)
    expect(hasPermissionCode(['order:create'], 'order:refund')).toBe(false)
  })

  it('无权限码 / 空列表 ⇒ 一律 false（不静默放行）', () => {
    expect(hasPermissionCode([], 'order:view')).toBe(false)
    expect(hasPermissionCode([], 'order:create')).toBe(false)
  })
})
