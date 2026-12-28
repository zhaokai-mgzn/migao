// case_ids: AU-009
/**
 * 操作日志的业务化文案（issue #10561）。
 *
 * 用户裁定：操作详情必须让业务员工看得懂（谁 对 哪个菜单 的 哪个功能模块 做了什么动作），
 * **不得出现机器枚举、Controller 方法名或 JSON 片段**。
 */
import { describe, it, expect } from 'vitest'
import {
  AUDIT_RESOURCE_OPTIONS,
  auditActionLabel,
  auditActorName,
  auditDetailText,
  auditModuleOf,
} from '@/lib/audit-text'

const base = { userName: '张三', userId: 'u-1' }

describe('操作日志文案（issue #10561）', () => {
  it('业务动作 = 动作 + 菜单 + 功能模块的完整中文句子', () => {
    const detail = auditDetailText({
      ...base,
      action: 'confirm_payment',
      resourceType: 'order',
      // 切面会把它写成方法签名；文案不得把它拼上屏
      resourceName: 'OrderController.confirmPayment(..)',
    } as never)
    expect(detail).toContain('张三')
    expect(detail).toContain('订单/商品')
    expect(detail).toContain('订单管理')
    expect(detail).toContain('确认收款')
    expect(detail).not.toContain('OrderController')
    expect(detail).not.toContain('confirm_payment')
    expect(detail).not.toContain('{')
  })

  it('认证类：登录 / 登录失败 / 退出登录', () => {
    expect(auditDetailText({ ...base, action: 'login', resourceType: 'auth' } as never)).toBe('张三 登录了系统')
    expect(auditDetailText({ ...base, action: 'login_failed', resourceType: 'auth' } as never)).toBe('张三 尝试登录系统，未成功')
    expect(auditDetailText({ ...base, action: 'logout', resourceType: 'auth' } as never)).toBe('张三 退出了系统')
  })

  it('AI 工具调用不展示工具名代码', () => {
    const detail = auditDetailText({ ...base, action: 'create', resourceType: 'agent_tool' } as never)
    expect(detail).toContain('生意管家')
    expect(detail).not.toContain('agent_tool')
  })

  it('未知枚举一律兜底为业务话术，不回显原始代码', () => {
    const detail = auditDetailText({ ...base, action: 'mystery_v2', resourceType: 'mystery_resource' } as never)
    expect(detail).not.toContain('mystery')
    expect(detail).toContain('业务操作')
    expect(auditActionLabel({ action: 'mystery_v2' } as never)).toBe('业务操作')
    expect(auditModuleOf('mystery_resource')).toEqual({ menu: '业务模块', module: '业务操作' })
  })

  it('订单关闭动作在操作日志中显示「关闭」（issue #10610，原作废）', () => {
    expect(auditActionLabel({ action: 'void' } as never)).toBe('关闭')
    const detail = auditDetailText({ ...base, action: 'void', resourceType: 'order' } as never)
    expect(detail).toContain('关闭')
    expect(detail).not.toContain('作废')
  })

  it('操作人显示名：姓名 → 账号 → 未知操作人', () => {
    expect(auditActorName({ userName: '李四', userId: 'u-2' })).toBe('李四')
    expect(auditActorName({ userId: '13800001111' })).toBe('13800001111')
    expect(auditActorName({})).toBe('未知操作人')
    // issue #10742：服务端解析出的员工姓名优先于存量 userName（可能是登录手机号）
    expect(auditActorName({ actorName: '张三', userName: '13900001025', userId: 'u-1' })).toBe('张三')
  })

  it('筛选器选项用业务叫法展示功能模块（值仍是后端枚举）', () => {
    const order = AUDIT_RESOURCE_OPTIONS.find((o) => o.value === 'order')
    expect(order?.label).toBe('订单/商品 · 订单管理')
    expect(AUDIT_RESOURCE_OPTIONS[0]).toEqual({ value: '', label: '全部功能' })
    expect(AUDIT_RESOURCE_OPTIONS.some((o) => /^[a-z_]+$/.test(o.label))).toBe(false)
  })
})
