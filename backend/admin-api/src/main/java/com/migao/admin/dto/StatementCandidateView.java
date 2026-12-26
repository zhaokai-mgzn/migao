package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

/** 候选订单及命中理由（issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementCandidateView {
    private String orderId;
    private String orderNo;
    private String customerName;
    private BigDecimal amount;
    private OffsetDateTime createdAt;
    private String status;
    private int score;
    private boolean withinDefaultWindow;
    private List<String> reasons;
}
