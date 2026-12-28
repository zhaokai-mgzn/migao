// 工人端 H5 启动期读取系统业务时区（issue #10777）。
//
// 首帧用本地缓存（无则 Asia/Shanghai），再向同源公开只读端点刷新；
// 单次 fetch 最长等待 800ms，失败不阻断页面（保持缓存/缺省）。
import { isValidBusinessTimeZone, setBusinessTimeZone } from '../../shared/worker/timezone.mjs'

const STORAGE_KEY = 'migao:business_timezone'
let loaded = false

export async function ensureBusinessTimeZone() {
  if (loaded) return
  loaded = true
  if (typeof window === 'undefined' || typeof fetch !== 'function') return
  // Node/jsdom 测试环境不走网络（真实浏览器没有 process.versions.node）
  if (typeof process !== 'undefined' && process.versions && process.versions.node) return
  try {
    const cached = window.localStorage.getItem(STORAGE_KEY)
    if (cached && isValidBusinessTimeZone(cached)) setBusinessTimeZone(cached)
  } catch (e) {
    // 读缓存失败不阻断启动
  }
  let timer = null
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    if (controller) timer = setTimeout(() => controller.abort(), 800)
    const res = await fetch('/api/version/timezone', controller ? { signal: controller.signal } : {})
    if (res && res.ok) {
      const body = await res.json()
      const tz = body && body.timezone
      if (typeof tz === 'string' && isValidBusinessTimeZone(tz)) {
        setBusinessTimeZone(tz)
        try {
          window.localStorage.setItem(STORAGE_KEY, tz)
        } catch (e2) {
          // 写缓存失败不影响本次已生效的时区
        }
      }
    }
  } catch (e) {
    // 网络失败保持当前值
  } finally {
    if (timer) clearTimeout(timer)
  }
}
