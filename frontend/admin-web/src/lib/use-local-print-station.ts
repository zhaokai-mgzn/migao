'use client'

import { useEffect, useState } from 'react'
import { fetchLocalPrintStation, type LocalPrintStation } from './local-print-agent'

/**
 * 本机终端所属打印站（issue #10665）：打印预览打开时探测一次，用于读取该站的默认出纸。
 * 终端未开 / 未配对 / 读失败 ⇒ `null`；不抛、不阻塞打印（没有站点默认时走原有本机默认/系统打印）。
 */
export function useLocalPrintStation(enabled: boolean): LocalPrintStation | null {
  const [station, setStation] = useState<LocalPrintStation | null>(null)

  useEffect(() => {
    if (!enabled) {
      setStation(null)
      return
    }
    let alive = true
    void fetchLocalPrintStation().then((next) => {
      if (alive) setStation(next)
    })
    return () => {
      alive = false
    }
  }, [enabled])

  return station
}
