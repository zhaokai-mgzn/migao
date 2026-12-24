package com.migao.admin.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import lombok.Data;

import java.math.BigDecimal;

/** 用户确认/修正后的流水行（issue #10479）。 */
@Data
public class StatementRowRequest {
    private String transactionTime;
    private String transactionNo;
    @NotNull(message = "金额不能为空")
    @Positive(message = "金额必须大于 0")
    private BigDecimal amount;
    private String direction;
    private String payerName;
    private String payerAccount;
    private String summary;
    private Double confidence;
}
