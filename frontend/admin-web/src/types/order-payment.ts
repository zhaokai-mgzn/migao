/**
 * 订单收款方式 / 交付日期 / 应收对账新字段（issue #10465）。
 *
 * `types/index.ts` 有只许向下的行数棘轮 ⇒ 新字段用模块增强挂到既有接口上，
 * 不把冻结文件继续撑大。
 */
declare module './index' {
  interface Order {
    /** 收款方式（#10357；#10465 起建单可录、确认付款后锁定）：wechat/alipay/bank_transfer/cash/other */
    paymentMethod?: string | null
    /** 收款方式备注（银行转账哪家银行 / 其他自定义说明） */
    paymentMethodRemark?: string | null
  }

  interface OrderFormData {
    /** 收款方式（#10465）：建单选填、可被客户档案默认值带出 */
    paymentMethod?: string
    paymentMethodRemark?: string
  }

  interface Customer {
    /** 默认收款方式（#10465）：下单选客户自动带出 */
    defaultPaymentMethod?: string
    defaultPaymentMethodRemark?: string
  }

  interface CustomerProfile {
    /** 默认收款方式（#10465） */
    defaultPaymentMethod?: string
    defaultPaymentMethodRemark?: string
  }

  interface ReceivableReconciliationItem {
    createdByName?: string | null
    paymentMethod?: string | null
    paymentMethodRemark?: string | null
    paidAt?: string | null
  }
}

export {}
