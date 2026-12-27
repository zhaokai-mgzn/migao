/**
 * 打印出纸位置记忆（issue #10157）—— 「上次这张单据用哪台打印机」。
 *
 * ## 为什么按「单据 + 纸型」记
 *
 * 联合打印里每张单据可能需要不同打印机（A4 激光 / 针式连续纸 / 标签机），且同一单据
 * （销售单）还会在 A4 与 241×140 之间切换 —— 只按纸型记会让两份 A4 单据互相覆盖。
 * 键 = `migao.print.destination.<doc>.<media>`，存本机 localStorage（打印机是这台机器的
 * 外设事实，不是租户配置；A 店的打印机名不该出现在 B 店）。
 *
 * 记住的是**出纸位置**：系统打印（浏览器对话框）、本机打印服务（终端自动发现，不需要配对）、
 * 或某台远程打印站的某台打印机（已配对）。浏览器 `window.print()` 读不到用户实际选了哪台
 * ⇒ 系统打印只记「系统打印」这个事实。
 *
 * 读不到 / 坏值 / localStorage 不可用 ⇒ 返回 `null`（回落默认），**不抛**。
 */
import type { PrintStationView, StationPrintDefault } from './api-print-stations'
import type { LocalPrinter } from './local-print-agent'

export type PrintDestination =
  | { kind: 'system' }
  | { kind: 'local'; printerName: string }
  | { kind: 'station'; stationId: number; printerName: string; stationName?: string }

const STORAGE_PREFIX = 'migao.print.destination.'
/** 全局「上一次默认打印机」（issue #10239）—— 联合打印整批统一用它，不按单据各记各的 */
export const LAST_DESTINATION_STORAGE_KEY = 'migao.print.destination.last'

/** 记忆键：单据 + 纸型（销售单切纸型后各记各的） */
export function destinationStorageKey(doc: string, media: string): string {
  return `${STORAGE_PREFIX}${doc}.${media}`
}

function parsePrintDestination(raw: string | null): PrintDestination | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as unknown
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    if (record.kind === 'system') return { kind: 'system' }
    if (record.kind === 'local' && typeof record.printerName === 'string' && record.printerName.trim()) {
      return { kind: 'local', printerName: record.printerName }
    }
    if (
      record.kind === 'station' &&
      typeof record.stationId === 'number' &&
      Number.isFinite(record.stationId) &&
      typeof record.printerName === 'string' &&
      record.printerName.trim().length > 0
    ) {
      return {
        kind: 'station',
        stationId: record.stationId,
        printerName: record.printerName,
        stationName: typeof record.stationName === 'string' ? record.stationName : undefined,
      }
    }
    return null
  } catch {
    return null
  }
}

/** 读上次的出纸位置；没记过 / 坏值 / 读不到 ⇒ `null` */
export function readPrintDestination(doc: string, media: string): PrintDestination | null {
  if (typeof window === 'undefined') return null
  try {
    return parsePrintDestination(window.localStorage.getItem(destinationStorageKey(doc, media)))
  } catch {
    return null
  }
}

/** 记住这次用的出纸位置（下次默认沿用）；写不进去 ⇒ 静默降级为「本次生效」 */
export function savePrintDestination(doc: string, media: string, dest: PrintDestination): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(destinationStorageKey(doc, media), JSON.stringify(dest))
  } catch {
    // 隐私模式 / 配额满 ⇒ 不记这次，页面照旧可打印
  }
}

/** 读「上一次默认打印机」（跨单据共用）；没记过 / 坏值 / 读不到 ⇒ `null` */
export function readLastPrintDestination(): PrintDestination | null {
  if (typeof window === 'undefined') return null
  try {
    return parsePrintDestination(window.localStorage.getItem(LAST_DESTINATION_STORAGE_KEY))
  } catch {
    return null
  }
}

/** 记住「上一次默认打印机」（任何一次选打印机 / 打印成功都会更新它） */
export function saveLastPrintDestination(dest: PrintDestination): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LAST_DESTINATION_STORAGE_KEY, JSON.stringify(dest))
  } catch {
    // 隐私模式 / 配额满 ⇒ 不记这次，页面照旧可打印
  }
}

/**
 * 本次该用哪一份记忆（issue #10157 / #10291）：
 * 单张与联合打印都先按「单据 + 纸型」各自的绑定，没绑定过才回落「上一次默认打印机」。
 * 联合打印**不整批统一**——每张单据从自己绑定的打印机出纸。
 */
