// case_ids: ST-025
import { beforeEach, describe, expect, it } from 'vitest'
import type { PrintStationView } from '@/lib/api-print-stations'
import {
  destinationStorageKey,
  destinationValue,
  parseDestinationValue,
  readPrintDestination,
  resolvePrintDestination,
  savePrintDestination,
  type PrintDestination,
} from '@/lib/print-destination'

const localStation: PrintStationView = {
  id: 5,
  name: '客服6电脑',
  printers: [
    { name: 'HP LaserJet Pro MFP M126a', isDefault: true },
    { name: 'TSC TTP-244 Pro' },
  ],
  online: true,
}

const remoteStation: PrintStationView = {
  id: 7,
  name: '客服2电脑',
  printers: [{ name: 'TSC TTP-244 Pro', isDefault: true }],
  online: true,
}

const stationDest: PrintDestination = {
  kind: 'station',
  stationId: 5,
  printerName: 'HP LaserJet Pro MFP M126a',
  stationName: '客服6电脑',
}

describe('打印出纸位置记忆（issue #10157）', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('按「单据 + 纸型」各记各的：销售单 A4 与 241×140 互不覆盖', () => {
    savePrintDestination('quotation', 'a4', stationDest)
    savePrintDestination('sales', 'a4', { kind: 'system' })
    savePrintDestination('sales', 'continuous-241x140', stationDest)

    expect(readPrintDestination('quotation', 'a4')).toEqual(stationDest)
    expect(readPrintDestination('sales', 'a4')).toEqual({ kind: 'system' })
    expect(readPrintDestination('sales', 'continuous-241x140')).toEqual(stationDest)
    expect(readPrintDestination('processing', 'a4')).toBeNull()
  })

  it('坏值 / 非对象 / 缺字段 ⇒ 当作没记过（不抛）', () => {
    localStorage.setItem(destinationStorageKey('quotation', 'a4'), '{not json')
    expect(readPrintDestination('quotation', 'a4')).toBeNull()

    localStorage.setItem(destinationStorageKey('quotation', 'a4'), JSON.stringify({ kind: 'station' }))
    expect(readPrintDestination('quotation', 'a4')).toBeNull()
  })

  it('下拉 value 往返：station id + 打印机名；选中的站离线/不存在 ⇒ null', () => {
    expect(destinationValue(stationDest)).toBe('station:5::HP LaserJet Pro MFP M126a')
    expect(parseDestinationValue('system', [localStation])).toEqual({ kind: 'system' })
    expect(parseDestinationValue('station:5::HP LaserJet Pro MFP M126a', [localStation])).toEqual(stationDest)
    expect(parseDestinationValue('station:7::TSC TTP-244 Pro', [localStation, remoteStation])).toEqual({
      kind: 'station',
      stationId: 7,
      printerName: 'TSC TTP-244 Pro',
      stationName: '客服2电脑',
    })
    expect(parseDestinationValue('station:5::HP LaserJet Pro MFP M126a', [{ ...localStation, online: false }])).toBeNull()
    expect(parseDestinationValue('station:99::x', [localStation])).toBeNull()
  })

  it('记忆的打印站在线 ⇒ 原样用；离线 ⇒ 回退本机默认打印机并标 fallback', () => {
    expect(resolvePrintDestination(stationDest, [localStation, remoteStation], 5)).toEqual({
      dest: stationDest,
      fallback: false,
    })

    const offline = { ...localStation, online: false }
    expect(resolvePrintDestination(stationDest, [offline], 5)).toEqual({
      dest: { kind: 'system' },
      fallback: true,
    })

    // 本机站离线、但记忆的是远程在线站 ⇒ 仍用记忆的远程站
    expect(resolvePrintDestination({ ...stationDest, stationId: 7, printerName: 'TSC TTP-244 Pro', stationName: '客服2电脑' }, [offline, remoteStation], 5)).toEqual({
      dest: { kind: 'station', stationId: 7, printerName: 'TSC TTP-244 Pro', stationName: '客服2电脑' },
      fallback: false,
    })
  })

  it('首次没有记忆 ⇒ 本机在线打印站的默认打印机（不算回退）；没有本机站 ⇒ 系统打印', () => {
    expect(resolvePrintDestination(null, [localStation, remoteStation], 5)).toEqual({
      dest: stationDest,
      fallback: false,
    })
    expect(resolvePrintDestination(null, [remoteStation], null)).toEqual({
      dest: { kind: 'system' },
      fallback: false,
    })
  })
})
