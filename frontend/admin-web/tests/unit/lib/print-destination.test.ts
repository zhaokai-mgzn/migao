// case_ids: ST-025, ST-027
import { beforeEach, describe, expect, it } from 'vitest'
import type { PrintStationView, StationPrintDefault } from '@/lib/api-print-stations'
import type { LocalPrinter } from '@/lib/local-print-agent'
import {
  LAST_DESTINATION_STORAGE_KEY,
  destinationStorageKey,
  destinationValue,
  findStationDefaultPrinter,
  parseDestinationValue,
  readLastPrintDestination,
  readPrintDestination,
  readStoredDestination,
  resolvePrintDestination,
  saveLastPrintDestination,
  savePrintDestination,
  type PrintDestination,
} from '@/lib/print-destination'

const localPrinters: LocalPrinter[] = [
  { name: 'TSC TTP-244 Pro', isDefault: true },
  { name: 'HP LaserJet Pro MFP M126a' },
]

const remoteStation: PrintStationView = {
  id: 7,
  name: '客服2电脑',
  printers: [{ name: 'HP LaserJet M404', isDefault: true }],
  online: true,
}

const remoteDest: PrintDestination = {
  kind: 'station',
  stationId: 7,
  printerName: 'HP LaserJet M404',
  stationName: '客服2电脑',
}

