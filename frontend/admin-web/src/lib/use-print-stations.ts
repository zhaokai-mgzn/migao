'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { printStationApi, type PrintStationView } from './api-print-stations'
import { maybeBindLocalStation } from './print-station-local'

export interface PrintStationsState {
  /** `null` = 还在读；`[]` = 读完了没有（或没权限 / 读失败，都按「没有打印站」处理） */
  stations: PrintStationView[] | null
  /** 本机（这台电脑）的打印站 id；判不出来 ⇒ `null`（不猜） */
  localStationId: number | null
  /** 确保读到列表（打印动作在列表还没回来时调用，避免把「还没读」误判成「没有」） */
  ensureStations: () => Promise<{ stations: PrintStationView[]; localStationId: number | null }>
}

/**
 * 打印站列表 + 本机绑定（issue #10157）。
 * 读不到（无权限 / 网络）⇒ 当「没有打印站」：不打扰商家，原系统打印路径照常可用。
 */
export function usePrintStations(enabled: boolean): PrintStationsState {
  const [stations, setStations] = useState<PrintStationView[] | null>(null)
  const [localStationId, setLocalStationId] = useState<number | null>(null)
  const pending = useRef<Promise<{ stations: PrintStationView[]; localStationId: number | null }> | null>(
    null,
  )

  const ensureStations = useCallback(() => {
    if (!enabled) {
      return Promise.resolve({ stations: [] as PrintStationView[], localStationId: null })
    }
    if (pending.current) return pending.current
    const request = printStationApi
      .list()
      .then((res) => {
        const list = res.data?.data ?? []
        const local = maybeBindLocalStation(list)
        setStations(list)
        setLocalStationId(local)
        return { stations: list, localStationId: local }
      })
      .catch(() => {
        setStations([])
        setLocalStationId(null)
        return { stations: [] as PrintStationView[], localStationId: null }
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

  return { stations, localStationId, ensureStations }
}
