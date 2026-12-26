package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

/** 账单流水读面（issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementLineView {
    private String id;
    private String importId;
    private String channel;
    private String transactionNo;
    private OffsetDateTime transactionTime;
    private BigDecimal amount;
    private String direction;
    private String payerName;
    private String payerAccount;
    private String summary;
    private String status;
    private String matchStatus;
    private String matchedOrderId;
    private String matchedOrderNo;
    private String matchedCustomerName;
    private String matchMode;
    private Integer matchScore;
    private String matchReason;
    private List<StatementCandidateView> candidates;
    private OffsetDateTime confirmedAt;
}
