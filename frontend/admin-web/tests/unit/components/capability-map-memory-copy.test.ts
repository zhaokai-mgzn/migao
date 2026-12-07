// case_ids: MC-015
import { describe, expect, it } from 'vitest'
import { capabilityDomains } from '@/components/corporate/capability-map'

/**
 * F5 对客说明（issue #9725 / 产品化标准 §2.3）：能力地图里的「AI 记忆」必须与真实形态对上号。
 *
 * 为什么要有这条判据：F5 的常见假绿是「官网写了但产品没做 / 产品做了但文档没提」——
 * 文案会随实现漂移，而没有任何东西会因此变红。这里钉住四件事：
 * ① 记忆能力在能力地图可见；② 默认值写明（默认开启）；③ 企业可关；④ 管理员可看可删且删除留痕。
 */
const customerService = capabilityDomains.find((d) => d.key === 'customer-service')

function memoryItem() {
  return customerService?.items.find((i) => i.name === 'AI 记忆')
}

describe('F5：AI 记忆的对客说明（issue #9725）', () => {
  it('① 能力地图「客户服务」里有 AI 记忆', () => {
    expect(memoryItem()).toBeDefined()
  })

  it('② 写明默认值与企业可关', () => {
    const detail = memoryItem()?.detail ?? ''
    expect(detail).toMatch(/默认开启/)
    expect(detail).toMatch(/关闭/)
  })

  it('③ 写明管理员可查看并删除，且删除留痕', () => {
    const detail = memoryItem()?.detail ?? ''
    expect(detail).toMatch(/查看/)
    expect(detail).toMatch(/删除/)
    expect(detail).toMatch(/操作日志/)
  })

  it('④ 写明只在本企业内使用（不跨租户）', () => {
    expect(memoryItem()?.detail ?? '').toMatch(/不跨租户/)
  })
})
