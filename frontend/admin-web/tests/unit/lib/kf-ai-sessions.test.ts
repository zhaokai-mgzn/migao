// case_ids: KF-016, KF-054
import { describe, expect, it } from 'vitest'
import { KF_AI_BADGE, KF_POOL_BADGE, KF_WECOM_HUMAN_BADGE, toAiRows } from '@/lib/kf-ai-sessions'

/**
 * 在线接待工作台里的「AI 接待中」列表行（issue #9414）。
 *
 * <p>用户口径原话：「AI 正在处理中的对话也要在这个页面展示，但是需要做**明显区分**」——
 * 所以判据钉的是「行上带着能一眼认出的标记」（`kind` + `badge` + 副行说明），不是只钉「有数据」。</p>
 */
describe('toAiRows（AI 接待中的会话 → 工作台列表行）', () => {
  it('每行都带 AI 标记：kind=ai + 徽标文案 + 说明', () => {
    const rows = toAiRows([
      {
        sessionId: 's-1',
        openKfid: 'wk',
        externalUserid: 'wmABC123456789',
        state: 1,
        lastMsgAt: '2026-11-30T09:22:00Z',
      },
    ])

    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('ai')
    expect(rows[0].badge).toBe(KF_AI_BADGE)
    expect(rows[0].hint).toContain('AI 正在接待')
    // 昵称不在 KF 侧存 ⇒ 用 external_userid 尾号，别让十几行都叫「顾客」
    expect(rows[0].title).toBe('微信顾客 · 6789')
  })

  it('按最后消息时间倒序；没有时间的排最后', () => {
    const rows = toAiRows([
      { sessionId: 'old', openKfid: 'wk', externalUserid: 'wm0001', state: 1, lastMsgAt: '2026-11-30T08:00:00Z' },
      { sessionId: 'none', openKfid: 'wk', externalUserid: 'wm0002', state: 1, lastMsgAt: null },
      { sessionId: 'new', openKfid: 'wk', externalUserid: 'wm0003', state: 1, lastMsgAt: '2026-11-30T09:00:00Z' },
    ])

    expect(rows.map((r) => r.id)).toEqual(['new', 'old', 'none'])
  })

  it('state 2/3 不冒充「AI 接待中」：分档文案说清本平台发不出消息（issue #9541）', () => {
    const rows = toAiRows([
      { sessionId: 'pool', openKfid: 'wk', externalUserid: 'wmP00001111', state: 2, lastMsgAt: null },
      { sessionId: 'wecom', openKfid: 'wk', externalUserid: 'wmW00002222', state: 3, lastMsgAt: null },
    ])

    expect(rows[0].badge).toBe(KF_POOL_BADGE)
    expect(rows[0].hint).toContain('发不出消息')
    expect(rows[0].hint).toContain('结束本段')
    expect(rows[1].badge).toBe(KF_WECOM_HUMAN_BADGE)
    expect(rows[1].hint).toContain('发不出消息')
  })

  it('有企微昵称时用昵称，没有才回落尾号（issue #9574）', () => {
    const rows = toAiRows([
      {
        sessionId: 's1',
        openKfid: 'kf',
        externalUserid: 'wmABC12345',
        externalName: '张女士',
        state: 1,
        lastMsgAt: null,
      },
      {
        sessionId: 's2',
        openKfid: 'kf',
        externalUserid: 'wmXYZ67890',
        state: 1,
        lastMsgAt: null,
      },
    ])
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
    expect(byId.s1.title).toBe('张女士')
    expect(byId.s2.title).toBe('微信顾客 · 7890')
  })

  it('external_userid 缺失也不炸（显示占位而不是 undefined）', () => {
    const rows = toAiRows([
      { sessionId: 's-2', openKfid: 'wk', externalUserid: '', state: null, lastMsgAt: null },
    ])
    expect(rows[0].title).toBe('顾客')
  })
})