export function readStoredDestination(doc: string, media: string): PrintDestination | null {
  return readPrintDestination(doc, media) ?? readLastPrintDestination()
}

/** 下拉 option 的 value（`system` / `local::<printer>` / `station:<id>::<printer>`） */
export function destinationValue(dest: PrintDestination): string {
  if (dest.kind === 'system') return 'system'
  if (dest.kind === 'local') return `local::${dest.printerName}`
  return `station:${dest.stationId}::${dest.printerName}`
}

/** 下拉选中的值 → 出纸位置；选中的目标此刻不可用 ⇒ `null`（不造一个打不出来的目标） */
export function parseDestinationValue(
  value: string,
  stations: readonly PrintStationView[],
  localPrinters: readonly LocalPrinter[] = [],
): PrintDestination | null {
  if (value === 'system') return { kind: 'system' }
  if (value.startsWith('local::')) {
    const printerName = value.slice('local::'.length)
    if (!localPrinters.some((printer) => printer.name === printerName)) return null
    return { kind: 'local', printerName }
  }
  const match = /^station:(\d+)::(.+)$/.exec(value)
  if (!match) return null
  const stationId = Number(match[1])
  const printerName = match[2]
  const station = stations.find((item) => item.id === stationId)
  if (!station || !station.online) return null
  if (!(station.printers ?? []).some((printer) => printer.name === printerName)) return null
  return { kind: 'station', stationId, printerName, stationName: station.name }
}

/** 站点默认出纸里找这一张（单据 × 纸型）的目标打印机；没有配置 ⇒ `null` */
export function findStationDefaultPrinter(
  defaults: readonly StationPrintDefault[] | null | undefined,
  doc: string,
  media: string,
): string | null {
  if (!defaults || defaults.length === 0) return null
  const hit = defaults.find((item) => item.docTarget === doc && item.mediaId === media)
  return hit && hit.printerName.trim() ? hit.printerName : null
}

/**
 * 解析「这次该打到哪里」：
 * ① 记忆的出纸位置仍可用 ⇒ 用它（`fallback=false`）；
 * ② 没有记忆且传入了站点默认打印机 ⇒ 本机该打印机（`fallback=false`，issue #10665）；
 * ③ 没有记忆且没有站点默认 ⇒ 本机打印服务的默认打印机（首次默认）；没有本机服务 ⇒ 系统打印；
 * ④ 有记忆但不可用（本机服务没开 / 打印站离线 / 打印机不存在）⇒ 回退本机默认（或系统打印），
 *    `fallback=true` —— 调用方据此明确提示，**不静默换道**。
 *
 * <p>「浏览器已有显式记忆优先」是硬口径：`stationDefaultPrinter` 只在 `stored == null` 时生效，
 * 存在记忆（包括不可用的记忆）时仍走原有回退链。</p>
 */
export function resolvePrintDestination(
  stored: PrintDestination | null,
  stations: readonly PrintStationView[] | null,
  localPrinters: readonly LocalPrinter[],
  stationDefaultPrinter: string | null = null,
): { dest: PrintDestination; fallback: boolean } {
  if (stored?.kind === 'system') return { dest: stored, fallback: false }
  if (stored?.kind === 'local') {
    if (localPrinters.some((printer) => printer.name === stored.printerName)) {
      return { dest: stored, fallback: false }
    }
  }
  if (stored?.kind === 'station' && stations) {
    const station = stations.find((item) => item.id === stored.stationId)
    if (station && station.online && (station.printers ?? []).some((p) => p.name === stored.printerName)) {
      return { dest: { ...stored, stationName: station.name }, fallback: false }
    }
  }
  if (!stored && stationDefaultPrinter) {
    const stationDefault = localPrinters.find((printer) => printer.name === stationDefaultPrinter)
    if (stationDefault) {
      return { dest: { kind: 'local', printerName: stationDefault.name }, fallback: false }
    }
  }
  const localDefault = localPrinters.find((printer) => printer.isDefault) ?? localPrinters[0]
  if (localDefault) {
    return { dest: { kind: 'local', printerName: localDefault.name }, fallback: stored !== null }
  }
  return { dest: { kind: 'system' }, fallback: stored !== null }
}
