// case_ids: KF-063
/**
 * 「待接待」未读角标的内存态 + localStorage 已见集合（issue #9793）。
 *
 * 这份真值同时供侧边栏（全局提醒）与在线接待页（查看即清零）使用 ⇒ 这里单独钉口径：
 *   · 未读数 = **未查看过的 waiting id 数**（不是裸条数）；
 *   · 看过之后消失、重复标记幂等；
 *   · 新 id 才重新点亮（老会话不重复计数）；
 *   · 已见集只留最近 500 条；localStorage 损坏时按「没看过」处理（宁可多亮，不可漏提醒）。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  KF_WAITING_SEEN_LIMIT,
  KF_WAITING_SEEN_STORAGE_KEY,
  currentWaitingUnread,
  markWaitingSeen,
  publishWaiting,
  subscribeWaitingBadge,
} from '@/lib/kf-waiting-badge'

const seenInStorage = (): string[] => JSON.parse(window.localStorage.getItem(KF_WAITING_SEEN_STORAGE_KEY) ?? '[]')

beforeEach(() => {
  window.localStorage.clear()
  publishWaiting([])
})

describe('待接待未读角标（issue #9793）', () => {
  it('未读数 = 未查看的 waiting id 数；已查看的不再计数', () => {
    publishWaiting(['w-1', 'w-2', 'w-3'])
    expect(currentWaitingUnread()).toBe(3)

    markWaitingSeen(['w-1'])
    expect(currentWaitingUnread()).toBe(2)

    // 再发布一次全量 waiting（轮询的常态）：看过的 w-1 不应被重新点亮
    publishWaiting(['w-1', 'w-2', 'w-3'])
    expect(currentWaitingUnread()).toBe(2)
  })

  it('全部看过 ⇒ 归零；重复标记幂等（已见集合不重复、不无限增长）', () => {
    publishWaiting(['w-1', 'w-2'])
    markWaitingSeen(['w-1', 'w-2'])
    expect(currentWaitingUnread()).toBe(0)

    markWaitingSeen(['w-1', 'w-2'])
    markWaitingSeen([])
    expect(seenInStorage()).toEqual(['w-1', 'w-2'])
    expect(currentWaitingUnread()).toBe(0)
  })

  it('只有新来的 id 重新点亮（老会话不重复计数）', () => {
    publishWaiting(['w-1', 'w-2'])
    markWaitingSeen(['w-1', 'w-2'])
    expect(currentWaitingUnread()).toBe(0)

    publishWaiting(['w-1', 'w-2', 'w-3'])
    expect(currentWaitingUnread()).toBe(1)

    markWaitingSeen(['w-3'])
    expect(currentWaitingUnread()).toBe(0)
  })

  it('已见集合上限 500 条：只留最近看过的（超出丢最旧的）', () => {
    const ids = Array.from({ length: KF_WAITING_SEEN_LIMIT + 100 }, (_, i) => `w-${i}`)
    publishWaiting(ids)
    markWaitingSeen(ids)
    const stored = seenInStorage()
    expect(stored).toHaveLength(KF_WAITING_SEEN_LIMIT)
    expect(stored[0]).toBe(`w-${100}`)
    expect(stored[stored.length - 1]).toBe(`w-${KF_WAITING_SEEN_LIMIT + 99}`)
  })

  it('localStorage 内容损坏 ⇒ 当作「一条都没看过」（宁可多亮，不可漏提醒）', () => {
    window.localStorage.setItem(KF_WAITING_SEEN_STORAGE_KEY, '{not-json')
    publishWaiting(['w-1', 'w-2'])
    expect(currentWaitingUnread()).toBe(2)
  })

  it('订阅：立即回调当前值，变更即回调；退订后不再回调', () => {
    const counts: number[] = []
    const unsubscribe = subscribeWaitingBadge((unread) => counts.push(unread))
    expect(counts).toEqual([0])

    publishWaiting(['w-1'])
    expect(counts).toEqual([0, 1])

    markWaitingSeen(['w-1'])
    expect(counts).toEqual([0, 1, 0])

    unsubscribe()
    publishWaiting(['w-2'])
    expect(counts).toEqual([0, 1, 0])
    expect(currentWaitingUnread()).toBe(1)
  })
})
