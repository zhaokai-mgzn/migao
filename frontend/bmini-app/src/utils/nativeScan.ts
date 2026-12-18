/**
 * 页面扫码的**唯一入口**（issue #10069）。
 *
 * 小程序 / 微信内置浏览器走 `Taro.scanCode`；生意管家 Android 终端（手持标签机）
 * WebView 没有微信 JS-SDK ⇒ 走终端桥 `scanCode`（原生相机，结果按 `migao-terminal`
 * 事件回传）。两条路返回同形的 `{ result }`，调用方一律只消费 `result`。
 * 能力判定只看 `hasTerminalCameraScan()`（原生 `scan.camera` 能力）—— 不靠 UA 猜。
 */
import Taro from '@tarojs/taro'
import { hasTerminalCameraScan } from './platform'

export interface ScanCodeResult {
  result: string
}

interface TerminalScanDetail {
  cmd?: string
  id?: string
  ok?: boolean
  text?: string
  cancelled?: boolean
  err?: string
}

/** 终端扫码页一直开着的时间上界（超过即按失败返回，不让 Promise 永不 settle）。 */
export const TERMINAL_SCAN_TIMEOUT_MS = 300000

let seq = 0

/** 终端桥扫码：发 `scanCode` → 等同 id 的 `migao-terminal` 回包。 */
function terminalScan(): Promise<ScanCodeResult> {
  return new Promise((resolve, reject) => {
    const bridge = (window as any).migaoTerminal
    if (!bridge || typeof bridge.post !== 'function') {
      reject({ errMsg: 'scanCode:fail terminal bridge unavailable' })
      return
    }
    const id = `ts-${Date.now().toString(36)}-${++seq}`
    let timer: ReturnType<typeof setTimeout> | null = null
    function cleanup() {
      window.removeEventListener('migao-terminal', onMessage)
      if (timer) clearTimeout(timer)
    }
    function onMessage(ev: Event) {
      const d = (ev as CustomEvent).detail as TerminalScanDetail | undefined
      if (!d || d.cmd !== 'scanCode' || d.id !== id) return
      cleanup()
      if (d.ok) {
        resolve({ result: String(d.text ?? '') })
      } else if (d.cancelled) {
        reject({ errMsg: 'scanCode:fail cancel' })
      } else {
        reject({ errMsg: `scanCode:fail ${String(d.err || 'terminal scan failed')}` })
      }
    }
    timer = setTimeout(() => {
      cleanup()
      reject({ errMsg: 'scanCode:fail timeout' })
    }, TERMINAL_SCAN_TIMEOUT_MS)
    window.addEventListener('migao-terminal', onMessage)
    try {
      bridge.post({ cmd: 'scanCode', id })
    } catch (e) {
      cleanup()
      reject({ errMsg: `scanCode:fail ${String(e)}` })
    }
  })
}

/** 扫码（小程序 / 微信内 / 终端统一入口）。 */
export async function scanCode(options?: any): Promise<ScanCodeResult> {
  if (hasTerminalCameraScan()) return terminalScan()
  return (await Taro.scanCode(options)) as ScanCodeResult
}
