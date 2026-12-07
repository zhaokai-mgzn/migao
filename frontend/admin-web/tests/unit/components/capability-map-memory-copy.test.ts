// case_ids: MC-015
import { describe, expect, it } from 'vitest'
import { capabilityDomains, standaloneEntries } from '@/components/corporate/capability-map'

/**
 * F5 对客说明（issue #9725 / 产品化标准 §2.3）：能力地图里的「AI 记忆」必须与真实形态对上号。
 *
 * 为什么不新开一个能力条目：`tests/unit/lib/corporate-capability-map.test.ts` 的硬约束是
 * 「官网能力条目 ≡ 后台菜单条目」（一一对应、台账清零）。AI 记忆不是独立菜单项，
 * 而是「企业基础设置」页里的一个面 ⇒ 文案挂在**该菜单项**的 detail 上，既不编造菜单，也不破同源判据。
 *
 * 钉住四件事：① 能力地图可见；② 默认值写明（默认开启）；③ 企业可整体关闭；④ 管理员可看可删且删除留痕、不跨租户。
 */
const settingsItem = [...standaloneEntries, ...capabilityDomains.flatMap((d) => d.items)]
  .find((item) => item.name === '企业基础设置')

const detail = settingsItem?.detail ?? ''

describe('F5：AI 记忆的对客说明挂在「企业基础设置」条目（issue #9725）', () => {
  it('① 能力地图里提到 AI 记忆', () => {
    expect(detail).toContain('AI 记忆')
  })

  it('② 写明默认值与可整体关闭', () => {
    expect(detail).toMatch(/默认开启/)
    expect(detail).toMatch(/整体关闭/)
  })

  it('③ 写明管理员可查看并删除，且删除留痕', () => {
    expect(detail).toMatch(/查看/)
    expect(detail).toMatch(/删除/)
    expect(detail).toMatch(/留痕/)
  })

  it('④ 写明只在本企业内使用（不跨租户）', () => {
    expect(detail).toMatch(/不跨租户/)
  })
})
