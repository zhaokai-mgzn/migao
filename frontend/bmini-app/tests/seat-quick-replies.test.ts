// case_ids: BM-074
/**
 * 手机坐席快捷回复（issue #9760）
 *
 * 判据：条目与 PC `frontend/admin-web/src/config/kf-quick-replies.ts` **逐条同源**
 * （同序、同 group/title/content）；只改一端 ⇒ 红。
 */
import fs from 'fs'
import path from 'path'
import { KF_QUICK_REPLIES } from '../src/utils/kfQuickReplies'

const pcSrc = fs.readFileSync(
  path.resolve(__dirname, '../../admin-web/src/config/kf-quick-replies.ts'), 'utf-8')

function pcReplies() {
  const start = pcSrc.indexOf('export const KF_QUICK_REPLIES')
  const body = pcSrc.slice(start)
  const out: { group: string; title: string; content: string }[] = []
  for (const m of body.matchAll(/\{([^{}]*)\}/g)) {
    const b = m[1]
    const g = b.match(/group:\s*'([^']*)'/)
    const t = b.match(/title:\s*'([^']*)'/)
    const c = b.match(/content:\s*'([^']*)'/)
    if (g && t && c) out.push({ group: g[1], title: t[1], content: c[1] })
  }
  return out
}

describe('手机坐席快捷回复（#9760）', () => {
  it('与 PC 逐条同源（同序、同 group/title/content）', () => {
    const pc = pcReplies()
    expect(pc.length).toBeGreaterThan(0)
    expect(KF_QUICK_REPLIES.length).toBe(pc.length)
    expect(KF_QUICK_REPLIES).toEqual(pc)
  })

  it('不出现上门测量/量窗/到店测量等本店不提供的服务话术', () => {
    for (const r of KF_QUICK_REPLIES) {
      expect(`${r.group} ${r.title} ${r.content}`).not.toMatch(/上门测量|上门量窗|预约量窗|到店测量/)
    }
  })

  it('每条文案都能直接发出去（非空、无占位符）', () => {
    for (const r of KF_QUICK_REPLIES) {
      expect(r.title.trim()).toBeTruthy()
      expect(r.content.trim()).toBeTruthy()
      expect(r.content).not.toMatch(/\{[^}]*\}/)
    }
  })
})
