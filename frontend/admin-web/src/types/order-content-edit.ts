import type { OrderContentUpdateItem, OrderContentUpdateParams } from './index'

/** 改单明细行扩展（issue #10283）：整卷售卖字段（与建单行同口径） */
export interface OrderContentEditItem extends OrderContentUpdateItem {
  /** 整卷数：缺省 = 服务端按商品卷长派生 */
  rollCount?: number
  /** 每卷实际米数：缺省 = 回落商品卷长 */
  rollLengthM?: number
}

/**
 * 「修改订单」全字段请求（issue #10283）——
 * 在既有内容编辑入参上补齐订单级可编辑字段（物流 / 加急 / 外发 / 到货日 / 备注）。
 * 三态口径：未传 = 不改、空串 = 清空。
 */
export interface OrderContentEditParams extends Omit<OrderContentUpdateParams, 'items'> {
  logisticsType?: string
  logisticsCompany?: string
  isUrgent?: boolean
  isOutsourced?: boolean
  requiredDeliveryDate?: string
  remark?: string
  /** 收款方式（issue #10357；#10371 起前端改单弹窗不再提交，仅保留接口兼容）：未传 = 不改、空串 = 清空 */
  paymentMethod?: string
  paymentMethodRemark?: string
  items: OrderContentEditItem[]
}
