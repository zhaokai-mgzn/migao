/**
 * 本机打印服务（issue #10157）—— 这台电脑上运行着的「生意管家终端」暴露的本地接口。
 *
 * 为什么需要它：浏览器看不到本机装了哪些打印机、也不能静默指定打印机；能直接看到并出纸的
 * 只能是装在本机的程序。终端只监听 127.0.0.1（不对外），这里只做探测与转发，**不配对、不走服务器**。
 *
 * 协议：
 * - `GET  /printers` → `{ printers: [{ name, isDefault? }] }`
 * - `POST /print`    → `{ url, printerName }`（url = 后端签发的一次性打印页）→ `{ ok, error? }`
 *
 * 终端没开 / 没装 / 探测超时 ⇒ 返回空数组 / 失败（调用方回退系统打印），**不抛**。
 */
export interface LocalPrinter {
  name: string
  isDefault?: boolean
}

export const LOCAL_PRINT_AGENT_ORIGIN = 'http://127.0.0.1:17890'
const PROBE_TIMEOUT_MS = 1200

function isLocalPrinter(value: unknown): value is LocalPrinter {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    (value as { name: string }).name.trim().length > 0
  )
}

/** 探测本机打印服务并列出本机打印机；不可用 ⇒ `[]`（不抛） */
export async function fetchLocalPrinters(timeoutMs = PROBE_TIMEOUT_MS): Promise<LocalPrinter[]> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return []
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${LOCAL_PRINT_AGENT_ORIGIN}/printers`, {
      method: 'GET',
      headers: { 'X-Migao-Local': '1' },
      signal: controller.signal,
    })
    if (!res.ok) return []
    const data = (await res.json()) as { printers?: unknown }
    return Array.isArray(data?.printers) ? data.printers.filter(isLocalPrinter) : []
  } catch {
    return []
  } finally {
    window.clearTimeout(timer)
  }
}

/** 把一次性打印页交给本机打印服务静默出纸；失败返回原因（调用方提示并回退） */
export async function sendLocalPrint(
  url: string,
  printerName: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${LOCAL_PRINT_AGENT_ORIGIN}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Migao-Local': '1' },
      body: JSON.stringify({ url, printerName }),
    })
    if (!res.ok) return { ok: false, error: `本机打印服务返回 ${res.status}` }
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (data?.ok === false) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : '本机打印失败' }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: '连不上本机打印服务（请确认生意管家终端在运行）' }
  }
}
