package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * 应收对账后批量确认收款结果（#10465）：逐单独立事务，成功的照常生效，失败的带原因返回。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ReconciliationConfirmResult {

    /** 本次成功确认收款的订单数 */
    private int successCount;

    /** 本次失败（未确认）的订单数 */
    private int failedCount;

    /** 失败明细（订单不存在 / 非待付款 / 库存不足等） */
    private List<Failure> failures;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Failure {
        private String orderId;
        private String orderNo;
        private String reason;
    }
}
