package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** 导入草稿结果（issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class StatementImportResponse {
    private String importId;
    private int recognizedCount;
    private int insertedCount;
    private int duplicateCount;
    private int skippedCount;
    private String message;
}
