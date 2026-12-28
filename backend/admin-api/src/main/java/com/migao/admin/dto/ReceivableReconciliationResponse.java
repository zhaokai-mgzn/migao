package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;

/**
 * 应收对账响应 DTO（订单维度）
 *
 * <p>对账口径：difference = 应收（receivableAmount） - 实收（receivedAmount） + 已退（refundAmount）。
 * difference > 0 表示净应收未完全收回，< 0 表示多收，= 0 表示已对平。
 * 已退款金额计入差额，退款订单的差额不应显示 0。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ReceivableReconciliationResponse {

    private String orderId;

    private String orderNo;

    /** 制单人姓名快照（orders.created_by_name；未采集为 null） */
    private String createdByName;

    private String customerName;

    private String customerPhone;

    /** 订单状态 */
    private String status;

    /** 收款方式（wechat/alipay/bank_transfer/cash/other；未指定为 null） */
    private String paymentMethod;

    /** 收款方式备注（银行转账 / 其他） */
    private String paymentMethodRemark;

    /** 收款确认时间（orders.paid_at；未确认为 null） */
    private OffsetDateTime paidAt;

    /** 应收金额 = totalAmount - discountAmount（优惠后金额） */
    private BigDecimal receivableAmount;

    /** 实收金额 = 该订单成功收入流水合计（finance_transactions type=income ∧ status=success）；未收款为 0 */
    private BigDecimal receivedAmount;

    /** 已退金额 = 该订单成功退款流水合计 */
    private BigDecimal refundAmount;

    /** 差额 = 应收 - 实收 + 已退（净应收口径） */
    private BigDecimal difference;

    private OffsetDateTime createdAt;
}
