/** 报废原料一行（V262 / issue #10469）：裁剪后订单终止时不可回库的批次原料。 */
export interface RawScrapLine {
  id: number
  sourceOrderNo: string
  sourceProcessingOrderNo: string
  batchNo: string
  dyeLot?: string | null
  productId: string
  productName?: string | null
  skuCode?: string | null
  scrapMeters: number
  scrapReason: string
  createdBy?: string | null
  /** 操作人显示名（服务端解析：员工姓名，issue #10742） */
  createdByName?: string | null
  createdAt?: string | null
}
