package com.migao.admin.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

/**
 * 应收对账后批量确认收款请求（#10465）。
 *
 * <p>只传订单 id；收款方式沿用订单上已选的最终值（确认时不再逐单选择），
 * 每单独立事务、部分成功可回读结果（失败单给出原因）。</p>
 */
@Data
public class ReconciliationConfirmRequest {

    /** 待确认收款的订单 id（最多 200 单/次，去重后逐单处理）。 */
    @NotEmpty(message = "请选择要确认收款的订单")
    @Size(max = 200, message = "一次最多确认 200 张订单")
    private List<@NotBlank(message = "订单 id 不能为空") String> orderIds;
}
