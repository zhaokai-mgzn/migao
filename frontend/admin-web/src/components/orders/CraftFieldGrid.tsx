'use client'

/**
 * 工艺规格的**多列键值网格** —— 订单详情「商品明细」与「作业单」两个区块共用同一份渲染
 * （issue #10511：商品明细要与作业单区块保持一致）。
 *
 * 为什么抽出来：两处各写一份 ⇒ 一处改成多列、另一处仍是竖排，用户看到的「同一件事实」
 * 在两个区块里长得不一样。版式单一真值放在这里，两个调用点只负责传 rows / testId。
 *
 * 缺值行由 `craftRowsWithoutDoorWidth` 预先丢弃 ⇒ 空数组不渲染（不印空标题）。
 */

import { cn } from '@/lib/utils'
import type { CraftSpecRow } from '@/lib/craft-display'

/** 长字段在网格里跨满行（算料公式 / 特殊选项会写满整行，挤在半列里会断成多行） */
const FULL_WIDTH_SPEC_LABELS = new Set(['算料公式', '特殊选项'])

interface CraftFieldGridProps {
  rows: CraftSpecRow[]
  /** 区块判据锚（订单详情 = `order-craft-spec`，作业单 = `po-item-craft-spec`） */
  testId?: string
}

export default function CraftFieldGrid({ rows, testId }: CraftFieldGridProps) {
  if (rows.length === 0) return null
  return (
    <div className="mt-2" data-testid={testId}>
      <div className="text-xs font-medium text-neutral-600">工艺规格</div>
      <dl className="mt-1 grid gap-x-4 gap-y-1 [grid-template-columns:repeat(auto-fill,minmax(min(180px,100%),1fr))]">
        {rows.map((row) => (
          <div
            key={row.label}
            className={cn(
              'flex flex-wrap gap-x-2 text-xs',
              FULL_WIDTH_SPEC_LABELS.has(row.label) && 'col-span-full',
            )}
          >
            <dt className="shrink-0 text-neutral-600">{row.label}</dt>
            <dd className="min-w-0 break-words text-neutral-700">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