describe('打印出纸位置记忆（issue #10157）', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('按「单据 + 纸型」各记各的：销售单 A4 与 241×140 互不覆盖', () => {
    savePrintDestination('quotation', 'a4', { kind: 'local', printerName: 'TSC TTP-244 Pro' })
    savePrintDestination('sales', 'a4', { kind: 'system' })
    savePrintDestination('sales', 'continuous-241x140', remoteDest)

    expect(readPrintDestination('quotation', 'a4')).toEqual({ kind: 'local', printerName: 'TSC TTP-244 Pro' })
    expect(readPrintDestination('sales', 'a4')).toEqual({ kind: 'system' })
    expect(readPrintDestination('sales', 'continuous-241x140')).toEqual(remoteDest)
    expect(readPrintDestination('processing', 'a4')).toBeNull()
  })

  it('单张与联合打印都按单据各自绑定；没绑定过的才回落「上一次默认」（issue #10157 / #10291）', () => {
    savePrintDestination('quotation', 'a4', { kind: 'local', printerName: 'TSC TTP-244 Pro' })
    savePrintDestination('sales', 'continuous-241x140', remoteDest)
    saveLastPrintDestination({ kind: 'local', printerName: 'HP LaserJet Pro MFP M126a' })

    // 每份单据各用各的绑定（联合打印也从不同打印机出纸）
    expect(readStoredDestination('quotation', 'a4')).toEqual({
      kind: 'local',
      printerName: 'TSC TTP-244 Pro',
    })
    expect(readStoredDestination('sales', 'continuous-241x140')).toEqual(remoteDest)
    // 没记过的单据 ⇒ 回落上一次默认
    expect(readStoredDestination('processing', 'a4')).toEqual({
      kind: 'local',
      printerName: 'HP LaserJet Pro MFP M126a',
    })
    expect(readLastPrintDestination()).toEqual({
      kind: 'local',
      printerName: 'HP LaserJet Pro MFP M126a',
    })
    expect(
      JSON.parse(localStorage.getItem(LAST_DESTINATION_STORAGE_KEY) ?? 'null'),
    ).toEqual({ kind: 'local', printerName: 'HP LaserJet Pro MFP M126a' })
  })

  it('全局「上一次默认打印机」坏值 / 不可读 ⇒ 当作没记过（不抛）', () => {
    localStorage.setItem(LAST_DESTINATION_STORAGE_KEY, '{not json')
    expect(readLastPrintDestination()).toBeNull()
    localStorage.setItem(LAST_DESTINATION_STORAGE_KEY, JSON.stringify({ kind: 'station' }))
    expect(readLastPrintDestination()).toBeNull()
  })

  it('坏值 / 非对象 / 缺字段 ⇒ 当作没记过（不抛）', () => {
    localStorage.setItem(destinationStorageKey('quotation', 'a4'), '{not json')
    expect(readPrintDestination('quotation', 'a4')).toBeNull()

    localStorage.setItem(destinationStorageKey('quotation', 'a4'), JSON.stringify({ kind: 'station' }))
    expect(readPrintDestination('quotation', 'a4')).toBeNull()
  })

  it('下拉 value 往返：本机打印机 / 远程打印站 / 系统打印；不可用 ⇒ null', () => {
    expect(destinationValue({ kind: 'local', printerName: 'TSC TTP-244 Pro' })).toBe('local::TSC TTP-244 Pro')
    expect(destinationValue(remoteDest)).toBe('station:7::HP LaserJet M404')
    expect(parseDestinationValue('system', [remoteStation], localPrinters)).toEqual({ kind: 'system' })
    expect(parseDestinationValue('local::TSC TTP-244 Pro', [], localPrinters)).toEqual({
      kind: 'local',
      printerName: 'TSC TTP-244 Pro',
    })
    expect(parseDestinationValue('local::不存在的打印机', [], localPrinters)).toBeNull()
    expect(parseDestinationValue('station:7::HP LaserJet M404', [remoteStation], localPrinters)).toEqual(remoteDest)
    expect(parseDestinationValue('station:7::HP LaserJet M404', [{ ...remoteStation, online: false }], [])).toBeNull()
  })

  it('记忆的远程站离线 ⇒ 回退本机默认打印机并标 fallback；没有本机 ⇒ 系统打印', () => {
    expect(resolvePrintDestination(remoteDest, [remoteStation], [])).toEqual({ dest: remoteDest, fallback: false })

    const offline = { ...remoteStation, online: false }
    expect(resolvePrintDestination(remoteDest, [offline], localPrinters)).toEqual({
      dest: { kind: 'local', printerName: 'TSC TTP-244 Pro' },
      fallback: true,
    })
    expect(resolvePrintDestination(remoteDest, [offline], [])).toEqual({
      dest: { kind: 'system' },
      fallback: true,
    })
  })

  it('站点默认出纸（issue #10665）：只在浏览器没有记忆时生效；有记忆时仍优先记忆', () => {
    const stationDefaults: StationPrintDefault[] = [
      { docTarget: 'sales', mediaId: 'continuous-241x140', printerName: 'HP LaserJet Pro MFP M126a' },
      { docTarget: 'sales', mediaId: 'a4', printerName: 'TSC TTP-244 Pro' },
    ]
    expect(findStationDefaultPrinter(stationDefaults, 'sales', 'a4')).toBe('TSC TTP-244 Pro')
    expect(findStationDefaultPrinter(stationDefaults, 'sales', 'label-50x140')).toBeNull()
    expect(findStationDefaultPrinter([], 'sales', 'a4')).toBeNull()
    expect(findStationDefaultPrinter(null, 'sales', 'a4')).toBeNull()

    // 无浏览器记忆 ⇒ 取站点默认打印机
    expect(
      resolvePrintDestination(null, [remoteStation], localPrinters, 'HP LaserJet Pro MFP M126a'),
    ).toEqual({
      dest: { kind: 'local', printerName: 'HP LaserJet Pro MFP M126a' },
      fallback: false,
    })
    // 有显式记忆 ⇒ 不被站点默认覆盖
    expect(
      resolvePrintDestination(
        { kind: 'local', printerName: 'TSC TTP-244 Pro' },
        [remoteStation],
        localPrinters,
        'HP LaserJet Pro MFP M126a',
      ),
    ).toEqual({
      dest: { kind: 'local', printerName: 'TSC TTP-244 Pro' },
      fallback: false,
    })
    // 站点默认的打印机此刻不在本机清单 ⇒ 回退原有本机默认
    expect(resolvePrintDestination(null, [], localPrinters, '已经拔掉的打印机')).toEqual({
      dest: { kind: 'local', printerName: 'TSC TTP-244 Pro' },
      fallback: false,
    })
  })

  it('首次没有记忆 ⇒ 本机默认打印机（不需要配对）；本机终端没开 ⇒ 系统打印（不猜远程）', () => {
    expect(resolvePrintDestination(null, [remoteStation], localPrinters)).toEqual({
      dest: { kind: 'local', printerName: 'TSC TTP-244 Pro' },
      fallback: false,
    })
    expect(resolvePrintDestination(null, [remoteStation], [])).toEqual({
      dest: { kind: 'system' },
      fallback: false,
    })
  })

  it('记忆的本机打印机不在本机清单（终端关了 / 打印机拔了）⇒ 回退本机默认（没有则系统）并标 fallback', () => {
    expect(
      resolvePrintDestination({ kind: 'local', printerName: '已经拔掉的打印机' }, [], localPrinters),
    ).toEqual({
      dest: { kind: 'local', printerName: 'TSC TTP-244 Pro' },
      fallback: true,
    })
    expect(resolvePrintDestination({ kind: 'local', printerName: '已经拔掉的打印机' }, [], [])).toEqual({
      dest: { kind: 'system' },
      fallback: true,
    })
  })
})
