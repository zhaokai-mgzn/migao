/**
 * 「撤销本次识别」的**行状态回滚**（issue #9678）—— 纯函数，不碰 React、不发请求。
 *
 * ## 为什么单拎出来
 * 撤销的难点不在「清空」，而在**不覆盖商家识别后的手改**：
 * - 尺寸：识别只在两格都空时填（`sizeTargetLineIndex`）⇒ 撤销时**仍等于识别值**才清回 `null`；
 * - 工艺要求：识别会盖过默认（开数 / 款式 / 加工项勾选 + 取消推荐默认）⇒ 撤销要看该行是否
 *   **原样未动**（勾选集签名与留痕文本都与识别写入时相等）才恢复快照，否则一格都不碰。
 *
 * 把它做成纯函数，判据才能脱离 5,000 行的建单页逐条断言（与 `craft-calc-request.ts` 同一条理由）。
 *
 * 🔴 **不落库**：本模块只产出新的行对象，「提交」永远是人的动作。
 */
import type { OrderLineItem } from './order-create/types'

/** 识别前该行的工艺面快照（撤销时恢复它） */
export interface LineCraftSnapshot {
  craft: OrderLineItem['craft']
  selectedProcessing: OrderLineItem['selectedProcessing']
  recognizedCraftText?: string
  openCountTouched: boolean
  craftItemTouched: boolean
  shapedItemTouched: boolean
}

/** 一次识别对**某一行**写了什么 + 写之前的原值 */
export interface LineUndoSnapshot {
  lineId: string
  /** 识别写入的宽（`undefined` = 没写） */
  width?: number
  /** 识别写入的高 */
  height?: number
  beforeWidth: number | null
  beforeHeight: number | null
  beforeRecognizedSizeKeys?: string[]
  /** 识别覆盖的工艺要求（含写前的快照与原样校验签名） */
  craft?: {
    before: LineCraftSnapshot
    /** 识别写入后的勾选集签名（`selectedSignatureOf`） */
    afterSignature: string
    /** 识别写入后的留痕文本 */
    afterText?: string
  }
}

/**
 * 勾选集的**稳定签名**（按 id 排序，`id:1:qty` 逐项拼接）——
 * 用来判断「商家识别后有没有动过勾选」：动过 ⇒ 撤销不碰工艺面。
 */
export function selectedSignatureOf(
  selected: OrderLineItem['selectedProcessing'] | undefined,
): string {
  if (!selected) return ''
  return Object.keys(selected)
    .sort()
    .map((id) => `${id}:${selected[id].selected ? 1 : 0}:${selected[id].qty}`)
    .join('|')
}

/**
 * 按快照回滚一行 —— **只回滚仍等于识别写入值的部分**。
 *
 * 三条（每条都能单独变红，判据 = `tests/unit/lib/recognize-undo.test.ts`）：
 * 1. 宽 / 高：当前值 ≠ 识别写入值（商家手改过）⇒ 不动它；
 * 2. 工艺面：勾选集签名或留痕文本与识别写入时不等 ⇒ 整块不动（商家动过任何一项）；
 * 3. 两格都没回滚 ⇒ 连 `recognizedSizeKeys` 也不改（不留一个「尺寸是识别的」假徽标）。
 */
export function applyLineUndo(line: OrderLineItem, snapshot: LineUndoSnapshot): OrderLineItem {
  const next: OrderLineItem = { ...line }
  let sizeRestored = false

  if (snapshot.width !== undefined && line.width === snapshot.width) {
    next.width = snapshot.beforeWidth
    sizeRestored = true
  }
  if (snapshot.height !== undefined && line.height === snapshot.height) {
    next.height = snapshot.beforeHeight
    sizeRestored = true
  }
  if (sizeRestored) next.recognizedSizeKeys = snapshot.beforeRecognizedSizeKeys

  if (snapshot.craft) {
    const untouched =
      selectedSignatureOf(line.selectedProcessing) === snapshot.craft.afterSignature &&
      (line.recognizedCraftText || undefined) === snapshot.craft.afterText
    if (untouched) {
      const before = snapshot.craft.before
      next.craft = before.craft
      next.selectedProcessing = before.selectedProcessing
      next.recognizedCraftText = before.recognizedCraftText
      next.openCountTouched = before.openCountTouched
      next.craftItemTouched = before.craftItemTouched
      next.shapedItemTouched = before.shapedItemTouched
    }
  }

  return next
}
