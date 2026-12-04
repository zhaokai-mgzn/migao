// case_ids: KF-054, KF-055
/**
 * 工作台分诊/身份的**产品口径**（issue #9567）。
 *
 * 这些函数决定「谁在等、该谁接、顾客是谁、等了多久」—— 判在这里，页面只负责画。
 * 每条都带反向对照（不能只测 happy path）。
 */
import { describe, expect, it } from 'vitest'
import {
  avatarText,
  customerLabel,
  defaultLane,
  externalRef,
  formatWait,
  laneCounts,
  laneOf,
  maskPhone,
  matchesQuery,
  ownerLabel,
  secondsSince,
  sortSessions,
  WAIT_WARN_SECONDS,
} from '@/lib/kf-workbench'

describe('laneOf / defaultLane：分诊规则', () => {
  it('waiting/active/ended/transferred 各归各段；未知状态不落段', () => {
    expect(laneOf('waiting')).toBe('waiting')
    expect(laneOf('active')).toBe('active')
    expect(laneOf('ended')).toBe('ended')
    expect(laneOf('transferred')).toBe('ended')
    expect(laneOf('paused')).toBeNull()
  })

  it('默认视图注意优先：有待接待就看待接待，没有才看接待中/AI，全空停待接待', () => {
    expect(defaultLane({ waiting: 2, active: 5, ai: 9 })).toBe('waiting')
    expect(defaultLane({ waiting: 0, active: 5, ai: 9 })).toBe('active')
    expect(defaultLane({ waiting: 0, active: 0, ai: 9 })).toBe('ai')
    expect(defaultLane({ waiting: 0, active: 0, ai: 0 })).toBe('waiting')
  })

  it('laneCounts 把 transferred 计入已结束', () => {
    expect(
      laneCounts([{ status: 'waiting' }, { status: 'active' }, { status: 'ended' }, { status: 'transferred' }]),
    ).toEqual({ waiting: 1, active: 1, ended: 2 })
  })
})

describe('顾客身份：可区分 + 不编造', () => {
  it('有真名用真名；没有真名用 external_userid 尾号；都没有才是「顾客」', () => {
    expect(customerLabel({ customerName: '李女士', externalUserid: 'wmABC12345f2a' })).toBe('李女士')
    expect(customerLabel({ customerName: null, externalUserid: 'wmABC12345f2a' })).toBe('微信顾客 · 5f2a')
    expect(customerLabel({ customerName: '  ', externalUserid: null })).toBe('顾客')
  })

  it('尾号只留 4 位（不把全串摆给坐席）；短 id 原样', () => {
    expect(externalRef('abcdefgh')).toBe('efgh')
    expect(externalRef('ab')).toBe('ab')
    expect(externalRef(null)).toBeNull()
  })

  it('头像文字：KF 用尾号前 2 位，真名用首字，都没有给「客」', () => {
    expect(avatarText({ externalUserid: 'wmABC12345f2a' })).toBe('5F')
    expect(avatarText({ customerName: '张先生' })).toBe('张')
    // 昵称回填后：昵称首字优先，不再拿尾号当头像（issue #9574）
    expect(avatarText({ customerName: '赵小佩', externalUserid: 'wmABC12345f2a' })).toBe('赵')
    expect(avatarText({})).toBe('客')
  })

  it('未分配就说「未分配」，不画空', () => {
    expect(ownerLabel('张敏')).toBe('张敏')
    expect(ownerLabel(null)).toBe('未分配')
    expect(ownerLabel('  ')).toBe('未分配')
  })

  it('手机号脱敏：11 位留 3+4，其它只留尾 4', () => {
    expect(maskPhone('13800138000')).toBe('138****8000')
    expect(maskPhone('123456')).toBe('****3456')
    expect(maskPhone('1234')).toBe('1234')
    expect(maskPhone(null)).toBeNull()
  })
})

describe('等待计时与排序', () => {
  it('格式：秒 / 分秒 / 时分 / 天时', () => {
    expect(formatWait(0)).toBe('0 秒')
    expect(formatWait(59)).toBe('59 秒')
    expect(formatWait(192)).toBe('3 分 12 秒')
    expect(formatWait(3720)).toBe('1 小时 2 分')
    expect(formatWait(90000)).toBe('1 天 1 小时')
  })

  it('secondsSince 解析失败/未来时间按 0，不抛错', () => {
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(secondsSince('2026-12-04T09:58:00Z', now)).toBe(120)
    expect(secondsSince('not-a-date', now)).toBe(0)
    expect(secondsSince('2026-12-04T11:00:00Z', now)).toBe(0)
    expect(secondsSince(null, now)).toBe(0)
  })

  it('待接待按等待最久优先；接待中按最近开始优先', () => {
    const sorted = sortSessions([
      { status: 'waiting', createdAt: '2026-12-04T10:02:00Z' },
      { status: 'waiting', createdAt: '2026-12-04T09:00:00Z' },
      { status: 'active', createdAt: '2026-12-04T08:00:00Z', startedAt: '2026-12-04T09:00:00Z' },
      { status: 'active', createdAt: '2026-12-04T07:00:00Z', startedAt: '2026-12-04T10:00:00Z' },
    ] as never)
    expect(sorted.map(s => s.status)).toEqual(['waiting', 'waiting', 'active', 'active'])
    expect(sorted[0].createdAt).toBe('2026-12-04T09:00:00Z')
    expect(sorted[2].startedAt).toBe('2026-12-04T10:00:00Z')
  })

  it('5 分钟是待接待标红阈值（不是 5 秒）', () => {
    expect(WAIT_WARN_SECONDS).toBe(300)
  })
})

describe('搜索', () => {
  const session = {
    customerName: '李女士',
    externalUserid: 'wmABC12345f2a',
    reason: '窗帘色差',
    employeeName: '张敏',
  }

  it('空查询全通过；命中名字/尾号/诉求/接待人都算', () => {
    expect(matchesQuery(session, '')).toBe(true)
    expect(matchesQuery(session, '李女')).toBe(true)
    expect(matchesQuery(session, '5f2a')).toBe(true)
    expect(matchesQuery(session, '色差')).toBe(true)
    expect(matchesQuery(session, '张敏')).toBe(true)
    expect(matchesQuery(session, '报价')).toBe(false)
  })
})