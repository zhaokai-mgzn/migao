/**
 * 工人端菜单「基础页 + 能力页」收敛到服务端上限（issue #9823，线上 2026-12-14）。
 *
 * ## 病（改前，逐字）
 * 商家**不动默认勾选**、只补勾「质检」/「返工记录」⇒ 建号必 422。前端 `pagesPayload()` 把
 * 「未收窄（`pages === null` = 默认页全开）」当成了「显式全选」，于是发
 * `9 个默认页 + 能力页 = 11 项`，而写侧上限是 `WorkerPages.MAX_PAGES_PER_WORKER = 3`。
 *
 * ## 口径（与后端的分工，别再把两者混用）
 * - `pages === null` = **未收窄**：后端下发 `defaultPages()`（9 项），是存量兼容的**默认**，
 *   不是「这位工人被显式选了 9 项」；
 * - 显式集合 = **收窄**，受上限约束。所以一旦开始勾能力页（= 表达收窄意图），基础页必须
 *   收到 `上限 - 能力页数`，**且这个收敛要在勾选框上看得见**（不是提交时偷偷裁）。
 *
 * ## 三条写路径共用本模块
 * 建号弹窗 / 「改菜单」弹窗 / 列表行「开·关能力页」都调这里的函数 —— 各写一套迟早分叉
 * （同 issue #7804 的教训：两套勾选逻辑必然一处收窄、一处全勾）。
 *
 * 上限本身**不在这里定**：优先用服务端 `GET /api/admin/worker-pages` 的
 * `max_pages_per_worker`；`DEFAULT_MAX_PAGES_PER_WORKER` 只是该字段缺失时的兜底，
 * 它与后端常量同值由 `tests/unit/lib/worker-pages.test.ts` 的漂移守卫钉住。
 */

/** 一位工人的工人端菜单勾选态：`pages === null` = 未收窄（默认页全勾）。 */
export interface WorkerPagesValue {
  pages: string[] | null
  /** 逐人开放的能力页键（质检 / 返工记录；不占默认集合，但**占**上限）。 */
  optional: string[]
}

/**
 * 上限兜底值（= 后端 `WorkerPages.MAX_PAGES_PER_WORKER`）。
 *
 * 只在目录读面没带 `max_pages_per_worker` 时生效（正常路径永远用服务端下发的值）。
 * 🔴 与后端同值是判据：漂了 ⇒ `worker-pages.test.ts` 红（它直接读后端常量）。
 */
export const DEFAULT_MAX_PAGES_PER_WORKER = 3

/** 按目录页序取（服务端给的 `default_pages` 顺序 = 工人首屏顺序；前端不另排一遍）。 */
function inCatalogOrder(pages: string[], catalogOrder: string[]): string[] {
  return catalogOrder.filter((key) => pages.includes(key))
}

/** 当前基础页（`null` = 未收窄 = 默认页全勾）。 */
export function basePagesOf(value: WorkerPagesValue, defaultPageKeys: string[]): string[] {
  return value.pages === null ? defaultPageKeys : value.pages
}

/**
 * 勾/取消一个能力页。
 *
 * 三种结局（调用方据此更新勾选区与提示）：
 * - **未收窄**（`pages === null`）时勾能力页 ⇒ 基础页按目录页序收到剩余名额，`dropped` = 被取消的页；
 * - **显式基础页**腾不出名额时同样收到剩余名额（用户 2026-12-14 的口径：「勾能力页时应把基础勾选
 *   收敛到 3 - 已勾能力页数」），`dropped` 列出被取消的页 —— **由界面显式告知**，不静默；
 * - 上限比能力页还少（`room < 1`）⇒ `refused`（一个基础页都放不下，勾了也是非法集）。
 */
