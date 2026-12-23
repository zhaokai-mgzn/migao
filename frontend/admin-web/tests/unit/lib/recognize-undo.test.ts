// case_ids: OR-008, OR-036, OR-048
/**
 * 「撤销本次识别」的**行状态回滚**（issue #9678）—— 只回滚仍等于识别写入值的部分。
 *
 * ## 判据（每条都能单独变红）
 * | # | 判据 | 页面接线 |
 * |---|---|---|
 * | 1 | 尺寸仍等于识别值 ⇒ 清回识别前（`null`）+ 撤掉尺寸徽标 | `orders-new-image-lines.test.tsx` 的撤销用例 |
 * | 2 | 商家改过宽 ⇒ 宽不动、高照旧回滚 | 同上（手改保护） |
 * | 3 | 工艺面**原样未动** ⇒ 恢复 craft / 勾选 / 留痕 / touched | 同上（只断言页面可观测面） |
 * | 4 | 商家动过勾选或留痕 ⇒ 工艺面一格都不碰 | 本文件 |
 * | 5 | 签名与键序无关 | 本文件 |
 *
 * 🔴 本文件**不落库**：只测纯函数，零写端点。
 */
import { describe, it, expect } from 'vitest'
import { createEmptyLineItem } from '@/lib/order-create/calc'
import { createDefaultCraftSpec } from '@/lib/order-craft-fields'
import {
  applyLineUndo,
  selectedSignatureOf,
  type LineUndoSnapshot,
} from '@/lib/recognize-undo'

const DEFAULT_CRAFT = createDefaultCraftSpec()

function lineOf(overrides: Partial<ReturnType<typeof createEmptyLineItem>> = {}) {
  return { ...createEmptyLineItem('g1'), ...overrides }
}

/** 只回滚尺寸时的最小快照（宽高都要写，便于逐格断言） */
function sizeSnapshot(lineId: string, width: number, height: number): LineUndoSnapshot {
  return { lineId, width, height, beforeWidth: null, beforeHeight: null }
}

describe('撤销本次识别 · 行状态回滚（#9678）', () => {
  it('尺寸仍等于识别值 ⇒ 清回识别前的 null，并撤掉尺寸徽标', () => {
    const line = lineOf({
      width: 2.8,
      height: 2.6,
      recognizedSizeKeys: ['curtain_width', 'curtain_height'],
    })
    const next = applyLineUndo(line, sizeSnapshot(line.id, 2.8, 2.6))
    expect(next.width).toBeNull()
    expect(next.height).toBeNull()
    expect(next.recognizedSizeKeys).toBeUndefined()
  })

  it('商家改过宽（当前 ≠ 识别值）⇒ 宽不动，高照旧回滚', () => {
    const line = lineOf({ width: 3.1, height: 2.6 })
    const next = applyLineUndo(line, sizeSnapshot(line.id, 2.8, 2.6))
    expect(next.width).toBe(3.1)
    expect(next.height).toBeNull()
  })

  it('两格都没回滚 ⇒ 尺寸徽标也不动（不留假标注）', () => {
    const line = lineOf({
      width: 3.1,
      height: 3.2,
      recognizedSizeKeys: ['curtain_width', 'curtain_height'],
    })
    const next = applyLineUndo(line, sizeSnapshot(line.id, 2.8, 2.6))
    expect(next.recognizedSizeKeys).toEqual(['curtain_width', 'curtain_height'])
  })

  it('工艺面原样未动 ⇒ 恢复识别前的 craft / 勾选 / 留痕 / touched 标记', () => {
    const before = {
      craft: DEFAULT_CRAFT,
      selectedProcessing: { keep: { selected: true, qty: 1 } },
      recognizedCraftText: undefined,
      openCountTouched: false,
      craftItemTouched: false,
      shapedItemTouched: false,
    }
    const applied = { keep: { selected: true, qty: 1 }, han: { selected: true, qty: 1 } }
    const appliedText = '打开方式 双开 · 款式 拼色'
    const line = lineOf({
      craft: { ...DEFAULT_CRAFT, openCount: 2, style: '拼色' },
      selectedProcessing: applied,
      recognizedCraftText: appliedText,
      openCountTouched: true,
      craftItemTouched: true,
      shapedItemTouched: true,
    })
    const next = applyLineUndo(line, {
      lineId: line.id,
      beforeWidth: null,
      beforeHeight: null,
      craft: {
        before,
        afterSignature: selectedSignatureOf(applied),
        afterText: appliedText,
      },
    })
    expect(next.craft).toEqual(DEFAULT_CRAFT)
    expect(next.selectedProcessing).toEqual(before.selectedProcessing)
    expect(next.recognizedCraftText).toBeUndefined()
    expect(next.openCountTouched).toBe(false)
    expect(next.craftItemTouched).toBe(false)
    expect(next.shapedItemTouched).toBe(false)
  })

  it('商家动过勾选（签名不等）⇒ 工艺面一格都不碰', () => {
    const line = lineOf({
      selectedProcessing: { han: { selected: false, qty: 1 } },
      recognizedCraftText: '打开方式 双开',
    })
    const next = applyLineUndo(line, {
      lineId: line.id,
      beforeWidth: null,
      beforeHeight: null,
      craft: {
        before: {
          craft: DEFAULT_CRAFT,
          selectedProcessing: {},
          openCountTouched: false,
          craftItemTouched: false,
          shapedItemTouched: false,
        },
        afterSignature: 'han:1:1',
        afterText: '打开方式 双开',
      },
    })
    expect(next.selectedProcessing).toEqual({ han: { selected: false, qty: 1 } })
    expect(next.craft).toEqual(line.craft)
  })

  it('商家改过留痕文本（或已清）⇒ 工艺面不碰', () => {
    const line = lineOf({
      selectedProcessing: { han: { selected: true, qty: 1 } },
      recognizedCraftText: undefined,
    })
    const next = applyLineUndo(line, {
      lineId: line.id,
      beforeWidth: null,
      beforeHeight: null,
      craft: {
        before: {
          craft: DEFAULT_CRAFT,
          selectedProcessing: {},
          openCountTouched: false,
          craftItemTouched: false,
          shapedItemTouched: false,
        },
        afterSignature: 'han:1:1',
        afterText: '打开方式 双开',
      },
    })
    expect(next.recognizedCraftText).toBeUndefined()
    expect(next.craft).toEqual(line.craft)
  })

  it('签名与键序无关（同一勾选集 ⇒ 同一签名）', () => {
    expect(
      selectedSignatureOf({ b: { selected: true, qty: 1 }, a: { selected: false, qty: 2 } }),
    ).toBe(selectedSignatureOf({ a: { selected: false, qty: 2 }, b: { selected: true, qty: 1 } }))
  })
})
