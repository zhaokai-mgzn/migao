package com.migao.admin.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/** 最终核对中的一行：是否同时确认收款（issue #10479）。 */
@Data
public class StatementFinalizeItem {
    @NotBlank(message = "流水 id 不能为空")
    private String lineId;
    private boolean confirmPayment;
}
