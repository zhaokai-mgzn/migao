// case_ids: UI-250
import { describe, expect, it } from 'vitest'
import { processingCraftCell, processingWashLines } from '@/lib/processing-craft-cell'
import type { OrderItem, ProcessingOrderItem } from '@/types'

function buildItem(processingInfo: Record<string, unknown>): OrderItem {
  return {
    id: 'item-1',
    quantity: 6.3,
    processingInfo,
  } as unknown as OrderItem
}

describe('单据「工艺加工」格共用取值口（issue #11003）', () => {
  it('制作工艺以 · 连接 → 加工项以 、连接；工艺值已在加工项里则不重复；韩褶公式展示（N折）', () => {
    const item = buildItem({
      craft: '韩褶',
      cuttingMode: '定高买宽',
      openCount: 2,
      style: '单色',
      formula: 'pleat',
      pleatCount: 24,
      processingItems: [
        { name: '定型', quantity: 6.3 },
        { name: '韩褶', quantity: 6.3 },
      ],
    })
    expect(processingCraftCell(item)).toBe(
      '定高买宽 · 双开 · 单色 · 韩褶公式（24折）\n定型、韩褶'
    )
  })

  it('缺折数不编数；加工项缺值 ⇒ 不印加工项行', () => {
    const item = buildItem({ craft: '韩褶', formula: 'pleat' })
    expect(processingCraftCell(item)).toBe('韩褶 · 韩褶公式')
  })

  it('快照行有值优先（#10183 快照同源），缺键回落订单行', () => {
    const item = buildItem({ craft: '韩褶', cuttingMode: '定高买宽' })
    const snapshot = {
      itemId: 'item-1',
      craft: '定型',
      processingItems: [{ name: '超高', quantity: 1 }],
    } as unknown as ProcessingOrderItem
    expect(processingCraftCell(item, snapshot)).toBe('定型 · 定高买宽\n超高')
    expect(processingWashLines(item, snapshot)).toBe('加工方式：定型 · 超高')
  })

  it('水洗唛补充行同源：加工方式 / 接高布带 / 选项额外用料以 · 连接；不含布料批次', () => {
    const item = buildItem({
      craft: '韩褶',
      cuttingMode: '定高买宽',
      openCount: 2,
      isShaped: true,
      processingItems: [{ name: '定型', quantity: 1 }],
      joinBand: { extraMeters: 0.75 },
      autoRules: [{ style: '绑带', extraMeters: 0.4 }],
    })
    const snapshot = { itemId: 'item-1', batchNo: 'PC-20261023-0001' } as unknown as ProcessingOrderItem
    expect(processingWashLines(item, snapshot)).toBe(
      '加工方式：韩褶 · 双开 · 定型 · 接高布带: 0.75米 · 绑带: 0.4米'
    )
    // issue #11012：布料批次不进共用补充行（加工单有独立批号列；报价单侧自己拼）
    expect(processingWashLines(item, snapshot)).not.toContain('布料批次')
  })
})