export function toggleOptionalPage(
  value: WorkerPagesValue,
  key: string,
  defaultPageKeys: string[],
  maxPages: number,
): { value: WorkerPagesValue; dropped: string[]; refused: boolean } {
  if (value.optional.includes(key)) {
    return {
      value: { ...value, optional: value.optional.filter((k) => k !== key) },
      dropped: [],
      refused: false,
    }
  }
  const nextOptional = [...value.optional, key]
  const room = maxPages - nextOptional.length
  if (room < 1) {
    return { value, dropped: [], refused: true }
  }
  const base = basePagesOf(value, defaultPageKeys)
  const fitted = base.length + nextOptional.length > maxPages
    ? inCatalogOrder(base, defaultPageKeys).slice(0, room)
    : base
  return {
    value: { pages: fitted, optional: nextOptional },
    dropped: base.filter((k) => !fitted.includes(k)),
    refused: false,
  }
}

/**
 * 「默认页面」动作：没有能力页 ⇒ 回到未收窄（`null`，后端按默认集全开）；
 * 有能力页 ⇒ 只能回到**剩余名额**（否则又是「默认集 9 项 + 能力页」越过上限）。
 */
export function restoreDefaultPages(
  value: WorkerPagesValue,
  defaultPageKeys: string[],
  maxPages: number,
): WorkerPagesValue {
  if (value.optional.length === 0) {
    return { ...value, pages: null }
  }
  const room = Math.max(0, maxPages - value.optional.length)
  return { ...value, pages: inCatalogOrder(defaultPageKeys, defaultPageKeys).slice(0, room) }
}

/**
 * 提交体：未收窄且没开能力页 ⇒ `null`（= 不限制，零回归）；其余 ⇒ 显式收窄集。
 *
 * 🔴 最后一道兜底：万一状态仍是「未收窄 + 能力页」（历史路径 / 将来新入口），这里也会把默认集
 * 收到剩余名额 —— **绝不把 9 + 能力页发出去**。正常 UI 路径在勾选那一刻已收敛并显示。
 */
export function pagesPayloadOf(
  value: WorkerPagesValue,
  defaultPageKeys: string[],
  maxPages: number,
): string[] | null {
  const base = value.pages === null && value.optional.length > 0
    ? inCatalogOrder(defaultPageKeys, defaultPageKeys).slice(0, Math.max(0, maxPages - value.optional.length))
    : basePagesOf(value, defaultPageKeys)
  const selected = [...new Set([...base, ...value.optional])]
  const sameAsDefault = value.optional.length === 0
    && selected.length === defaultPageKeys.length
    && defaultPageKeys.every((key) => selected.includes(key))
  return sameAsDefault ? null : selected
}

/** 页面键是内部标识（§31 P3）：上屏前换成服务端给的商家面名称。 */
export function translatePageKeys(text: string, labels: Record<string, string>): string {
  let out = text
  // 长键优先（`to_ship` 不能被 `ship` 截断 —— 边界断言也挡得住，双保险）
  for (const key of Object.keys(labels).sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(`(?<![A-Za-z0-9_])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'g')
    out = out.replace(pattern, labels[key])
  }
  return out
}

/**
 * 服务端 422 的 `error.details[].message` → 商家可读行（**逐条、不合并、不改写理由**）。
 *
 * 只做两件事：丢掉 `field`（内部字段名不上屏）、把页面键翻成人话名。没有 `details` ⇒ 返回空，
 * 由调用方保留拦截器的概括 toast（不编第二条理由）。
 */
export function workerPageErrorDetails(
  error: unknown,
  labels: Record<string, string>,
): string[] {
  const details = (error as {
    response?: { data?: { error?: { details?: unknown } } }
  } | null | undefined)?.response?.data?.error?.details
  if (!Array.isArray(details)) return []
  return details
    .map((detail) => (typeof detail === 'string'
      ? detail
      : (detail as { message?: unknown } | null | undefined)?.message))
    .filter((message): message is string => typeof message === 'string' && message.trim().length > 0)
    .map((message) => translatePageKeys(message, labels))
}
