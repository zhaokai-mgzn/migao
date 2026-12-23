/**
 * 销售单**纸型选择**（issue #9868）—— 用户 2026-12-15 逐字：
 * 「现在销售单不是走A4纸打印了吧，这种应该让用户可以选择打印格式比较好，万一其他客户想打印A4纸张呢」
 * 以及「搞个默认格式，然后可以切换就行了」「切换后就变成了默认格式」。
 *
 * ## 口径
 *
 * - **默认** = 介质矩阵登记的销售单介质（`PRINT_TARGET_SPECS.sales.media` = `continuous-241x140`，
 *   针式连续纸 241mm × 140mm）；
 * - 预览层里可随时在 **针式连续纸 241×140** 与 **A4** 之间切换；
 * - **切换后即成为新的默认**（记在本机 `localStorage`，下次打开沿用）；
 * - 读不到 / 坏值 / localStorage 不可用 ⇒ 回落到调用方给的默认（241×140），**不抛**。
 *
 * 纸型尺寸 / 字号 / 边距一律由介质矩阵给（`print-media.ts`）—— 本文件只登记「销售单可选哪两种纸」
 * 与「本机记住的是哪一种」，**不写第二份纸型字面量**。
 *
 * 本机偏好的键名沿用 `print-printer.ts` 的 `migao.print.` 前缀（同一类「这台机器」的事实，
 * 不落服务端：A 店选的纸型不该出现在 B 店）。
 */
import type { PrintMediaId } from './print-media'

/** 销售单可选的纸型（展示文案是中文人话，**不露介质 id**） */
export const SALES_PRINT_MEDIA_CHOICES = [
  { media: 'continuous-241x140', label: '针式连续纸 241×140' },
  { media: 'a4', label: 'A4' },
] as const

export type SalesPrintMediaId = (typeof SALES_PRINT_MEDIA_CHOICES)[number]['media']

/** 本机记住销售单纸型的键（`migao.print.` 前缀与 `print-printer.ts` 同族） */
export const SALES_PRINT_MEDIA_STORAGE_KEY = 'migao.print.sales-media'

export function isSalesPrintMediaId(value: unknown): value is SalesPrintMediaId {
  return SALES_PRINT_MEDIA_CHOICES.some((choice) => choice.media === value)
}

/**
 * 读本机记住的销售单纸型。
 * 没有记录 / 坏值 / localStorage 不可用（隐私模式、被策略禁用）⇒ 返回 `fallback`（**不抛**）。
 */
export function readSalesPrintMedia(fallback: PrintMediaId): PrintMediaId {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(SALES_PRINT_MEDIA_STORAGE_KEY)
    return isSalesPrintMediaId(raw) ? raw : fallback
  } catch {
    // 读不到（隐私模式 / 被策略禁用）⇒ 当「没选过」处理：打印链路不能被本机偏好拖垮
    return fallback
  }
}

/**
 * 记住销售单纸型（用户切换后即成为新的默认）。
 * 非法值忽略；写不进去（配额 / 隐私模式）⇒ 静默降级为「本次生效」，下次仍回落默认。
 */
export function saveSalesPrintMedia(media: PrintMediaId): void {
  if (!isSalesPrintMediaId(media)) return
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SALES_PRINT_MEDIA_STORAGE_KEY, media)
  } catch {
    // 写不进去 ⇒ 不记这次，页面照旧可打印
  }
}
