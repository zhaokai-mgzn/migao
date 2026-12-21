'use client'

import { useCallback, useEffect, useState } from 'react'
import { fetchLocalPrinters, type LocalPrinter } from './local-print-agent'

export interface LocalPrintersState {
  /** 本机打印机（空数组 = 本机打印服务没开 / 没装 / 没打印机） */
  printers: LocalPrinter[]
  /** 重新探测（打印前确认服务还在，避免用着用着终端被关掉） */
  ensurePrinters: () => Promise<LocalPrinter[]>
}

/**
 * 本机打印机自动发现（issue #10157）—— 终端在运行就列出，**不需要配对**。
 * `enabled`（打印预览打开）为真时探测一次；终端没开 ⇒ `[]`，调用方回退系统打印。
 */
export function useLocalPrinters(enabled: boolean): LocalPrintersState {
  const [printers, setPrinters] = useState<LocalPrinter[]>([])

  const ensurePrinters = useCallback(async () => {
    const list = await fetchLocalPrinters()
    setPrinters(list)
    return list
  }, [])

  useEffect(() => {
    if (!enabled) return
    let alive = true
    void fetchLocalPrinters().then((list) => {
      if (alive) setPrinters(list)
    })
    return () => {
      alive = false
    }
  }, [enabled])

  return { printers, ensurePrinters }
}
