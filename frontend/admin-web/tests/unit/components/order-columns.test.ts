// case_ids: UI-186
/**
 * 销售订单列偏好纯函数（issue #10303）：默认列序 / 归一化 / 显隐 / 本机读写。
 *
 * 判据（每条都能红）：
 * ① 默认列序 = 14 列，收货人信息第 3、状态第 2、操作末列；
 * ② 固定列（订单ID / 状态 / 操作）不可隐藏、不可移动；
 * ③ 存储里的未知列 / 缺列 / 坏 JSON 都被归一化（不丢列、不白屏）；
 * ④ 读写 round-trip，读失败回退默认。
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_ORDER_COLUMN_PREFS,
  FIXED_COLUMN_KEYS,
  ORDER_COLUMN_LABELS,
  ORDER_COLUMN_ORDER,
  ORDER_COLUMN_STORAGE_KEY,
  customizableOrderColumnKeys,
  normalizeOrderColumnPrefs,
  readOrderColumnPrefs,
  visibleOrderColumnKeys,
  writeOrderColumnPrefs,
} from '@/components/orders/order-columns'

describe('订单列表列偏好（issue #10303）', () => {
  it('① 默认列序：14 列、收货人信息第 3 列（状态第 2、操作末列）', () => {
    expect(ORDER_COLUMN_ORDER).toHaveLength(14)
    expect(ORDER_COLUMN_ORDER.slice(0, 3)).toEqual(['orderNo', 'status', 'customer'])
    expect(ORDER_COLUMN_ORDER[ORDER_COLUMN_ORDER.length - 1]).toBe('actions')
    expect(ORDER_COLUMN_LABELS.customer).toBe('收货人信息')
    expect(visibleOrderColumnKeys(DEFAULT_ORDER_COLUMN_PREFS)).toEqual(ORDER_COLUMN_ORDER)
  })

  it('② 固定列不可隐藏、不可移动：藏在首 / 末，中间列按偏好排', () => {
    const normalized = normalizeOrderColumnPrefs({
      order: ['actions', 'customer', 'orderNo', 'creator', 'status'],
      hidden: ['orderNo', 'status', 'actions', 'creator'],
    })
    expect(normalized.order.slice(0, 2)).toEqual(['orderNo', 'status'])
    expect(normalized.order[normalized.order.length - 1]).toBe('actions')
    expect(normalized.hidden).toEqual(['creator'])
    // 中间列：偏好里出现的先按偏好排，缺失的按默认序补回（不丢列）
    expect(normalized.order).toHaveLength(14)
    expect(normalized.order.slice(2, 4)).toEqual(['customer', 'creator'])
    expect(customizableOrderColumnKeys(normalized)).toHaveLength(11)
    expect(FIXED_COLUMN_KEYS.every((key) => !normalized.hidden.includes(key))).toBe(true)
  })

  it('③ 未知列名 / 重复 / 坏输入都被归一化', () => {
    const fromJunk = normalizeOrderColumnPrefs({
      order: ['customer', 'customer', 'nope', 123],
      hidden: ['nope', 'customer', 'customer', null],
    })
    expect(fromJunk.order).toHaveLength(14)
    expect(new Set(fromJunk.order).size).toBe(14)
    expect(fromJunk.hidden).toEqual(['customer'])
    expect(normalizeOrderColumnPrefs(null)).toEqual(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))
    expect(normalizeOrderColumnPrefs('broken')).toEqual(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))
    expect(normalizeOrderColumnPrefs({ order: 'not-array' }).order).toHaveLength(14)
  })

  it('④ 本机读写 round-trip；损坏 / 无记录 / 读写抛错都不抛异常', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    }
    const custom = normalizeOrderColumnPrefs({
      order: ['creator', 'customer'],
      hidden: ['remark'],
    })
    writeOrderColumnPrefs(custom, storage)
    expect(readOrderColumnPrefs(storage)).toEqual(custom)
    expect(store.has(ORDER_COLUMN_STORAGE_KEY)).toBe(true)

    store.set(ORDER_COLUMN_STORAGE_KEY, '{broken')
    expect(readOrderColumnPrefs(storage)).toEqual(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))

    const throwingStorage = {
      getItem: () => {
        throw new Error('privacy mode')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {
        throw new Error('quota')
      },
    }
    expect(readOrderColumnPrefs(throwingStorage)).toEqual(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))
    expect(() => writeOrderColumnPrefs(custom, throwingStorage)).not.toThrow()
  })
})
