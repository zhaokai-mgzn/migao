/**
 * 下单时的**库存不足提醒**（issue #10422）—— 纯函数，页面直接消费。
 *
 * 两条来源：
 * - SKU 总库存：取该行已选 SKU 的 `stock`（商品读面本来就带），按后端同一口径（向上进位到
 *   0.1 米，见 {@link ceilStockMeters}）比较；不足给可行动文案（商品名 / 需要 / 余量）。
 * - 批次库存：取服务端 `POST /api/admin/orders/stock-preview` 的逐行读数（与派单同一个快照
 *   构建器 / 可满足性判据），只要该行需要批次且不足就提示。
 *
 * 目的：下单界面就看见库存不足，不要等订单创建成功后（水洗唛「布料批次 —」）才发现。
 * 提交时的拦截 / 确认由页面负责；这里只产出提醒清单。
 *
 * **单一职责**：把库存读数翻译成可读提醒（纯函数，不发请求、不改状态）。
 */
import { formatStockQuantity } from '@/lib/stock-quantity'
import type { OrderLineItem } from './types'

export interface StockWarning {
  /** 对应的行 id（页面定位用） */
  lineId: string
  kind: 'sku' | 'batch'
  /** 可直接展示的提醒文案 */
  message: string
}

/** 服务端库存预览的逐行读数（只取本文件需要的字段，测试可传最小夹具） */
export interface StockPreviewItemLike {
  needsBatch?: boolean
  batchSufficient?: boolean
  message?: string | null
}

export interface StockPreviewLike {
  items?: StockPreviewItemLike[] | null
}

/**
 * 订单数量 → 库存口径：**向上进位到 0.1 米**（与后端 `StockQuantity.toStockScaleByCeiling` 同口径，
 * 见 backend/admin-api/src/main/java/com/migao/admin/service/StockQuantity.java）。
 *
 * 减 1e-9 抵消二进制浮点噪声：`2.7 * 10 = 27.000000000000004`，直接 Math.ceil 会误进位成 2.8。
 * 非正数 / 非有限数 ⇒ 0（表单校验会拦住，提示不在这里制造噪声）。
 */
export function ceilStockMeters(qty: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0
  return Math.ceil(qty * 10 - 1e-9) / 10
}

/**
 * 汇总下单时的库存不足提醒（逐行、保持行序：SKU 不足在前、批次不足在后）。
 *
 * @param lines   参与提交的行（页面 `pricedLines`，与服务端预览 items **同序**）
 * @param preview 库存预览结果（缺 / 未返回 ⇒ 只做 SKU 库存检查，不编造批次提示）
 */
export function stockWarningsOf(
  lines: OrderLineItem[],
  preview?: StockPreviewLike | null
): StockWarning[] {
  const warnings: StockWarning[] = []
  lines.forEach((line, index) => {
    const name = line.persistedProductName || line.product?.name || '这一行'
    const stock = line.selectedSku?.stock
    const quantity = Number(line.quantity)
    if (typeof stock === 'number' && Number.isFinite(stock) && Number.isFinite(quantity)) {
      const needed = ceilStockMeters(quantity)
      if (needed > 0 && stock < needed) {
        warnings.push({
          lineId: line.id,
          kind: 'sku',
          message: `商品「${name}」库存不足：需要 ${needed} 米，当前仅剩 ${formatStockQuantity(stock)} 米，请先补货后再下单`,
        })
      }
    }
    const linePreview = preview?.items?.[index]
    if (linePreview && linePreview.needsBatch && linePreview.batchSufficient === false) {
      warnings.push({
        lineId: line.id,
        kind: 'batch',
        message:
          linePreview.message ||
          `商品「${name}」没有能裁出这一行的布料批次，下单后无法分配布料批次，请先补货或调整数量`,
      })
    }
  })
  return warnings
}
