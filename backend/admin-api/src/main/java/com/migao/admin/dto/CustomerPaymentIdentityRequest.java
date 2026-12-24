package com.migao.admin.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/** 新增客户付款身份（issue #10479）。 */
@Data
public class CustomerPaymentIdentityRequest {
    @NotBlank(message = "请选择渠道")
    private String channel;
    @NotBlank(message = "请填写付款名称")
    private String payerName;
    /** 可选；只存指纹与尾号，不存明文 */
    private String payerAccount;
    private String note;
}
