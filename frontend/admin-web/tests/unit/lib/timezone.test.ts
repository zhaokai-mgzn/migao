// case_ids: UI-151
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_BUSINESS_TIME_ZONE,
  formatBusinessClock,
  formatBusinessDate,
  formatBusinessDateTime,
  formatBusinessFullDateTime,
  getBusinessTimeZone,
  isValidTimeZone,
  setBusinessTimeZone,
} from '@/lib/timezone'

describe('系统业务时区格式化（issue #10777）', () => {
  afterEach(() => setBusinessTimeZone(DEFAULT_BUSINESS_TIME_ZONE))

  it('缺省时区 = Asia/Shanghai：带偏移时间戳换算为 UTC+8', () => {
    expect(getBusinessTimeZone()).toBe('Asia/Shanghai')
    expect(formatBusinessDateTime('2026-12-21T05:09:00Z')).toBe('2026-12-21 13:09')
    expect(formatBusinessClock('2026-12-21T05:09:00Z')).toBe('13:09')
    expect(formatBusinessDate('2026-12-21T05:09:00Z')).toBe('2026-12-21')
    expect(formatBusinessFullDateTime('2026-12-21T05:09:00Z')).toBe('2026年12月21日 13:09')
    expect(formatBusinessDateTime('2026-12-21T13:09:00+08:00')).toBe('2026-12-21 13:09')
  })

  it('切换时区后按配置时区换算（America/New_York，含夏令时）', () => {
    setBusinessTimeZone('America/New_York')
    expect(formatBusinessDateTime('2026-12-21T05:09:00Z')).toBe('2026-12-21 00:09') // EST -05:00
    expect(formatBusinessDate('2026-07-04T02:00:00Z')).toBe('2026-07-03') // EDT -04:00
  })

  it('不带时区的服务端本地时间视为业务时区墙上时间（只切不改）', () => {
    setBusinessTimeZone('America/New_York')
    expect(formatBusinessDateTime('2026-12-21 05:09:00')).toBe('2026-12-21 05:09')
    expect(formatBusinessDateTime('2026-12-21T05:09:00')).toBe('2026-12-21 05:09')
    expect(formatBusinessDate('2026-12-21T05:09')).toBe('2026-12-21')
  })

  it('缺值 / 非法输入 ⇒ 空串（不编时间）；非法时区被忽略', () => {
    for (const bad of [null, undefined, '', '   ', 'not-a-date']) {
      expect(formatBusinessDateTime(bad)).toBe('')
      expect(formatBusinessClock(bad)).toBe('')
    }
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false)
    setBusinessTimeZone('Mars/Olympus_Mons')
    expect(getBusinessTimeZone()).toBe('Asia/Shanghai')
  })
})
