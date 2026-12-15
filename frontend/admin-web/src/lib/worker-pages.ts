/**
 * 工人端菜单「基础页 + 能力页」的勾选口径（issue #9823，线上 2026-12-14；
 * 2026-12-15 用户逐字「不能有3项限制，改掉」⇒ **没有每工人菜单项数上限**）。
 *
 * ## 口径
 * - `pages === null` = **未收窄**：后端下发 `defaultPages()`（9 项），是存量兼容的**默认**，
 *   不是「这位工人被显式选了 9 项」；
 * - `pages` 非空 = **显式收窄集**；能力页（质检 / 返工记录）不在默认集合里，可随时叠加，
 *   **不占名额**（旧上限已整体移除：勾能力页只增删该键，绝不动基础页）；
 * - 提交体 = 全部选中（基础 + 能力页）的合法集合；未收窄且没开能力页 ⇒ `null`（零回归）；
 * - 「默认页面」：没有能力页 ⇒ 回到未收窄（`null`）；有能力页 ⇒ 基础页恢复全部默认页。
 *
 * ## 三条写路径共用本模块
 * 建号弹窗 / 「改菜单」弹窗 / 列表行「开·关能力页」都调这里的函数 —— 各写一套迟早分叉
 * （同 issue #7804 的教训：两套勾选逻辑必然一处收窄、一处全勾）。
 */

/** 一位工人的工人端菜单勾选态：`pages === null` = 未收窄（默认页全勾）。 */
export interface WorkerPagesValue {
  pages: string[] | null
  /** 逐人开放的能力页键（质检 / 返工记录；不占默认集合）。 */
  optional: string[]
}

/** 当前基础页（`null` = 未收窄 = 默认页全勾）。 */
export function basePagesOf(value: WorkerPagesValue, defaultPageKeys: string[]): string[] {
  return value.pages === null ? defaultPageKeys : value.pages
}

/**
 * 勾/取消一个能力页：**只增删该键**，基础页（`pages`）原样不动 —— 没有上限，就没有需要让出的名额。
 */
export function toggleOptionalPage(value: WorkerPagesValue, key: string): WorkerPagesValue {
  const optional = value.optional.includes(key)
    ? value.optional.filter((k) => k !== key)
    : [...value.optional, key]
  return { ...value, optional }
}

/**
 * 「默认页面」动作：没有能力页 ⇒ 回到未收窄（`null`，后端按默认集全开）；
 * 有能力页 ⇒ 基础页恢复**全部默认页**（能力页保留，不再有「剩余名额」）。
 */
export function restoreDefaultPages(
  value: WorkerPagesValue,
  defaultPageKeys: string[],
): WorkerPagesValue {
  if (value.optional.length === 0) {
    return { ...value, pages: null }
  }
  return { ...value, pages: [...defaultPageKeys] }
}

/**
 * 提交体：未收窄且没开能力页 ⇒ `null`（= 不限制，零回归）；其余 ⇒ 全部选中（基础 + 能力页）。
 *
 * 未收窄 + 能力页 ⇒ 基础页按默认集全量展开再并入能力页（**不**裁剪：没有上限）。
 */
export function pagesPayloadOf(
  value: WorkerPagesValue,
  defaultPageKeys: string[],
): string[] | null {
  const base = basePagesOf(value, defaultPageKeys)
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
