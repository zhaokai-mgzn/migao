package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/** 账单图片识别响应（不落库；issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementRecognitionResponse {
    private boolean degraded;
    private String message;
    private List<StatementRecognizedRow> rows;
}
