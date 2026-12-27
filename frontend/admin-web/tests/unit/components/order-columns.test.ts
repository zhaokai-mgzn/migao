// case_ids: UI-186
/**
 * 销售订单列偏好纯函数（issue #10303）：默认列序 / 归一化 / 显隐 / 本机读写。
 *
 * 判据（每条都能红）：
 * ① 默认列序 = issue #10620 调整后的 10 列（订单号 / 收货人信息 / 采购商品 / 订单金额 /
 *    下单时间 / 交付日期 / 订单状态 / 备注 / 制单人 / 操作）；
 * ② 固定列（订单号 / 操作）不可隐藏、不可移动；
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
  it('① 默认列序：10 列，按用户指定顺序（订单号首列、操作末列）', () => {
    expect(ORDER_COLUMN_ORDER).toEqual([
      'orderNo',
      'customer',
      'products',
      'totalAmount',
      'createdAt',
      'deliveryDate',
      'status',
      'remark',
      'creator',
      'actions',
    ])
    expect(ORDER_COLUMN_ORDER).toHaveLength(10)
    expect(ORDER_COLUMN_LABELS.orderNo).toBe('订单号')
    expect(ORDER_COLUMN_LABELS.status).toBe('订单状态')
    expect(ORDER_COLUMN_LABELS.totalAmount).toBe('订单金额')
    expect(visibleOrderColumnKeys(DEFAULT_ORDER_COLUMN_PREFS)).toEqual(ORDER_COLUMN_ORDER)
  })

  it('② 固定列（订单号 / 操作）不可隐藏、不可移动：藏在首 / 末，中间列按偏好排', () => {
    const normalized = normalizeOrderColumnPrefs({
      order: ['actions', 'customer', 'orderNo', 'creator', 'status'],
      hidden: ['orderNo', 'actions', 'creator'],
    })
    expect(normalized.order[0]).toBe('orderNo')
    expect(normalized.order[normalized.order.length - 1]).toBe('actions')
    expect(normalized.hidden).toEqual(['creator'])
    // 中间列：偏好里出现的先按偏好排，缺失的按默认序补回（不丢列）
    expect(normalized.order).toHaveLength(10)
    expect(normalized.order.slice(1, 3)).toEqual(['customer', 'creator'])
    expect(customizableOrderColumnKeys(normalized)).toHaveLength(8)
    expect(FIXED_COLUMN_KEYS.every((key) => !normalized.hidden.includes(key))).toBe(true)
    expect(FIXED_COLUMN_KEYS).toEqual(['orderNo', 'actions'])
  })

  it('③ 未知列名 / 重复 / 坏输入都被归一化', () => {
    const fromJunk = normalizeOrderColumnPrefs({
      order: ['customer', 'customer', 'nope', 123],
      hidden: ['nope', 'customer', 'customer', null],
    })
    expect(fromJunk.order).toHaveLength(10)
    expect(new Set(fromJunk.order).size).toBe(10)
    expect(fromJunk.hidden).toEqual(['customer'])
    expect(normalizeOrderColumnPrefs(null)).toEqual(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))
    expect(normalizeOrderColumnPrefs('broken')).toEqual(normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS))
    expect(normalizeOrderColumnPrefs({ order: 'not-array' }).order).toHaveLength(10)
  })

  it('⑤ 列偏好键升至 v3：旧 v2 偏好不再覆盖新默认列序', () => {
    expect(ORDER_COLUMN_STORAGE_KEY).toBe('migao.orders.columns.v3')
    const store = new Map<string, string>([
      [
        'migao.orders.columns.v2',
        JSON.stringify({
          order: ['customer', 'creator', 'remark', 'status'],
          hidden: ['deliveryDate'],
        }),
      ],
    ])
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    }
    expect(readOrderColumnPrefs(storage)).toEqual(
      normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS),
    )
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
