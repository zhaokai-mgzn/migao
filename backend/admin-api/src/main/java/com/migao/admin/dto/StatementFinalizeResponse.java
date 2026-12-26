package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/** 最终确认结果（issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementFinalizeResponse {
    private int confirmedCount;
    private int paymentConfirmedCount;
    private int identitySavedCount;
    private List<String> warnings;
}
