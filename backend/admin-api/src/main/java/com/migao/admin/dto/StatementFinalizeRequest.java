package com.migao.admin.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.List;

/** 最终确认对账（唯一写入口；issue #10479）。 */
@Data
public class StatementFinalizeRequest {
    @NotEmpty(message = "请选择要确认的流水")
    @Valid
    private List<StatementFinalizeItem> items;
    private boolean savePaymentIdentities;
}
