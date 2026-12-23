// case_ids: OR-001
//
// AI 下单漏斗 + 开闸进度（issue #9697，父单 #9682）的纯函数判据：
// ① 比率/计数读不到（null）一律画 `—`，**不画 0**（0 会被读成「AI 一单没成」）；
// ② 开闸进度按默认门槛换算，封顶 1；任一条读不到 ⇒ 未达标（不猜）；
// ③ 三条全满足才 ready；空数据不许 ready。
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FUNNEL_THRESHOLDS,
  FUNNEL_EMPTY,
  FUNNEL_GATE_THRESHOLDS,
  formatFunnelCount,
  formatFunnelRate,
  funnelGates,
  funnelReady,
  gateProgress,
  resolveThresholds,
  sessionEventLabel,
  sessionStageLabel,
  shortSessionId,
  type OrderFunnel,
} from '@/lib/order-funnel'

function funnel(overrides: Partial<OrderFunnel> = {}): OrderFunnel {
  return {
    days: 7,
    sessions: 120,
    aiOrders: 30,
    aiPaidOrders: 15,
    humanSessions: 8,
    unattributedOrders: 40,
    aiOrderRate: 0.25,
    aiPaidRate: 0.5,
    ...overrides,
  }
}

describe('formatFunnelRate / formatFunnelCount', () => {
  it('比率：四舍五入到 1 位小数；真 0 显示 0.0%', () => {
    expect(formatFunnelRate(0.2)).toBe('20.0%')
    expect(formatFunnelRate(0.255)).toBe('25.5%')
    expect(formatFunnelRate(0)).toBe('0.0%')
  })

  it('比率/计数读不到 ⇒ —（不是 0）', () => {
    expect(formatFunnelRate(null)).toBe(FUNNEL_EMPTY)
    expect(formatFunnelRate(undefined)).toBe(FUNNEL_EMPTY)
    expect(formatFunnelRate(Number.NaN)).toBe(FUNNEL_EMPTY)
    expect(formatFunnelCount(null)).toBe(FUNNEL_EMPTY)
    expect(formatFunnelCount(undefined)).toBe(FUNNEL_EMPTY)
  })

  it('计数：真 0 原样显示 0', () => {
    expect(formatFunnelCount(0)).toBe('0')
    expect(formatFunnelCount(120)).toBe('120')
  })
})

describe('gateProgress', () => {
  it('当前值/门槛；封顶 1；读不到或门槛非法 ⇒ null', () => {
    expect(gateProgress(50, 100)).toBe(0.5)
    expect(gateProgress(150, 100)).toBe(1)
    expect(gateProgress(0, 100)).toBe(0)
    expect(gateProgress(null, 100)).toBeNull()
    expect(gateProgress(50, 0)).toBeNull()
  })
})

describe('funnelGates / funnelReady', () => {
  it('三条全满足 ⇒ ready，进度封顶 1', () => {
    const gates = funnelGates(funnel({ sessions: 120, aiOrderRate: 0.25, aiPaidRate: 0.5 }))
    expect(gates.map((g) => g.key)).toEqual(['sessions', 'aiOrderRate', 'aiPaidRate'])
    expect(gates.every((g) => g.met)).toBe(true)
    expect(gates.map((g) => g.progress)).toEqual([1, 1, 1])
    expect(funnelReady(funnel())).toBe(true)
  })

  it('样本不足 / 比率为 null ⇒ 未达标（不把「读不到」当满足）', () => {
    const gates = funnelGates(
      funnel({ sessions: 50, aiOrderRate: null, aiPaidRate: null, aiOrders: 0, aiPaidOrders: 0 }),
    )
    expect(gates.find((g) => g.key === 'sessions')?.progress).toBe(0.5)
    expect(gates.find((g) => g.key === 'sessions')?.met).toBe(false)
    expect(gates.find((g) => g.key === 'aiOrderRate')?.met).toBe(false)
    expect(gates.find((g) => g.key === 'aiOrderRate')?.progress).toBeNull()
    expect(gates.find((g) => g.key === 'aiPaidRate')?.met).toBe(false)
    expect(funnelReady(funnel({ sessions: 50, aiOrderRate: null, aiPaidRate: null }))).toBe(false)
  })

  it('空数据 ⇒ 三条全未达标，ready=false', () => {
    expect(funnelReady(null)).toBe(false)
    expect(funnelGates(null).every((g) => !g.met)).toBe(true)
  })

  it('默认门槛与产品口径一致（以后改门槛必须同改此断言）', () => {
    expect(FUNNEL_GATE_THRESHOLDS).toEqual({ sessions: 100, aiOrderRate: 0.2, aiPaidRate: 0.4 })
  })
})

describe('resolveThresholds（服务端下发优先，issue #9700）', () => {
  it('无 thresholds ⇒ 默认（enabled=false）', () => {
    expect(resolveThresholds(null)).toEqual({
      sessions: 100,
      aiOrderRate: 0.2,
      aiPaidRate: 0.4,
      enabled: false,
    })
    expect(DEFAULT_FUNNEL_THRESHOLDS).toEqual(resolveThresholds(null))
  })

  it('有 thresholds ⇒ 进度条按服务端值（不写死前端默认）', () => {
    const custom = { sessions: 150, aiOrderRate: 0.3, aiPaidRate: 0.5, enabled: true }
    const gates = funnelGates(funnel({ thresholds: custom }))
    expect(gates.find((g) => g.key === 'sessions')?.target).toBe(150)
    expect(gates.find((g) => g.key === 'aiOrderRate')?.target).toBe(0.3)
    expect(gates.find((g) => g.key === 'aiPaidRate')?.target).toBe(0.5)
    expect(
      funnelReady(funnel({ sessions: 150, aiOrderRate: 0.3, aiPaidRate: 0.5, thresholds: custom })),
    ).toBe(true)
  })

  it('显式 thresholds 参数优先于 funnel.thresholds（保存后即时重算用）', () => {
    const explicit = { sessions: 200, aiOrderRate: 0.5, aiPaidRate: 0.6, enabled: false }
    expect(funnelGates(funnel(), explicit).find((g) => g.key === 'sessions')?.target).toBe(200)
  })
})

describe('会话阶段展示口径（issue #9712 / V230）', () => {
  it('阶段 ⇒ 中文；未登记取值 ⇒ 「其他」，不把机器值摆到界面上', () => {
    expect(sessionStageLabel('paid')).toBe('已支付')
    expect(sessionStageLabel('cancelled')).toBe('已取消')
    expect(sessionStageLabel('created')).toBe('已建单')
    expect(sessionStageLabel('human')).toBe('转人工')
    expect(sessionStageLabel('ai_replied')).toBe('AI 已回复')
    expect(sessionStageLabel('arrived')).toBe('已进线')
    expect(sessionStageLabel('some_new_stage')).toBe('其他')
    expect(sessionStageLabel(null)).toBe(FUNNEL_EMPTY)
  })

  it('最新事件 ⇒ 中文；无事件画 —', () => {
    expect(sessionEventLabel('created')).toBe('建单')
    expect(sessionEventLabel('cancelled')).toBe('取消')
    expect(sessionEventLabel(null)).toBe(FUNNEL_EMPTY)
    expect(sessionEventLabel('unknown')).toBe('其他')
  })

  it('会话 id 只露末 6 位；短 id 原样；空 ⇒ —', () => {
    expect(shortSessionId('kf-session-abcdef123456')).toBe('…123456')
    expect(shortSessionId('abc')).toBe('abc')
    expect(shortSessionId(null)).toBe(FUNNEL_EMPTY)
  })
})
