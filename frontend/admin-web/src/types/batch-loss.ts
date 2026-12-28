/**
 * 批次损耗统计读面类型（V277 / issue #10745）。
 * 口径：损耗 = 入库米数 − 累计裁出米数（用尽/报废时结清定稿，不拆分多裁与来料短米）。
 */
export interface BatchLossRow {
  batchId: number
  batchNo: string
  productId: string
  skuId?: number
  skuCode?: string | null
  inboundMeters: string
  cutMeters: string
  /** 负数 = 溢余（裁出 > 入库），如实展示不 clamp */
  lossMeters: string
  /** 小数（4 位）：loss / inbound；入库为 0 或未知 ⇒ null */
  lossRate?: string | null
  unitCost?: string | null
  /** 损耗金额（分）；均价未知 ⇒ null */
  lossAmount?: string | null
  /** exhausted = 用尽；scrapped = 报废 */
  closeReason: 'exhausted' | 'scrapped'
  closedBy?: string | null
  closedAt?: string
  note?: string | null
}

/** 已结清批次损耗汇总；无已结清批次时合计/比率字段为 null（不冒充 0） */
export interface BatchLossStats {
  closedCount: number
  totalInboundMeters?: string | null
  totalCutMeters?: string | null
  totalLossMeters?: string | null
  lossRate?: string | null
  totalLossAmount?: string | null
  unknownCostCount: number
  rows: BatchLossRow[]
}
