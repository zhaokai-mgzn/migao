package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** 自动匹配建议统计（issue #10479）；只写建议，不改订单。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementAutoMatchResponse {
    private int total;
    private int proposed;
    private int suggested;
    private int unmatched;
    private String message;
}
