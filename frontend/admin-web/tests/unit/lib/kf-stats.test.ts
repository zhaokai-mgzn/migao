// case_ids: KF-039
/**
 * 微信客服指标展示纯函数（issue #9376）。
 *
 * 判**规则本身**（工作台页面渲染由 `tests/unit/pages/human-sessions-kf-stats.test.tsx` 判）：
 * 1. `null`（加载中 / 失败 / 无样本）一律 `—`，**不得**画成 0；
 * 2. 秒数到「分 秒」的换算是逐字锁死的（36 秒 / 1 分 35 秒）；
 * 3. 转人工率无会话 ⇒ null（不是 0）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const get = vi.fn()
vi.mock('@/lib/request', () => ({ default: { get: (...a: unknown[]) => get(...a) } }))

import {
  KF_STATS_EMPTY,
  formatCount,
  formatRate,
  formatSeconds,
  handoffRate,
  kfStatsApi,
} from '@/lib/kf-stats'

describe('KF-039 微信客服指标展示', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    get.mockResolvedValue({ data: { success: true, data: {} } })
  })

  it('比率格式化：null / NaN ⇒「—」；0 是真读数 ⇒「0.0%」；70% / 100%', () => {
    expect(formatRate(null)).toBe('—')
    expect(formatRate(undefined)).toBe('—')
    expect(formatRate(Number.NaN)).toBe('—')
    expect(formatRate(0)).toBe('0.0%')
    expect(formatRate(0.7)).toBe('70.0%')
    expect(formatRate(2 / 3)).toBe('66.7%')
    expect(formatRate(1)).toBe('100.0%')
    expect(KF_STATS_EMPTY).toBe('—')
  })

  it('秒数格式化：36 秒 / 59 秒 / 60 秒 ⇒ 1 分 0 秒 / 95 秒 ⇒ 1 分 35 秒 / 3600 秒；null ⇒「—」', () => {
    expect(formatSeconds(36)).toBe('36 秒')
    expect(formatSeconds(59)).toBe('59 秒')
    expect(formatSeconds(60)).toBe('1 分 0 秒')
    expect(formatSeconds(95)).toBe('1 分 35 秒')
    expect(formatSeconds(3600)).toBe('60 分 0 秒')
    expect(formatSeconds(36.4)).toBe('36 秒')
    expect(formatSeconds(null)).toBe('—')
    expect(formatSeconds(undefined)).toBe('—')
  })

  it('计数格式化：0 是真读数 ⇒「0」；null / NaN ⇒「—」（装载中不得显示 0）', () => {
    expect(formatCount(0)).toBe('0')
    expect(formatCount(10)).toBe('10')
    expect(formatCount(null)).toBe('—')
    expect(formatCount(undefined)).toBe('—')
    expect(formatCount(Number.NaN)).toBe('—')
  })

  it('转人工率 = 人工介入数 / 会话数；无会话（含 0）⇒ null ⇒ 画成「—」', () => {
    expect(
      handoffRate({
        days: 7,
        sessions: 10,
        humanSessions: 3,
        aiResolvedRate: 0.7,
        avgFirstResponseSeconds: 36,
        avgTurns: 2.5,
        sendFailures: 0,
        handoffReasons: [],
      }),
    ).toBe(0.3)
    expect(formatRate(handoffRate({ days: 7, sessions: 10, humanSessions: 3 } as never))).toBe('30.0%')
    expect(handoffRate({ days: 7, sessions: 0, humanSessions: 0 } as never)).toBeNull()
    expect(formatRate(handoffRate({ days: 7, sessions: 0, humanSessions: 0 } as never))).toBe('—')
    expect(handoffRate(null)).toBeNull()
    expect(formatRate(handoffRate(null))).toBe('—')
  })

  it('请求契约：GET /api/admin/kf/stats（不带 days 时不下发空参数）', async () => {
    await kfStatsApi.getStats()
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0]?.[0]).toBe('/api/admin/kf/stats')
    expect(get.mock.calls[0]?.[1]).toBeUndefined()

    await kfStatsApi.getStats(30)
    expect(get.mock.calls[1]?.[0]).toBe('/api/admin/kf/stats')
    expect(JSON.stringify(get.mock.calls[1]?.[1])).toBe('{"params":{"days":30}}')
    // 租户不在查询参数里（服务端从登录上下文取）—— 前端不得拼 tenantId
    expect(JSON.stringify(get.mock.calls[1]?.[1])).not.toContain('tenant')
  })
})