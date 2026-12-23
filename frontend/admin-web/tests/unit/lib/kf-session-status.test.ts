// case_ids: KF-029, KF-036
/**
 * 微信客服工作台的展示纯函数（issue #9202 / 母单 #9194 子项 2 前端面；KF-036 = issue #9375）。
 *
 * 页面渲染由 `tests/unit/pages/human-sessions-kf.test.tsx` 判；这里判**规则本身**：
 * 状态文案不留空白、额度只对微信客服生效（普通会话不得被锁死）、
 * 详情区的「剩余可发条数」与 48h 窗口倒计时（issue #9375）。
 */
import { describe, it, expect } from 'vitest'
import {
  isKfBudgetExhausted,
  kfBudgetLabel,
  kfBudgetRemaining,
  kfSendFailReason,
  kfSendStatusLabel,
  kfWindowCountdown,
  kfBlockedReason,
  kfCanReply,
} from '@/lib/kf-session-status'

describe('KF-029 微信客服展示规则', () => {
  it('发送状态五态各有人话；缺失 / 未知值都退到「状态未知」，不留空白', () => {
    expect(kfSendStatusLabel('pending')).toBe('待发送')
    expect(kfSendStatusLabel('sending')).toBe('发送中')
    expect(kfSendStatusLabel('accepted')).toBe('已接收')
    expect(kfSendStatusLabel('failed')).toBe('发送失败')
    expect(kfSendStatusLabel('unknown')).toBe('状态未知')
    expect(kfSendStatusLabel(undefined)).toBe('状态未知')
    expect(kfSendStatusLabel(null)).toBe('状态未知')
    expect(kfSendStatusLabel('not-a-status')).toBe('状态未知')
  })

  it('额度读数：已用/上限；字段缺失按 0/5 兜底', () => {
    expect(kfBudgetLabel({ channel: 'wechat_kf', budgetUsed: 2, budgetLimit: 5 })).toBe('2/5')
    expect(kfBudgetLabel({ channel: 'wechat_kf', budgetUsed: 5 })).toBe('5/5')
    expect(kfBudgetLabel({ channel: 'wechat_kf' })).toBe('0/5')
  })

  it('额度用尽只对微信客服成立（普通人工会话不得被输入框禁用）', () => {
    expect(isKfBudgetExhausted({ channel: 'wechat_kf', budgetUsed: 5, budgetLimit: 5 })).toBe(true)
    expect(isKfBudgetExhausted({ channel: 'wechat_kf', budgetUsed: 6, budgetLimit: 5 })).toBe(true)
    expect(isKfBudgetExhausted({ channel: 'wechat_kf', budgetUsed: 4, budgetLimit: 5 })).toBe(false)
    expect(isKfBudgetExhausted({ channel: null, budgetUsed: 99, budgetLimit: 5 })).toBe(false)
    expect(isKfBudgetExhausted({ budgetUsed: 99 })).toBe(false)
    expect(isKfBudgetExhausted(null)).toBe(false)
  })
})

describe('KF-036 会话详情：剩余可发条数 + 48h 窗口倒计时（issue #9375）', () => {
  it('剩余可发 = 上限 − 已用；用尽/超额都按 0（不出现负数条数）', () => {
    expect(kfBudgetRemaining({ channel: 'wechat_kf', budgetUsed: 2, budgetLimit: 5 })).toBe(3)
    expect(kfBudgetRemaining({ channel: 'wechat_kf', budgetUsed: 5, budgetLimit: 5 })).toBe(0)
    expect(kfBudgetRemaining({ channel: 'wechat_kf', budgetUsed: 6, budgetLimit: 5 })).toBe(0)
    // 字段缺失与列表同口径兜底 0/5（不改服务端真值）
    expect(kfBudgetRemaining({ channel: 'wechat_kf' })).toBe(5)
    expect(kfBudgetRemaining(null)).toBe(5)
  })

  it('窗口倒计时：未来 2 小时 ⇒ 含「2 小时」；3 小时 12 分 ⇒ 逐字读数', () => {
    const now = Date.parse('2026-11-30T10:00:00Z')
    expect(kfWindowCountdown('2026-11-30T12:00:00Z', now)).toContain('2 小时')
    expect(kfWindowCountdown('2026-11-30T13:12:00Z', now)).toBe('窗口还剩 3 小时 12 分')
    expect(kfWindowCountdown('2026-11-30T10:05:00Z', now)).toBe('窗口还剩 5 分')
  })

  it('过期 ⇒「窗口已过期」；无数据/不可解析 ⇒「窗口未知」（不留空字符串）', () => {
    const now = Date.parse('2026-11-30T10:00:00Z')
    expect(kfWindowCountdown('2026-11-30T09:59:00Z', now)).toBe('窗口已过期')
    expect(kfWindowCountdown(null, now)).toBe('窗口未知')
    expect(kfWindowCountdown(undefined, now)).toBe('窗口未知')
    expect(kfWindowCountdown('', now)).toBe('窗口未知')
    expect(kfWindowCountdown('not-a-date', now)).toBe('窗口未知')
  })
})

describe('发送失败要带出企微错码（issue #9422）', () => {
  it('failed + 错码 ⇒ 状态文案里带上错码（屏上不只有「发送失败」）', () => {
    const label = kfSendStatusLabel('failed', 45015)
    expect(label).toContain('发送失败')
    expect(label).toContain('45015')
  })

  it('failed 但没有错码 ⇒ 仍然只显示「发送失败」，不编造原因', () => {
    expect(kfSendStatusLabel('failed', null)).toBe('发送失败')
    expect(kfSendFailReason(null)).toBeNull()
  })

  it('非 failed 状态不挂原因（已接收就是已接收）', () => {
    expect(kfSendStatusLabel('accepted', 45015)).toBe('已接收')
  })
})

describe('企微会话状态决定能否发送（issue #9457）', () => {
  it('未下发状态（非微信客服）⇒ 不拦', () => {
    expect(kfCanReply({})).toBe(true)
    expect(kfCanReply(null)).toBe(true)
    expect(kfBlockedReason({})).toBeNull()
  })

  it.each([0, 1])('state=%i ⇒ 可以发（企微只允许 0/1）', state => {
    expect(kfCanReply({ kfState: state })).toBe(true)
  })

  it('state=4（已结束）⇒ 不能发，且说明里点名「已结束」', () => {
    expect(kfCanReply({ kfState: 4 })).toBe(false)
    expect(kfBlockedReason({ kfState: 4 })).toContain('已结束')
  })

  it('state=2（待接入池）⇒ 不能发，且说明里点名「待接入池」与恢复动作', () => {
    expect(kfCanReply({ kfState: 2 })).toBe(false)
    const reason = kfBlockedReason({ kfState: 2 })
    expect(reason).toContain('排队等待人工接入')
    expect(reason).toContain('结束本段')
  })

  it('state=3（由企微侧人工接待）⇒ 不能发，且说明里点名「人工客服」', () => {
    expect(kfCanReply({ kfState: 3 })).toBe(false)
    expect(kfBlockedReason({ kfState: 3 })).toContain('人工客服')
  })
})
