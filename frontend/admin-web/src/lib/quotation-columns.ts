/**
 * 报价单（加工类型）明细列元数据 —— **唯一一份**（issue #11086）。
 *
 * 加工类型销售单按报价单版式打印（针式一版），两份单据共用同一份列清单 / 列宽权重：
 * 放在这里而不是各抄一份，避免「报价单加了一列、销售单没跟上」（C5 单份字段映射同族）。
 * 布料单的报价单列（{@link QuotationDoc} 的 `FABRIC_QUOTATION_COLUMN_META`）不在这里 ——
 * 布料单销售单格式保持独立、完全不动。
 */
export interface QuotationColumnMeta {
  /** 打印字段 id 后缀（`col.<key>`） */
  key: string
  label: string
  /** 列宽权重（按剩余可见列归一化成百分比） */
  width: number
  align?: 'right'
  nowrap?: boolean
  bold?: boolean
}

export const QUOTATION_COLUMN_META: QuotationColumnMeta[] = [
  { key: 'curtainType', label: '帘种', width: 6 },
  { key: 'size', label: '宽*高', width: 9, nowrap: true },
  { key: 'processing', label: '工艺加工', width: 18, bold: true },
  { key: 'spec', label: '门幅货号', width: 18 },
  { key: 'material', label: '用料项目', width: 11 },
  { key: 'meters', label: '用料数量', width: 9 },
  { key: 'unitPrice', label: '单价', width: 10, align: 'right', nowrap: true },
  { key: 'subtotal', label: '小计', width: 12, align: 'right', nowrap: true },
]

export type QuotationColumn = QuotationColumnMeta & { pct: number }
