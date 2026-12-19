// case_ids: ST-025
import { beforeEach, describe, expect, it } from 'vitest'
import type { PrintStationView } from '@/lib/api-print-stations'
import {
  getLocalStationId,
  markPairingStarted,
  maybeBindLocalStation,
  setLocalStationId,
} from '@/lib/print-station-local'

const station = (id: number, name = `电脑${id}`): PrintStationView => ({
  id,
  name,
  printers: [],
  online: true,
})

describe('本机打印站绑定（issue #10157）', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('生成配对码后新出现一台打印站 ⇒ 自动认领为本机；已有多台新站 ⇒ 不猜', () => {
    markPairingStarted([1])
    expect(maybeBindLocalStation([station(1), station(2)])).toBe(2)
    expect(getLocalStationId()).toBe(2)
  })

  it('同时出现多台新打印站 ⇒ 不猜（保持未绑定）', () => {
    markPairingStarted([1])
    expect(maybeBindLocalStation([station(1), station(2), station(3)])).toBeNull()
    expect(getLocalStationId()).toBeNull()
  })

  it('超过配对有效期（15 分钟）⇒ 不再认领', () => {
    const started = 1_000_000
    markPairingStarted([1], started)
    expect(maybeBindLocalStation([station(1), station(2)], started + 16 * 60 * 1000)).toBeNull()
    expect(getLocalStationId()).toBeNull()
  })

  it('已绑定的本机站被撤销 ⇒ 清掉绑定；仍在列表里 ⇒ 原样返回', () => {
    setLocalStationId(5)
    expect(maybeBindLocalStation([station(5)])).toBe(5)
    expect(maybeBindLocalStation([station(6)])).toBeNull()
    expect(getLocalStationId()).toBeNull()
  })
})
