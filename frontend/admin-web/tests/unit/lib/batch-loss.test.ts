// case_ids: UI-089
import { describe, it, expect } from 'vitest'
import { HIGH_LOSS_RATE_THRESHOLD, formatLossRate, isHighLossRate } from '@/lib/batch-loss'

/**
 * 批次损耗展示口径（issue #10979）—— 库存明细页「批次余量」的损耗汇总 / 单批次损耗。
 * 纯函数判据：百分比格式化 + 偏高阈值边界（只认「超过」，缺值不算偏高）。
 */
describe('批次损耗展示口径（issue #10979）', () => {
  it('损耗率：小数 → 百分比两位；缺值 ⇒ —（不冒充 0）', () => {
    expect(formatLossRate('0.0833')).toBe('8.33%')
    expect(formatLossRate(0.15)).toBe('15.00%')
    expect(formatLossRate('-0.02')).toBe('-2.00%')
    expect(formatLossRate(null)).toBe('—')
    expect(formatLossRate(undefined)).toBe('—')
    expect(formatLossRate('')).toBe('—')
    expect(formatLossRate('abc')).toBe('—')
  })

  it('偏高判定：超过 10% 才算；恰好 10% / 缺值不算（读不出 ≠ 过高）', () => {
    expect(HIGH_LOSS_RATE_THRESHOLD).toBe(0.1)
    expect(isHighLossRate('0.1001')).toBe(true)
    expect(isHighLossRate(0.15)).toBe(true)
    expect(isHighLossRate('0.1')).toBe(false)
    expect(isHighLossRate('0.05')).toBe(false)
    expect(isHighLossRate(null)).toBe(false)
    expect(isHighLossRate(undefined)).toBe(false)
    expect(isHighLossRate('')).toBe(false)
    expect(isHighLossRate('abc')).toBe(false)
  })
})
