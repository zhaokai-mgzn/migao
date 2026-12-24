package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.List;

/** 识别出的单条流水（只用于确认页，未落库；issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementRecognizedRow {
    private String transactionTime;
    private String transactionNo;
    private BigDecimal amount;
    private String direction;
    private String payerName;
    /** 脱敏后的账号（仅展示） */
    private String payerAccount;
    /** 账号原文的指纹（供确认导入时延用；不展示） */
    private String payerAccountHash;
    private String summary;
    /** 0~1；识别模型未给时为 null（页面按低置信度提示） */
    private Double confidence;
    private boolean lowConfidence;
    private List<String> warnings;
}
