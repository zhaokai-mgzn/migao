// case_ids: MC-015
import { describe, expect, it } from 'vitest'
import { capabilityDomains, standaloneEntries } from '@/components/corporate/capability-map'

/**
 * AI 记忆不是客户侧功能入口（issue #11079）。
 *
 * 用户裁定：长期记忆默认就生效，不要让客户去操作/查看（客户侧 /settings/memories 管理页与
 * 「生产设置 → AI 记忆」入口已撤）。能力地图（官网对客文案）不得再宣传一个不存在的管理入口，
 * 也不得再承诺「可整体关闭 / 管理员按顾客查看删除」这类客户侧操作面。
 */
const settingsItem = [...standaloneEntries, ...capabilityDomains.flatMap((d) => d.items)]
  .find((item) => item.name === '生产设置')

const detail = settingsItem?.detail ?? ''

describe('AI 记忆不再作为客户侧功能入口宣传（issue #11079）', () => {
  it('① 能力地图里不再出现「AI 记忆」管理入口', () => {
    expect(detail).not.toContain('AI 记忆')
  })

  it('② 不再承诺客户侧可整体关闭 / 按顾客查看删除', () => {
    expect(detail).not.toMatch(/整体关闭/)
    expect(detail).not.toMatch(/按顾客查看/)
  })

  it('③ 「生产设置」条目本身仍在（只撤记忆面，不撤页面）', () => {
    expect(settingsItem).toBeDefined()
    expect(detail).toMatch(/生产配置/)
  })
})
