package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 订单收款方式历史候选（issue #10357）：历史用过的（方式 + 银行/自定义备注）供下拉直接选择。
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class OrderPaymentMethodOption {

    /** 支付方式枚举值（复用财务支付方式词表） */
    private String method;

    /** 银行转账 / 其他方式的备注（哪家银行 / 自定义说明）；其余方式为 null */
    private String remark;
}
