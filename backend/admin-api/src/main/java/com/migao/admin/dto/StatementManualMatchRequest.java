package com.migao.admin.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/** 人工匹配请求（只改建议，不改订单；issue #10479）。 */
@Data
public class StatementManualMatchRequest {
    @NotBlank(message = "请选择订单")
    private String orderId;
    /** 是否把流水里的付款账号/名称保存为客户付款身份 */
    private boolean savePaymentIdentity;
}
