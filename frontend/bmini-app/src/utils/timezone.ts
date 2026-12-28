/**
 * 系统业务时区（issue #10777）—— bmini 运行时封装。
 *
 * 纯转换逻辑与工人端 H5 共用 `shared/worker/timezone.mjs`（单一真值）；
 * 本文件只负责 Taro 侧的缓存与从 `/api/version/timezone` 刷新。
 */
import Taro from '@tarojs/taro'
import { API_BASE_URL, STORAGE_KEYS } from './constants'
import {
  DEFAULT_BUSINESS_TIME_ZONE,
  businessDateTimeText,
  businessClockText,
  businessDayDiff,
  businessNowParts,
  businessTodayDate,
  businessTodayDateString,
  formatBusinessClock,
  formatBusinessDate,
  formatBusinessDateTime,
  formatBusinessLocale,
  formatBusinessMessageTime,
  getBusinessTimeZone,
  isSameBusinessDay,
  isValidBusinessTimeZone,
  setBusinessTimeZone,
} from '@shared/worker/timezone.mjs'

export {
  DEFAULT_BUSINESS_TIME_ZONE,
  businessDateTimeText,
  businessClockText,
  businessDayDiff,
  businessNowParts,
  businessTodayDate,
  businessTodayDateString,
  formatBusinessClock,
  formatBusinessDate,
  formatBusinessDateTime,
  formatBusinessLocale,
  formatBusinessMessageTime,
  getBusinessTimeZone,
  isSameBusinessDay,
  isValidBusinessTimeZone,
  setBusinessTimeZone,
}

/** 从本地缓存恢复上次已知业务时区（同步；无缓存保持缺省）。 */
export function initBusinessTimeZoneFromCache(): string {
  try {
    const cached = Taro.getStorageSync(STORAGE_KEYS.TIMEZONE)
    if (typeof cached === 'string') setBusinessTimeZone(cached)
  } catch {
    // 读缓存失败不阻断启动
  }
  return getBusinessTimeZone()
}

/** 从服务端刷新系统业务时区（失败保持当前值；返回值供调用方判断是否需要重渲染）。 */
export async function refreshBusinessTimeZone(): Promise<string> {
  try {
    const res = await Taro.request({
      url: `${API_BASE_URL}/api/version/timezone`,
      method: 'GET',
      timeout: 5000,
      header: { 'Content-Type': 'application/json' },
    })
    const data = (res.data || {}) as { timezone?: string }
    if (res.statusCode >= 200 && res.statusCode < 300 && data.timezone && isValidBusinessTimeZone(data.timezone)) {
      setBusinessTimeZone(data.timezone)
      try {
        Taro.setStorageSync(STORAGE_KEYS.TIMEZONE, data.timezone)
      } catch {
        // 写缓存失败不影响本次已生效的时区
      }
    }
  } catch {
    // 网络失败保持当前值（缓存/缺省）
  }
  return getBusinessTimeZone()
}
