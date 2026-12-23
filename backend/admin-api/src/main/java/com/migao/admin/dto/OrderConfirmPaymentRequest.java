package com.migao.admin.dto;

import lombok.Data;

/**
 * 确认收款请求（issue #10357）：可选携带收款方式。
 *
 * <p>未传 / 空 = 不写收款方式（与既有「确认收款」请求体为空的行为逐字相同）；
 * 传了则按 {@code OrderPaymentMethod.normalize} 归一后与确认收款同一事务落库。</p>
 */
@Data
public class OrderConfirmPaymentRequest {

    /** 收款方式：wechat 微信 / alipay 支付宝 / bank_transfer 银行转账 / cash 现金 / other 其他 */
    private String paymentMethod;

    /** 银行转账时填哪家银行 / 其他时填自定义说明（≤64 字） */
    private String paymentMethodRemark;
}
