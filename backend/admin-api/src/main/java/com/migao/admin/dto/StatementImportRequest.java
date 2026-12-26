package com.migao.admin.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.List;

/** 确认识别结果后生成草稿流水（不改订单；issue #10479）。 */
@Data
public class StatementImportRequest {
    @NotBlank(message = "请选择账单渠道")
    private String channel;
    private List<String> imageUrls;
    @NotEmpty(message = "请至少保留一条流水")
    @Valid
    private List<StatementRowRequest> rows;
}
