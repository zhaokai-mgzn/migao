/**
 * 页面「原生扫码是否就绪」的响应式读数（issue #10069）。
 *
 * 终端壳在页面 `onPageFinished` 才注入 `window.migaoTerminal`（能力表也在那一刻才有），
 * 首帧渲染时它可能为 undefined ⇒ 直接 `canUseNativeScan()` 会把终端误判成「没有扫码能力」，
 * 扫一扫永远不显示。这里在**终端壳里**等桥就绪：监听壳注入后派发的
 * `migao-terminal-ready` 事件，并留一个有限时间的轮询兜底（兼容还没派事件的旧 APK）。
 * 非终端浏览器（Chrome / Safari）不启动定时器。
 */
import { useEffect, useState } from 'react'
import { canUseNativeScan, hasTerminalCameraScan, isTerminalShell } from './platform'

export interface NativeScanState {
  /** 原生扫码入口可用（小程序 / 微信内 / 终端桥） */
  nativeScan: boolean
  /** 终端壳 + 有摄像头（用于终端内隐藏手输码等终端专属分支） */
  terminalCamera: boolean
}

const POLL_MS = 300
const POLL_MAX_MS = 15000

export function useNativeScanState(): NativeScanState {
  const [state, setState] = useState<NativeScanState>(() => ({
    nativeScan: canUseNativeScan(),
    terminalCamera: hasTerminalCameraScan(),
  }))

  useEffect(() => {
    if (state.nativeScan) return
    if (!isTerminalShell()) return
    let stopped = false
    let timer: ReturnType<typeof setInterval> | null = null
    const stop = setTimeout(() => finish(), POLL_MAX_MS)
    function finish() {
      if (stopped) return
      stopped = true
      if (timer) clearInterval(timer)
      window.removeEventListener('migao-terminal-ready', check)
    }
    function check() {
      if (stopped) return
      const nativeScan = canUseNativeScan()
      const terminalCamera = hasTerminalCameraScan()
      if (nativeScan !== state.nativeScan || terminalCamera !== state.terminalCamera) {
        setState({ nativeScan, terminalCamera })
      }
      if (nativeScan) finish()
    }
    window.addEventListener('migao-terminal-ready', check)
    timer = setInterval(check, POLL_MS)
    check()
    return () => {
      clearTimeout(stop)
      finish()
    }
  }, [state.nativeScan, state.terminalCamera])

  return state
}
