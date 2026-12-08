// case_ids: MC-015
import { describe, expect, it } from 'vitest'
import { capabilityDomains } from '@/components/corporate/capability-map'

/**
 * F5 对客说明（issue #9515 学习闭环 / #9682 C 端下单 / 产品化标准 §2.3）。
 *
 * 为什么要有这条判据：F5 的常见假绿是「官网写了但产品没做 / 产品做了但文档没提」。
 * 这两处文案最容易说过头 —— 学习闭环**不能**说自己改口径，C 端下单**不能**说无限额。
 * 因此把「边界」也钉进断言：审核后才生效、需企业开闸、未开闸转人工（#9786 起不设金额上限）。
 */
const items = capabilityDomains.flatMap((d) => d.items)
const byName = (name: string) => items.find((i) => i.name === name)?.detail ?? ''

describe('F5：学习闭环（挂在「知识库」条目）', () => {
  const detail = byName('知识库')

  it('① 写明纠正会被记为候选口径', () => {
    expect(detail).toMatch(/纠正/)
    expect(detail).toMatch(/候选口径/)
  })

  it('② 写明需审核后才生效（不许暗示 AI 自行改口径）', () => {
    expect(detail).toMatch(/审核通过后才生效/)
  })

  it('③ 写明不会自行改价格 / 权限 / 业务口径', () => {
    expect(detail).toMatch(/不会自行改价格/)
  })
})

describe('F5：C 端 AI 下单（挂在「销售订单」条目）', () => {
  const detail = byName('销售订单')

  it('① 写明需企业先开闸、默认关闭', () => {
    expect(detail).toMatch(/需企业先开闸/)
    expect(detail).toMatch(/默认关闭/)
  })

  it('② 写明未开闸不建单、开闸后不设金额上限（#9786）', () => {
    expect(detail).toMatch(/未开闸一律转人工/)
    expect(detail).toMatch(/不设金额上限/)
  })

  it('③ 写明超限或未开闸一律转人工、不建单', () => {
    expect(detail).toMatch(/转人工/)
    expect(detail).toMatch(/不建单/)
  })
})
