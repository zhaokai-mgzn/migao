/**
 * 「这台电脑是哪个打印站」的本机绑定（issue #10157）。
 *
 * 浏览器拿不到本机身份（也读不到本机主机名 / 本机终端），所以本机打印站只能由
 * **配对关系**推出来：商家在带打印机的那台电脑上生成配对码 → 浏览器记下「这次配对开始时
 * 已有哪些打印站」→ 终端用这个码配对成功、列表里**新出现一台**打印站 ⇒ 认领为「本机」。
 * 在手机上生成码、或同时冒出多台新站 ⇒ 判不出来就**不猜**（返回 null），由设置页的
 * 「设为本机」手动兜底。
 *
 * 存本机 localStorage：这是「这台电脑」的事实，不落服务端（同 `print-printer.ts` 口径）。
 */
import type { PrintStationView } from './api-print-stations'

const LOCAL_KEY = 'migao.print-station.local'
const PENDING_KEY = 'migao.print-station.pairing'
/** 配对码 10 分钟有效；多留 5 分钟给「码已输入、终端刚上线」的时差 */
const PAIRING_TTL_MS = 15 * 60 * 1000

interface PendingPairing {
  startedAt: number
  knownIds: number[]
}

function readLocalId(): number | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY)
    const value = raw === null ? NaN : Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

function readPending(): PendingPairing | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<PendingPairing>
    if (typeof value.startedAt !== 'number' || !Array.isArray(value.knownIds)) return null
    return {
      startedAt: value.startedAt,
      knownIds: value.knownIds.filter((id): id is number => typeof id === 'number'),
    }
  } catch {
    return null
  }
}

export function getLocalStationId(): number | null {
  return readLocalId()
}

/** 设为 / 清除「本机打印站」（`null` = 清除） */
export function setLocalStationId(id: number | null): void {
  if (typeof window === 'undefined') return
  try {
    if (id === null) window.localStorage.removeItem(LOCAL_KEY)
    else window.localStorage.setItem(LOCAL_KEY, String(id))
  } catch {
    // 写不进去 ⇒ 本次不记，打印链路照旧
  }
}

/** 生成配对码时调用：记下起点（时间 + 已有打印站 id），供终端上线后认领 */
export function markPairingStarted(knownIds: readonly number[], now = Date.now()): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ startedAt: now, knownIds: [...knownIds] } satisfies PendingPairing),
    )
  } catch {
    // 写不进去 ⇒ 不自动认领（设置页可手动「设为本机」）
  }
}

export function clearPendingPairing(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(PENDING_KEY)
  } catch {
    // 忽略
  }
}

/**
 * 解析本机打印站：
 * - 已绑定且仍在列表里 ⇒ 它；已绑定但已被撤销 ⇒ 清掉绑定；
 * - 有「配对中」记录（15 分钟内）且列表里**恰好出现一台**新打印站 ⇒ 认领为本机；
 * - 多台新站 / 没有新站 ⇒ 不猜，返回 null（保留待认领记录，下次列表刷新再判）。
 */
export function maybeBindLocalStation(
  stations: readonly PrintStationView[],
  now = Date.now(),
): number | null {
  const current = readLocalId()
  if (current !== null) {
    if (stations.some((station) => station.id === current)) return current
    setLocalStationId(null)
  }
  const pending = readPending()
  if (!pending) return null
  if (now - pending.startedAt > PAIRING_TTL_MS) {
    clearPendingPairing()
    return null
  }
  const fresh = stations.filter((station) => !pending.knownIds.includes(station.id))
  if (fresh.length === 1) {
    setLocalStationId(fresh[0].id)
    clearPendingPairing()
    return fresh[0].id
  }
  return null
}
