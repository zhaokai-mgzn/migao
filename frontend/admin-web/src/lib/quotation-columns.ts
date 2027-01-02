/**
 * 报价单明细列元数据 —— **唯一一份**（issue #11086 / #11098）。
 *
 * 销售单（加工类型 / 布料单）都按报价单版式打印（针式一版），与报价单共用同一份列清单 / 列宽权重：
 * 放在这里而不是各抄一份，避免「报价单加了一列、销售单没跟上」（C5 单份字段映射同族）。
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

/**
 * 布料订单的报价单列（issue #11051 / #11098）：没有帘种 / 宽*高 / 工艺加工 / 加工费；
 * 只有 售卖方式（散剪/整卷）| 门幅货号 | 用料项目 | 用料数量 | 单价 | 小计。
 * 布料单报价单与布料单销售单**共用**这一份（同一列清单 / 列宽），不各写一份。
 */
export const FABRIC_QUOTATION_COLUMN_META: QuotationColumnMeta[] = [
  { key: 'sellingMethod', label: '售卖方式', width: 10 },
  { key: 'spec', label: '门幅货号', width: 30 },
  { key: 'material', label: '用料项目', width: 12 },
  { key: 'meters', label: '用料数量', width: 16 },
  { key: 'unitPrice', label: '单价', width: 14, align: 'right', nowrap: true },
  { key: 'subtotal', label: '小计', width: 18, align: 'right', nowrap: true },
]

export type QuotationColumn = QuotationColumnMeta & { pct: number }
