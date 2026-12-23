// case_ids: UI-027, UI-062
// @vitest-environment jsdom

import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  SALES_PRINT_MEDIA_CHOICES,
  SALES_PRINT_MEDIA_STORAGE_KEY,
  isSalesPrintMediaId,
  readSalesPrintMedia,
  saveSalesPrintMedia,
} from '@/lib/sales-print-media'

/**
 * 销售单纸型选择的本机偏好（issue #9868）：
 * 默认 = 调用方给的介质矩阵值（241×140）；切换后写入 localStorage 成为下次默认；
 * 没有记录 / 坏值 / localStorage 不可用 ⇒ 回落默认、不抛。
 */
describe('销售单纸型选择的本机偏好（issue #9868）', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('选项恰有两种：针式连续纸 241×140 与 A4；文案是人话', () => {
    expect(SALES_PRINT_MEDIA_CHOICES.map((choice) => choice.media)).toEqual(['continuous-241x140', 'a4'])
    expect(SALES_PRINT_MEDIA_CHOICES[0].label).toBe('针式连续纸 241×140')
    expect(SALES_PRINT_MEDIA_CHOICES[1].label).toBe('A4')
  })

  it('没有记录 ⇒ 回落默认（241×140）；写什么读什么（切换后成为新的默认）', () => {
    expect(readSalesPrintMedia('continuous-241x140')).toBe('continuous-241x140')
    saveSalesPrintMedia('a4')
    expect(localStorage.getItem(SALES_PRINT_MEDIA_STORAGE_KEY)).toBe('a4')
    expect(readSalesPrintMedia('continuous-241x140')).toBe('a4')
    // 切回 241×140 同理：新默认就是 241×140
    saveSalesPrintMedia('continuous-241x140')
    expect(readSalesPrintMedia('a4')).toBe('continuous-241x140')
  })

  it('坏值 / 非销售单介质 id ⇒ 回落默认（不崩）；save 非法值直接忽略', () => {
    localStorage.setItem(SALES_PRINT_MEDIA_STORAGE_KEY, 'not-a-media')
    expect(readSalesPrintMedia('continuous-241x140')).toBe('continuous-241x140')
    // 其它单据的合法介质也不属于「销售单可选纸型」⇒ 读出来也回落默认
    localStorage.setItem(SALES_PRINT_MEDIA_STORAGE_KEY, 'label-50x140')
    expect(readSalesPrintMedia('continuous-241x140')).toBe('continuous-241x140')
    expect(isSalesPrintMediaId('label-50x140')).toBe(false)

    // 非法值不许覆盖已经记住的有效纸型
    localStorage.clear()
    saveSalesPrintMedia('a4')
    saveSalesPrintMedia('label-50x140')
    expect(localStorage.getItem(SALES_PRINT_MEDIA_STORAGE_KEY)).toBe('a4')
  })

  it('localStorage 读 / 写抛错（隐私模式 / 配额满）⇒ 读回落默认、写不抛', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    expect(readSalesPrintMedia('continuous-241x140')).toBe('continuous-241x140')
    expect(() => saveSalesPrintMedia('a4')).not.toThrow()
  })
})
