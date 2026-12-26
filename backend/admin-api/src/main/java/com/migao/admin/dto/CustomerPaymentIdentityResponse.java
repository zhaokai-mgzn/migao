package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/** 客户付款身份读面（脱敏；issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CustomerPaymentIdentityResponse {
    private String id;
    private String channel;
    private String payerName;
    private String accountTail;
    private String note;
    private String source;
    private OffsetDateTime createdAt;
}
