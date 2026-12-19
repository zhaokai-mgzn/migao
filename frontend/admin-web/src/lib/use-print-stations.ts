'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { printStationApi, type PrintStationView } from './api-print-stations'

export interface PrintStationsState {
  /** `null` = 还在读；`[]` = 读完了没有（或没权限 / 读失败，都按「没有远程打印站」处理） */
  stations: PrintStationView[] | null
  /** 确保读到列表（打印动作在列表还没回来时调用，避免把「还没读」误判成「没有」） */
  ensureStations: () => Promise<PrintStationView[]>
}

/**
 * 远程打印站列表（issue #9871 / #10157）。
 * 只列已配对的远程打印站 —— 本机打印机由终端本机服务自动发现（`use-local-printers.ts`），不在这里。
 * 读不到（无权限 / 网络）⇒ 当「没有远程打印站」：不打扰商家，原系统打印路径照常可用。
 */
export function usePrintStations(enabled: boolean): PrintStationsState {
  const [stations, setStations] = useState<PrintStationView[] | null>(null)
  const pending = useRef<Promise<PrintStationView[]> | null>(null)

  const ensureStations = useCallback(() => {
    if (!enabled) {
      return Promise.resolve([] as PrintStationView[])
    }
    if (pending.current) return pending.current
    const request = printStationApi
      .list()
      .then((res) => {
        const list = res.data?.data ?? []
        setStations(list)
        return list
      })
      .catch(() => {
        setStations([])
        return [] as PrintStationView[]
      })
      .finally(() => {
        pending.current = null
      })
    pending.current = request
    return request
  }, [enabled])

  useEffect(() => {
    void ensureStations()
  }, [ensureStations])

  return { stations, ensureStations }
}
