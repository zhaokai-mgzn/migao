package com.migao.admin.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.List;

/** 账单图片识别请求（不落库；issue #10479）。 */
@Data
public class StatementRecognizeRequest {
    @NotBlank(message = "请选择账单渠道")
    private String channel;
    @NotEmpty(message = "请至少选择一张账单图片")
    private List<String> imageUrls;
}
